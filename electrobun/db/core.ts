import path from "path"
import fs from "fs/promises"
import fsSync from "fs"
import { randomUUID } from "node:crypto"
import Database from "../platform/sqlite"
import type { Statement, SQLQueryBindings, Changes } from "bun:sqlite"
import { getLauncherDataRoot } from "../main/paths"
import { ensureDir } from "../main/utils/fs"

/**
 * SQLite-слой лаунчера. Раньше здесь был sql.js (WASM): вся БД держалась в памяти
 * и целиком перезаписывалась на диск через `export()` + `rename` при каждом
 * изменении. Теперь используется bun:sqlite — настоящий файл БД,
 * prepared statements, транзакции и WAL.
 *
 * Доступ к соединению есть только у main-процесса; renderer общается через IPC.
 */

/** Тип соединения bun:sqlite (в renderer не попадает никогда). */
export type SqliteDatabase = Database

function getDataDir(): string {
  return getLauncherDataRoot()
}

export const dbPath = path.join(getDataDir(), "data.db")
/** Файл, в который sql.js-версия писала «синхронный» слепок при выходе. */
export const legacyTmpDbPath = path.join(getDataDir(), "data.db.tmp")

const SQLITE_MAGIC = "SQLite format 3\u0000"

/**
 * P0-2: проверка целостности 94-МБ базы на каждом старте стоила сотни
 * миллисекунд, а `.bak` ещё столько же. Теперь `PRAGMA quick_check`
 * выполняется только после грязного завершения или раз в неделю, а снимок
 * `.bak` проверяется/обновляется по возрасту, а не при каждом запуске.
 */
const CLEAN_SHUTDOWN_MARKER = "data.db.clean"
const INTEGRITY_MARKER = "data.db.integrity"
const INTEGRITY_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000
const BACKUP_REFRESH_MS = 7 * 24 * 60 * 60 * 1000

function markerPath(name: string): string {
  return path.join(getDataDir(), name)
}

function readMarkerTime(file: string): number {
  try {
    const value = Number(fsSync.readFileSync(file, "utf8").trim())
    return Number.isFinite(value) ? value : 0
  } catch {
    return 0
  }
}

function writeMarkerTime(file: string): void {
  try {
    fsSync.writeFileSync(file, String(Date.now()))
  } catch {
    // Маркер — оптимизация, а не данные: его отсутствие лишь вернёт проверку.
  }
}

/** Чистое завершение: чекпойнт WAL выполнен, база закрыта штатно. */
function markCleanShutdown(): void {
  writeMarkerTime(markerPath(CLEAN_SHUTDOWN_MARKER))
}


let dbInitialized = false
let initialization: Promise<void> | null = null
let database: SqliteDatabase | null = null

const statementCache = new Map<string, Statement<unknown, SQLQueryBindings[]>>()
/** Потолок кэша: SQL с динамическими `IN (?,?,…)` даёт разное число плейсхолдеров. */
const STATEMENT_CACHE_LIMIT = 200

export const inMemoryAccounts = new Map<string, unknown>()
export const inMemoryBuilds = new Map<string, unknown>()
export const inMemorySettings = new Map<string, string>()
let testStorageEnabled = false

/** Только явный порт unit-тестов. Production никогда не сохраняет «в никуда». */
export function enableDatabaseTestStorage(): void {
  if (process.env.NODE_ENV !== "test" || database) throw new Error("Test storage is only available before initialization in tests")
  testStorageEnabled = true
}
export function requireTestDatabaseStorage(): void {
  if (!testStorageEnabled || process.env.NODE_ENV !== "test") throw new Error("Database is not initialized")
}

export function isDbAvailable(): boolean {
  return database !== null
}

export function isDbFallbackMode(): boolean {
  return false
}

const warnedFallbackOperations = new Set<string>()

/**
 * Сообщает о попытке работы с хранилищем при недоступной БД.
 *
 * `accounts`/`builds`/`settings` в fallback-режиме держат данные в памяти, а
 * `ai`, `mc-servers`, `skins`, `cloud` просто ничего не делали — пользователь
 * молча терял историю чатов, серверы и скины. Логируем один раз на операцию,
 * чтобы не заливать консоль при каждом вызове.
 */
export function warnDbUnavailable(operation: string): void {
  requireTestDatabaseStorage()
  if (warnedFallbackOperations.has(operation)) return
  warnedFallbackOperations.add(operation)
  console.error(`[DB] Хранилище недоступно (fallback-режим): операция «${operation}» пропущена — данные не сохраняются`)
}

export function getDatabase(): SqliteDatabase {
  if (!database) {
    throw new Error("Database is not initialized")
  }
  return database
}

function describeParams(params: unknown[]): string {
  // Значения могут содержать пароли, токены и личные данные аккаунтов.
  return params.map((p, i) => `${i + 1}: ${p === null ? "null" : typeof p}`).join(", ")
}

/**
 * better-sqlite3 принимает только number | string | bigint | Buffer | null —
 * `undefined` и `boolean` приводят к TypeError. Приводим их заранее и логируем,
 * чтобы коэрс не прятал ошибки в вызывающем коде.
 */
function normalizeParams(sql: string, params: unknown[]): SQLQueryBindings[] {
  for (let i = 0; i < params.length; i++) {
    const value = params[i]
    if (value === undefined) {
      console.error(`[DB] param ${i + 1} is undefined for: ${sql} — coerced to null`)
      params[i] = null
    } else if (typeof value === "boolean") {
      console.error(`[DB] param ${i + 1} is boolean for: ${sql} — coerced to ${value ? 1 : 0}`)
      params[i] = value ? 1 : 0
    } else if (typeof value === "bigint") {
      params[i] = Number(value)
    }
  }
  return params as SQLQueryBindings[]
}

/** Переиспользуем подготовленные выражения — они компилируются один раз. */
function prepareCached(sql: string): Statement<unknown, SQLQueryBindings[]> {
  const cached = statementCache.get(sql)
  if (cached) {
    return cached
  }

  const statement = getDatabase().prepare(sql)
  if (statementCache.size >= STATEMENT_CACHE_LIMIT) {
    // Схема/набор запросов изменились — старые выражения безопасно выбросить.
    statementCache.clear()
  }
  statementCache.set(sql, statement)
  return statement
}

function clearStatementCache(): void {
  statementCache.clear()
}

export function queryAll<T>(sql: string, params: unknown[] = []): T[] {
  try {
    const statement = prepareCached(sql)
    return statement.all(...normalizeParams(sql, [...params])) as T[]
  } catch (error) {
    console.error(`[DB] queryAll SQL error running: ${sql}`)
    console.error(`[DB] queryAll Params (${params.length}):`, describeParams(params))
    throw error
  }
}

export function run(sql: string, params: unknown[] = []): Changes {
  try {
    return prepareCached(sql).run(...normalizeParams(sql, [...params]))
  } catch (error) {
    console.error(`[DB] SQL error running: ${sql}`)
    console.error(`[DB] Params (${params.length}):`, describeParams(params))
    throw error
  }
}

/** Prepared statement, пригодный для повторного выполнения в цикле. */
export function prepare(sql: string): Statement<unknown, SQLQueryBindings[]> {
  return prepareCached(sql)
}

/**
 * Обёртка над `db.transaction()`: группа записей применяется атомарно
 * (BEGIN/COMMIT, при ошибке — ROLLBACK).
 */
export function transaction<T>(fn: () => T): T {
  if (!database) {
    throw new Error("Database is not initialized")
  }
  // better-sqlite3 использует SAVEPOINT для независимого вложенного отката.
  return database.transaction(fn)()
}

/** Выполнить набор записей одной транзакцией (immediate — меньше шансов на lock). */
export function transactionImmediate<T>(fn: () => T): T {
  if (!database) {
    throw new Error("Database is not initialized")
  }
  return database.transaction(fn).immediate()
}

function assertIntegrity(db: SqliteDatabase): void {
  const rows = db.query<{ quick_check: string }, []>("PRAGMA quick_check").all()
  if (rows.length !== 1 || rows[0].quick_check !== "ok") {
    throw new Error("SQLite integrity check failed")
  }
}

function verifyBackup(filename: string): void {
  const backup = new Database(filename, { readonly: true, fileMustExist: true })
  try {
    assertIntegrity(backup)
  } finally {
    backup.close()
  }
}

/** Снимок пишется через временный файл: оборванный VACUUM не станет `.bak`. */
function writeBackup(db: SqliteDatabase, backupPath: string): void {
  const temporary = `${backupPath}.${randomUUID()}.tmp`
  try {
    // SQLite читает согласованный снимок, включая подтверждённые записи из WAL.
    db.query("VACUUM INTO ?").run(temporary)
    verifyBackup(temporary)
    fsSync.renameSync(temporary, backupPath)
  } finally {
    fsSync.rmSync(temporary, { force: true })
  }
}

function backupDatabase(db: SqliteDatabase, version: number, schemaVersion: number): void {
  const backupBase = `${dbPath}.electrobun-v${version}-to-v${schemaVersion}`

  if (version === schemaVersion) {
    // Текущая версия: одного снимка достаточно. Проверять его на каждом
    // старте незачем — файл меняется только вместе с самой базой. Раз в
    // неделю обновляем снимок, чтобы он не устарел на годы.
    const backupPath = `${backupBase}.bak`
    try {
      const stat = fsSync.statSync(backupPath)
      if (Date.now() - stat.mtimeMs < BACKUP_REFRESH_MS) return
    } catch {
      // Снимка нет — создадим ниже.
    }
    writeBackup(db, backupPath)
    return
  }

  // Перед миграцией снимок обязателен и уникален: предыдущая неудачная
  // попытка не должна быть перезаписана.
  writeBackup(db, `${backupBase}.${randomUUID()}.bak`)
}

function applyPragmas(db: SqliteDatabase): void {
  // WAL: параллельные читатели не блокируются писателем, запись идёт в файл БД
  // построчно, а не полным слепком.
  //
  // `synchronous = NORMAL` вместо FULL — осознанный компромисс: в режиме WAL
  // fsync выполняется при чекпойнте, а не на каждом коммите. FULL превращал
  // каждый `run()` (а их на скане контента десятки тысяч — по одному на файл)
  // в отдельный fsync: запись одного мода стоила дороже его чтения. NORMAL
  // по-прежнему гарантирует целостность файла БД при падении процесса (данные
  // уже в WAL); теоретически теряются только последние транзакции при
  // отключении питания — для лаунчера это приемлемо.
  db.pragma("journal_mode = WAL")
  db.pragma("synchronous = NORMAL")
  db.pragma("foreign_keys = ON")
  db.pragma("busy_timeout = 5000")
  db.pragma("cache_size = -16000")
  db.pragma("mmap_size = 268435456")
  db.pragma("journal_size_limit = 67108864")
}

export function initDatabaseCore(schemaVersion: number): Promise<void> {
  if (initialization) return initialization
  if (dbInitialized) return Promise.resolve()
  initialization = openDatabaseCore(schemaVersion).finally(() => { initialization = null })
  return initialization
}

async function openDatabaseCore(schemaVersion: number): Promise<void> {
  let db: SqliteDatabase | undefined
  try {
    const stat = await fs.stat(dbPath).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null
      throw error
    })
    if (stat) {
      const file = await fs.open(dbPath, "r")
      try {
        const header = Buffer.alloc(16)
        const { bytesRead } = await file.read(header, 0, header.length, 0)
        if (bytesRead !== header.length || header.toString("latin1") !== SQLITE_MAGIC) {
          throw new Error("Invalid SQLite database header")
        }
      } finally {
        await file.close()
      }
      // Маркер существует только после штатного закрытия. Снимаем его сразу:
      // пока процесс жив, завершение считается грязным, и падение вернёт
      // полную проверку при следующем запуске.
      const cleanShutdown = fsSync.existsSync(markerPath(CLEAN_SHUTDOWN_MARKER))
      if (cleanShutdown) fsSync.rmSync(markerPath(CLEAN_SHUTDOWN_MARKER), { force: true })
      const integrityMarker = markerPath(INTEGRITY_MARKER)
      const integrityDue = Date.now() - readMarkerTime(integrityMarker) > INTEGRITY_INTERVAL_MS
      const probe = new Database(dbPath, { readonly: true, fileMustExist: true })
      try {
        probe.pragma("busy_timeout = 5000")
        // После грязного завершения или по расписанию — полная проверка.
        // Чистый старт в пределах недели обходится без сканирования файла.
        if (!cleanShutdown || integrityDue) {
          assertIntegrity(probe)
          writeMarkerTime(integrityMarker)
        }
        const version = Number(probe.pragma("user_version", { simple: true }))
        if (version > schemaVersion) throw new Error(`Unsupported database schema version: ${version}`)
        backupDatabase(probe, version, schemaVersion)
      } finally {
        probe.close()
      }
    } else {
      const entries = await fs.readdir(path.dirname(dbPath)).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return []
        throw error
      })
      if (entries.some(name => /^data\.db[-.]/i.test(name)
        && name !== CLEAN_SHUTDOWN_MARKER
        && name !== INTEGRITY_MARKER)) {
        throw new Error("Database is missing but recovery files exist")
      }
      await fs.mkdir(path.dirname(dbPath), { recursive: true })
    }

    db = new Database(dbPath, { fileMustExist: Boolean(stat) })
    applyPragmas(db)
    database = db
    dbInitialized = true
  } catch (cause) {
    try { db?.close() } catch {}
    throw new Error(`Unable to open launcher database at ${dbPath}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause })
  }
}

/** Пометить файл БД как созданный/мигрированный этой версией (маркер `user_version`). */
export function setUserVersion(version: number): void {
  if (!database) return
  database.pragma(`user_version = ${Math.max(0, Math.floor(version))}`)
}

/**
 * Полная переупаковка файла БД. Нужна после разовой миграции, которая
 * заменяет мегабайты base64 компактными ссылками: SQLite переиспользует
 * освободившиеся страницы, но сам файл меньше не становится.
 *
 * Вызывается только из фоновой задачи и никогда не входит в транзакцию.
 */
export function vacuumDatabase(): void {
  if (!database) return
  try {
    database.exec("VACUUM")
  } catch (error) {
    // Занятая БД (параллельная запись) — не ошибка миграции: повторим при
    // следующем запуске, данные уже в безопасном состоянии.
    console.error("[DB] VACUUM failed:", error)
  }
}

/** Полный чекпойнт WAL в основной файл — вызывается при выходе приложения. */
export function flushDatabase(): boolean {
  if (!database) return false
  try {
    database.pragma("wal_checkpoint(TRUNCATE)")
    return true
  } catch (error) {
    console.error("[DB] wal checkpoint failed:", error)
    return false
  }
}

/** Синхронный вариант для хуков `exit` / `will-quit`. */
export function flushDatabaseSync(): void {
  // Успешный чекпойнт на выходе — единственный признак чистого завершения,
  // который увидит следующий запуск (см. P0-2 в openDatabaseCore).
  if (flushDatabase()) markCleanShutdown()
}

export function closeDatabase(): void {
  dbInitialized = false
  if (!database) return
  try {
    const flushed = flushDatabase()
    clearStatementCache()
    database.close(true)
    if (flushed) markCleanShutdown()
  } catch (error) {
    console.error("[DB] close failed:", error)
  } finally {
    database = null
  }
}

export function closeDatabaseForUpdate(): void {
  if (initialization || !database) throw new Error("Database is not ready for update.")
  const result = database.pragma("wal_checkpoint(TRUNCATE)") as Array<{ busy: number }>
  if (result[0]?.busy !== 0) throw new Error("Database WAL checkpoint is busy.")
  clearStatementCache()
  database.close(true)
  database = null
  dbInitialized = false
  markCleanShutdown()
}

export function getLauncherDirectory(): Promise<string> {
  return ensureDir(getDataDir())
}
