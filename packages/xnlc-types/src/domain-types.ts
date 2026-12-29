// ============================================================
// @xnlc/types — Domain Types
// Single source of truth for database entities, auth, news, etc.
// ============================================================

import type { ModVersion } from "./mod-types.js"
import type { YggdrasilGameProfile } from "./authlib-types.js"

// ── Database Types ──────────────────────────────────────────

export type BuildExportCategory = "mods" | "resourcepacks" | "shaderpacks" | "saves" | "data" | "logs"

/** Формат экспорта сборки: наш архив, Modrinth (`.mrpack`) и CurseForge. */
export type BuildExportFormat = "xneon" | "mrpack" | "curseforge"

/**
 * Узел дерева файлов сборки для окна экспорта: путь относительно корня папки
 * (POSIX-разделители). Выбор хранится списком исключённых
 * путей (`.packignore`), поэтому дерево отдаётся целиком, а не по уровням.
 */
export type BuildExportEntry = {
  path: string
  isDirectory: boolean
}

/** Дерево файлов сборки и сохранённый список исключений из `.packignore`. */
export type BuildExportTree = {
  entries: BuildExportEntry[]
  blocked: string[]
}

/**
 * Снимок темы лаунчера для HTML-экспорта списка модов: цвета и шрифт берутся
 * из CSS-переменных окна, чтобы файл выглядел как сам лаунчер.
 */
export type ModlistTheme = {
  background: string
  card: string
  foreground: string
  muted: string
  mutedForeground: string
  border: string
  primary: string
  primaryForeground: string
  radius: string
  fontSans: string
}

/**
 * Категории содержимого, которое можно выборочно загрузить в облако.
 * Объединяет категории сборки (BuildExportCategory) и серверные категории.
 */
export type CloudUploadCategory =
  | "mods"
  | "resourcepacks"
  | "shaderpacks"
  | "saves"
  | "data"
  | "logs"
  | "world"
  | "plugins"
  | "configs"

export type DbAccount = {
  id: string
  type: "elyby" | "xnskins" | "microsoft" | "offline" | "authlib-injector"
  username: string
  isActive: boolean
  uuid?: string
  accessToken?: string
  refreshToken?: string
  clientId?: string
  skinUrl?: string
  /** Display order in the accounts list */
  sortOrder?: number

  // ── Authlib-Injector (type === "authlib-injector") ──
  /** Id authorization server в authlib_servers — аккаунт жёстко привязан к серверу */
  serverId?: string
  /** API root сервера (дубль для восстановления при недоступной таблице серверов) */
  serverUrl?: string
  serverName?: string
  /** clientToken Yggdrasil-сессии (не путать с OAuth clientId) */
  yggClientToken?: string
  /** Ожидаемая истекание access token (epoch ms), если сервер сообщил */
  expiresAt?: number
  /** JSON: выбранный и доступные профили Yggdrasil-аккаунта */
  profiles?: string
}

/** Публичный снимок: сессионные данные принадлежат только main. */
export type PublicAccount = Pick<DbAccount, "id" | "type" | "username" | "isActive" | "uuid" | "skinUrl" | "sortOrder" | "serverId" | "serverUrl" | "serverName" | "expiresAt">

/** Только отображение облачной копии, без сессий и токенов. */
export type CloudAccountPreview = Pick<PublicAccount, "type" | "username" | "uuid" | "skinUrl">

export type DbBuildMod = {
  id: string
  slug: string
  name: string
  description: string
  icon_url?: string
  version: string
  source?: "local" | "modrinth" | "curseforge"
  projectId?: string
  modId?: number
  versionId?: string
  fileId?: number
  author?: string
  enabled?: boolean
}

export type DbBuild = {
  id: string
  name: string
  description: string
  version: string
  modLoader: string
  loaderVersion?: string
  /** Импортированная клиентская версия внутри <gameDir>/versions. */
  customVersionPath?: string
  icon: string
  coverImage?: string
  mods: DbBuildMod[]
  resourcepacks?: DbBuildMod[]
  shaders?: DbBuildMod[]
  modsCount?: number
  resourcepacksCount?: number
  shadersCount?: number
  createdAt: string
  source: "local" | "modrinth" | "curseforge" | "ftb"
  projectSlug?: string
  modpackVersion?: string
  /** Id конкретной версии модпака на площадке (только у связанных модпаков). */
  modpackVersionId?: string
  modId?: number
  fileId?: number
  /** Whether the build is linked/locked to an official modpack */
  locked?: boolean
  intentPath?: string
  installedMods?: Record<string, string>
  playtime: number
  /** Per-build Java override: use build-specific java/memory/args instead of global settings */
  javaOverride?: boolean
  javaPath?: string
  javaArgs?: string
  memoryMin?: string
  memoryMax?: string
  /** Как задаётся память: ползунком (как в общих настройках) или вручную (Xms/Xmx). */
  memoryMode?: "slider" | "manual"
  /** Своя память сборки — независимо от переключателя «своя Java». */
  memoryOverride?: boolean
  /** -XX:MaxPermSize для Java 8 и ниже; пусто — не добавлять. */
  permGen?: string
  /** Java-агенты сборки: -javaagent:<path>[=<args>]. */
  javaAgents?: Array<{ id: string; name?: string; path: string; args?: string; enabled?: boolean }>
  /** Экспериментальная подмена LWJGL 3: версия компонента org.lwjgl3. */
  lwjglVersion?: string
  /** Свой client.jar сборки (файл внутри каталога сборки). */
  customJar?: { file: string; name: string }
  /** Jar-моды сборки в порядке применения (последний побеждает). */
  jarMods?: Array<{ id: string; name: string; file: string; enabled: boolean }>
  /** Per-build auto-join server: use build-specific address instead of global settings */
  serverOverride?: boolean
  server?: string
  serverPort?: string
  /** Pre-launch command executed before the game starts (supports $INST_* placeholders) */
  preLaunchCommand?: string
  /** Post-launch command executed after the game exits (supports $INST_* placeholders) */
  postLaunchCommand?: string
  /** Wrapper command prepended to the java invocation (e.g. optirun, primusrun) */
  wrapperCommand?: string
  /** Custom environment variables for the game process (newline-separated KEY=VALUE) */
  customEnv?: string
  /** Default account used when launching this build */
  defaultAccountId?: string
  /** Group/category label for organizing builds (e.g. "Моды для сервера") */
  group?: string
  /** Переопределение размера окна для этой сборки. */
  windowOverride?: boolean
  windowWidth?: number
  windowHeight?: number
  /** Свой полноэкранный режим этой сборки вместо общего. */
  fullscreenOverride?: boolean
  forceFullscreen?: boolean
}

/**
 * Сборка без тяжёлого контента: списку нужны только счётчики.
 *
 * `mods`/`resourcepacks`/`shaders`/`installedMods` у модпаков занимают десятки
 * мегабайт, поэтому `db:load-builds-light` отдаёт эту форму, а сами списки
 * приезжают отдельно через `db:load-build-content` при открытии сборки.
 */
export type DbBuildLight = Omit<DbBuild, "mods" | "resourcepacks" | "shaders" | "installedMods"> & {
  modsCount: number
  resourcepacksCount: number
  shadersCount: number
}

// ── World / Save Management ─────────────────────────────────

export type WorldInfo = {
  folder: string
  name: string
  seed: string
  gameMode: string
  hardcore: boolean
  lastPlayed: number
  playedTime: number
  mcVersion: string
  iconDataUrl: string
  sizeBytes: number
  lastModified: number
  path: string
  datapackCount: number
  hasLevelData: boolean
}

export type DatapackInfo = {
  name: string
  displayName?: string
  iconUrl?: string
  author?: string
  projectId?: string
  sizeBytes: number
  lastModified: number
  path: string
  description?: string
  packFormat?: number
  format?: "datapack" | "resourcepack" | "hybridpack" | "unknownpack"
  namespaces?: string[]
  parseError?: string
}

export type ScreenshotInfo = {
  name: string
  sizeBytes: number
  lastModified: number
  thumbDataUrl: string
  path: string
}

// ── Auth Payloads ───────────────────────────────────────────

export type AuthPayload = {
  id: string
  username: string
  uuid?: string
  skinUrl?: string
}

/** @deprecated Use AuthPayload directly */
export type ElyByPayload = AuthPayload
/** @deprecated Use AuthPayload directly */
export type XnSkinsPayload = AuthPayload
/** @deprecated Use AuthPayload directly */
export type MicrosoftPayload = AuthPayload

export type AuthSession = {
  uuid: string
  username: string
  profileId?: string
  profileName?: string
}

export type DeviceCodeStart = {
  deviceCode: string
  userCode: string
  verificationUri: string
  verificationUriComplete: string
  expiresIn: number
  interval: number
}

export type DeviceCodePoll =
  | { status: "pending"; slowDown?: boolean }
  | { status: "expired" }
  | { status: "complete"; account: AuthPayload }
  | { status: "error"; message: string; retryable?: boolean }

// ── Minecraft Types ─────────────────────────────────────────

export type MinecraftVersionInfo = {
  version: string
  stable: boolean
  type: string
}

export type VersionEntry = {
  id: string
  type: "release" | "snapshot" | "old_alpha" | "old_beta"
  url?: string
  releaseTime?: string
}

export type MinecraftNewsEntry = {
  id: string
  title: string
  tag?: string
  category?: string
  date: string
  text?: string
  readMoreLink?: string
  playPageImage?: { url?: string }
  newsPageImage?: { url?: string }
  newsType?: string[]
}

export type LauncherNewsEntry = {
  id: string
  title: string
  tag?: string
  category?: string
  date: string
  text?: string
  content?: string
  readMoreLink?: string
  imageUrl?: string
  playPageImage?: { url?: string }
  newsPageImage?: { url?: string }
  newsType?: string[]
  author?: string
}

// ── Importable Instances ────────────────────────────────────

export type ImportableLauncherInstance = {
  id: string
  name: string
  version: string
  modLoader: string
  loaderVersion?: string
  icon?: string
  path: string
  source: "gdlauncher" | "prism" | "multimc" | "polymc" | "xlauncher" | "modrinthapp" | "millida"
  modCount?: number
  resourcepackCount?: number
  shaderCount?: number
}

// ── Java Types ──────────────────────────────────────────────

export type JavaDetectResult = {
  path: string
  version: string
  label: string
  /** Full runtime version string, e.g. "17.0.8+7" */
  fullVersion?: string
  /** Java vendor, e.g. "Eclipse Adoptium", "Microsoft" */
  vendor?: string
  /** Data model: "64" or "32" */
  arch?: string
}

// ── Utility Types ───────────────────────────────────────────

export interface CleanupFn {
  (): void
}

// ── Cloud Types ─────────────────────────────────────────────

export type CloudUser = {
  id: string
  username: string
  email: string
}

export type CloudFile = {
  id: string
  name: string
  size: number
  type: string
  category?: string
  downloadUrl?: string
  icon?: string
  uploadedAt?: string
  originalName?: string
  _id?: string
}

export type CloudStorageInfo = {
  used_bytes: number
  limit_bytes: number
  used_gb: number
  limit_gb: number
  formatted_used: string
  formatted_limit: string
}

// ── Build Intent Scan Result ────────────────────────────────

export type BuildIntentScanResult = {
  mods: DbBuildMod[]
  resourcepacks: DbBuildMod[]
  shaders: DbBuildMod[]
  installedMods: Record<string, string>
}

// ── Modpack Import Result ───────────────────────────────────
/** Клиентский снимок: сервер не удерживает сессии синхронизации. */
export type BuildContentManifest = { mods: Record<string,string>; resourcepacks: Record<string,string>; shaders: Record<string,string>; installedMods: Record<string,string> }
export type BuildContentDelta = {
  mods: {upsert:DbBuildMod[];remove:string[];order?:string[]}
  resourcepacks: {upsert:DbBuildMod[];remove:string[];order?:string[]}
  shaders: {upsert:DbBuildMod[];remove:string[];order?:string[]}
  installedMods: {upsert:Record<string,string>;remove:string[]}
  manifest: BuildContentManifest
}

/** Только название этапа и несекретный id попытки; сессионные данные остаются в main. */
export type MicrosoftAuthStage = "device-code" | "waiting" | "microsoft-token" | "xbox-live" | "xsts" | "minecraft-token" | "profile" | "saving" | "complete" | "error"
export type MicrosoftAuthProgress = { requestId: string; stage: MicrosoftAuthStage }

export type ModpackImportMod = {
  id: string
  slug: string
  name: string
  description: string
  version: string
}

/** Уже установленный модпак, который мешает новой установке */
export type ModpackImportConflict = {
  /** duplicate — этот же модпак уже установлен, name — имя сборки уже занято другим модпаком */
  kind: "duplicate" | "name"
  /** Имя существующей сборки */
  existingName: string
  /** Id существующей сборки */
  existingBuildId: string
  /** Свободное имя, предлагаемое для новой сборки */
  suggestedName: string
}

export type ModpackImportResult = {
  success: boolean
  error?: string
  cancelled?: boolean
  version?: string
  modLoader?: string
  loaderVersion?: string
  /** Импортированная клиентская версия внутри <gameDir>/versions. */
  customVersionPath?: string
  modpackVersion?: string
  /** Id установленной версии модпака — нужен, чтобы «Восстановить» ставил именно её */
  modpackVersionId?: string
  mods?: ModpackImportMod[]
  resourcepacks?: ModpackImportMod[]
  shaders?: ModpackImportMod[]
  installedMods?: Record<string, string>
  /** Заполняется, когда импорт заблокирован, потому что такая сборка уже есть */
  conflict?: ModpackImportConflict
}

// ── Import Progress ─────────────────────────────────────────

export type ImportProgressFile = {
  id: string
  name: string
  fileName: string
  iconUrl?: string
  kind?: "mod" | "resourcepack" | "shader" | "file"
  status: "queued" | "downloading" | "complete" | "error" | "cancelled"
}

export type ImportProgress = {
  launcherInstanceId?: string
  messageKey?: string
  messageParams?: Record<string, string | number>
  operation?: "modpack" | "archive" | "launcher" | "update"
  phase?: "preparing" | "package" | "files" | "extracting" | "copying" | "scanning" | "complete" | "cancelling"
  source?: "modrinth" | "curseforge" | "ftb" | "local"
  title?: string
  iconUrl?: string
  files?: ImportProgressFile[]
  file?: ImportProgressFile
  fileCount?: number
  completedFiles?: number
  current: number
  total: number
  message: string
  itemName?: string
}

export type ContentDownloadProgress = {
  downloadId?: string
  fileName: string
  current: number
  total: number
  /**
   * `true` — поток по файлу закрыт (успешно или с ошибкой). Без этого признака
   * живое уведомление об установке остаётся висеть на последнем проценте.
   */
  done?: boolean
}

// ── Skins ─────────────────────────────────────────────────

export type MinecraftSkin = { id: string; state: string; url: string; variant: "CLASSIC" | "SLIM" }
export type MinecraftCape = { id: string; state: string; url: string; alias?: string }
export type McProfile = {
  id: string
  name: string
  skins: MinecraftSkin[]
  capes: MinecraftCape[]
  uploadableTextures?: string
  /** Серверная текстура сопоставлена с локальной записью; null — внешний скин. */
  equippedLibrarySkinId?: string | null
}

export type LibrarySkin = {
  id: string
  accountId: string
  name: string
  filePath: string
  variant: "classic" | "slim"
  capeId: string | null
  createdAt: string
  /**
   * Идентификатор скина в каталоге. У новых записей — с префиксом источника
   * (`laby:<image_hash>`), у сохранённых ранее из Craftdex — голый UUID.
   */
  sourceId?: string | null
}

// ── Quick Play ─────────────────────────────────────────────

export type QuickPlayEntry = {
  type: "singleplayer" | "multiplayer"
  label: string
  address: string
  lastPlayed: number
}

// ── Content Updates ─────────────────────────────────────────

/** Minimum stability channel included when checking for content updates */
export type UpdateChannel = "release" | "beta" | "alpha"

export type ContentUpdateInfo = {
  /** BuildMod.id of the installed item */
  itemId: string
  contentType: "mods" | "resourcepacks" | "shaders"
  source: "modrinth" | "curseforge"
  /** CurseForge numeric project id (needed to resolve download URLs) */
  modId?: number
  name: string
  iconUrl?: string
  currentVersion: string
  latestVersion: ModVersion
}

export type BuildContentUpdates = {
  buildId: string
  channel: UpdateChannel
  checkedAt: number
  updates: ContentUpdateInfo[]
}

// ── Game Statistics ─────────────────────────────────────────

export type GameSessionInfo = {
  id: string
  buildId: string
  buildName: string
  startedAt: number
  endedAt: number
  /** Session length in seconds */
  duration: number
}

export type ServerSessionInfo = {
  id: string
  serverId: string
  serverName: string
  startedAt: number
  endedAt: number
  /** Session length in seconds */
  duration: number
}

/** Inclusive time range (epoch ms) for statistics aggregation. */
export type StatsRange = {
  from: number
  to: number
}

export type StatsOverview = {
  totalPlaytime: number
  totalSessions: number
  averageSession: number
  lastSession: GameSessionInfo | null
  /** Range actually aggregated (epoch ms). */
  rangeFrom?: number
  rangeTo?: number
  /** Per-day playtime inside the selected range, date = YYYY-MM-DD (local) */
  dailyPlaytime: Array<{ date: string; seconds: number }>
  topBuilds: Array<{ buildId: string; name: string; icon?: string; seconds: number; sessions: number }>
  /** Per-server uptime for the launcher's own MC servers */
  serverTotalUptime: number
  serverTotalSessions?: number
  serverAverageSession?: number
  serverLastSession?: ServerSessionInfo | null
  dailyServerUptime?: Array<{ date: string; seconds: number }>
  topServers: Array<{ serverId: string; name: string; icon?: string; seconds: number; sessions: number }>
  /** Игра запущена прямо сейчас — timestamp старта (иначе null). По нему страница статистики включает локальный тик вместо поллинга. */
  gameActiveStartedAt?: number | null
  /** Сколько собственных серверов работает прямо сейчас. */
  activeServerSessions?: number
}

// ── Storage / Disk Manager ──────────────────────────────────

export type BuildStorageEntry = {
  buildId: string
  name: string
  path: string
  icon: string
  version: string
  modLoader: string
  total: number
  mods: number
  resourcepacks: number
  shaderpacks: number
  saves: number
  config: number
  logs: number
  crashReports: number
  /** .cache, .fabric, .quilt folders */
  cache: number
  other: number
}

export type ServerStorageEntry = {
  serverId: string
  name: string
  path: string
  icon: string
  gameVersion: string
  modLoader: string
  total: number
  mods: number
  config: number
  logs: number
  world: number
  /** server wrapper / plugins / dynmap etc. */
  plugins: number
  cache: number
  other: number
}

export type JavaRuntimeEntry = {
  path: string
  component: string
  size: number
  /** Human-readable Java version label, e.g. "Java 21" */
  label: string
  /** Exact version string when known, e.g. "21.0.7" */
  versionLabel: string
}

export type StorageScanResult = {
  builds: BuildStorageEntry[]
  servers: ServerStorageEntry[]
  trash: { path: string; size: number }
  javaRuntimes: { path: string; size: number; entries: JavaRuntimeEntry[] }
  gameDir: { path: string; size: number }
  scannedAt: number
}

export type StorageCleanTarget =
  | { kind: "build-logs"; buildId: string }
  | { kind: "build-crash-reports"; buildId: string }
  | { kind: "build-cache"; buildId: string }
  | { kind: "trash" }
  | { kind: "java-runtime"; path: string }

export type StorageCleanResult = {
  success: boolean
  freedBytes: number
  error?: string
}
