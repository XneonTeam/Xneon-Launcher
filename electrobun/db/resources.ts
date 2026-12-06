import { queryAll, run, isDbAvailable, transactionImmediate } from "./core"

export type ResourceRow = {
  sha1: string
  name: string
  version: string
  description: string
  icon: string
  author: string
  source: string
  projectId: string | null
  versionId: string | null
  modId: number | null
  fileId: number | null
  cfChecked: number
  /** Время последней проверки CurseForge: негативный кэш живёт ограниченно. */
  cfCheckedAt?: number
  /** Уже посчитанный murmurhash-отпечаток: JAR не перечитывается ради него. */
  fingerprint?: number | null
  parserVersion?: string
  updatedAt: number
}

export async function getResources(sha1s: string[]): Promise<ResourceRow[]> {
  if (!isDbAvailable() || sha1s.length === 0) return []
  const placeholders = sha1s.map(() => "?").join(",")
  return queryAll<ResourceRow>(`SELECT * FROM resources WHERE sha1 IN (${placeholders})`, sha1s)
}

/**
 * Строки со встроенной data-URL иконкой. Миграция читает их пачками и
 * переписывает в компактный маркер; WHERE-условие само сокращается, поэтому
 * прерывание и повторный запуск продолжают работу без отдельной таблицы.
 */
export function listResourcesWithLegacyIcons(limit = 200): Array<{ sha1: string; icon: string }> {
  if (!isDbAvailable()) return []
  return queryAll<{ sha1: string; icon: string }>(
    "SELECT sha1, icon FROM resources WHERE icon LIKE 'data:image/%' LIMIT ?",
    [Math.max(1, Math.min(limit, 1000))],
  )
}

/** Точное совпадение версии для просмотра исторического содержимого сборки. */
export function getResourceForSource(source: { provider: string; projectId: string; versionId: string; fileId: string }): ResourceRow | undefined {
  if (!isDbAvailable()) return undefined
  if (source.provider === "modrinth") return queryAll<ResourceRow>("SELECT * FROM resources WHERE projectId=? AND versionId=? LIMIT 1", [source.projectId, source.versionId])[0]
  if (source.provider === "curseforge") return queryAll<ResourceRow>("SELECT * FROM resources WHERE modId=? AND fileId=? LIMIT 1", [source.projectId, source.fileId])[0]
  return undefined
}

/** Ключ источника: по нему историческая запись находит свою строку в батче. */
export function resourceSourceKey(source: { provider: string; projectId: string; versionId: string; fileId: string }): string {
  return source.provider === "curseforge"
    ? `curseforge:${source.projectId}:${source.fileId}`
    : `${source.provider}:${source.projectId}:${source.versionId}`
}

/**
 * Батч-версия {@link getResourceForSource}: история Share раньше делала SELECT
 * на каждую запись (N+1), хотя индексы `(projectId, versionId)` и
 * `(modId, fileId)` позволяют получить всё одним набором запросов.
 */
export function getResourcesForSources(
  sources: Array<{ provider: string; projectId: string; versionId: string; fileId: string }>,
): Map<string, ResourceRow> {
  const result = new Map<string, ResourceRow>()
  if (!isDbAvailable() || sources.length === 0) return result

  const modrinth = [...new Map(sources.filter(s => s.provider === "modrinth").map(s => [resourceSourceKey(s), s])).values()]
  const curseforge = [...new Map(sources.filter(s => s.provider === "curseforge").map(s => [resourceSourceKey(s), s])).values()]

  const chunkSize = 100
  for (let i = 0; i < modrinth.length; i += chunkSize) {
    const chunk = modrinth.slice(i, i + chunkSize)
    const where = chunk.map(() => "(projectId=? AND versionId=?)").join(" OR ")
    for (const row of queryAll<ResourceRow>(`SELECT * FROM resources WHERE ${where}`, chunk.flatMap(s => [s.projectId, s.versionId]))) {
      result.set(`modrinth:${row.projectId}:${row.versionId}`, row)
    }
  }
  for (let i = 0; i < curseforge.length; i += chunkSize) {
    const chunk = curseforge.slice(i, i + chunkSize)
    const where = chunk.map(() => "(modId=? AND fileId=?)").join(" OR ")
    for (const row of queryAll<ResourceRow>(`SELECT * FROM resources WHERE ${where}`, chunk.flatMap(s => [Number(s.projectId), Number(s.fileId)]))) {
      result.set(`curseforge:${row.modId}:${row.fileId}`, row)
    }
  }
  return result
}

export async function upsertResource(resource: Omit<ResourceRow, "updatedAt">): Promise<void> {
  if (!isDbAvailable()) return
  run(`
    INSERT OR REPLACE INTO resources (sha1, name, version, description, icon, author, source, projectId, versionId, modId, fileId, cfChecked, cfCheckedAt, fingerprint, parserVersion, updatedAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
      COALESCE(?, (SELECT cfCheckedAt FROM resources WHERE sha1 = ?), 0),
      COALESCE(?, (SELECT fingerprint FROM resources WHERE sha1 = ?)),
      COALESCE(?, (SELECT parserVersion FROM resources WHERE sha1 = ?), ''), ?)
  `, [resource.sha1, resource.name, resource.version, resource.description, resource.icon, resource.author, resource.source, resource.projectId, resource.versionId, resource.modId, resource.fileId, resource.cfChecked ?? 0,
    resource.cfCheckedAt ?? null, resource.sha1,
    resource.fingerprint ?? null, resource.sha1,
    resource.parserVersion ?? null, resource.sha1, Date.now()])
}

/**
 * Батч-версия {@link upsertResource}: одна транзакция на весь набор вместо
 * коммита (и fsync в WAL) на каждую запись. Скан контента пишет сотни ресурсов
 * подряд — поштучные коммиты были основной причиной «fsync-шторма».
 */
export async function upsertResources(resources: Array<Omit<ResourceRow, "updatedAt">>): Promise<void> {
  if (!isDbAvailable() || resources.length === 0) return
  const updatedAt = Date.now()
  transactionImmediate(() => {
    for (const resource of resources) {
      run(`
        INSERT OR REPLACE INTO resources (sha1, name, version, description, icon, author, source, projectId, versionId, modId, fileId, cfChecked, cfCheckedAt, fingerprint, parserVersion, updatedAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          COALESCE(?, (SELECT cfCheckedAt FROM resources WHERE sha1 = ?), 0),
          COALESCE(?, (SELECT fingerprint FROM resources WHERE sha1 = ?)),
          COALESCE(?, (SELECT parserVersion FROM resources WHERE sha1 = ?), ''), ?)
      `, [resource.sha1, resource.name, resource.version, resource.description, resource.icon, resource.author, resource.source, resource.projectId, resource.versionId, resource.modId, resource.fileId, resource.cfChecked ?? 0,
        resource.cfCheckedAt ?? null, resource.sha1,
        resource.fingerprint ?? null, resource.sha1,
        resource.parserVersion ?? null, resource.sha1, updatedAt])
    }
  })
}

/** Обновляем только превью и только если фоновое обогащение ещё не сменило его. */
export async function updateResourceIcons(icons: Array<{ sha1: string; previous: string; icon: string }>): Promise<void> {
  if (!isDbAvailable() || icons.length === 0) return
  transactionImmediate(() => {
    for (const { sha1, previous, icon } of icons) {
      run("UPDATE resources SET icon = ? WHERE sha1 = ? AND icon = ?", [icon, sha1, previous])
    }
  })
}

export async function setResourceCurseforge(sha1: string, modId: number, fileId: number): Promise<void> {
  if (!isDbAvailable()) return
  const now = Date.now()
  run("UPDATE resources SET modId = ?, fileId = ?, cfChecked = 1, cfCheckedAt = ?, updatedAt = ? WHERE sha1 = ?", [modId, fileId, now, now, sha1])
}

/** Батч-версия {@link setResourceCurseforge}: один проход в транзакции. */
export async function setResourcesCurseforge(matches: Array<{ sha1: string; modId: number; fileId: number }>): Promise<void> {
  if (!isDbAvailable() || matches.length === 0) return
  const updatedAt = Date.now()
  transactionImmediate(() => {
    for (const { sha1, modId, fileId } of matches) {
      run("UPDATE resources SET modId = ?, fileId = ?, cfChecked = 1, cfCheckedAt = ?, updatedAt = ? WHERE sha1 = ?", [modId, fileId, updatedAt, updatedAt, sha1])
    }
  })
}

export async function markResourcesCurseforgeChecked(sha1s: string[]): Promise<void> {
  if (!isDbAvailable() || sha1s.length === 0) return
  const placeholders = sha1s.map(() => "?").join(",")
  const now = Date.now()
  run(`UPDATE resources SET cfChecked = 1, cfCheckedAt = ?, updatedAt = ? WHERE modId IS NULL AND sha1 IN (${placeholders})`, [now, now, ...sha1s])
}

/**
 * Отпечаток зависит только от содержимого файла, поэтому хранится рядом с
 * SHA-1 и переиспользуется: повторная проверка CurseForge не читает JAR.
 */
export async function setResourcesCurseforgeFingerprints(entries: Array<{ sha1: string; fingerprint: number }>): Promise<void> {
  if (!isDbAvailable() || entries.length === 0) return
  transactionImmediate(() => {
    for (const { sha1, fingerprint } of entries) {
      run("UPDATE resources SET fingerprint = ? WHERE sha1 = ?", [fingerprint, sha1])
    }
  })
}
