import type { BuildExportFormat } from "@xnlc/types"

/**
 * Чистая часть экспорта модпаков: зависимости и манифесты Mrpack/CurseForge.
 * Здесь нет файловой системы и сети — только преобразование метаданных сборки,
 * поэтому модуль удобно покрывать тестами.
 */

/** Минимум полей сборки, нужный для манифестов модпаков. */
export type PackManifestMeta = {
  description?: string
  version?: string
  modLoader?: string
  loaderVersion?: string
  modpackVersion?: string
  modpackVersionId?: string
}

export type ModrinthIndexFile = {
  path: string
  hashes: { sha1: string; sha512: string }
  downloads: string[]
  fileSize: number
  env: { client: string; server: string }
}

export type CurseManifestFile = {
  projectID: number
  fileID: number
  required: boolean
}

export type ModrinthIndex = {
  formatVersion: number
  game: "minecraft"
  name: string
  versionId: string
  summary: string
  files: ModrinthIndexFile[]
  dependencies: Record<string, string>
}

export type CurseForgeManifest = {
  manifestType: "minecraftModpack"
  manifestVersion: number
  name: string
  version: string
  author: string
  overrides: string
  minecraft: { version: string; modLoaders: Array<{ id: string; primary: boolean }> }
  files: CurseManifestFile[]
}

/**
 * Служебные каталоги и мусор, которые не предлагаются к экспорту: общие файлы
 * игры (`versions`/`libraries`/`assets` — это junction'ы на общий кэш), логи,
 * крэши, кэши загрузчиков и служебные метаданные лаунчера.
 */
const EXCLUDED_ENTRIES = new Set([
  "versions",
  "libraries",
  "assets",
  ".xnlc-modpack",
  ".packignore",
  "logs",
  "crash-reports",
  ".cache",
  ".fabric",
  ".quilt",
  ".ds_store",
  "thumbs.db",
])

export function isExcludedExportName(name: string): boolean {
  return EXCLUDED_ENTRIES.has(name.toLowerCase())
}

/**
 * Служебные каталоги, которые окно экспорта вообще не показывает — ровно тот
 * же список, что скрывает Prism Launcher (относительно корня сборки).
 */
const HIDDEN_EXPORT_PATHS = new Set(["logs", "crash-reports", ".cache", ".fabric", ".quilt"])

/** Мусор ОС скрывается по имени на любой глубине, как в Prism. */
const HIDDEN_EXPORT_FILES = new Set([".ds_store", "thumbs.db"])

/** Путь в дереве/`.packignore`: POSIX-разделители, без `./` и хвостового `/`. */
function normalizePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").replace(/\/+$/, "")
}

/** Скрыт ли путь из дерева выбора (служебные каталоги в корне и мусор ОС). */
export function isHiddenExportPath(relativePath: string): boolean {
  const parts = normalizePath(relativePath).split("/").filter(Boolean)
  if (!parts.length) return false
  if (HIDDEN_EXPORT_PATHS.has(parts[0].toLowerCase())) return true
  return HIDDEN_EXPORT_FILES.has(parts[parts.length - 1].toLowerCase())
}

/** Исключения из `.packignore`: уникальные нормализованные пути, порядок сохранён. */
export function normalizeBlockedPaths(paths: readonly string[]): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  for (const raw of paths) {
    const value = normalizePath(raw.trim())
    if (!value || seen.has(value.toLowerCase())) continue
    seen.add(value.toLowerCase())
    result.push(value)
  }
  return result
}

export type ExportFilterOptions = {
  /** Вкладка «Категории»: выбранные папки верхнего уровня. */
  selection?: readonly string[] | null
  /** Вкладка «Выборочно»: пути, отмеченные как исключённые (`.packignore`). */
  blocked?: readonly string[] | null
}

/**
 * Фильтр путей для упаковки: служебные каталоги не попадают никогда, выбор
 * категорий ограничивает верхний уровень, а исключения из дерева отсекают
 * конкретные папки и файлы на любой глубине.
 */
export function createExportFilter(options: ExportFilterOptions = {}): (relativePath: string) => boolean {
  const selection = options.selection?.length
    ? new Set(options.selection.map(name => normalizePath(name).toLowerCase()))
    : null
  const blocked = normalizeBlockedPaths(options.blocked ?? []).map(entry => entry.toLowerCase())
  return (relativePath: string) => {
    const path = normalizePath(relativePath).toLowerCase()
    if (!path) return false
    const top = path.split("/")[0]
    if (isExcludedExportName(top) || isHiddenExportPath(path)) return false
    if (selection && !selection.has(top)) return false
    for (const entry of blocked) {
      if (path === entry || path.startsWith(`${entry}/`)) return false
    }
    return true
  }
}

function topName(relativePath: string): string {
  return relativePath.split("/").find(Boolean) ?? ""
}

/**
 * Фильтр по выбору верхнего уровня — прежний вход для ZIP и overrides
 * модпаков. Полный фильтр с исключениями — `createExportFilter`.
 */
export function createSelectionFilter(selection: string[]): (relativePath: string) => boolean {
  const allowed = new Set(selection.map(name => name.toLowerCase()))
  return (relativePath: string) => {
    const top = topName(relativePath).toLowerCase()
    return allowed.has(top) && !isExcludedExportName(top)
  }
}

/** Зависимости `.mrpack` из версии Minecraft и загрузчика сборки. */
export function modrinthDependencies(meta: PackManifestMeta | null | undefined): Record<string, string> {
  const dependencies: Record<string, string> = {}
  if (meta?.version?.trim()) dependencies.minecraft = meta.version.trim()
  const loader = (meta?.modLoader ?? "").toLowerCase()
  const version = meta?.loaderVersion?.trim()
  const key = loader === "fabric" ? "fabric-loader"
    : loader === "quilt" ? "quilt-loader"
    : loader === "forge" ? "forge"
    : loader === "neoforge" ? "neoforge"
    : ""
  if (key && version) dependencies[key] = version
  return dependencies
}

/**
 * Идентификатор загрузчика в формате CurseForge. У NeoForge для 1.20.1
 * исторически двойной префикс версии — так делают и Prism, и сам CurseForge.
 */
export function curseForgeLoaderId(meta: PackManifestMeta | null | undefined): string | null {
  const loader = (meta?.modLoader ?? "").toLowerCase()
  const version = meta?.loaderVersion?.trim()
  if (!version) return null
  if (loader === "neoforge") {
    const prefix = meta?.version === "1.20.1" ? "neoforge-1.20.1" : "neoforge"
    return `${prefix}-${version}`
  }
  if (loader === "fabric" || loader === "quilt" || loader === "forge") return `${loader}-${version}`
  return null
}

/** Версия модпака: явная версия пака, иначе 1.0.0. */
export function packVersion(meta: PackManifestMeta | null | undefined): string {
  return meta?.modpackVersion?.trim() || "1.0.0"
}

/** `versionId` в mrpack: id версии модпака, затем версия, затем 1.0.0. */
export function modrinthVersionId(meta: PackManifestMeta | null | undefined): string {
  return meta?.modpackVersionId?.trim() || packVersion(meta)
}

export function createModrinthIndex(options: {
  name: string
  meta: PackManifestMeta | null | undefined
  files: ModrinthIndexFile[]
}): ModrinthIndex {
  return {
    formatVersion: 1,
    game: "minecraft",
    name: options.name,
    versionId: modrinthVersionId(options.meta),
    summary: options.meta?.description ?? "",
    files: options.files,
    dependencies: modrinthDependencies(options.meta),
  }
}

export function createCurseForgeManifest(options: {
  name: string
  meta: PackManifestMeta | null | undefined
  files: CurseManifestFile[]
}): CurseForgeManifest {
  const loaderId = curseForgeLoaderId(options.meta)
  return {
    manifestType: "minecraftModpack",
    manifestVersion: 1,
    name: options.name,
    version: packVersion(options.meta),
    author: "Xneon Launcher",
    overrides: "overrides",
    minecraft: {
      version: options.meta?.version ?? "",
      modLoaders: loaderId ? [{ id: loaderId, primary: true }] : [],
    },
    files: options.files,
  }
}

/** Форматы, которые поддерживают выбор папок и упаковку. */
export function isBuildExportFormat(value: string): value is BuildExportFormat {
  return value === "xneon" || value === "mrpack" || value === "curseforge"
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

/** Строка `modlist.html`: название мода и, если известен проект, ссылка на него. */
export type ModlistEntry = {
  title: string
  projectId?: number
}

/**
 * Простой `modlist.html`, который ожидает CurseForge рядом с manifest.json.
 * Ссылка ведёт на проект по его id — она не зависит от слага и не ломается
 * на названиях с пробелами и символами.
 */
export function renderModlistHtml(name: string, entries: ModlistEntry[]): string {
  const rows = entries.map(entry => {
    const title = escapeHtml(entry.title)
    const url = typeof entry.projectId === "number"
      ? `https://www.curseforge.com/projects/${entry.projectId}`
      : ""
    return `<li>${url ? `<a href="${escapeHtml(url)}">${title}</a>` : title}</li>`
  })
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(name)} — моды</title></head><body><h1>${escapeHtml(name)}</h1><ul>${rows.join("")}</ul></body></html>`
}
