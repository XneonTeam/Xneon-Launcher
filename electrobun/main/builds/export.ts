import fs from "fs/promises"
import { createReadStream, type Dirent } from "node:fs"
import { createHash } from "node:crypto"
import { join } from "node:path"
import { collectDirectorySources } from "@xnlc/archives"
import type { BuildExportEntry, BuildExportFormat } from "@xnlc/types"
import { archiveService, type ArchiveServicePackSource } from "../archives/service"
import { loadModsModule, resolveSafeIntentFilePath } from "./helpers"
import {
  createCurseForgeManifest,
  createExportFilter,
  createModrinthIndex,
  isExcludedExportName,
  isHiddenExportPath,
  normalizeBlockedPaths,
  renderModlistHtml,
  type CurseManifestFile,
  type ModrinthIndexFile,
  type PackManifestMeta,
} from "./export-manifest"

export type { BuildExportEntry, BuildExportFormat }

const CONTENT_DIRS = ["mods", "resourcepacks", "shaderpacks"] as const
type ContentDir = typeof CONTENT_DIRS[number]

/** Минимум полей сборки, нужный для манифестов модпаков. */
export type BuildExportMeta = PackManifestMeta & {
  name?: string
  icon?: string
  mods?: unknown[]
  resourcepacks?: unknown[]
  shaders?: unknown[]
}

type ContentItem = {
  slug?: unknown
  id?: unknown
  enabled?: unknown
  source?: unknown
  projectId?: unknown
  versionId?: unknown
  modId?: unknown
  fileId?: unknown
  name?: unknown
}

type PackedCandidate = {
  dir: ContentDir
  relativePath: string
  filePath: string
  item: ContentItem
}

/** Верхний уровень папки сборки: только реальные папки и файлы, без общих junction'ов. */
export async function listBuildExportEntries(intentPath: string): Promise<BuildExportEntry[]> {
  const entries: Dirent[] = await fs.readdir(intentPath, { withFileTypes: true }).catch(() => [])
  return entries
    .filter(entry => !isExcludedExportName(entry.name) && !entry.isSymbolicLink())
    .filter(entry => entry.isDirectory() || entry.isFile())
    .map(entry => ({ path: entry.name, isDirectory: entry.isDirectory() }))
    .sort((a, b) => a.isDirectory === b.isDirectory ? a.path.localeCompare(b.path) : a.isDirectory ? -1 : 1)
}

/** Порядок как в проводнике: папки выше файлов, затем естественное сравнение имён. */
function compareEntries(a: Dirent, b: Dirent): number {
  if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1
  return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
}

/**
 * Дерево файлов сборки для вкладки «Выборочно» — как в Prism Launcher: все
 * папки и файлы рекурсивно, а служебные каталоги (`logs`, `crash-reports`,
 * кэши загрузчиков) и мусор ОС в дерево вообще не попадают. Junction'ы на
 * общий кэш игры пропускаем: они не принадлежат сборке.
 */
export async function listBuildExportTree(intentPath: string): Promise<BuildExportEntry[]> {
  const result: BuildExportEntry[] = []
  const walk = async (directory: string, relative: string): Promise<void> => {
    const entries: Dirent[] = await fs.readdir(directory, { withFileTypes: true }).catch(() => [])
    for (const entry of [...entries].sort(compareEntries)) {
      if (entry.isSymbolicLink() || (!entry.isDirectory() && !entry.isFile())) continue
      const entryPath = relative ? `${relative}/${entry.name}` : entry.name
      if (isHiddenExportPath(entryPath)) continue
      if (!relative && isExcludedExportName(entry.name)) continue
      result.push({ path: entryPath, isDirectory: entry.isDirectory() })
      if (entry.isDirectory()) await walk(join(directory, entry.name), entryPath)
    }
  }
  await walk(intentPath, "")
  return result
}

/** Файл со списком исключений — тот же `.packignore`, что у Prism Launcher. */
const PACK_IGNORE_FILE = ".packignore"

/**
 * Отмеченные как исключённые пути, по одному на строку. Пустой/отсутствующий
 * файл означает «в архив идёт всё».
 */
export async function readBuildExportIgnore(intentPath: string): Promise<string[]> {
  const raw = await fs.readFile(join(intentPath, PACK_IGNORE_FILE), "utf8").catch(() => "")
  return normalizeBlockedPaths(raw.split(/\r?\n/))
}

/** Сохраняет исключения рядом со сборкой, чтобы они пережили перезапуск. */
export async function writeBuildExportIgnore(intentPath: string, blocked: readonly string[]): Promise<void> {
  await fs.writeFile(join(intentPath, PACK_IGNORE_FILE), normalizeBlockedPaths(blocked).join("\n"), "utf8")
}

/**
 * Выбор пользователя сверяется с тем, что реально лежит на диске: имена
 * неизвестных/удалённых записей игнорируются, служебные каталоги — тоже.
 */
export async function resolveExportSelection(intentPath: string, requested?: string[] | null): Promise<string[]> {
  const visible = await listBuildExportEntries(intentPath)
  if (!requested) return visible.map(entry => entry.path)
  const wanted = new Set(requested.map(name => name.toLowerCase()))
  return visible.map(entry => entry.path).filter(name => wanted.has(name.toLowerCase()))
}

function contentItems(meta: BuildExportMeta | null | undefined): PackedCandidate[] {
  if (!meta) return []
  const source: Record<ContentDir, unknown[] | undefined> = {
    mods: meta.mods,
    resourcepacks: meta.resourcepacks,
    shaderpacks: meta.shaders,
  }
  return CONTENT_DIRS.flatMap(dir => (source[dir] ?? []).flatMap(raw => {
    if (!raw || typeof raw !== "object") return []
    const item = raw as ContentItem
    if (typeof item.slug !== "string" || !item.slug.trim()) return []
    return [{ dir, relativePath: `${dir}/${item.slug}`, filePath: "", item }]
  }))
}

async function existingContent(intentPath: string, meta: BuildExportMeta | null | undefined): Promise<PackedCandidate[] | null> {
  // Папка сборки могла исчезнуть между сканом и экспортом — тогда просто
  // собираем архив без разметки контента (всё уйдёт в overrides).
  try {
    await fs.access(intentPath)
  } catch {
    return null
  }
  const result: PackedCandidate[] = []
  for (const candidate of contentItems(meta)) {
    try {
      candidate.filePath = await resolveSafeIntentFilePath(intentPath, candidate.relativePath)
      await fs.access(candidate.filePath)
      result.push(candidate)
    } catch {
      // Файла нет или путь небезопасен — в манифест он не попадёт.
    }
  }
  return result
}

function enabled(item: ContentItem): boolean {
  return item.enabled !== false
}

function sourceOf(item: ContentItem): "modrinth" | "curseforge" | "local" {
  return item.source === "modrinth" || item.source === "curseforge" ? item.source : "local"
}

async function hashFile(filePath: string): Promise<{ sha1: string; sha512: string; size: number }> {
  const sha1 = createHash("sha1")
  const sha512 = createHash("sha512")
  let size = 0
  for await (const chunk of createReadStream(filePath)) {
    const bytes = chunk as Buffer
    size += bytes.length
    sha1.update(bytes)
    sha512.update(bytes)
  }
  return { sha1: sha1.digest("hex"), sha512: sha512.digest("hex"), size }
}

function portableIcon(meta: BuildExportMeta | null | undefined): string {
  const icon = meta?.icon?.trim() ?? ""
  // В манифест попадает только переносимая data URL: ссылки на локальные
  // маркеры (`local:…`) и session URL бесполезны на другой машине.
  return /^data:image\//i.test(icon) ? icon : ""
}

function notConsumed(base: (relativePath: string) => boolean, consumed: Set<string>) {
  return (relativePath: string) => base(relativePath) && !consumed.has(relativePath.toLowerCase())
}

type PackOptions = {
  intentPath: string
  buildDirName: string
  label: string
  format: BuildExportFormat
  /** Вкладка «Категории»: имена папок верхнего уровня. */
  selection?: string[] | null
  /** Вкладка «Выборочно»: исключённые пути из `.packignore`. */
  blocked?: string[] | null
  outputPath: string
  build?: BuildExportMeta | null
  onProgress?: (done: number, total: number) => void
}

/** Собирает архив сборки в выбранном формате и пишет его по указанному пути. */
export async function exportBuildArchive(options: PackOptions): Promise<void> {
  const { intentPath, buildDirName, label, format, outputPath, build, onProgress } = options
  const selection = options.selection ? await resolveExportSelection(intentPath, options.selection) : null
  const selected = createExportFilter({ selection, blocked: options.blocked })
  const pack = (sources: ArchiveServicePackSource[]) => archiveService.pack(sources, outputPath, {
    onProgress: ({ done, total }) => onProgress?.(done, total),
  })

  if (format === "xneon") {
    const sources: ArchiveServicePackSource[] = await collectDirectorySources(intentPath, { prefix: buildDirName, include: selected })
    // В манифест — только верхний уровень: полный список файлов раздувал бы его
    // и дублировал содержимое архива.
    const included = selection ?? (await listBuildExportEntries(intentPath)).filter(entry => selected(entry.path)).map(entry => entry.path)
    sources.push({
      kind: "data",
      entryName: "xnlauncher.json",
      data: Buffer.from(JSON.stringify({
        format: "xnlauncher-build",
        formatVersion: 1,
        name: label || buildDirName,
        description: build?.description ?? "",
        minecraftVersion: build?.version ?? "",
        modLoader: build?.modLoader ?? "vanilla",
        loaderVersion: build?.loaderVersion ?? "",
        icon: portableIcon(build),
        exportedAt: new Date().toISOString(),
        entries: included,
      }, null, 2), "utf-8"),
    })
    await pack(sources)
    return
  }

  const candidates = (await existingContent(intentPath, build))?.filter(candidate => selected(candidate.relativePath)) ?? []
  const active = candidates.filter(candidate => enabled(candidate.item))
  const consumed = new Set<string>()
  const indexFiles: ModrinthIndexFile[] = []
  const curseFiles: CurseManifestFile[] = []

  const modrinthVersions = format === "mrpack"
    ? await loadModrinthFiles(active)
    : new Map<string, { url: string; sha1: string; sha512: string; size: number; filename: string }>()
  const curseforgeFiles = format === "mrpack"
    ? await loadCurseForgeFiles(active)
    : new Map<number, { downloadUrl: string; fileName: string; fileLength?: number; sha1?: string }>()

  let processed = 0
  for (const candidate of active) {
    processed++
    onProgress?.(processed, active.length)
    const indexPath = `${candidate.dir}/${String(candidate.item.slug)}`
    const item = candidate.item

    if (format === "mrpack") {
      const modrinth = sourceOf(item) === "modrinth" && typeof item.versionId === "string"
        ? modrinthVersions.get(item.versionId)
        : undefined
      if (modrinth) {
        indexFiles.push({
          path: indexPath,
          hashes: { sha1: modrinth.sha1, sha512: modrinth.sha512 },
          downloads: [modrinth.url],
          fileSize: modrinth.size,
          env: { client: "required", server: "required" },
        })
        consumed.add(candidate.relativePath.toLowerCase())
        continue
      }
      const curseforge = sourceOf(item) === "curseforge" && typeof item.fileId === "number"
        ? curseforgeFiles.get(item.fileId)
        : undefined
      if (curseforge?.downloadUrl) {
        // У CurseForge API нет sha512 — считаем локально, файл уже лежит на диске.
        const hashes = await hashFile(candidate.filePath).catch(() => null)
        if (hashes) {
          indexFiles.push({
            path: indexPath,
            hashes: { sha1: hashes.sha1, sha512: hashes.sha512 },
            downloads: [curseforge.downloadUrl],
            fileSize: hashes.size,
            env: { client: "required", server: "required" },
          })
          consumed.add(candidate.relativePath.toLowerCase())
        }
      }
      continue
    }

    if (sourceOf(item) === "curseforge" && typeof item.modId === "number" && typeof item.fileId === "number") {
      curseFiles.push({ projectID: item.modId, fileID: item.fileId, required: true })
      consumed.add(candidate.relativePath.toLowerCase())
    }
  }

  const overrides: ArchiveServicePackSource[] = await collectDirectorySources(intentPath, {
    prefix: "overrides/",
    include: notConsumed(selected, consumed),
  })

  if (format === "mrpack") {
    const index = createModrinthIndex({ name: label || buildDirName, meta: build, files: indexFiles })
    overrides.push({ kind: "data", entryName: "modrinth.index.json", data: Buffer.from(JSON.stringify(index, null, 2), "utf-8") })
  } else {
    const manifest = createCurseForgeManifest({ name: label || buildDirName, meta: build, files: curseFiles })
    overrides.push({ kind: "data", entryName: "manifest.json", data: Buffer.from(JSON.stringify(manifest, null, 2), "utf-8") })
    const titles = candidates
      .filter(candidate => sourceOf(candidate.item) === "curseforge" && enabled(candidate.item))
      .map(candidate => ({
        title: typeof candidate.item.name === "string" && candidate.item.name.trim() ? candidate.item.name : String(candidate.item.slug),
        projectId: typeof candidate.item.modId === "number" ? candidate.item.modId : undefined,
      }))
    overrides.push({ kind: "data", entryName: "modlist.html", data: Buffer.from(renderModlistHtml(label || buildDirName, titles), "utf-8") })
  }

  await pack(overrides)
}

type RemoteModrinthFile = { url: string; sha1: string; sha512: string; size: number; filename: string }

/**
 * Ссылки и хэши файлов Modrinth по id версий. `normalizeMrVersion` в @xnlc/mods
 * уже приводит ответ API к общему виду, поэтому берём файл, чей sha1 совпадает
 * с локальным, иначе — первый с адресом загрузки.
 */
async function loadModrinthFiles(candidates: PackedCandidate[]): Promise<Map<string, RemoteModrinthFile>> {
  const ids = [...new Set(candidates.flatMap(candidate =>
    sourceOf(candidate.item) === "modrinth" && typeof candidate.item.versionId === "string" ? [candidate.item.versionId] : []))]
  const result = new Map<string, RemoteModrinthFile>()
  if (!ids.length) return result
  try {
    const mods = await loadModsModule()
    const versions = await mods.modrinthGetVersionsByIds(ids)
    for (const [id, version] of Object.entries(versions)) {
      const files = version.files ?? []
      const match = files.find(file => file.hashes?.sha1 && file.url)
      if (!match?.url) continue
      result.set(id, {
        url: match.url,
        sha1: match.hashes?.sha1 ?? "",
        sha512: match.hashes?.sha512 ?? "",
        size: match.size || 0,
        filename: match.filename || "",
      })
    }
    for (const candidate of candidates) {
      if (typeof candidate.item.versionId !== "string") continue
      const resolved = result.get(candidate.item.versionId)
      if (!resolved) continue
      const localSha1 = typeof candidate.item.id === "string" ? candidate.item.id : ""
      const version = versions[candidate.item.versionId]
      const exact = version?.files?.find(file => file.hashes?.sha1 === localSha1 && file.url)
      if (exact?.url) result.set(candidate.item.versionId, {
        url: exact.url,
        sha1: exact.hashes?.sha1 ?? resolved.sha1,
        sha512: exact.hashes?.sha512 ?? resolved.sha512,
        size: exact.size || resolved.size,
        filename: exact.filename || resolved.filename,
      })
    }
  } catch (error) {
    console.warn("[Export] Не удалось получить файлы Modrinth:", error)
  }
  return result
}

type RemoteCurseForgeFile = { downloadUrl: string; fileName: string; fileLength?: number; sha1?: string }

async function loadCurseForgeFiles(candidates: PackedCandidate[]): Promise<Map<number, RemoteCurseForgeFile>> {
  const ids = [...new Set(candidates.flatMap(candidate =>
    typeof candidate.item.fileId === "number" ? [candidate.item.fileId] : []))]
  if (!ids.length) return new Map()
  try {
    const mods = await loadModsModule()
    return new Map(Object.entries(await mods.curseforgeGetFiles(ids)).map(([id, info]) => [Number(id), info]))
  } catch (error) {
    console.warn("[Export] Не удалось получить файлы CurseForge:", error)
    return new Map()
  }
}
