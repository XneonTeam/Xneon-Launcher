import { APP_USER_AGENT } from "../../lib/app-meta"
import { CONTENT_URLS } from "@xnlc/urls"
import type { IpcInvokeMap } from "@xnlc/types"
import { serverDatapackDirectory, installServerDatapack, deleteServerDatapack, downloadDatapack } from "./server-datapacks"
import { serverCommandPaths, livePluginCommands, collectHelpLine, forgetHelp } from "./server-command-paths"
import { registerMcServerHandler } from "./remote-servers/handlers"
import { getMinecraftResourceRoot } from "./shared-game-cache"
import { opFailure } from "./errors"
import { rpcRegistry, DesktopWindow, dialog, viewSession } from "../platform/desktop"
import { randomUUID, createHash } from "crypto"
import path from "path"
import fs from "fs"
import os from "os"
import { dbHelpers, type McServerRow } from "../db"
import { serverManager, ensureServerJar, analyzeServerJar } from "@xnlc/servers"
import { readProcessMetrics } from "../platform/process-metrics"
import type { DownloadProgress } from "@xnlc/servers"
import { isAndroidPlatform } from "../platform/android"
import { xnConnectManager } from "./xn-connect-manager"
import { holdAndroidRelayForeground, releaseAndroidRelayForeground } from "./android-relay-service"
import {
  downloadBuffer,
  sanitizeFileName,
  sanitizeRelativeContentPath,
  copyOverrideEntries,
  getLoaderSelectionFromModrinthDeps,
  getLoaderSelectionFromCurseManifest,
  loadModsModule,
} from "./builds/helpers"
import { collectDirectorySources, type ArchiveInput } from "@xnlc/archives"
import { archiveService } from "./archives/service"
import type { ModrinthVersionDetail, ModrinthManifestFile, CurseForgeManifestFile } from "@xnlc/mods" with { "resolution-mode": "import" }
import type { McServerInfo, McServerState, McServerMetrics, McPlayerEntry, XnConnectState } from "@xnlc/types" with { "resolution-mode": "import" }
import { logRuntime, sendToRenderer } from "./runtime"
import { loadXnlcModule } from "./minecraft-core"
import { getMcServerDir } from "./paths"
import { recordServerSession } from "./stats"
import { upsertActiveServerSession, takeActiveServerSession } from "./session-tracker"
import { copyCustomServerJar, createServerWithFiles, duplicateServerWithFiles } from "./mc-server-creation"
import { getMainTranslator } from "./i18n"
import { prepareServerRuntime } from "./mc-server-start"
import { createModpackPathClaims, validateModpackPaths, writeModpackDownload } from "./builds/modpack-install"
import { copyBuildMods } from "./mc-server-build-mods"
import { getBuildIntentPath, resolveSafeIntentFilePath } from "./builds/helpers"

// ── Push-метрики серверов ──────────────────────────────────────────────
// Renderer раньше опрашивал getMetrics каждые 2 секунды из каждого компонента
// (детальная страница + вкладка метрик). Сбор метрик на Windows — это spawn
// PowerShell, поэтому в пути запроса его быть не должно. Здесь только рассылка:
// значения берутся из кэша фонового сэмплера @xnlc/servers (getMetricsSync),
// который наполняется параллельно, пока сервер запущен.
const METRICS_PUSH_INTERVAL_MS = 1000
const metricsSubscribers = new Map<string, Set<number>>() // serverId → viewSession.id
let metricsTimer: ReturnType<typeof setInterval> | null = null

/** Старты, которые ещё готовятся: serverId → токен отмены. */
const pendingServerStarts = new Map<string, { cancelled: boolean }>()

/** Идущие остановки: serverId → промис, чтобы N stop подряд выполнились как одна. */
const pendingServerStops = new Map<string, Promise<void>>()
export const hasPendingMcServerOperation = (id: string) => pendingServerStarts.has(id) || pendingServerStops.has(id)

/**
 * Последнее состояние подготовки к запуску (Java, скачивание/сборка ядра).
 * Живёт вне обработчика, потому что страницу сервера можно закрыть и открыть
 * заново прямо во время установки — тогда рендерер забирает это состояние
 * запросом, иначе прогресс выглядел бы потерянным.
 */
const installProgress = new Map<string, DownloadProgress>()

function pushServerMetrics(): void {
  let pruned = false
  for (const [id, subscribers] of metricsSubscribers) {
    if (subscribers.size === 0) {
      metricsSubscribers.delete(id)
      pruned = true
      continue
    }
    // Мгновенное чтение из кэша — без спавна процессов и без await.
    const metrics = serverManager.getMetricsSync(id)
    for (const webContentsId of [...subscribers]) {
      const wc = viewSession.fromId(webContentsId)
      if (!wc || wc.isDestroyed()) {
        // Окно закрылось, не отписавшись: подписчика обязательно убираем, иначе
        // набор никогда не опустеет и таймер метрик будет тикать вечно.
        subscribers.delete(webContentsId)
        pruned = true
        continue
      }
      wc.send({ channel: "mc-server:metrics", payload: { id, metrics } })
    }
    if (subscribers.size === 0) {
      metricsSubscribers.delete(id)
      pruned = true
    }
  }
  if (pruned) stopMetricsTimerIfIdle()
}

function ensureMetricsTimer(): void {
  if (metricsTimer !== null) return
  metricsTimer = setInterval(() => pushServerMetrics(), METRICS_PUSH_INTERVAL_MS)
  // Таймер не должен удерживать процесс при выходе.
  metricsTimer.unref?.()
}

function stopMetricsTimerIfIdle(): void {
  const hasSubscribers = [...metricsSubscribers.values()].some(s => s.size > 0)
  if (!hasSubscribers && metricsTimer !== null) {
    clearInterval(metricsTimer)
    metricsTimer = null
  }
}

// Tracks running MC servers for stats: registers the running state with the
// session tracker so an uptime session is recorded when the process stops.
function attachServerUptimeTracking(id: string, serverInfo: McServerInfo, onStateChange: (state: McServerState) => void): (state: McServerState) => void {
  return (state) => {
    onStateChange(state)
    if (state.status === "starting" || state.status === "running") {
      // `starting` тоже несёт startTime — фиксируем сессию сразу, чтобы не потерять
      // аптайм, если процесс упадёт до перехода в `running` (он эмитится с задержкой 500мс).
      upsertActiveServerSession({ kind: "server", serverId: id, serverName: serverInfo.name, icon: serverInfo.icon, startedAt: state.startTime })
    } else if (state.status === "stopped") {
      const active = takeActiveServerSession(id)
      if (active) {
        const endTime = Date.now()
        const duration = Math.floor((endTime - active.startedAt) / 1000)
        if (duration > 0) {
          void recordServerSession({
            serverId: active.serverId,
            serverName: active.serverName,
            icon: active.icon,
            startedAt: active.startedAt,
            endedAt: endTime,
            duration,
          })
        }
      }
    }
  }
}

function rowToInfo(row: McServerRow): McServerInfo {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? "",
    gameVersion: row.gameVersion,
    modloader: row.modloader,
    modloaderVersion: row.modloaderVersion ?? undefined,
    port: row.port,
    xmx: row.xmx,
    xms: row.xms,
    extraJavaArgs: row.extraJavaArgs,
    javaPath: row.javaPath ?? undefined,
    autoRestart: row.autoRestart === 1,
    icon: row.icon ?? undefined,
    relayNodeId: row.relayNodeId || undefined,
    relayEnabled: row.relayEnabled === 1,
    onlineMode: row.onlineMode !== 0,
    maxPlayers: row.maxPlayers ?? 20,
    createdAt: row.createdAt,
    trashedAt: row.trashedAt ?? undefined,
    source: row.source ?? "local",
    group: row.group ?? undefined,
  }
}

function getServerDir(id: string): string {
  return getMcServerDir(id)
}

/**
 * Разрешает путь внутри папки сервера.
 *
 * Раньше каждый из fs-хендлеров повторял `path.join(dir, rel)` и проверку
 * `result.startsWith(dir)`. Такая проверка ненадёжна: для папки
 * `.../mc-servers/abc` путь `.../mc-servers/abc-other/секрет` тоже начинается
 * с той же строки и проходил её. Здесь сравниваем через `path.relative` —
 * выход за пределы каталога (в том числе через `..`) отсекается, а путь
 * нормализуется.
 */
function resolveInsideServer(serverDir: string, relativePath: string): string {
  const resolvedRoot = path.resolve(serverDir)
  const resolved = path.resolve(resolvedRoot, relativePath || ".")
  const relative = path.relative(resolvedRoot, resolved)
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Path traversal not allowed")
  }
  return resolved
}

function escapePropertiesValue(value: string): string {
  const chars: string[] = []
  for (const ch of value) {
    const code = ch.charCodeAt(0)
    if (ch === "\\") chars.push("\\\\")
    else if (ch === "\n") chars.push("\\n")
    else if (ch === "\r") chars.push("\\r")
    else if (ch === "\t") chars.push("\\t")
    else if (code > 0x7F) chars.push(`\\u${code.toString(16).padStart(4, "0")}`)
    else chars.push(ch)
  }
  return chars.join("")
}

function unescapePropertiesValue(value: string): string {
  let result = ""
  let i = 0
  while (i < value.length) {
    if (value[i] === "\\" && i + 1 < value.length) {
      const next = value[i + 1]
      if (next === "n") { result += "\n"; i += 2 }
      else if (next === "r") { result += "\r"; i += 2 }
      else if (next === "t") { result += "\t"; i += 2 }
      else if (next === "\\") { result += "\\"; i += 2 }
      else if (next === "u" && i + 5 < value.length) {
        const hex = value.slice(i + 2, i + 6)
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          result += String.fromCharCode(parseInt(hex, 16))
          i += 6
        } else {
          result += value[i]; i++
        }
      } else { result += value[i]; i++ }
    } else {
      result += value[i]; i++
    }
  }
  return result
}

function loadServerProperties(propsPath: string): Record<string, string> {
  if (!fs.existsSync(propsPath)) return {}
  const content = fs.readFileSync(propsPath, "utf-8")
  const props: Record<string, string> = {}
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("#")) continue
    const eqIdx = trimmed.indexOf("=")
    if (eqIdx === -1) continue
    props[trimmed.slice(0, eqIdx)] = unescapePropertiesValue(trimmed.slice(eqIdx + 1))
  }
  return props
}

function saveServerProperties(propsPath: string, props: Record<string, string>): void {
  const lines = ["#Minecraft server properties"]
  for (const [key, value] of Object.entries(props)) {
    lines.push(`${key}=${escapePropertiesValue(value)}`)
  }
  fs.writeFileSync(propsPath, lines.join("\n") + "\n", "utf-8")
}

/**
 * Поля, которые живут одновременно и в server.properties, и в записи сервера.
 * Если их не синхронизировать, старт сервера перезаписывает файл значениями из
 * БД и правки пользователя «откатываются».
 */
function mirroredFieldsFromProperties(props: Record<string, string>): Partial<McServerRow> {
  const fields: Partial<McServerRow> = {}

  const port = Number.parseInt(props["server-port"] ?? "", 10)
  if (Number.isInteger(port) && port > 0 && port <= 65535) fields.port = port

  const onlineMode = props["online-mode"]
  if (onlineMode !== undefined) fields.onlineMode = onlineMode.trim().toLowerCase() === "true" ? 1 : 0

  const maxPlayers = Number.parseInt(props["max-players"] ?? "", 10)
  if (Number.isInteger(maxPlayers) && maxPlayers >= 0) fields.maxPlayers = maxPlayers

  return fields
}

function applyMirroredFieldsToProps(props: Record<string, string>, row: McServerRow): void {
  props["server-port"] = String(row.port)
  props["online-mode"] = row.onlineMode !== 0 ? "true" : "false"
  props["max-players"] = String(row.maxPlayers ?? 20)
}

// Запись в server.properties идёт из нескольких мест (вкладка Properties,
// настройки сервера, старт). Очередь на сервер исключает «гонку», когда два
// чтения-изменения-записи накладываются и последняя запись теряет чужую правку.
const serverFileLocks = new Map<string, Promise<void>>()

function withServerFileLock<T>(id: string, task: () => Promise<T>): Promise<T> {
  const previous = serverFileLocks.get(id) ?? Promise.resolve()
  const run = previous.then(task, task)
  const chain = run.then(() => undefined, () => undefined)
  serverFileLocks.set(id, chain)
  void chain.then(() => {
    if (serverFileLocks.get(id) === chain) serverFileLocks.delete(id)
  })
  return run
}

export function registerMcServerHandlers() {
  serverManager.setProcessMetricsReader(
    isAndroidPlatform
      ? async (pid) => {
          const { readAndroidServerMetrics } = await import("./android-server")
          return readAndroidServerMetrics(pid)
        }
      : readProcessMetrics,
  )
  registerMcServerHandler("mc-server:list", async () => {
    const rows = await dbHelpers.listMcServers()
    return rows.map(rowToInfo)
  })

  registerMcServerHandler("mc-server:get", async (_event, id: string) => {
    const row = await dbHelpers.getMcServer(id)
    return row ? rowToInfo(row) : null
  })

  registerMcServerHandler("mc-server:create", async (_event, data: import("@xnlc/types").IpcInvokeMap["mc-server:create"]["args"][0]) => {
    const build = data.sourceBuildId ? await dbHelpers.findBuildById(data.sourceBuildId) : null
    if (data.sourceBuildId && (!build || data.customJarPath || !["fabric", "forge", "neoforge", "quilt"].includes(build.modLoader)
      || data.gameVersion !== build.version || data.modloader !== build.modLoader || data.modloaderVersion !== (build.loaderVersion || undefined))) {
      throw new Error("Invalid or outdated server source build")
    }
    const id = randomUUID()
    const now = new Date().toISOString()
    const server: McServerRow = {
      id,
      name: data.name,
      description: typeof data.description === "string" ? data.description.trim().slice(0, 2000) : "",
      gameVersion: data.gameVersion,
      modloader: data.modloader ?? "vanilla",
      modloaderVersion: data.modloaderVersion ?? null,
      port: data.port ?? 25565,
      xmx: data.xmx ?? 2048,
      xms: data.xms ?? 1024,
      extraJavaArgs: data.extraJavaArgs ?? "",
      javaPath: data.javaPath ?? null,
      autoRestart: 0,
      icon: data.icon ?? null,
      relayNodeId: data.relayNodeId || null,
      relayEnabled: data.relayEnabled ? 1 : 0,
      onlineMode: data.onlineMode !== false ? 1 : 0,
      maxPlayers: data.maxPlayers ?? 20,
      createdAt: now,
      trashedAt: null,
      customJar: data.customJarPath ? "custom-server.jar" : null,
      source: "local",
    }
    const saved = await createServerWithFiles(server, { store: dbHelpers, directory: getServerDir }, async stage => {
      if (build) {
        const root = build.intentPath || getBuildIntentPath(build.name)
        await copyBuildMods(root, stage, data.includeClientMods === true)
      }
      if (!data.customJarPath) return
      await copyCustomServerJar(data.customJarPath, stage)
    })
    return rowToInfo(saved)
  })

  registerMcServerHandler("mc-server:analyze-jar", async (_event, jarPath: string) => {
    if (!jarPath) return { minecraftVersion: null, loaderId: null, loaderLabel: null, modId: null, mainClass: null, error: (await getMainTranslator())("runtime.server.pathRequired") }
    try {
      return await analyzeServerJar(jarPath)
    } catch (err: unknown) {
      return { minecraftVersion: null, loaderId: null, loaderLabel: null, modId: null, mainClass: null, error: err instanceof Error ? err.message : String(err) }
    }
  })

  registerMcServerHandler("mc-server:update", async (_event, id: string, update: Record<string, unknown>) => {
    // ВАЖНО: список — единственный шлюз между renderer и БД. Поле категории
    // ([group]) обязано быть здесь, иначе назначение/переименование/удаление
    // категории молча теряется: UI обновляется оптимистично, а в БД ничего
    // не пишется, и после перезагрузки серверы снова «Без категории».
    const allowed = ["name", "gameVersion", "modloader", "modloaderVersion", "port", "xmx", "xms", "extraJavaArgs", "javaPath", "autoRestart", "icon", "relayNodeId", "relayEnabled", "onlineMode", "maxPlayers", "group"]
    const safe: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(update)) {
      if (!allowed.includes(key)) continue
      // Категория хранится как TEXT; пустая строка означает «без категории»,
      // поэтому нормализуем её в NULL, чтобы rowToInfo вернул undefined.
      if (key === "group") {
        safe[key] = typeof value === "string" && value.trim() ? value.trim() : null
        continue
      }
      safe[key] = value
    }
    await dbHelpers.updateMcServer(id, safe)

    // Порт, online-mode и max-players живут ещё и в server.properties. Если их
    // туда не продублировать, файл и лаунчер разъедутся, и при следующем старте
    // сервер поднимется со старыми значениями.
    const mirroredKeys = ["port", "onlineMode", "maxPlayers"]
    if (mirroredKeys.some(key => update[key] !== undefined)) {
      await withServerFileLock(id, async () => {
        const propsPath = path.join(getServerDir(id), "server.properties")
        if (!fs.existsSync(propsPath)) return
        const row = await dbHelpers.getMcServer(id)
        if (!row) return
        const props = loadServerProperties(propsPath)
        applyMirroredFieldsToProps(props, row)
        saveServerProperties(propsPath, props)
      })
    }
  })

  registerMcServerHandler("mc-server:delete", async (_event, id: string) => {
    xnConnectManager.stop(id).catch(() => {})
    serverManager.kill(id).catch(() => {})
    await dbHelpers.softDeleteMcServer(id)
  })

  registerMcServerHandler("mc-server:restore", async (_event, id: string) => {
    await dbHelpers.restoreMcServer(id)
  })

  // ── Export server to zip (like instance export, with category filter) ───
  registerMcServerHandler("mc-server:export-zip", async (_event, id: string, serverName: string, categories?: string[]): Promise<{ success: boolean; path?: string; error?: string }> => {
    const t = await getMainTranslator()
    try {
      const win = DesktopWindow.getAllWindows().find(w => !w.isDestroyed())
      if (!win) return { success: false, error: t("runtime.server.windowUnavailable") }
      const serverDir = getServerDir(id)
      try { await fs.promises.access(serverDir) } catch {
        return { success: false, error: t("runtime.server.empty") }
      }
      const picked = await dialog.showSaveDialog(win, {
        title: t("servers.export.title"),
        defaultPath: `${sanitizeFileName(serverName || id)}.zip`,
        filters: [{ name: "ZIP", extensions: ["zip"] }],
      })
      if (picked.canceled || !picked.filePath) return { success: false, error: t("runtime.server.exportCancelled") }

      // Category → top-level entries of a server directory (фильтр по категориям).
      const CATEGORY_ENTRIES: Record<string, Set<string>> = {
        world: new Set(["world", "world_nether", "world_the_end"]),
        mods: new Set(["mods"]),
        plugins: new Set(["plugins"]),
        configs: new Set(["config", "eula.txt", "server.properties", "whitelist.json", "ops.json", "banned-players.json", "banned-ips.json", "usercache.json"]),
        logs: new Set(["logs", "crash-reports", "cache", ".cache"]),
      }
      const DEFAULT_EXCLUDED = new Set(["logs", "crash-reports", "cache", ".cache", "jars"])
      const includeLogs = !categories || categories.includes("logs")

      // Категории считаются по верхнему сегменту относительно папки сервера.
      const include = (relativePath: string) => {
        const top = relativePath.split("/").filter(Boolean)[0] ?? ""
        if (categories == null) return !DEFAULT_EXCLUDED.has(top)
        for (const [catId, entries] of Object.entries(CATEGORY_ENTRIES)) {
          if (catId === "logs") continue
          if (categories.includes(catId) && entries.has(top)) return true
        }
        return includeLogs && CATEGORY_ENTRIES.logs.has(top)
      }

      const sources = await collectDirectorySources(serverDir, {
        prefix: path.basename(picked.filePath, ".zip"),
        include,
      })
      await picked.write(file => archiveService.pack(sources, file))
      return { success: true, path: picked.filePath }
    } catch (error) {
      return opFailure(error)
    }
  })

  // ── Duplicate server: copy DB row and files under a new name ────────────
  registerMcServerHandler("mc-server:duplicate", async (_event, id: string): Promise<McServerInfo | null> => {
    const saved = await duplicateServerWithFiles(id, { store: dbHelpers, directory: getServerDir })
    return saved ? rowToInfo(saved) : null
  })

  registerMcServerHandler("mc-server:list-trash", async () => {
    const rows = await dbHelpers.listTrashedMcServers()
    return rows.map(rowToInfo)
  })

  registerMcServerHandler("mc-server:purge-trash", async (_event, deleteTunnel = true) => {
    // Delete XN Connect tunnels for every server being purged (best-effort)
    if (deleteTunnel) {
      try {
        const rows = await dbHelpers.listTrashedMcServers()
        for (const row of rows) {
          xnConnectManager.stop(row.id).catch(() => {})
          await xnConnectManager.deleteTunnelForServer(row.name, row.port).catch(() => false)
        }
      } catch { /* tunnel cleanup is optional */ }
    }
    await dbHelpers.purgeTrashedMcServers()
  })

  registerMcServerHandler("mc-server:permanent-delete", async (_event, id: string, deleteTunnel = true) => {    xnConnectManager.stop(id).catch(() => {})
    serverManager.kill(id).catch(() => {})
    // Best-effort: remove the XN Connect tunnel belonging to this server so it
    // stops consuming the account's tunnel quota. Failures are non-fatal.
    if (deleteTunnel) {
      try {
        const row = await dbHelpers.getMcServer(id)
        if (row) await xnConnectManager.deleteTunnelForServer(row.name, row.port)
      } catch { /* tunnel cleanup is optional */ }
    }
    await dbHelpers.deleteMcServer(id)
  })

  registerMcServerHandler("mc-server:start", async (_event, id: string) => {
    // Повторный клик по «Запустить» не поднимает второй процесс.
    if (pendingServerStarts.has(id) || serverManager.isRunning(id)) return
    if (isAndroidPlatform) {
      // Серверный JVM исполняет :server; хост нужен уже установщику ядра.
      const { configureAndroidServer } = await import("./android-server")
      configureAndroidServer()
    }

    const token = { cancelled: false }
    pendingServerStarts.set(id, token)
    try {
      await startMcServer(id, token)
    } finally {
      pendingServerStarts.delete(id)
    }
  })

  async function startMcServer(id: string, token: { cancelled: boolean }): Promise<void> {
    const t = await getMainTranslator()
    const currentRow = await dbHelpers.getMcServer(id)
    if (!currentRow) throw new Error("Server not found")

    const serverDir = getServerDir(id)

    // server.properties — источник правды для порта, online-mode и max-players:
    // переносим его значения в запись сервера, иначе старт откатил бы правки,
    // сделанные во вкладке Properties (или руками в файле).
    let row = await withServerFileLock(id, async () => {
      const propsPath = path.join(serverDir, "server.properties")
      const fromFile = mirroredFieldsFromProperties(loadServerProperties(propsPath))
      if (Object.keys(fromFile).length > 0) {
        await dbHelpers.updateMcServer(id, fromFile)
      }
      return (await dbHelpers.getMcServer(id)) ?? currentRow
    })

    const serverInfo = rowToInfo(row)

    /** Стоп пришёл во время подготовки старта: процесс не поднимаем. */
    const cancelledByStop = () => token.cancelled
    const finishCancelled = () => {
      installProgress.delete(id)
      sendToRenderer("mc-server:state-change", { id, state: { status: "stopped" } satisfies McServerState })
    }
    if (cancelledByStop()) return finishCancelled()

    // Прогресс подготовки: нужен уже на этапе Java (её скачивание может быть
    // первым шагом, до загрузки ядра).
    const sendProgress = (progress: DownloadProgress) => {
      if (cancelledByStop()) return
      // Последнее состояние установки запоминаем: страница сервера можно покинуть
      // и вернуться, а события прогресса к тому моменту уже отправлены — без этого
      // баннер пропадал и казалось, что установка встала.
      if (progress.phase === "done" || progress.phase === "error") installProgress.delete(id)
      else installProgress.set(id, progress)
      sendToRenderer("mc-server:download-progress", { id, progress })
    }

    /**
     * Строка вывода установщика ядра. Кладём её и в буфер менеджера, и в событие:
     * буфер — чтобы история установки не пропала при повторном открытии вкладки,
     * событие — чтобы строки шли вживую, как у запущенного сервера.
     */
    const sendConsoleLine = (line: string) => {
      if (cancelledByStop()) return
      serverManager.appendConsoleLine(id, line)
      sendToRenderer("mc-server:log", { id, line })
    }

    const runtime = await prepareServerRuntime({ info: serverInfo, row, directory: serverDir, token, t,
      progress: sendProgress, console: sendConsoleLine, cancelled: finishCancelled,
      globalJava: () => dbHelpers.getSetting("javaPath"), java: ensureServerJava, jar: ensureServerJar })
    if (!runtime) return
    const { javaPath, jarPath: resolvedJarPath } = runtime

    // Accept EULA if needed — check eula.txt on disk
    const eulaPath = path.join(serverDir, "eula.txt")
    if (!fs.existsSync(eulaPath) || !fs.readFileSync(eulaPath, "utf-8").includes("eula=true")) {
      fs.writeFileSync(eulaPath, "eula=true\n")
    }

    // Дописываем в server.properties то, чего в нём ещё нет (первый запуск):
    // значения приходят из записи сервера, которая уже синхронизирована с файлом.
    await withServerFileLock(id, async () => {
      const propsPath = path.join(serverDir, "server.properties")
      const props = loadServerProperties(propsPath)
      applyMirroredFieldsToProps(props, row)
      saveServerProperties(propsPath, props)
    })

    // Ещё раз проверяем отмену прямо перед спавном.
    if (cancelledByStop()) return finishCancelled()

    // Консоль чистим ДО запуска процесса: после установки ядра в ней лежит вывод
    // BuildTools/инсталлера, и он не должен смешиваться с логами самого сервера.
    // Рендерер получит следом `starting` и тоже очистит свою копию.
    serverManager.clearInstallLogs(id)
    installProgress.delete(id)

    // На Android relay-совместимый сервер тоже удерживает основной процесс в
    // foreground: иначе фоновая заморозка остановит слежение за консолью, и
    // XN-Connect не поднимется, даже если JVM в :server успешно стартовала.
    const serverKeepAlive = `server:${id}:${randomUUID()}`
    let keepAliveHeld = false
    if (row.relayEnabled === 1) {
      keepAliveHeld = true
      holdAndroidRelayForeground(serverKeepAlive)
    }
    try {
      await serverManager.start(
        id,
        serverInfo,
        javaPath,
        serverDir,
        (line) => {
          collectHelpLine(id, line)
          sendToRenderer("mc-server:log", { id, line })
        },
        attachServerUptimeTracking(id, serverInfo, (state) => {
          sendToRenderer("mc-server:state-change", { id, state })
          // Туннель поднимаем только когда сервер действительно запустился
          // (маркер готовности в консоли): до этого порт ещё закрыт, и relay
          // молотил бы ошибки подключения.
          if (state.status === "running" && row.relayEnabled === 1) {
            xnConnectManager.start(id, serverInfo.name, serverInfo.port).catch((err: any) => {
              logRuntime(`[XN-Connect] Failed to start relay: ${err.message}`)
            })
          }
          // Сервер умер сам (crash, /stop из консоли, закрытие процесса) —
          // туннель тоже должен уйти, иначе он остаётся висеть без сервера.
          if (state.status === "stopped") {
            if (keepAliveHeld) {
              keepAliveHeld = false
              releaseAndroidRelayForeground(serverKeepAlive)
            }
          }
          if (state.status === "stopped" || state.status === "stopping") {
            forgetHelp(id)
            xnConnectManager.stop(id).catch(() => {})
          }
        }),
        resolvedJarPath,
      )
    } catch (error) {
      if (keepAliveHeld) {
        keepAliveHeld = false
        releaseAndroidRelayForeground(serverKeepAlive)
      }
      throw error
    }
  }

  registerMcServerHandler("mc-server:stop", async (_event, id: string) => {
    // Старт ещё готовится — отменяем его. Прогресс подготовки убираем сразу, а не
    // когда установка доиграет до проверки отмены: иначе UI остался бы заблокирован
    // на «идёт установка» ещё на минуты.
    const pendingStart = pendingServerStarts.get(id)
    if (pendingStart) {
      pendingStart.cancelled = true
      installProgress.delete(id)
    }

    // Повторные stop не шлют команду и события заново.
    const inFlight = pendingServerStops.get(id)
    if (inFlight) return inFlight

    if (!serverManager.isRunning(id)) {
      // Гасить нечего — просто подтверждаем остановленное состояние.
      sendToRenderer("mc-server:state-change", { id, state: { status: "stopped" } satisfies McServerState })
      return
    }

    const task = (async () => {
      sendToRenderer("mc-server:state-change", { id, state: { status: "stopping" } satisfies McServerState })
      xnConnectManager.stop(id).catch(() => {})
      await serverManager.stop(id)
      sendToRenderer("mc-server:state-change", { id, state: { status: "stopped" } satisfies McServerState })
    })()
    pendingServerStops.set(id, task)
    try {
      await task
    } finally {
      pendingServerStops.delete(id)
    }
  })

  registerMcServerHandler("mc-server:kill", async (_event, id: string) => {
    xnConnectManager.stop(id).catch(() => {})
    await serverManager.kill(id)
    sendToRenderer("mc-server:state-change", { id, state: { status: "stopped" } satisfies McServerState })
  })

  registerMcServerHandler("mc-server:command-paths", async (_event, id) => {
    const row = await dbHelpers.getMcServer(id)
    if (!row) return []
    const bukkit = ["paper", "spigot", "bukkit", "purpur", "folia"].includes(row.modloader)
    const [files, live] = await Promise.all([
      serverCommandPaths(getServerDir(id)).catch(() => []),
      bukkit && serverManager.isStarted(id)
        ? livePluginCommands(id, command => serverManager.sendCommand(id, command))
        : [],
    ])
    return [...new Set([...files, ...live])]
  })

  registerMcServerHandler("mc-server:send-command", async (_event, id: string, command: string) => {
    await serverManager.sendCommand(id, command)
  })

  registerMcServerHandler("mc-server:status", async (_event, id: string) => {
    return serverManager.getState(id)
  })


  registerMcServerHandler("mc-server:metrics-subscribe", async (event, id: string) => {
    const senderId = event.sender.id
    let subscribers = metricsSubscribers.get(id)
    if (!subscribers) {
      subscribers = new Set()
      metricsSubscribers.set(id, subscribers)
    }
    subscribers.add(senderId)
    ensureMetricsTimer()
    // Сразу отдаём текущее значение из кэша — без ожидания тика таймера.
    pushServerMetrics()
  })

  registerMcServerHandler("mc-server:metrics-unsubscribe", async (event, id: string) => {
    const senderId = event.sender.id
    const subscribers = metricsSubscribers.get(id)
    if (subscribers) {
      subscribers.delete(senderId)
      if (subscribers.size === 0) metricsSubscribers.delete(id)
    }
    stopMetricsTimerIfIdle()
  })

  registerMcServerHandler("mc-server:logs", async (_event, id: string) => {
    return serverManager.getLogBuffer(id)
  })

  /**
   * Идёт ли подготовка к запуску прямо сейчас. Нужно при возврате на страницу:
   * события прогресса одноразовые, а состояние сервера в это время ещё `stopped`.
   */
  registerMcServerHandler("mc-server:install-state", async (_event, id: string) => {
    const progress = installProgress.get(id) ?? null
    return { installing: progress !== null, progress }
  })

  registerMcServerHandler("mc-server:open-folder", async (_event, id: string) => {
    const serverDir = getServerDir(id)
    if (fs.existsSync(serverDir)) {
      const { shell } = await import("../platform/desktop")
      await shell.openPath(serverDir)
    }
  })

  registerMcServerHandler("mc-server:read-properties", async (_event, id: string) => {
    const serverDir = getServerDir(id)
    const propsPath = path.join(serverDir, "server.properties")
    if (!fs.existsSync(propsPath)) return null
    return loadServerProperties(propsPath)
  })

  registerMcServerHandler("mc-server:check-eula", async (_event, id: string): Promise<boolean> => {
    const eulaPath = path.join(getServerDir(id), "eula.txt")
    if (!fs.existsSync(eulaPath)) return false
    return fs.readFileSync(eulaPath, "utf-8").includes("eula=true")
  })

  registerMcServerHandler("mc-server:accept-eula", async (_event, id: string) => {
    const eulaPath = path.join(getServerDir(id), "eula.txt")
    fs.writeFileSync(eulaPath, "eula=true\n")
  })

  registerMcServerHandler("mc-server:write-properties", async (_event, id: string, properties: Record<string, string>) => {
    await withServerFileLock(id, async () => {
      const serverDir = getServerDir(id)
      fs.mkdirSync(serverDir, { recursive: true })
      const propsPath = path.join(serverDir, "server.properties")
      saveServerProperties(propsPath, properties)

      // Файл — источник правды для этих полей: сразу переносим их в запись
      // сервера, иначе старт сервера вернёт прежние значения из БД.
      const mirrored = mirroredFieldsFromProperties(properties)
      if (Object.keys(mirrored).length > 0) {
        await dbHelpers.updateMcServer(id, mirrored)
      }
    })
  })

  // ── Player lists (whitelist, ops, banned, banned-ips) ───

  function readJsonList(filePath: string): any[] {
    try {
      if (!fs.existsSync(filePath)) return []
      const raw = fs.readFileSync(filePath, "utf-8").trim()
      if (!raw) return []
      return JSON.parse(raw)
    } catch {
      return []
    }
  }

  function writeJsonList(filePath: string, list: any[]) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, JSON.stringify(list, null, 2) + "\n", "utf-8")
  }

  function getServerJsonPath(id: string, filename: string): string {
    return path.join(getServerDir(id), filename)
  }

  /**
   * Списки игроков (whitelist, ops, banned, banned-ips) устроены одинаково:
   * прочитать JSON, изменить запись, записать файл и — если сервер запущен —
   * отправить ту же операцию командой в консоль. Раньше это были 11 отдельных
   * хендлеров с дословно скопированным каркасом, поэтому любая правка (сверка
   * по UUID, формат записи) вносилась в каждый из них.
   *
   * Теперь список описывается один раз: имена каналов, файл, поле-идентификатор
   * и команды серверу. `keyField` — поле для сверки и удаления (uuid у игроков,
   * ip у адресов), `nameField` — отображаемое имя.
   */
  type PlayerListSpec = {
    file: string
    keyField: "uuid" | "ip"
    nameField: "name" | "ip"
    channels: { get: keyof IpcInvokeMap; add: keyof IpcInvokeMap; remove: keyof IpcInvokeMap }
    commands: { add: (name: string) => string; remove: (name: string) => string }
    /** Дополнительные поля новой записи (уровень оператора, причина бана...). */
    extraFields?: () => Record<string, unknown>
  }

  const PLAYER_LISTS: PlayerListSpec[] = [
    {
      file: "whitelist.json",
      keyField: "uuid",
      nameField: "name",
      channels: { get: "mc-server:get-whitelist", add: "mc-server:add-whitelist", remove: "mc-server:remove-whitelist" },
      commands: { add: (name) => `whitelist add ${name}`, remove: (name) => `whitelist remove ${name}` },
    },
    {
      file: "ops.json",
      keyField: "uuid",
      nameField: "name",
      channels: { get: "mc-server:get-ops", add: "mc-server:add-op", remove: "mc-server:remove-op" },
      commands: { add: (name) => `op ${name}`, remove: (name) => `deop ${name}` },
      extraFields: () => ({ level: 4, bypassesPlayerLimit: false }),
    },
    {
      file: "banned-players.json",
      keyField: "uuid",
      nameField: "name",
      channels: { get: "mc-server:get-banned", add: "mc-server:ban-player", remove: "mc-server:unban-player" },
      commands: { add: (name) => `ban ${name}`, remove: (name) => `pardon ${name}` },
      extraFields: () => ({ created: new Date().toISOString(), reason: "", expires: "", source: "Xneon Launcher" }),
    },
    {
      file: "banned-ips.json",
      keyField: "ip",
      nameField: "ip",
      channels: { get: "mc-server:get-banned-ips", add: "mc-server:ban-ip", remove: "mc-server:unban-ip" },
      commands: { add: (ip) => `ban-ip ${ip}`, remove: (ip) => `pardon-ip ${ip}` },
      extraFields: () => ({ created: new Date().toISOString(), reason: "", expires: "", source: "Xneon Launcher" }),
    },
  ]

  /** Отправляет команду серверу, если он запущен (иначе правки файла достаточно). */
  async function runPlayerListCommand(id: string, command: string): Promise<void> {
    if (!command) return
    if (serverManager.isRunning(id)) {
      await serverManager.sendCommand(id, command)
    }
  }

  for (const spec of PLAYER_LISTS) {
    registerMcServerHandler(spec.channels.get, async (_event, id: string): Promise<McPlayerEntry[]> => {
      const list = readJsonList(getServerJsonPath(id, spec.file))
      return list.map((entry: any) => ({
        name: entry[spec.nameField] ?? "",
        uuid: spec.keyField === "uuid" ? (entry.uuid ?? "") : "",
      }))
    })

    registerMcServerHandler(spec.channels.add, async (_event, id: string, value: string) => {
      const filePath = getServerJsonPath(id, spec.file)
      const list = readJsonList(filePath)
      // Дубликат по имени/адресу не добавляем (как и ванильный сервер).
      if (list.some((entry: any) => entry[spec.nameField]?.toLowerCase() === value.toLowerCase())) return
      list.push({
        [spec.keyField]: spec.keyField === "uuid" ? randomUUID() : value,
        [spec.nameField]: value,
        ...(spec.extraFields?.() ?? {}),
      })
      writeJsonList(filePath, list)
      await runPlayerListCommand(id, spec.commands.add(value))
    })

    registerMcServerHandler(spec.channels.remove, async (_event, id: string, value: string) => {
      const filePath = getServerJsonPath(id, spec.file)
      const list = readJsonList(filePath)
      // У игроков приходит uuid, у адресов — сам ip; в обоих случаях это
      // значение keyField.
      const entry = list.find((item: any) => item[spec.keyField] === value)
      writeJsonList(filePath, list.filter((item: any) => item[spec.keyField] !== value))
      await runPlayerListCommand(id, entry ? spec.commands.remove(entry[spec.nameField]) : "")
    })
  }


  registerMcServerHandler("mc-server:get-addresses", async (_event, id: string) => {
    const row = await dbHelpers.getMcServer(id)
    if (!row) return null
    const port = row.port

    // Local address — first non-internal IPv4
    const nets = os.networkInterfaces()
    let localIp = "127.0.0.1"
    for (const name of Object.keys(nets)) {
      for (const net of nets[name] ?? []) {
        if (net.family === "IPv4" && !net.internal) {
          localIp = net.address
          break
        }
      }
      if (localIp !== "127.0.0.1") break
    }

    // Public address — try to fetch from external service
    let publicIp = ""
    try {
      const { default: http } = await import("http")
      publicIp = await new Promise<string>((resolve) => {
        const req = http.get("http://api.ipify.org?format=json", { timeout: 3000 }, (res) => {
          let data = ""
          res.on("data", (chunk: Buffer) => { data += chunk.toString() })
          res.on("end", () => {
            try { resolve(JSON.parse(data).ip ?? "") }
            catch { resolve("") }
          })
        })
        req.on("error", () => resolve(""))
        req.on("timeout", () => { req.destroy(); resolve("") })
      })
    } catch {}

    // Адрес XN Connect отдаём только если функция реально включена у сервера:
    // иначе в шапке висел бы чип «XNEON» без адреса (или с адресом выключенной
    // функции). Пока сервер остановлен, берём адрес уже созданного туннеля из
    // API, чтобы его было видно и можно было скопировать.
    let relayAddress: string | null = null
    if (row.relayEnabled === 1) {
      const relayState = xnConnectManager.getState(id)
      relayAddress = relayState.status === "running" ? relayState.publicAddress : null
      if (!relayAddress) {
        relayAddress = await xnConnectManager.getTunnelAddress(row.name, port)
      }
    }

    return {
      local: `${localIp}:${port}`,
      public: publicIp ? `${publicIp}:${port}` : null,
      custom: relayAddress ?? "",
    }
  })

  // ── Server Files ─────────────────────────────────────────

  const datapackDirectory = async (id: string) => {
    const root = getServerDir(id)
    const properties = loadServerProperties(path.join(root, "server.properties"))
    const directory = await serverDatapackDirectory(root, properties["level-name"])
    return { root, directory }
  }
  registerMcServerHandler("mc-server:datapacks-list", async (_event, id: string) => {
    const { root, directory } = await datapackDirectory(id)
    const entries = await fs.promises.readdir(directory, { withFileTypes: true }).catch(error => { if (error.code === "ENOENT") return [] as import('node:fs').Dirent[]; throw error })
    const files = await Promise.all(entries.filter(entry => entry.isDirectory() || /\.zip$/i.test(entry.name)).map(async entry => {
      const stat = await fs.promises.lstat(path.join(directory, entry.name))
      return { name: entry.name, isDir: entry.isDirectory(), size: stat.size, lastModified: stat.mtimeMs }
    }))
    return { directory: path.relative(root, directory).replace(/\\/g, "/"), entries: files }
  })
  const datapackDownloads = new Map<string, AbortController>()
  registerMcServerHandler("mc-server:datapacks-cancel", async (_event, id: string, requestId: string) => {
    datapackDownloads.get(`${id}:${requestId}`)?.abort(new Error("CONTENT_DOWNLOAD_CANCELLED"))
  })
  registerMcServerHandler("mc-server:datapacks-install", async (_event, id: string, name: string, source: { url?: string; base64?: string; requestId?: string }) => {
    const controller = new AbortController()
    const key = `${id}:${source.requestId || randomUUID()}`
    if (datapackDownloads.has(key)) return { success: false, error: "Duplicate download" }
    datapackDownloads.set(key, controller)
    try {
      if ((!source.url && !source.base64) || (source.url && source.base64)) throw new Error("Invalid datapack source")
      if (source.base64 && source.base64.length > 45 * 1024 * 1024) throw new Error("Datapack exceeds 32 MiB")
      const buffer = source.url ? await downloadDatapack(source.url, controller.signal) : Buffer.from(source.base64!, "base64")
      const { directory } = await datapackDirectory(id)
      controller.signal.throwIfAborted()
      await installServerDatapack(directory, name, buffer, controller.signal)
      return { success: true }
    } catch (error) { return opFailure(error) }
    finally { datapackDownloads.delete(key) }
  })
  registerMcServerHandler("mc-server:datapacks-delete", async (_event, id: string, name: string) => {
    try {
      const { directory } = await datapackDirectory(id)
      await deleteServerDatapack(directory, name)
      return { success: true }
    } catch (error) { return opFailure(error) }
  })

  registerMcServerHandler("mc-server:fs-list", async (_event, id: string, relativePath: string) => {
    const targetDir = resolveInsideServer(getServerDir(id), relativePath)
    if (!fs.existsSync(targetDir)) return []
    const entries = fs.readdirSync(targetDir, { withFileTypes: true })
    return entries.map(entry => {
      const fullPath = path.join(targetDir, entry.name)
      const stat = fs.statSync(fullPath)
      return {
        name: entry.name,
        isDir: entry.isDirectory(),
        size: stat.size,
        lastModified: stat.mtimeMs,
      }
    })
  })

  registerMcServerHandler("mc-server:fs-read", async (_event, id: string, relativePath: string) => {
    const filePath = resolveInsideServer(getServerDir(id), relativePath)
    if (!fs.existsSync(filePath)) return null
    const stat = fs.statSync(filePath)
    if (stat.size > 2 * 1024 * 1024) throw new Error("File too large (>2MB)")
    return fs.readFileSync(filePath, "utf-8")
  })

  registerMcServerHandler("mc-server:fs-write", async (_event, id: string, relativePath: string, content: string) => {
    const filePath = resolveInsideServer(getServerDir(id), relativePath)
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, content, "utf-8")
  })

  registerMcServerHandler("mc-server:fs-upload", async (_event, id: string, relativePath: string, name: string, base64: string) => {
    if (typeof name !== "string" || !name.trim()) throw new Error("Invalid file name")
    if (typeof base64 !== "string" || base64.length > 45 * 1024 * 1024 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) throw new Error("File exceeds 32 MiB")
    const buffer = Buffer.from(base64, "base64")
    if (buffer.length > 32 * 1024 * 1024) throw new Error("File exceeds 32 MiB")
    const serverDir = getServerDir(id)
    const safeName = sanitizeFileName(name)
    const targetDir = resolveInsideServer(serverDir, relativePath)
    const targetPath = resolveInsideServer(serverDir, path.join(relativePath || "", safeName))
    const existing = await fs.promises.stat(targetPath).catch(error => {
      if (error.code === "ENOENT") return null
      throw error
    })
    if (existing?.isDirectory()) throw new Error("Target is a directory")
    await fs.promises.mkdir(targetDir, { recursive: true })
    await fs.promises.writeFile(targetPath, buffer)
  })

  registerMcServerHandler("mc-server:fs-delete", async (_event, id: string, relativePath: string) => {
    const targetPath = resolveInsideServer(getServerDir(id), relativePath)
    if (!fs.existsSync(targetPath)) return
    const stat = fs.statSync(targetPath)
    if (stat.isDirectory()) {
      fs.rmSync(targetPath, { recursive: true, force: true })
    } else {
      fs.unlinkSync(targetPath)
    }
  })

  registerMcServerHandler("mc-server:fs-rename", async (_event, id: string, oldPath: string, newPath: string) => {
    const serverDir = getServerDir(id)
    const fullOld = resolveInsideServer(serverDir, oldPath)
    const fullNew = resolveInsideServer(serverDir, newPath)
    if (!fs.existsSync(fullOld)) throw new Error("Source path does not exist")
    fs.renameSync(fullOld, fullNew)
  })

  registerMcServerHandler("mc-server:fs-mkdir", async (_event, id: string, relativePath: string) => {
    fs.mkdirSync(resolveInsideServer(getServerDir(id), relativePath), { recursive: true })
  })


  registerMcServerHandler("mc-server:fs-download", async (_event, id: string, relativePath: string, url: string, fileName: string) => {
    const targetDir = resolveInsideServer(getServerDir(id), relativePath)
    try {
      await fs.promises.mkdir(targetDir, { recursive: true })
      const safeFileName = sanitizeFileName(fileName)
      const filePath = path.join(targetDir, safeFileName)
      const buffer = await downloadBuffer(url, undefined, safeFileName)
      await fs.promises.writeFile(filePath, buffer)
      return { success: true, filePath }
    } catch (err: any) {
      return { success: false, error: err?.message ?? String(err) }
    }
  })

  registerMcServerHandler("mc-server:resolve-installed", async (_event, id: string, relativePath: string) => {
    const targetDir = resolveInsideServer(getServerDir(id), relativePath)
    if (!fs.existsSync(targetDir)) return []
    const entries = fs.readdirSync(targetDir, { withFileTypes: true })
    const jars = entries.filter(e => !e.isDirectory() && /\.(jar|zip)$/i.test(e.name))
    const hashes: { name: string; sha1: string }[] = []
    for (const entry of jars) {
      const fullPath = path.join(targetDir, entry.name)
      try {
        const hash = createHash("sha1")
        const handle = fs.openSync(fullPath, "r")
        try {
          const buf = Buffer.alloc(65536)
          let bytesRead: number
          while ((bytesRead = fs.readSync(handle, buf)) > 0) {
            hash.update(buf.subarray(0, bytesRead))
          }
        } finally {
          fs.closeSync(handle)
        }
        hashes.push({ name: entry.name, sha1: hash.digest("hex") })
      } catch {}
    }
    if (hashes.length === 0) return []
    const sha1Map = new Map<string, string>()
    const sha1List = hashes.map(h => { sha1Map.set(h.sha1, h.name); return h.sha1 })
    try {
      const res = await fetch(`${CONTENT_URLS.modrinthApi}/version_files`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": APP_USER_AGENT },
        body: JSON.stringify({ hashes: sha1List, algorithm: "sha1" }),
      })
      if (!res.ok) return hashes.map(h => ({ name: h.name, sha1: h.sha1 }))
      const data = await res.json() as Record<string, { project_id?: string; version_id?: string }>
      return sha1List.map(sha1 => ({
        name: sha1Map.get(sha1) ?? "",
        sha1,
        projectId: data[sha1]?.project_id,
        versionId: data[sha1]?.version_id,
      }))
    } catch {
      return hashes.map(h => ({ name: h.name, sha1: h.sha1 }))
    }
  })

  // ── Install server modpack from Modrinth / CurseForge ───

  registerMcServerHandler("mc-server:install-pack", async (_event, params: {
    source: "modrinth" | "curseforge"
    projectSlug?: string
    versionId?: string
    modId?: number
    fileId?: number
    name?: string
    icon?: string
    port?: number
    xmx?: number
    xms?: number
    extraJavaArgs?: string
    javaPath?: string
    relayEnabled?: boolean
    onlineMode?: boolean
    maxPlayers?: number
  }): Promise<McServerInfo> => {
    const t = await getMainTranslator()
    const mods = await loadModsModule()
    try {
      const modType = params.source
      let packName = params.name
      let packIcon = params.icon ?? null
      let zipUrl: string

      if (modType === "modrinth") {
        if (!params.projectSlug) throw new Error(t("runtime.import.missingFile", { file: "Modrinth project slug" }))
        const versions = await mods.modrinthGetRawVersions(params.projectSlug) as ModrinthVersionDetail[]
        const version = params.versionId ? versions.find((v) => v.id === params.versionId) : versions[0]
        if (!version) throw new Error(t("runtime.import.noVersions"))
        const mrpackFile = version.files?.find((f) => f.filename?.endsWith(".mrpack"))
        if (!mrpackFile?.url) throw new Error(t("runtime.import.missingFile", { file: ".mrpack" }))
        zipUrl = mrpackFile.url
        if (!packName) packName = version.name ?? version.version_number ?? params.projectSlug
      } else {
        if (!params.modId || !params.fileId) throw new Error(t("runtime.import.missingFile", { file: "CurseForge project/file ID" }))
        const url = await mods.curseforgeGetDownloadUrl(params.modId, params.fileId)
        if (!url) throw new Error(t("runtime.import.noUrl", { file: "CurseForge" }))
        zipUrl = url
        if (!packName) packName = `CurseForge #${params.modId}`
      }

      sendToRenderer("mc-server:download-progress", {
        id: "install",
        progress: { phase: "installing-pack", message: t("import.phase.package") },
      })
      const buff = await downloadBuffer(zipUrl, undefined, "modpack.zip")

      let gameVersion = ""
      let modLoader = "vanilla"
      let loaderVersion: string | undefined
      let modrinthFiles: ModrinthManifestFile[] = []
      let cfFiles: CurseForgeManifestFile[] = []

      // Читаем только манифесты: содержимое пака распаковывается отдельно.
      const manifests = await archiveService.readEntriesText(buff, ["modrinth.index.json", "manifest.json"])
      const mrIndex = manifests.get("modrinth.index.json")
      const cfManifest = manifests.get("manifest.json")

      if (mrIndex) {
        const index = JSON.parse(mrIndex)
        gameVersion = index.dependencies?.minecraft ?? ""
        const deps = index.dependencies ?? {}
        const sel = getLoaderSelectionFromModrinthDeps(deps)
        modLoader = sel.modLoader
        loaderVersion = sel.loaderVersion
        if (deps.forge) {
          modLoader = "forge"
          loaderVersion = deps.forge
        } else if (deps["fabric-loader"]) {
          modLoader = "fabric"
        } else if (deps["quilt-loader"]) {
          modLoader = "quilt"
        } else if (deps.neoforge) {
          modLoader = "neoforge"
        }
        modrinthFiles = ((index.files as ModrinthManifestFile[] | undefined) ?? []).filter((f) => f.env?.server !== "unsupported")
        if (!packName) packName = index.name ?? index.slug ?? t("import.modpack")
      } else if (cfManifest) {
        const manifest = JSON.parse(cfManifest)
        gameVersion = manifest.minecraft?.version ?? ""
        const loaderRaw = manifest.minecraft?.modLoaders?.find((m: any) => m.primary)?.id ?? ""
        const sel = getLoaderSelectionFromCurseManifest(loaderRaw)
        modLoader = sel.modLoader
        loaderVersion = sel.loaderVersion
        if (loaderRaw.startsWith("fabric")) modLoader = "fabric"
        else if (loaderRaw.startsWith("quilt")) modLoader = "quilt"
        else if (loaderRaw.startsWith("neoforge")) modLoader = "neoforge"
        else if (loaderRaw.startsWith("forge")) modLoader = "forge"
        cfFiles = ((manifest.files as CurseForgeManifestFile[] | undefined) ?? []).filter((f) => f.projectID && f.fileID)
      } else {
        throw new Error(t("runtime.import.missingFile", { file: "modrinth.index.json / manifest.json" }))
      }

      if (!gameVersion) throw new Error(t("runtime.import.noVersions"))
      if (!packName) packName = t("import.modpack")

      const id = randomUUID()
      const now = new Date().toISOString()
      const server: McServerRow = {
        id,
        name: packName,
        gameVersion,
        modloader: modLoader,
        modloaderVersion: loaderVersion ?? null,
        port: params.port ?? 25565,
        xmx: params.xmx ?? 2048,
        xms: params.xms ?? 1024,
        extraJavaArgs: params.extraJavaArgs ?? "",
        javaPath: params.javaPath && params.javaPath !== "auto" ? params.javaPath : null,
        autoRestart: 0,
        icon: packIcon,
        relayEnabled: params.relayEnabled ? 1 : 0,
        onlineMode: params.onlineMode !== undefined ? (params.onlineMode ? 1 : 0) : 1,
        maxPlayers: params.maxPlayers ?? 20,
        createdAt: now,
        trashedAt: null,
        customJar: null,
        source: params.source,
      }
      const saved = await createServerWithFiles(server, { store: dbHelpers, directory: getServerDir }, async serverDir => {

      const sendPackProgress = (message: string, current?: number, total?: number) => {
        sendToRenderer("mc-server:download-progress", {
          id,
          progress: {
            phase: "installing-pack",
            message,
            percent: total ? Math.round(((current ?? 0) / total) * 100) : undefined,
          },
        })
      }

      if (modType === "modrinth") {
        validateModpackPaths(modrinthFiles.map(file => file.path ?? ""))
        const total = modrinthFiles.length
        let downloaded = 0
        for (const f of modrinthFiles) {
          const rel = f.path ?? ""
          const url = f.downloads?.[0]
          if (!rel || !url) throw new Error(t("runtime.import.noUrl", { file: rel || ".mrpack" }))
          const targetPath = await resolveSafeIntentFilePath(serverDir, rel)
          const fileName = path.basename(rel)
          await fs.promises.mkdir(path.dirname(targetPath), { recursive: true })
          sendPackProgress(t("import.filesCount", { current: downloaded, total }), downloaded, total)
          const buffer = await downloadBuffer(url, undefined, fileName)
          await writeModpackDownload(targetPath, buffer, f.hashes)
          downloaded++
          sendPackProgress(t("import.filesCount", { current: downloaded, total }), downloaded, total)
        }
        sendPackProgress(t("import.phase.extracting"), total, total)
        await copyOverrideEntries(buff, serverDir)
        await applyServerOverrides(buff, serverDir)
      } else {
        const total = cfFiles.length
        let downloaded = 0
        const modsDir = path.join(serverDir, "mods")
        await fs.promises.mkdir(modsDir, { recursive: true })
        const claim = createModpackPathClaims()

        // Пакетный запрос информации о всех файлах сборки (POST /v1/mods/files)
        const fileIds = cfFiles.map((f) => f.fileID).filter((id): id is number => typeof id === "number" && id > 0)
        let filesBatch: Record<number, { downloadUrl: string; fileName: string; sha1?: string; fileLength?: number }> = {}
        try {
          filesBatch = await mods.curseforgeGetFiles(fileIds)
        } catch (err) {
          console.warn("[mc-server] CurseForge batch getFiles failed, using fallback:", err)
        }

        for (const f of cfFiles) {
          if (!f.projectID || !f.fileID) continue
          try {
            const batchInfo = filesBatch[f.fileID]
            let fileUrl: string | null = batchInfo?.downloadUrl ?? null
            let fileName = batchInfo?.fileName

            if (!fileUrl) {
              fileUrl = await mods.curseforgeGetDownloadUrl(f.projectID, f.fileID)
            }
            if (!fileUrl) throw new Error(t("runtime.import.noUrl", { file: `CurseForge #${f.fileID}` }))

            const extractedName = fileUrl.split("/").pop()?.split("?")[0]
            fileName = sanitizeFileName(fileName || (extractedName ?? `mod-${f.fileID}.jar`))
            claim(`mods/${fileName}`)
            const targetPath = await resolveSafeIntentFilePath(serverDir, `mods/${fileName}`)
            sendPackProgress(t("import.filesCount", { current: downloaded, total }), downloaded, total)
            const buffer = await downloadBuffer(fileUrl, undefined, fileName)
            await writeModpackDownload(targetPath, buffer, { sha1: batchInfo?.sha1, size: batchInfo?.fileLength })
          } catch (err) {
            console.error("[mc-server] Pack mod download failed:", err)
            throw err
          }
          downloaded++
          sendPackProgress(t("import.filesCount", { current: downloaded, total }), downloaded, total)
        }
        sendPackProgress(t("import.phase.extracting"), total, total)
        await copyOverrideEntries(buff, serverDir)
      }
      })

      sendToRenderer("mc-server:download-progress", {
        id,
        progress: { phase: "done", percent: 100, message: t("import.result.modpack") },
      })
      return rowToInfo(saved)
    } catch (err: any) {
      console.error("[mc-server] Install pack error:", err)
      throw err
    }
  })

}

async function applyServerOverrides(input: ArchiveInput, serverDir: string) {
  // `server-overrides/` ставится поверх `overrides/`: порядок задан спецификацией пакета.
  await archiveService.extract(input, serverDir, {
    stripPrefix: "server-overrides/",
    skipUnsafe: true,
    sanitizeNames: true,
  })
}

/** Требования и компонент runtime берутся из JSON версии Mojang. */
export async function ensureServerJava(
  mcVersion: string,
  onProgress: (percent: number, requiredVersion: number) => void,
  userJavaPath?: string,
): Promise<{ path: string; version?: number }> {
  const core = await loadXnlcModule()
  const resourceRoot = getMinecraftResourceRoot()
  const metadata = await new core.MetaClient(resourceRoot).fetchVersionJson(mcVersion)
  const required = core.getRequiredJavaVersion(metadata)
  if (isAndroidPlatform) {
    const { ensureAndroidServerJava } = await import("./android-server")
    return ensureAndroidServerJava(core, required, onProgress)
  }
  const manager = new core.JavaManager(new core.Downloader(), resourceRoot)
  logRuntime(`[Server] Minecraft ${mcVersion}: требуется Java ${required}, компонент ${metadata.javaVersion?.component ?? "legacy"}`)
  const runtime = await manager.findOrDownloadJava(
    required,
    userJavaPath,
    (percent) => onProgress(percent, required),
    metadata.javaVersion,
  )
  return { path: runtime.path, version: runtime.version }
}
