// ============================================================
// XNLC — Content Update Checker
// Checks installed mods/resourcepacks/shaders for newer
// compatible versions on Modrinth / CurseForge.
// Results are cached in the settings table so badges survive
// restarts without re-hitting the APIs.
// ============================================================

import { dbHelpers } from "../../db"
import { loadModsModule } from "./helpers"
import { publicContentIcon } from "./content-icon-assets"
import type { BuildJson } from "../../db/builds"
import type { ModVersion } from "@xnlc/mods" with { "resolution-mode": "import" }
import type {
  BuildContentUpdates,
  ContentUpdateInfo,
  UpdateChannel,
} from "@xnlc/types" with { "resolution-mode": "import" }

const CACHE_SETTINGS_KEY = "contentUpdatesCache"
const CHECK_CONCURRENCY = 4
const activeChecks = new Map<string, symbol>()

type CheckableItem = {
  id: string
  slug?: string
  name: string
  icon_url?: string
  version: string
  source?: "local" | "modrinth" | "curseforge"
  projectId?: string
  modId?: number
  versionId?: string
  fileId?: number
}

type ContentListKey = "mods" | "resourcepacks" | "shaders"

const CONTENT_LIST_KEYS: ContentListKey[] = ["mods", "resourcepacks", "shaders"]

const CHANNEL_RANK: Record<string, number> = { release: 0, beta: 1, alpha: 2 }

function isChannelAllowed(versionType: string | undefined, channel: UpdateChannel): boolean {
  const versionRank = CHANNEL_RANK[versionType ?? "release"] ?? 0
  return versionRank <= (CHANNEL_RANK[channel] ?? 0)
}

function parseGameVersions(gameVersion: string): string[] {
  return gameVersion.split(/[|,/]/).map((item) => item.trim()).filter(Boolean)
}

function matchesGameAndLoader(version: ModVersion, build: BuildJson, requireLoaderMatch: boolean): boolean {
  const gameVersions = parseGameVersions(version.gameVersion ?? "")
  if (gameVersions.length > 0 && !gameVersions.includes(build.version)) {
    return false
  }

  if (!requireLoaderMatch) return true

  const loaders = version.loaders?.map((loader) => loader.toLowerCase()) ?? []
  if (build.modLoader === "vanilla") {
    return loaders.length === 0
  }
  if (loaders.length === 0) return false
  return loaders.includes(build.modLoader.toLowerCase())
}

function byDateDesc(a: ModVersion, b: ModVersion): number {
  return Date.parse(b.datePublished ?? "") - Date.parse(a.datePublished ?? "") || 0
}

function toTimestamp(value: string | undefined): number {
  const parsed = Date.parse(value ?? "")
  return Number.isNaN(parsed) ? 0 : parsed
}

function extractSemverNumbers(str: string): number[] {
  if (!str) return []
  const cleaned = str
    .replace(/^\[.*?\]\s*/g, "")
    .replace(/\(.*?\)/g, "")
    .replace(/^v(?=\d)/i, "")
    .replace(/\.(?:jar|zip|litemod)$/i, "")
    .replace(/\+.*$/, "")
    .replace(/[-_](?:fabric|quilt|forge|neoforge)$/i, "")
    .replace(/^mc-?\s*[\d.]+(?:[-_])?/i, "")
    .replace(/\b(?:for|mc)\s*(?:fabric|quilt|forge|neoforge)?\s*[\d.]+\b/gi, "")
  const match = cleaned.match(/\b\d+(?:\.\d+)+\b/)
  if (match) {
    return match[0].split(".").map(Number)
  }
  const single = cleaned.match(/\d+/)
  return single ? [Number(single[0])] : []
}

function compareSemver(latestVer: string, currentVer: string): number {
  const lParts = extractSemverNumbers(latestVer)
  const cParts = extractSemverNumbers(currentVer)
  if (lParts.length === 0 || cParts.length === 0) return 0
  const max = Math.max(lParts.length, cParts.length)
  for (let i = 0; i < max; i++) {
    const l = lParts[i] ?? 0
    const c = cParts[i] ?? 0
    if (l > c) return 1
    if (l < c) return -1
  }
  return 0
}

function isMatchingInstalledVersion(
  candidate: ModVersion,
  item: CheckableItem,
  resource?: { versionId?: string | null; fileId?: number | null }
): boolean {
  const hashes = candidate.files?.map(file => file.hashes?.sha1).filter(Boolean) ?? []
  if (/^[a-f0-9]{40}$/i.test(item.id) && hashes.length) {
    return hashes.some(hash => hash?.toLowerCase() === item.id.toLowerCase())
  }
  const exactVersionId = item.versionId || resource?.versionId
  if (exactVersionId) return candidate.id === exactVersionId
  const exactFileId = item.fileId || resource?.fileId
  if (exactFileId) return candidate.id === String(exactFileId)
  // 1. По точному хэшу файла (SHA-1)
  if (item.id && candidate.files?.some((f) => {
    const hashes = (f as { hashes?: { sha1?: string } }).hashes
    return hashes?.sha1 && hashes.sha1.toLowerCase() === item.id.toLowerCase()
  })) {
    return true
  }

  // 2. По точным ID версии (Modrinth) / файла (CurseForge)
  const targetVerId = item.versionId || resource?.versionId
  if (targetVerId && candidate.id.toLowerCase() === targetVerId.toLowerCase()) {
    return true
  }
  const targetFileId = item.fileId || resource?.fileId
  if (targetFileId && (candidate.id === String(targetFileId) || candidate.id === String(Number(targetFileId)))) {
    return true
  }

  // 3. По имени файла (.jar)
  if (item.slug && candidate.fileName && candidate.fileName.toLowerCase() === item.slug.toLowerCase()) {
    return true
  }

  // 4. По номеру версии мода (например versionNumber === "2.31" или "26.5.0")
  if (candidate.versionNumber && item.version && item.version !== "local") {
    const cNum = candidate.versionNumber.trim().toLowerCase()
    const iNum = item.version.trim().toLowerCase()
    if (cNum === iNum) return true
    // Если есть пре-релизные суффиксы (-alpha, -beta), они должны совпадать
    const cHasPre = /-[a-zA-Z]/.test(cNum)
    const iHasPre = /-[a-zA-Z]/.test(iNum)
    if (cHasPre !== iHasPre) {
      return false
    }
    if (compareSemver(cNum, iNum) === 0 && extractSemverNumbers(cNum).length > 0) {
      return true
    }
  }

  return false
}

function versionMatchesBuild(version: ModVersion, build: BuildJson, contentType: ContentListKey): boolean {
  return matchesGameAndLoader(version, build, contentType === "mods")
}

/**
 * Picks the newest compatible version. Если установленный файл совместим с
 * текущей сборкой, предлагаем только более новую версию; если после смены
 * версии Minecraft/загрузчика он несовместим — предлагаем подходящую замену,
 * даже если она старше установленной (откат на версию под нужную игру).
 * NEVER compares arbitrary release names/titles.
 */
function findUpdateForItem(
  versions: ModVersion[],
  item: CheckableItem,
  build: BuildJson,
  contentType: ContentListKey,
  channel: UpdateChannel,
  resource?: { versionId?: string | null; fileId?: number | null }
): ModVersion | null {
  const channelAllowed = versions.filter((v) => isChannelAllowed(v.versionType, channel))
  if (channelAllowed.length === 0) return null

  const compatible = channelAllowed.filter((v) => versionMatchesBuild(v, build, contentType))
  const candidates = compatible.sort(byDateDesc)
  if (candidates.length === 0) return null

  const latest = candidates[0]!

  // Если самая свежая совместимая версия уже установлена — менять нечего.
  if (isMatchingInstalledVersion(latest, item, resource)) {
    return null
  }

  const installedEntry = versions.find((v) => isMatchingInstalledVersion(v, item, resource))
  if (installedEntry) {
    if (installedEntry.id === latest.id) return null

    if (!versionMatchesBuild(installedEntry, build, contentType)) {
      // Сборка переведена на другую версию Minecraft/загрузчик: установленный
      // файл не подходит, поэтому возвращаем лучшую совместимую замену.
      return latest
    }

    const latestTime = toTimestamp(latest.datePublished)
    const installedTime = toTimestamp(installedEntry.datePublished)
    if (latestTime > 0 && installedTime > 0) {
      return latestTime > installedTime ? latest : null
    }
    const cmp = compareSemver(
      latest.versionNumber || latest.fileName || "",
      installedEntry.versionNumber || item.version || "",
    )
    return cmp > 0 ? latest : null
  }

  // Если точная запись не найдена (например, неполный список версий),
  // сравниваем семантические номера: обновлением считаем только версию выше.
  const latestVerStr = latest.versionNumber || latest.fileName || ""
  if (item.version && item.version !== "local") {
    const cmp = compareSemver(latestVerStr, item.version)
    if (cmp <= 0) {
      return null
    }
    return latest
  }

  return null
}

async function runPool<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  let index = 0
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index++]!
      await worker(current)
    }
  })
  await Promise.all(lanes)
}

/**
 * Разобранный кэш держим в памяти: строка в `settings` весит мегабайты
 * (иконки модов — это data-URL), а `JSON.parse` на каждый запрос бейджей
 * обновлений занимал десятки миллисекунд на главном процессе. Писатель у
 * ключа единственный — этот модуль, поэтому инвалидация не нужна: кэш
 * обновляется вместе с записью.
 */
let updatesCacheMemo: Record<string, BuildContentUpdates> | null = null

/** Отдаёт иконку в компактном виде: data-URL (base64) в кэш не кладём. */
function compactIconUrl(iconUrl: string | undefined): string | undefined {
  if (!iconUrl) return undefined
  // Иконки из JAR встраиваются как `data:` и весят десятки килобайт каждая:
  // на ~200 обновлений это ~5 МБ в одной строке настроек. В интерфейсе такая
  // иконка всё равно берётся из списка модов сборки, а сетевые URL дешёвые.
  return iconUrl.startsWith("data:") ? undefined : iconUrl
}

function compactUpdatesForCache(result: BuildContentUpdates): BuildContentUpdates {
  return {
    ...result,
    updates: result.updates.map((update) => {
      const iconUrl = compactIconUrl(update.iconUrl)
      return iconUrl === update.iconUrl ? update : { ...update, iconUrl }
    }),
  }
}

/** Размер строки кэша, после которого она переписывается в сжатом виде. */
const CACHE_COMPACT_THRESHOLD = 1_000_000

/**
 * Кэш хранит компактный маркер (`xnl-icon:<sha256>`), а не адрес asset-сервера:
 * порт выдаётся случайно при каждом запуске, поэтому сохранённый http-URL
 * после перезапуска указывал бы в никуда. В публичный вид переводим только на
 * границе IPC, когда значение уходит в интерфейс.
 */
async function publicIconUrl(iconUrl: string | undefined): Promise<string | undefined> {
  if (!iconUrl) return undefined
  return await publicContentIcon(iconUrl).catch(() => iconUrl)
}

export async function publicContentUpdates(result: BuildContentUpdates): Promise<BuildContentUpdates> {
  if (!result.updates.some(update => update.iconUrl)) return result
  const updates = await Promise.all(result.updates.map(async update => {
    const iconUrl = await publicIconUrl(update.iconUrl)
    return iconUrl === update.iconUrl ? update : { ...update, iconUrl }
  }))
  return { ...result, updates }
}

export async function publicContentUpdatesCache(cache: Record<string, BuildContentUpdates>): Promise<Record<string, BuildContentUpdates>> {
  const entries = await Promise.all(Object.entries(cache).map(async ([buildId, entry]) => [buildId, await publicContentUpdates(entry)] as const))
  return Object.fromEntries(entries)
}

export async function readUpdatesCache(): Promise<Record<string, BuildContentUpdates>> {
  if (updatesCacheMemo) return updatesCacheMemo
  try {
    const raw = await dbHelpers.getSetting(CACHE_SETTINGS_KEY)
    if (!raw) {
      updatesCacheMemo = {}
      return updatesCacheMemo
    }
    const parsed = JSON.parse(raw) as Record<string, BuildContentUpdates>
    updatesCacheMemo = parsed && typeof parsed === "object" ? parsed : {}
    // Разовая миграция: раньше в кэш попадали data-URL иконки модов, из-за чего
    // строка настроек разрасталась до мегабайт и переписывалась при каждом
    // обновлении. Сжимаем существующий кэш в фоне, не задерживая вызывающего.
    if (raw.length > CACHE_COMPACT_THRESHOLD) {
      void writeUpdatesCache(updatesCacheMemo).catch(() => {})
    }
    return updatesCacheMemo
  } catch {
    return {}
  }
}

/** Только счётчики обновлений: интерфейсу для бейджей не нужен весь кэш. */
export async function readUpdatesCounts(): Promise<Record<string, { mods: number; resourcepacks: number; shaders: number }>> {
  const cache = await readUpdatesCache()
  const counts: Record<string, { mods: number; resourcepacks: number; shaders: number }> = {}
  for (const [buildId, entry] of Object.entries(cache)) {
    const byType = { mods: 0, resourcepacks: 0, shaders: 0 }
    for (const update of entry?.updates ?? []) {
      if (update.contentType === "mods") byType.mods += 1
      else if (update.contentType === "resourcepacks") byType.resourcepacks += 1
      else if (update.contentType === "shaders") byType.shaders += 1
    }
    counts[buildId] = byType
  }
  return counts
}

async function writeUpdatesCache(cache: Record<string, BuildContentUpdates>): Promise<void> {
  // Сжимаем весь кэш, а не только что записанную сборку: иначе старые записи
  // с иконками оставались бы в строке до следующей проверки каждой из них.
  const compacted: Record<string, BuildContentUpdates> = {}
  for (const [buildId, entry] of Object.entries(cache)) {
    compacted[buildId] = compactUpdatesForCache(entry)
  }
  updatesCacheMemo = compacted
  await dbHelpers.setSetting(CACHE_SETTINGS_KEY, JSON.stringify(compacted))
}

/** Сбрасывает кэш проверки обновлений сборки после смены версии Minecraft/загрузчика. */
export async function invalidateBuildUpdatesCache(buildId: string): Promise<void> {
  try {
    const cache = await readUpdatesCache()
    if (!(buildId in cache)) return
    delete cache[buildId]
    await writeUpdatesCache(cache)
  } catch (error) {
    console.warn("[Updates] Failed to invalidate updates cache:", error)
  }
}

export async function checkContentUpdates(buildId: string, channel: UpdateChannel = "release"): Promise<BuildContentUpdates> {
  const token = Symbol(buildId)
  activeChecks.set(buildId, token)
  try { return await performContentUpdateCheck(buildId, channel, token) }
  finally { if (activeChecks.get(buildId) === token) activeChecks.delete(buildId) }
}

async function performContentUpdateCheck(buildId: string, channel: UpdateChannel, token: symbol): Promise<BuildContentUpdates> {
  // Раньше здесь читался весь список сборок вместе с их JSON-контентом
  // (десятки мегабайт на ~20 сборок) ради одной строки.
  const light = (await dbHelpers.loadBuildsLight()).find((b) => b.id === buildId)
  const result: BuildContentUpdates = { buildId, channel, checkedAt: Date.now(), updates: [] }
  if (!light) return result

  const content = await dbHelpers.loadBuildContent(buildId)
  const build = { ...light, ...(content ?? { mods: [], resourcepacks: [], shaders: [], installedMods: {} }) } as BuildJson

  // Связанные с модпаком сборки управляются целиком через смену версии модпака,
  // поэтому поштучное обновление отдельных модов для них отключается
  const isLinkedModpack = (build.source === "modrinth" || build.source === "curseforge") && build.locked !== false
  if (isLinkedModpack) {
    const cache = await readUpdatesCache()
    if (cache[buildId]?.updates?.length) {
      delete cache[buildId]
      await writeUpdatesCache(cache)
    }
    return result
  }

  const mods = await loadModsModule()
  const tasks: Array<() => Promise<void>> = []

  // CurseForge: пакетный запрос даёт только latestFiles и не содержит старых
  // версий под другую версию Minecraft. Берём полный список файлов мода,
  // кэшируя его на время одной проверки; batch остаётся запасным вариантом.
  const cfModIds = CONTENT_LIST_KEYS.flatMap((key) =>
    ((build[key] ?? []) as CheckableItem[])
      .filter((item) => item.source === "curseforge" && item.modId)
      .map((item) => item.modId!),
  )
  const cfVersionsByMod = new Map<number, Promise<ModVersion[]>>()
  let cfVersionsById: Record<number, ModVersion[]> = {}
  if (cfModIds.length > 0 && typeof mods.curseforgeGetLatestVersionsByIds === "function") {
    try {
      cfVersionsById = await mods.curseforgeGetLatestVersionsByIds(cfModIds)
    } catch (err) {
      console.warn("[Updates] CurseForge batch check failed, falling back to individual checks:", err)
    }
  }
  const getCurseforgeVersions = (modId: number): Promise<ModVersion[]> => {
    let pending = cfVersionsByMod.get(modId)
    if (!pending) {
      pending = (async () => {
        if (typeof mods.curseforgeGetDetails !== "function") return []
        try {
          const details = await mods.curseforgeGetDetails(modId)
          return details?.versions ?? []
        } catch (error) {
          console.warn(`[Updates] Failed to load CurseForge files for ${modId}:`, error)
          return []
        }
      })()
      cfVersionsByMod.set(modId, pending)
    }
    return pending
  }
  const mrVersionsByProject = new Map<string, Promise<ModVersion[]>>()
  const getModrinthVersions = (projectId: string): Promise<ModVersion[]> => {
    let pending = mrVersionsByProject.get(projectId)
    if (!pending) {
      pending = (async () => {
        try { return await mods.modrinthGetVersions(projectId) }
        catch (error) {
          console.warn(`[Updates] Failed to load Modrinth versions for ${projectId}:`, error)
          return []
        }
      })()
      mrVersionsByProject.set(projectId, pending)
    }
    return pending
  }

  for (const contentType of CONTENT_LIST_KEYS) {
    const items = (build[contentType] ?? []) as CheckableItem[]
    let resourceMap = new Map<string, Awaited<ReturnType<typeof dbHelpers.getResources>>[number]>()
    try {
      const resources = await dbHelpers.getResources(items.map((i) => i.id).filter(Boolean))
      resourceMap = new Map(resources.map((r) => [r.sha1, r]))
    } catch {}

    // Локальные файлы могли ещё не получить метаданные фонового сканирования.
    const unresolvedHashes = items
      .filter(item => !(item.source === "modrinth" && item.projectId) && !(item.source === "curseforge" && item.modId))
      .map(item => item.id).filter(id => /^[a-f0-9]{40}$/i.test(id))
    const identities = unresolvedHashes.length ? await mods.modrinthGetFilesByHash(unresolvedHashes) : {}

    // Modrinth пакетная оптимизация: проверяем все Modrinth-моды одним запросом!
    const mrItems = items.filter((i) => i.source === "modrinth" && /^[a-f0-9]{40}$/i.test(i.id))
    let mrUpdatesMap: Record<string, ModVersion> = {}
    if (mrItems.length > 0) {
      try {
        const loaders = contentType === "mods" && build.modLoader && build.modLoader !== "vanilla"
          ? [build.modLoader.toLowerCase()]
          : contentType === "shaders" ? ["iris", "optifine"] : ["minecraft"]
        const gameVersions = build.version ? [build.version] : undefined
        mrUpdatesMap = await mods.modrinthCheckUpdates(mrItems.map((i) => i.id), loaders, gameVersions)
      } catch (err) {
        console.warn("[Updates] Modrinth batch check failed, falling back to individual checks:", err)
      }
    }

    for (const installedItem of items) {
      const identity = identities[installedItem.id]
      const item: CheckableItem = identity
        ? { ...installedItem, source: "modrinth", projectId: identity.projectId, versionId: identity.versionId }
        : installedItem
      tasks.push(async () => {
        try {
          const resource = resourceMap.get(item.id)

          // Быстрый путь: пакетный API Modrinth уже вернул установленную версию.
          let batchLatest: ModVersion | undefined
          if (item.source === "modrinth" && mrUpdatesMap[item.id]) {
            batchLatest = mrUpdatesMap[item.id]!
            if (isMatchingInstalledVersion(batchLatest, item, resource)) return
            // Если batch сразу даёт более новую версию, не тратим запрос на полный список.
            if (
              isChannelAllowed(batchLatest.versionType, channel)
              && versionMatchesBuild(batchLatest, build, contentType)
              && item.version && item.version !== "local"
              && compareSemver(batchLatest.versionNumber || batchLatest.fileName || "", item.version) > 0
            ) {
              result.updates.push({
                itemId: item.id,
                contentType,
                source: item.source,
                modId: item.modId,
                name: item.name,
                iconUrl: item.icon_url,
                currentVersion: item.version,
                latestVersion: batchLatest,
              })
              return
            }
          }

          let versions: ModVersion[] = []
          if (item.source === "modrinth" && item.projectId) {
            versions = await getModrinthVersions(item.projectId)
            // Полный список мог не отдать версию, известную batch-запросу;
            // сохраняем её как дополнительного кандидата.
            if (batchLatest && !versions.some((version) => version.id === batchLatest!.id)) {
              versions = [...versions, batchLatest]
            }
          } else if (item.source === "curseforge" && item.modId) {
            versions = await getCurseforgeVersions(item.modId)
            if (versions.length === 0) versions = cfVersionsById[item.modId] ?? []
          } else {
            return
          }
          if (versions.length === 0) return

          const latest = findUpdateForItem(versions, item, build, contentType, channel, resource)
          if (!latest) return

          result.updates.push({
            itemId: item.id,
            contentType,
            source: item.source,
            modId: item.modId,
            name: item.name,
            iconUrl: item.icon_url,
            currentVersion: item.version,
            latestVersion: latest,
          })
        } catch (error) {
          console.warn(`[Updates] Failed to check "${item.name}":`, error)
        }
      })
    }
  }

  await runPool(tasks, CHECK_CONCURRENCY, (task) => task())

  // Проверка могла начаться до установки новой версии. Не публикуем результат
  // для уже удалённого/заменённого файла из прежнего снимка сборки.
  const currentContent = await dbHelpers.loadBuildContent(buildId)
  const identity = (item: CheckableItem) => JSON.stringify([item.id, item.slug, item.version, item.source, item.versionId, item.fileId])
  result.updates = result.updates.filter(update => {
    const before = (build[update.contentType] as CheckableItem[]).find(item => item.id === update.itemId)
    const current = (currentContent?.[update.contentType] as CheckableItem[] | undefined)?.find(item => item.id === update.itemId)
    return before && current && identity(before) === identity(current)
  })

  result.updates.sort((a, b) => a.name.localeCompare(b.name))

  try {
    const cache = await readUpdatesCache()
    if (activeChecks.get(buildId) !== token) return result
    cache[buildId] = compactUpdatesForCache(result)
    await writeUpdatesCache(cache)
  } catch (error) {
    console.warn("[Updates] Failed to persist updates cache:", error)
  }

  return result
}

export async function dismissContentUpdate(buildId: string, itemId: string): Promise<void> {
  try {
    const cache = await readUpdatesCache()
    const entry = cache[buildId]
    if (!entry) return
    entry.updates = entry.updates.filter((update) => update.itemId !== itemId)
    await writeUpdatesCache(cache)
  } catch (error) {
    console.warn("[Updates] Failed to dismiss cached update:", error)
  }
}
