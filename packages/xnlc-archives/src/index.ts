export { ArchiveError, isArchiveAbort, throwIfAborted, type ArchiveErrorCode } from "./errors.js"
export { assertSafeEntryName, isDirectoryEntry, normalizeEntryName, resolveEntryPath } from "./paths.js"
export {
  listArchiveEntries,
  withArchiveEntries,
  readArchiveEntries,
  readArchiveEntriesText,
  readArchiveEntry,
  readArchiveEntryText,
  type ArchiveReadOptions,
  type ArchiveTextOptions,
} from "./read.js"
export {
  extractArchive,
  type ArchiveExtractOptions,
  type ArchiveExtractProgress,
  type ArchiveExtractResult,
} from "./extract.js"
export {
  collectDirectorySources,
  packArchive,
  packArchiveBuffer,
  packArchiveSync,
  packDirectory,
  type ArchivePackOptions,
  type ArchivePackProgress,
  type ArchivePackSource,
  type ArchiveFileSource,
  type ArchiveDataSource,
  type ArchiveEntrySource,
  type CollectDirectoryOptions,
} from "./pack.js"
export type { ArchiveEntryInfo, ArchiveInput } from "./zip.js"
export { openArchiveReader, readZipDirectory, readEntryChunks, type ArchiveReader } from "./zip.js"
// Minecraft-анализ архивов живёт здесь же: единый механизм для лаунчера,
// воркеров и серверных проверок. @xnlc/parser оставляет только совместимые
// реэкспорты и координацию сканирования.
export * from "./minecraft/index.js"

export { detectModSide, type ModSide } from "./minecraft/mod-side-api.js"
