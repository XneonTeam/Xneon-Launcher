export type ViewMode = "my" | "detail" | "modrinth" | "curseforge" | "ftb" | "trash"
export type DetailTab = "settings" | "general" | "mods" | "resourcepacks" | "shaders" | "worlds" | "screenshots" | "servers"
export type ModSort = "relevance" | "downloads" | "follows" | "newest" | "updated" | "featured" | "rating"
export type Source = "modrinth" | "curseforge" | "ftb"
export type SearchSource = "both" | Source
export type ContentType = "mod" | "modpack" | "resourcepack" | "shader"
export type ModalTab = "description" | "gallery" | "changelog" | "versions" | "reviews"

export type MemoryPreset = "light" | "balanced" | "heavy" | "custom"

/** Как задаётся память сборки: ползунком (как в лаунчере) или вручную (Xms/Xmx). */
export type BuildMemoryMode = "slider" | "manual"

/** Java-агент сборки: JAR подключается как -javaagent:<path>[=<args>]. */
export type BuildJavaAgent = {
  id: string
  name?: string
  path: string
  args?: string
  enabled?: boolean
}

/** Jar-мод сборки: применяется к client.jar в порядке массива. */
export type BuildJarMod = {
  id: string
  name: string
  /** Путь относительно каталога сборки. */
  file: string
  enabled: boolean
}

/** Свой client.jar сборки: файл внутри каталога сборки. */
export type BuildCustomJar = {
  /** Путь относительно каталога сборки. */
  file: string
  name: string
}

export type Build = {
  id: string
  name: string
  description: string
  version: string
  modLoader: string
  loaderVersion?: string
  customVersionPath?: string
  icon: string
  coverImage?: string
  mods: BuildMod[]
  resourcepacks: BuildMod[]
  shaders: BuildMod[]
  createdAt: string
  source: "local" | Source
  projectSlug?: string
  modpackVersion?: string
  modpackVersionId?: string
  modId?: number
  fileId?: number
  /** Whether the build is linked/locked to an official modpack */
  locked?: boolean
  intentPath?: string
  installedMods?: Record<string, string>
  memoryMin?: string
  memoryMax?: string
  memoryMode?: BuildMemoryMode
  /** Своя память сборки — независимо от переключателя «своя Java». */
  memoryOverride?: boolean
  /** -XX:MaxPermSize для Java 8 и ниже. */
  permGen?: string
  javaAgents?: BuildJavaAgent[]
  /** Экспериментальная подмена LWJGL 3 (компонент org.lwjgl3). */
  lwjglVersion?: string
  /** Свой client.jar сборки (файл внутри каталога сборки). */
  customJar?: BuildCustomJar
  /** Jar-моды сборки в порядке применения (последний побеждает). */
  jarMods?: BuildJarMod[]
  memoryPreset?: MemoryPreset
  javaOverride?: boolean
  javaPath?: string
  javaArgs?: string
  windowOverride?: boolean
  windowWidth?: number
  windowHeight?: number
  fullscreenOverride?: boolean
  forceFullscreen?: boolean
  serverOverride?: boolean
  server?: string
  serverPort?: string
  preLaunchCommand?: string
  postLaunchCommand?: string
  wrapperCommand?: string
  customEnv?: string
  defaultAccountId?: string
  playtime: number
  group?: string
}

export type BuildMod = {
  id: string
  slug: string
  name: string
  description: string
  icon_url?: string
  version: string
  source?: "local" | Source
  projectId?: string
  modId?: number
  versionId?: string
  fileId?: number
  author?: string
  enabled?: boolean
}

// -- Unified Mod Types (aligned with xnlc/mods) --

import type { ModSearchResult, ModDetails, ModVersion, ModDependency } from "@xnlc/types"

export type { ModSearchResult, ModDetails, ModVersion, ModDependency }

// -- World / Save Management --

export type { WorldInfo, DatapackInfo, ScreenshotInfo } from "@xnlc/types"

/** @deprecated Use ModSearchResult instead */
export type ModrinthProject = ModSearchResult & { title?: string; description?: string; icon_url?: string; downloads?: number }

/** @deprecated Use ModDetails instead */
export type CFModalData = ModDetails

/** @deprecated Use ModSearchResult instead */
export type CFModpack = ModSearchResult
