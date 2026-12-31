import type { Theme, LocalThemeFile, LocalThemeImport, LocalThemeSnapshot, LiveopsStatus, LiveopsThemeRef } from "./theme-types.js"
import type { ShareProgress } from "./share-types.js"
import type { ServerHistoryCommand, ServerHistoryResponse } from "./server-history-types.js"

export interface ModdexReviews {
  status: "ok" | "not-found"
  reviews: { id: number; author: string; avatarUrl: string; profileUrl: string; rating: number; title: string; content: string; date: string; edited: boolean; isDeveloper: boolean; categories: { gameplay: number | null; performance: number | null; aesthetics: number | null }; minecraftVersion: string; playtimeHours: number | null; helpfulVotes: number; developerResponse: string }[]
  average: number | null
  categories: { gameplay: number | null; performance: number | null; aesthetics: number | null }
  count: number
  page: number
  lastPage: number
  writeUrl: string
}

export interface ModpackContents {
  projectId: string
  versionId: string
  name: string
  dependencies: Record<string, string>
  files: Array<{ path: string; projectId?: string; versionId?: string; sha1?: string; environment?: { client?: string; server?: string } }>
  totalFiles: number
}
// ============================================================
// @xnlc/types — IPC Contracts
// Single source of truth for all IPC channel signatures
// ============================================================

import type {
  DbAccount,
  PublicAccount,
  DbBuild,
  DbBuildLight,
  DbBuildMod,
  WorldInfo,
  DatapackInfo,
  ScreenshotInfo,
  AuthPayload,
  MicrosoftAuthProgress,
  AuthSession,
  DeviceCodeStart,
  DeviceCodePoll,
  MinecraftNewsEntry,
  LauncherNewsEntry,
  MinecraftVersionInfo,
  ImportableLauncherInstance,

  BuildExportCategory,
  BuildExportFormat,
  BuildExportEntry,
  BuildExportTree,
  ModlistTheme,
  CloudUploadCategory,

  JavaDetectResult,
  BuildIntentScanResult,
  BuildContentManifest,
  BuildContentDelta,
  ModpackImportResult,
  ImportProgress,
  ContentDownloadProgress,
  CleanupFn,
  McProfile,
  LibrarySkin,
  QuickPlayEntry,
  UpdateChannel,
  BuildContentUpdates,
  StatsOverview,
  StatsRange,
  StorageScanResult,
  StorageCleanTarget,
  StorageCleanResult,
} from "./domain-types.js"

import type {
  AuthlibInjectorServer,
  AuthlibInjectorServerSummary,
  AuthlibInjectorLoginResult,
  AuthlibInjectorErrorPayload,
  AuthlibRemoveServerResult,
  AuthlibProbeOutcome,
  AuthlibAddServerOutcome,
  AuthlibLoginOutcome,
  AuthlibLoginProgress,
  AuthlibSessionOutcome,
  YggdrasilProfileWithTextures,
} from "./authlib-types.js"

import type {
  LabyCatalogPage,
  LabyImportResult,
  LabyOrder,
  LabyPlayer,
  LabySkin,
  LabyTag,
} from "./laby.js"

import type {
  ModContentType,
  ModSort,
  ModLoaderFilter,
  ModEnvironment,
  ModSearchResponse,
  ModDetails,
  ModVersion,
  ModDependency,
  JarDependencyInspection,
  ContentFileMetadata,
  ContentDropKind,
  ContentDropClassification,
  ModSearchResult,
  FTBVersionManifest,
} from "./mod-types.js"

import type {
  MinecraftLaunchParams,
  MinecraftProgress,
  MinecraftCloseInfo,
  JavaProgress,
  LwjglVersionInfo,
} from "./launch-types.js"

import type {
  XnConnectState,
  XnConnectUsage,
  McFsEntry,
  ResolvedPlugin,
  McServerInfo,
  McServerState,
  McServerMetrics,
  McPlayerEntry,
  McServerDownloadProgress,
  ServerStatusResult,
} from "./server-types.js"

// ── IPC Invoke Channel Map ──────────────────────────────────
// Maps channel name → { args: tuple of arguments, return: return type }

type ReaderBounds = { x: number; y: number; width: number; height: number; radius: number }
export type NewsReaderRequest = { id: string } & (
  | { action: 'open'; url: string; bounds: ReaderBounds; script: string }
  | { action: 'resize'; bounds: ReaderBounds }
  | { action: 'theme'; script: string }
  | { action: 'close' }
)

export interface IpcInvokeMap {
  "news:open-reader": { args: [article: NewsReaderRequest]; return: boolean }
  "share:cancel-install": { args: [requestId: string]; return: boolean }
  "share:execute": { args: [request: import("./share-types.js").ShareRequest]; return: import("./share-types.js").ShareResult }
  "mc-server:remote": { args: [request: import("./remote-server-types.js").RemoteServerRequest]; return: import("./remote-server-types.js").RemoteServerResponse }
  "mc-server:history": { args: [id: string, command: ServerHistoryCommand]; return: ServerHistoryResponse }
  "startup:ready": { args: []; return: string | null }
  "startup:update-ready": { args: []; return: void }
  // Синхронное чтение маленького кеша в preload, до первого кадра HTML.
  "startup:launch-build": {
    args: [action?: { kind: "claim" | "finish"; id: string; error?: string }]
    return: { id: string; build: string } | null
  }
  /** Задача из Windows Jump List: «Запустить последнее». Забирается один раз. */
  "startup:play-last": { args: []; return: boolean }
  /** Задача из Windows Jump List: открыть раздел лаунчера. Забирается один раз. */
  "startup:open-tab": { args: []; return: string | null }
  // ── System ──
  "system:get-total-memory": { args: []; return: number }

  // ── Auth ──
  "auth:elyby-login": { args: []; return: AuthPayload }
  "auth:elyby-device-start": { args: []; return: DeviceCodeStart }
  "auth:elyby-device-poll": { args: [deviceCode: string]; return: DeviceCodePoll }
  "auth:xnskins-login": { args: []; return: AuthPayload }
  "auth:xnskins-device-start": { args: []; return: DeviceCodeStart }
  "auth:xnskins-device-poll": { args: [deviceCode: string]; return: DeviceCodePoll }
  "auth:microsoft-login": { args: [requestId?: string]; return: AuthPayload }
  "auth:microsoft-device-start": { args: [requestId?: string]; return: DeviceCodeStart }
  "auth:microsoft-device-poll": { args: [deviceCode: string, requestId?: string]; return: DeviceCodePoll }

  // ── Authlib-Injector (Yggdrasil) ──
  // Список сохранённых authorization servers.
  "authlib:list-servers": { args: []; return: AuthlibInjectorServerSummary[] }
  // Resolve + validate: нормализация URL, GET, header x-authlib-injector-api-location,
  // загрузка и проверка метаданных. НЕ сохраняет сервер — только валидирует.
  "authlib:probe-server": { args: [url: string]; return: AuthlibProbeOutcome }
  // Сохранение уже проверенного сервера (объект из probe-server).
  // Union с ok/error: ошибка resolve приходит обычным исходом, а не
  // отклонённым промисом (иначе UI не мог показать причину).
  "authlib:add-server": { args: [server: AuthlibInjectorServer]; return: AuthlibAddServerOutcome }
  // Удаление сервера + предупреждение о связанных аккаунтах.
  "authlib:remove-server": { args: [id: string]; return: AuthlibRemoveServerResult }
  // Асинхронное обновление метаданных сохранённого сервера (не блокирует UI).
  "authlib:refresh-server": { args: [id: string]; return: AuthlibInjectorServerSummary | null }
  // Username/password логин через Yggdrasil authenticate. profileId — повторный
  // вызов после выбора персонажа (пароль приходит снова, состояние не храним).
  "authlib:login": { args: [serverId: string, username: string, password: string, profileId?: string]; return: AuthlibLoginOutcome }
  // Валидация access token; при необходимости refresh. Обновляет аккаунт в БД.
  "authlib:ensure-session": { args: [accountId: string]; return: AuthlibSessionOutcome }
  // Инвалидация токена на сервере (logout).
  "authlib:invalidate": { args: [accountId: string]; return: boolean }
  // Текстуры (скин/плащ) профиля — из sessionserver.
  "authlib:get-profile-textures": { args: [serverId: string, uuid: string]; return: YggdrasilProfileWithTextures | null }

  // ── Fetch ──
  "fetch:minecraft-news": { args: []; return: MinecraftNewsEntry[] }
  "fetch:launcher-news": { args: [url?: string]; return: LauncherNewsEntry[] }

  // ── Database ──
  "db:load-accounts": { args: []; return: PublicAccount[] }
  "db:save-account": { args: [account: PublicAccount]; return: void }
  "db:set-active-account": { args: [id: string]; return: void }
  "db:import-legacy-accounts": { args: [accounts: DbAccount[]]; return: void }
  "db:remove-account": { args: [id: string]; return: void }
  "db:load-builds-light": { args: []; return: DbBuildLight[] }
  "db:load-build-content": { args: [buildId: string]; return: { mods: unknown[]; resourcepacks: unknown[]; shaders: unknown[]; installedMods: Record<string, string> } | null }
  "build:fetch-missing-mods": { args: [buildName: string]; return: { success: boolean; downloaded?: number; failed?: number; missing?: number; error?: string } }
  "db:save-builds": { args: [builds: DbBuild[]]; return: void }
  "db:insert-build": { args: [build: DbBuild]; return: void }
  "db:update-build-fields": { args: [buildId: string, fields: Partial<DbBuild>]; return: void }
  "db:is-fallback-storage": { args: []; return: { isFallback: boolean } }
  "db:reorder-accounts": { args: [ids: string[]]; return: void }

  // ── Build / Intent ──
  "build:watch-content": { args: [buildId: string, token: string]; return: boolean }
  "build:unwatch-content": { args: [token: string]; return: void }
  "build:scan-intent-content": { args: [buildName: string]; return: BuildIntentScanResult }
  "build:sync-intent-content": { args: [buildName: string, known?: BuildContentManifest]; return: BuildContentDelta }
  "build:get-intent-path": { args: [buildId: string]; return: string }
  /** Копирует выбранные JAR в каталог сборки: свой client.jar или jar-моды. */
  "build:pick-jar": { args: [buildId: string, kind: "client" | "mod"]; return: { success: boolean; files?: Array<{ file: string; name: string }>; error?: string } }
  "build:delete-jar-file": { args: [buildId: string, relativePath: string]; return: { success: boolean; error?: string } }
  /** Ярлык на рабочем столе для запуска сборки. */
  "build:create-shortcut": { args: [buildName: string]; return: { success: boolean; path?: string; error?: string } }
  "launcher:data-move-status": { args: []; return: { pendingRoot?: string; error?: string } }
  "launcher:restart-for-data-move": { args: []; return: { success: boolean; error?: string } }
  "build:get-instances-root": { args: []; return: string }
  "common:pick-folder": { args: [title?: string]; return: string | null }
  "common:pick-file": { args: [options?: { title?: string; kind?: "image" | "video" }]; return: string | null }
  "java:pick-agent-jar": { args: []; return: string | null }
  "theme:read-media": { args: [source: string, maxBytes?: number]; return: string | null }
  "theme:pick-media": { args: [kind: "image" | "video" | "font"]; return: { source: string; name: string } | null }
  "theme:local-list": { args: []; return: LocalThemeSnapshot }
  "theme:local-import": { args: []; return: LocalThemeImport | null }
  "theme:local-save": { args: [theme: Theme, css: string]; return: LocalThemeFile }
  "theme:local-delete": { args: [fileName: string]; return: void }
  "theme:local-export": { args: [theme: Theme, format: "xntheme"]; return: boolean }
  "theme:open-directory": { args: []; return: string }
  // ── LiveOps (событийные темы) ──
  // Контроллер живёт в main: renderer только спрашивает состояние и просит
  // выбрать тему, чтобы авто-ивент не возвращался на следующем тике.
  "liveops:status": { args: []; return: LiveopsStatus }
  "liveops:select": { args: [ref: LiveopsThemeRef]; return: LiveopsStatus }
  "build:set-instances-root": { args: [newRoot: string]; return: { success: boolean; root?: string; requiresRestart?: boolean; error?: string } }
  "content:cancel-download": { args: [downloadId: string]; return: boolean }
  "build:save-mod-to-intent": { args: [buildId: string, url: string, fileName: string]; return: string | null }
  "build:save-local-mod-to-intent": { args: [buildId: string, localFilePath: string]; return: string | null }
  "build:read-local-content-metadata": { args: [localFilePath: string]; return: ContentFileMetadata | null }
  "build:classify-drop-paths": { args: [paths: string[], kind: ContentDropKind]; return: ContentDropClassification }
  "build:save-content-to-intent": { args: [buildId: string, contentType: "mod" | "resourcepack" | "shader", url: string, fileName: string]; return: string | null }
  "build:save-local-content-to-intent": { args: [buildId: string, contentType: "mod" | "resourcepack" | "shader", localFilePath: string]; return: string | null }
  "build:delete-content-from-intent": { args: [buildId: string, contentType: "mod" | "resourcepack" | "shader", fileName: string]; return: { success: boolean; error?: string } }
  "build:set-content-enabled": { args: [buildId: string, contentType: "mod" | "resourcepack" | "shader", fileName: string, enabled: boolean]; return: { success: boolean; fileName?: string; error?: string } }
  /** Legacy ensure-directory; сохранение пути выполняется через insertBuild/updateBuildFields. */
  "build:set-intent-path": { args: [dirName: string, expectedPath: string]; return: void }
  "build:prune-loader-profiles": { args: [buildName: string, modLoader?: string, loaderVersion?: string]; return: { removed: string[]; kept: string[] } }
  "build:delete-intent": { args: [buildName: string]; return: { success: boolean; error?: string } }
  "build:import-modrinth": { args: [buildName: string, projectSlug: string, versionId?: string, targetBuildId?: string]; return: ModpackImportResult }
  "build:import-curseforge": { args: [buildName: string, modId: number, fileId: number, targetBuildId?: string]; return: ModpackImportResult }
  "build:import-ftb": { args: [buildName: string, modpackId: number, versionId: number, targetBuildId?: string]; return: ModpackImportResult }
  "build:open-and-import": { args: [format?: "modpack" | "curseforge" | "xneon", nameOverride?: string]; return: ModpackImportResult & { name?: string; description?: string; icon?: string; source?: "modrinth" | "curseforge" | "local"; intentPath?: string } }
  "build:cancel-import": { args: []; return: { success: boolean } }
  "build:copy": { args: [buildName: string, newName: string]; return: { success: boolean; intentPath?: string; error?: string } }
  "build:rename-intent": { args: [oldName: string, newName: string]; return: { success: boolean; intentPath?: string; error?: string } }
  "build:export-zip": { args: [buildName: string, buildNameLabel: string, categories?: BuildExportCategory[]]; return: { success: boolean; path?: string; error?: string } }
  "build:export-tree": { args: [buildName: string]; return: { entries: Array<{ path: string; isDirectory: boolean }>; blocked: string[] } }
  "build:export-ignore": { args: [buildName: string, blocked: string[]]; return: void }
  "build:export-pack": { args: [buildName: string, buildNameLabel: string, format: "xneon" | "mrpack" | "curseforge", categories?: BuildExportCategory[], blocked?: string[]]; return: { success: boolean; path?: string; error?: string } }
  "build:export-modlist": { args: [buildName: string, buildNameLabel: string, format: "html" | "markdown" | "json" | "csv" | "plaintext", theme?: ModlistTheme]; return: { success: boolean; path?: string; error?: string } }
  "build:move-intent-to-trash": { args: [dirName: string, metadata?: Record<string, unknown>]; return: { success: boolean; trashName?: string; error?: string } }
  "build:restore-intent-from-trash": { args: [dirName: string, trashName: string]; return: { success: boolean; error?: string } }
  "build:purge-trash": { args: []; return: { success: boolean; error?: string } }
  "build:list-trash": { args: []; return: Array<{ trashName: string; originalName: string; trashedAt: number; icon?: string; modLoader?: string }> }
  "build:delete-trash-item": { args: [trashName: string]; return: { success: boolean; error?: string } }

  // ── Content Updates ──
  "build:check-content-updates": { args: [buildId: string, channel?: UpdateChannel]; return: BuildContentUpdates }
  "build:get-content-updates-cache": { args: []; return: Record<string, BuildContentUpdates> }
  "build:get-content-updates-counts": { args: []; return: Record<string, { mods: number; resourcepacks: number; shaders: number }> }
  "build:dismiss-content-update": { args: [buildId: string, itemId: string]; return: void }

  // ── Game Statistics ──
  "stats:overview": { args: [range?: StatsRange]; return: StatsOverview }

  // ── Storage / Disk Manager ──
  "storage:scan": { args: []; return: StorageScanResult }
  "storage:clean": { args: [target: StorageCleanTarget]; return: StorageCleanResult }

  // ── Xneon Agent ──
  "agent:clipboard-files": { args: []; return: Array<{ name: string; dataUrl: string }> }
  "agent:complete": { args: [request: import("./agent-types.js").AgentTurnRequest]; return: import("./agent-types.js").AgentTurnResult }
  "agent:hardware": { args: []; return: import("./agent-types.js").AgentHardware }
  "agent:cancel": { args: [requestId: string]; return: void }
  "agent:set-archived": { args: [id: string, archived: boolean]; return: void }
  "agent:list-chats": { args: []; return: import("./agent-types.js").AgentChatSummary[] }
  "agent:get-chat": { args: [id: string]; return: import("./agent-types.js").AgentChat | null }
  "agent:save-chat": { args: [chat: import("./agent-types.js").AgentChat]; return: void }
  "agent:delete-chat": { args: [id: string]; return: void }
  "agent:build-file": { args: [request: import("./agent-types.js").AgentBuildFileRequest]; return: { entries?: string[]; content?: string; success: boolean } }
  "agent:build-destination": { args: [name: string, excludeBuildId?: string]; return: { path: string; available: boolean } }
  "agent:mcp-tools": { args: []; return: import("./agent-types.js").AgentMcpToolInfo[] }
  "agent:mcp-call": { args: [server: string, tool: string, args: Record<string, unknown>]; return: unknown }
  "agent:mcp-install": { args: [configJson: string]; return: import("./agent-types.js").AgentMcpServerSummary[] }
  "agent:web-search": { args: [query: string, limit?: number]; return: import("./agent-types.js").AgentWebSearchResponse }
  "agent:web-fetch": { args: [url: string]; return: import("./agent-types.js").AgentWebFetchResponse }
  // ── AI ──
  "ai:mcp-list": { args: []; return: import("./agent-types.js").AgentMcpServerState[] }
  "ai:mcp-save": { args: [value: import("./agent-types.js").AgentMcpServerConfig[]]; return: import("./agent-types.js").AgentMcpServerState[] }
  "ai:mcp-connect": { args: [name: string]; return: import("./agent-types.js").AgentMcpServerState }
  "ai:mcp-disconnect": { args: [name: string]; return: import("./agent-types.js").AgentMcpServerState }
  "ai:get-config": { args: []; return: import("./agent-types.js").AiConfigStatus }
  "ai:save-config": { args: [config: import("./agent-types.js").AiConfigUpdate]; return: void }
  "ai:list-models": { args: [override?: import("./agent-types.js").AiModelDiscovery]; return: { success: boolean; models?: string[]; contextWindows?: Record<string, number>; error?: string } }
  "ai:analyze-crash": { args: [logContent: string, model?: string]; return: { success: boolean; analysis?: string; error?: string } }
  "ai:analyze-crash-stream": { args: [requestId: string, logContent: string]; return: { success: boolean; analysis?: string; error?: string } }

  // ── Launcher Import ──
  "launcher:discover-importable-instances": { args: []; return: ImportableLauncherInstance[] }
  "launcher:discover-from-path": { args: [source: string, customPath: string]; return: ImportableLauncherInstance[] }
  "launcher:import-gdlauncher-instances": { args: [ids: string[]]; return: { success: boolean; imported: number; error?: string } }
  "launcher:import-instances": { args: [ids: string[]]; return: { success: boolean; imported: number; error?: string } }

  // ── Mods (Modrinth) ──
  "mods:modrinth-search": { args: [query: string, contentType?: ModContentType, gameVersion?: string, modLoader?: ModLoaderFilter, sortBy?: ModSort, page?: number, categories?: string[], environment?: ModEnvironment]; return: ModSearchResponse }
  "mods:modrinth-details": { args: [slug: string]; return: ModDetails | null }
  "mods:moddex-reviews": { args: [project: string, page: number, sort?: "newest" | "oldest" | "rating" | "helpful", source?: "modrinth" | "curseforge", type?: "mod" | "modpack"]; return: ModdexReviews }
  "mods:modrinth-versions": { args: [slug: string, sha1?: string]; return: ModVersion[] }
  "mods:modrinth-pack-contents": { args: [slug: string, versionId: string]; return: ModpackContents }

  // ── Mods (CurseForge) ──
  "mods:curseforge-search": { args: [query: string, contentType?: ModContentType, gameVersion?: string, modLoader?: string, sortBy?: ModSort, page?: number, categories?: string[], environment?: ModEnvironment]; return: ModSearchResponse }
  "mods:curseforge-details": { args: [modId: number]; return: ModDetails | null }
  "mods:curseforge-download-url": { args: [fileId: number, modId: number]; return: string | null }
  "mods:curseforge-changelog": { args: [modId: number, fileId: number]; return: string }
  "mods:resolve-dependencies": { args: [version: ModVersion, source: "modrinth" | "curseforge"]; return: ModDependency[] }
  "mods:inspect-jar-dependencies": { args: [url: string, source: "modrinth" | "curseforge"]; return: JarDependencyInspection }
  // ── Mods (FTB / Feed The Beast) ──
  "mods:ftb-search": { args: [query: string, page?: number, options?: { sortBy?: ModSort; categories?: string[]; gameVersion?: string; loader?: string }]; return: ModSearchResponse }
  "mods:ftb-catalog-facets": { args: []; return: { categories: string[]; gameVersions: string[]; loaders: string[] } }
  "mods:ftb-details": { args: [id: number]; return: ModDetails | null }
  "mods:ftb-changelog": { args: [id: number, versionId: number]; return: string }

  // ── Mods (Categories & Tags) ──
  "mods:modrinth-categories": { args: []; return: any[] }
  "mods:curseforge-categories": { args: []; return: (import("./mod-types.js").ModCategory)[] }

  // ── Minecraft ──
  "minecraft:get-versions": { args: []; return: MinecraftVersionInfo[] }
  "minecraft:get-latest-release": { args: []; return: string | null }
  "minecraft:get-fabric-versions": { args: [mcVersion: string]; return: { version: string; stable: boolean }[] }
  "minecraft:get-fabric-supported": { args: []; return: string[] }
  "minecraft:get-liteloader-versions": { args: [mcVersion: string]; return: { version: string; stable: boolean }[] }
  "minecraft:get-liteloader-recommended": { args: [mcVersion: string]; return: string | null }
  "minecraft:get-liteloader-supported": { args: []; return: string[] }
  "minecraft:get-quilt-versions": { args: [mcVersion: string]; return: { version: string; stable: boolean }[] }
  "minecraft:get-quilt-supported": { args: []; return: string[] }
  "minecraft:get-optifine-versions": { args: [mcVersion: string]; return: { filename: string; isPreview: boolean }[] }
  "minecraft:get-optifine-recommended": { args: [mcVersion: string]; return: string | null }
  "minecraft:get-optifine-supported": { args: []; return: string[] }
  "minecraft:get-neoforge-versions": { args: [mcVersion: string]; return: { version: string; stable: boolean }[] }
  "minecraft:get-neoforge-recommended": { args: [mcVersion: string]; return: string | null }
  "minecraft:get-neoforge-supported": { args: []; return: string[] }
  "minecraft:get-forge-versions": { args: [mcVersion: string]; return: { version: string; stable: boolean }[] }
  "minecraft:get-forge-recommended": { args: [mcVersion: string]; return: string | null }
  "minecraft:get-forge-supported": { args: []; return: string[] }
  "minecraft:get-custom-versions": { args: []; return: string[] }
  // Экспериментально: версии компонента org.lwjgl3 для подмены в сборке.
  "minecraft:get-lwjgl-versions": { args: [mcVersion?: string]; return: LwjglVersionInfo[] }
  "minecraft:get-paper-versions": { args: [mcVersion: string]; return: { value: string; label: string; stable?: boolean; recommended?: boolean }[] }
  "minecraft:get-paper-supported": { args: []; return: string[] }
  "minecraft:get-purpur-versions": { args: [mcVersion: string]; return: { value: string; label: string; stable?: boolean; recommended?: boolean }[] }
  "minecraft:get-purpur-supported": { args: []; return: string[] }
  "minecraft:get-folia-versions": { args: [mcVersion: string]; return: { value: string; label: string; stable?: boolean; recommended?: boolean }[] }
  "minecraft:get-folia-supported": { args: []; return: string[] }
  "minecraft:get-velocity-versions": { args: [velocityVersion: string]; return: { value: string; label: string; stable?: boolean; recommended?: boolean }[] }
  "minecraft:get-velocity-supported": { args: []; return: string[] }
  "minecraft:get-waterfall-versions": { args: [mcVersion: string]; return: { value: string; label: string; stable?: boolean; recommended?: boolean }[] }
  "minecraft:get-waterfall-supported": { args: []; return: string[] }
  "minecraft:get-sponge-versions": { args: [spongeType: string, mcVersion: string]; return: { value: string; label: string; stable?: boolean; recommended?: boolean }[] }
  "minecraft:get-sponge-supported": { args: [spongeType?: string]; return: string[] }
  "minecraft:set-offline-auth": { args: [username: string]; return: AuthSession | null }
  "minecraft:get-game-dir": { args: []; return: string }
  "minecraft:get-auth": { args: []; return: AuthSession | null }
  "minecraft:launch": { args: [params: MinecraftLaunchParams]; return: { success: boolean; error?: string } }
  "minecraft:stop": { args: []; return: void }
  "minecraft:is-running": { args: []; return: boolean }

  // ── Settings ──
  "settings:get": { args: [key: string]; return: string | undefined }
  "settings:get-many": { args: [keys: string[]]; return: Record<string, string | undefined> }
  "settings:set": { args: [key: string, value: string]; return: void }
  "layouts:import": { args: []; return: string | null }
  "layouts:export": { args: [layout: string]; return: boolean }

  // ── Content ──

  // ── Worlds ──
  "worlds:list": { args: [buildName: string]; return: WorldInfo[] }
  "worlds:rename": { args: [buildName: string, folder: string, newName: string]; return: { success: boolean; error?: string } }
  "worlds:delete": { args: [buildName: string, folder: string]; return: { success: boolean; error?: string } }
  "worlds:set-icon": { args: [buildName: string, folder: string, dataUrl: string]; return: { success: boolean; error?: string } }
  "worlds:list-datapacks": { args: [buildName: string, folder: string]; return: DatapackInfo[] }
  "worlds:install-datapack-remote": { args: [buildName: string, folder: string, url: string, fileName: string]; return: { success: boolean; path?: string; error?: string } }
  "worlds:install-datapack-local": { args: [buildName: string, folder: string, localFilePath: string]; return: { success: boolean; path?: string; error?: string } }
  "worlds:delete-datapack": { args: [buildName: string, folder: string, fileName: string]; return: { success: boolean; error?: string } }
  "worlds:import-zip": { args: [buildName: string, localFilePath: string, newName?: string]; return: { success: boolean; folder?: string; error?: string } }
  "worlds:import-remote": { args: [buildName: string, url: string, preferredName?: string]; return: { success: boolean; folder?: string; error?: string } }
  "worlds:copy": { args: [buildName: string, folder: string, newName: string]; return: { success: boolean; folder?: string; error?: string } }
  "worlds:reset-icon": { args: [buildName: string, folder: string]; return: { success: boolean; error?: string } }

  // ── Screenshots ──
  "screenshots:list": { args: [buildName: string]; return: ScreenshotInfo[] }
  "screenshots:get": { args: [buildName: string, fileName: string]; return: string | null }
  "screenshots:delete": { args: [buildName: string, fileName: string]; return: { success: boolean; error?: string } }
  "screenshots:rename": { args: [buildName: string, fileName: string, newName: string]; return: { success: boolean; error?: string } }

  // ── Shell ──
  "shell:open-external": { args: [url: string]; return: void }
  "shell:open-launcher-folder": { args: [parts?: string[]]; return: { name: string; directory: boolean }[] | void }
  "shell:open-path": { args: [dirPath: string]; return: void }

  // ── Servers ──
  "servers:list": { args: [buildName: string]; return: Array<{ name: string; ip: string; resourcePack?: "prompt" | "enabled" | "disabled" }> }
  "servers:write-dat": { args: [buildName: string, servers: Array<{ name: string; ip: string; resourcePack?: "prompt" | "enabled" | "disabled" }>]; return: { success: boolean; error?: string } }
  "servers:ping": { args: [address: string]; return: ServerStatusResult }

  // ── Quick Play ──
  "quickplay:list": { args: [buildName?: string, gameDir?: string]; return: QuickPlayEntry[] }
  "quickplay:clear": { args: [buildName?: string, gameDir?: string]; return: void }
  "quickplay:remove": { args: [buildName: string | undefined, gameDir: string | undefined, entry: QuickPlayEntry]; return: void }

  // ── Updater ──
  "update:check": { args: []; return: { available: boolean; version?: string; error?: string } }
  "update:download": { args: []; return: { success: boolean; error?: string } }
  "update:install": { args: []; return: void }
  "update:defer": { args: []; return: { success: boolean; error?: string } }
  "update:get-state": { args: []; return: { status: "idle" | "downloaded" | "downloading" | "preparing"; version?: string; deferred: boolean } }
  "update:cancel-install": { args: []; return: boolean }
  "update:get-channel": { args: []; return: "stable" | "beta" }
  "update:set-channel": { args: [channel: "stable" | "beta"]; return: { state: "current" | "selected" | "error"; version?: string; error?: string } }

  // ── Misc (без доменного префикса — историческое имя канала) ──
  "read-local-file": { args: [filePath: string]; return: string | null }

  // ── Logs ──

  // ── Skins ──
  // `skins:*` — «Избранное», локальные скины и активный скин аккаунта;
  // `laby:*` — каталог Laby. Оба набора обслуживает `@xnlc/skins`.
  "skins:get-profile": { args: [accountId?: string]; return: McProfile | null }
  "skins:delete-skin": { args: [accountId?: string]; return: boolean }
  "skins:set-cape": { args: [params: { capeId: string | null; accountId?: string }]; return: boolean }
  "skins:list-library": { args: [accountId: string]; return: LibrarySkin[] }
  "skins:save-to-library": { args: [params: { filePath: string; name: string; variant: "classic" | "slim" | "auto"; accountId: string; capeId?: string | null }]; return: LibrarySkin | null }
  "skins:delete-from-library": { args: [id: string]; return: boolean }
  "skins:update-variant": { args: [params: { id: string; variant: "classic" | "slim"; capeId?: string | null; name?: string }]; return: boolean }
  "skins:apply-library-skin": { args: [params: { skinId: string; accountId: string }]; return: boolean }

  // ── Laby (открытый каталог скинов, https://laby.net) ──
  // Метаданные тянет main: API v3 не отдаёт CORS-заголовки. Текстуры и
  // рендеры, наоборот, доступны рендереру напрямую с CDN.
  "laby:catalog": { args: [params: { page: number; size?: number; order?: LabyOrder; tags?: string[] | null; query?: string | null }]; return: LabyCatalogPage }
  "laby:tags": { args: [locale?: string]; return: LabyTag[] }
  "laby:similar": { args: [params: { hash: string; tags: string[]; slim: boolean }]; return: LabySkin[] }
  // Поиск игрока: по точному нику (`uniqueId` → `textures`). Частичный поиск
  // Laby закрыл проверкой 428, поэтому подсказок при вводе нет.
  "laby:player": { args: [username: string]; return: LabyPlayer | null }
  "laby:save-to-library": { args: [params: { hash: string; accountId: string; name?: string; slim?: boolean }]; return: LabyImportResult }
  "laby:apply": { args: [params: { hash: string; accountId: string; name?: string; slim?: boolean }]; return: LabyImportResult }

  // ── Avatar & Player Textures (Встроенный прокси) ──
  "settings:reset": { args: []; return: boolean }
  "avatar:get-textures": { args: [username: string, options?: { uuid?: string; type?: string; randomuuid?: string }]; return: { SKIN?: { url: string }; CAPE?: { url: string } } | null }
  "avatar:get-head": { args: [options: { username: string; size?: number; uuid?: string; type?: string; randomuuid?: string }]; return: { success: boolean; dataUrl?: string; error?: string } }
  "avatar:get-skin": { args: [username: string, options?: { uuid?: string; type?: string; randomuuid?: string }]; return: { success: boolean; dataUrl?: string; error?: string } }
  "avatar:get-cape": { args: [username: string, options?: { uuid?: string; type?: string; randomuuid?: string }]; return: { success: boolean; dataUrl?: string; error?: string } }
  "avatar:invalidate-cache": { args: [params?: { username?: string; uuid?: string; type?: string }]; return: { success: boolean } }

  // ── Java ──
  "java:detect": { args: [force?: boolean]; return: JavaDetectResult[] }
  "android:java-list": { args: []; return: { name: string; version: string; major: number; managed: boolean; size: number }[] }
  "android:discord-status": { args: []; return: { configured: boolean; connected: boolean } }
  "android:discord-configure": { args: [token: string]; return: void }
  "android:java-import": { args: []; return: string | null }
  "android:java-delete": { args: [name: string]; return: boolean }
  "java:pick-file": { args: []; return: string | null }

  // ── Cloud (third-party providers) ──
  "cloud:list-providers": { args: []; return: Array<{ id: string; name: string }> }
  "cloud:connect": { args: [providerId: string, authData?: Record<string, string>]; return: { success: boolean; provider?: string; error?: string } }
  "cloud:is-connected": { args: [providerId: string]; return: boolean }
  "cloud:disconnect": { args: [providerId: string]; return: { success: boolean; error?: string } }
  "cloud:list-files": { args: [providerId: string, folderPath?: string]; return: { success: boolean; files?: Array<{ id: string; name: string; size: number; modifiedAt?: string; path: string; isDir: boolean; category?: string; themePreview?: Theme; accountPreview?: import("./domain-types.js").CloudAccountPreview }>; error?: string } }
  "cloud:download-file": { args: [providerId: string, remotePath: string, localPath: string]; return: { success: boolean; localPath?: string; error?: string } }
  "cloud:delete-file": { args: [providerId: string, remotePath: string]; return: { success: boolean; error?: string } }
  "cloud:get-quota": { args: [providerId: string]; return: { used: number; total: number } | null }
  "cloud:upload-theme": { args: [providerId: string, themeId: string, uploadId?: string]; return: { success: boolean; id?: string; name?: string; error?: string } }
  "cloud:import-theme": { args: [providerId: string, remotePath: string]; return: { success: boolean; id?: string; name?: string; error?: string } }
  "cloud:upload-build": { args: [providerId: string, buildName: string, uploadId?: string, categories?: CloudUploadCategory[]]; return: { success: boolean; id?: string; name?: string; error?: string } }
  "cloud:upload-server": { args: [providerId: string, serverId: string, serverName: string, uploadId?: string, categories?: CloudUploadCategory[]]; return: { success: boolean; id?: string; name?: string; error?: string } }
  "cloud:upload-account": { args: [providerId: string, account: { id: string; type: string; username: string; uuid?: string }]; return: { success: boolean; id?: string; name?: string; error?: string } }
  "cloud:download-and-import": { args: [providerId: string, remotePath: string, fileType: string, selectedCategories?: string[]]; return: { success: boolean; error?: string; account?: { id: string; type: string; username: string; uuid?: string } } }

  // ── XN-Connect Relay ──
  "xn-connect:authorize": { args: []; return: boolean }
  "xn-connect:start": { args: [serverId: string]; return: XnConnectState }
  "xn-connect:stop": { args: [serverId: string]; return: void }
  "xn-connect:status": { args: [serverId: string]; return: XnConnectState }
  "xn-connect:nodes": { args: [nodeId?: string]; return: { id: string; name: string; location: string; flag: string; pingMs: number | null }[] | null }
  "xn-connect:usage": { args: []; return: XnConnectUsage | null }

  // ── MC Server (управление) ──
  "mc-server:list": { args: []; return: McServerInfo[] }
  "mc-server:get": { args: [id: string]; return: McServerInfo | null }
  "mc-server:host-settings": { args: [id: string, command: import("./remote-server-types.js").ServerHostSettingsCommand]; return: import("./remote-server-types.js").ServerHostSettings }
  "mc-server:create": { args: [data: { relayNodeId?: string; sourceBuildId?: string; includeClientMods?: boolean; name: string; description?: string; gameVersion: string; modloader?: string; modloaderVersion?: string; port?: number; javaPath?: string; relayEnabled?: boolean; xmx?: number; xms?: number; onlineMode?: boolean; maxPlayers?: number; customJarPath?: string; icon?: string; extraJavaArgs?: string }]; return: McServerInfo }
  "mc-server:analyze-jar": { args: [jarPath: string]; return: { minecraftVersion: string | null; loaderId: string | null; loaderLabel: string | null; modId: string | null; mainClass: string | null; error?: string } }
  "mc-server:update": { args: [id: string, update: Record<string, unknown>]; return: void }
  "mc-server:delete": { args: [id: string]; return: void }
  "mc-server:restore": { args: [id: string]; return: void }
  "mc-server:list-trash": { args: []; return: McServerInfo[] }
  "mc-server:purge-trash": { args: [deleteTunnel?: boolean]; return: void }
  "mc-server:permanent-delete": { args: [id: string, deleteTunnel?: boolean]; return: void }
  "mc-server:export-zip": { args: [id: string, serverName: string, categories?: string[]]; return: { success: boolean; path?: string; error?: string } }
  "mc-server:duplicate": { args: [id: string]; return: McServerInfo | null }
  "mc-server:start": { args: [id: string]; return: void }
  "mc-server:stop": { args: [id: string]; return: void }
  "mc-server:kill": { args: [id: string]; return: void }
  "mc-server:command-paths": { args: [id: string]; return: string[] }
  "mc-server:send-command": { args: [id: string, command: string]; return: void }
  "mc-server:status": { args: [id: string]; return: McServerState }
  "mc-server:metrics-subscribe": { args: [id: string]; return: void }
  "mc-server:metrics-unsubscribe": { args: [id: string]; return: void }
  "mc-server:logs": { args: [id: string]; return: string[] }
  "mc-server:install-state": { args: [id: string]; return: { installing: boolean; progress: { phase: string; percent?: number; bytesTotal?: number; bytesDownloaded?: number; message: string } | null } }
  "mc-server:open-folder": { args: [id: string]; return: void }
  "mc-server:read-properties": { args: [id: string]; return: Record<string, string> | null }
  "mc-server:write-properties": { args: [id: string, properties: Record<string, string>]; return: void }
  "mc-server:get-whitelist": { args: [id: string]; return: McPlayerEntry[] }
  "mc-server:add-whitelist": { args: [id: string, username: string]; return: void }
  "mc-server:remove-whitelist": { args: [id: string, uuid: string]; return: void }
  "mc-server:get-ops": { args: [id: string]; return: McPlayerEntry[] }
  "mc-server:add-op": { args: [id: string, username: string]; return: void }
  "mc-server:remove-op": { args: [id: string, uuid: string]; return: void }
  "mc-server:get-banned": { args: [id: string]; return: McPlayerEntry[] }
  "mc-server:ban-player": { args: [id: string, username: string]; return: void }
  "mc-server:unban-player": { args: [id: string, uuid: string]; return: void }
  "mc-server:get-banned-ips": { args: [id: string]; return: McPlayerEntry[] }
  "mc-server:ban-ip": { args: [id: string, ip: string]; return: void }
  "mc-server:unban-ip": { args: [id: string, ip: string]; return: void }
  "mc-server:get-addresses": { args: [id: string]; return: { local: string; public: string | null; custom: string } | null }
  "mc-server:check-eula": { args: [id: string]; return: boolean }
  "mc-server:accept-eula": { args: [id: string]; return: void }

  // ── Server Files ──
  "mc-server:fs-list": { args: [id: string, relativePath: string]; return: McFsEntry[] }
  "mc-server:fs-read": { args: [id: string, relativePath: string]; return: string | null }
  "mc-server:fs-write": { args: [id: string, relativePath: string, content: string]; return: void }
  "mc-server:fs-upload": { args: [id: string, relativePath: string, name: string, base64: string]; return: void }
  "mc-server:fs-delete": { args: [id: string, relativePath: string]; return: void }
  "mc-server:fs-rename": { args: [id: string, oldPath: string, newPath: string]; return: void }
  "mc-server:fs-mkdir": { args: [id: string, relativePath: string]; return: void }
  "mc-server:datapacks-list": { args: [id: string]; return: { directory: string; entries: McFsEntry[] } }
  "mc-server:datapacks-install": { args: [id: string, name: string, source: { url?: string; base64?: string; requestId?: string }]; return: { success: boolean; error?: string } }
  "mc-server:datapacks-cancel": { args: [id: string, requestId: string]; return: void }
  "mc-server:datapacks-delete": { args: [id: string, name: string]; return: { success: boolean; error?: string } }
  "mc-server:fs-download": { args: [id: string, relativePath: string, url: string, fileName: string]; return: { success: boolean; filePath?: string; error?: string } }
  "mc-server:resolve-installed": { args: [id: string, relativePath: string]; return: ResolvedPlugin[] }
  "mc-server:install-pack": {
    args: [params: { source: "modrinth" | "curseforge"; projectSlug?: string; versionId?: string; modId?: number; fileId?: number; name?: string; icon?: string; port?: number; xmx?: number; xms?: number; extraJavaArgs?: string; javaPath?: string; relayEnabled?: boolean; onlineMode?: boolean; maxPlayers?: number }]
    return: McServerInfo
  }
}

// ── IPC Event Channel Map ───────────────────────────────────
// Maps channel name → payload type (for subscribe/on listeners)

export interface IpcEventMap {
  "auth:microsoft-progress": MicrosoftAuthProgress
  "startup:launch-pending": null
  "share:progress": ShareProgress
  "share:installed": { buildId: string }
  "theme:local-changed": LocalThemeSnapshot
  "minecraft:java-progress": JavaProgress
  "minecraft:debug": string
  "minecraft:data": string
  "minecraft:download-progress": MinecraftProgress
  "minecraft:close": MinecraftCloseInfo
  "import:progress": ImportProgress
  "build:export-progress": { current: number; total: number }
  "build:content-changed": { buildId: string; token: string }
  "content:download-progress": ContentDownloadProgress
  "cloud:upload-progress": { id: string; percent: number; stage: "zip" | "upload" }
  "mc-server:download-progress": McServerDownloadProgress
  "mc-server:log": { id: string; line: string }
  "mc-server:state-change": { id: string; state: McServerState }
  "mc-server:metrics": { id: string; metrics: McServerMetrics }
  "mc-server:remote-snapshot": { id: string; logs: string[] }
  "mc-server:remote-connection": { id: string; online: boolean; info: McServerInfo }
  "xn-connect:usage-updated": XnConnectUsage
  "xn-connect:state": { serverId: string; state: XnConnectState }
  "xn-connect:log": { serverId: string; line: string }
  "xn-connect:auth-state": { state: XnConnectState }
  "ai:stream-chunk": { requestId: string; content: string }
  "agent:delta": { requestId: string; text: string }
  "ai:stream-done": { requestId: string; fullText: string }
  "ai:stream-error": { requestId: string; error: string }
  "update:status": { status: string; version?: string; releaseDate?: string; releaseNotes?: string; error?: string }
  "update:progress": { percent: number; transferred: number; total: number }
  "stats:updated": {}
  // Только сигнал обновления: переменные и заголовки MCP не рассылаются событием.
  "ai:mcp-updated": {}
  // Фаза логина authlib-injector: «проверка сервера» → «вход» → «профили».
  "authlib:login-progress": AuthlibLoginProgress
  // Настройка записана в БД (из «Настроек» или агентом) — рендерер применяет
  // её мгновенно: язык через i18n, тема через applyTheme.
  "settings:updated": { key: string; value: string }
}

// ── Explicit ElectrobunAPI ────────────────────────────────────
// The IpcInvokeMap above serves as the canonical channel registry.
// The ElectrobunAPIExplicit below is derived from it and used by preload.ts and electrobun.d.ts.

export interface ElectrobunAPIExplicit {
  openNewsReader: (article: NewsReaderRequest) => Promise<boolean>
  shareExecute: (request: import("./share-types.js").ShareRequest) => Promise<import("./share-types.js").ShareResult>
  mcServerRemote: (request: import("./remote-server-types.js").RemoteServerRequest) => Promise<import("./remote-server-types.js").RemoteServerResponse>
  mcServerHistory: (id: string, command: ServerHistoryCommand) => Promise<ServerHistoryResponse>
  onMcServerRemoteSnapshot: (callback: (event: { id: string; logs: string[] }) => void) => CleanupFn
  onMcServerRemoteConnection: (callback: (event: { id: string; online: boolean; info: McServerInfo }) => void) => CleanupFn
  cancelShareInstall: (requestId: string) => Promise<boolean>
  onShareProgress: (callback: (progress: ShareProgress) => void) => CleanupFn
  onShareInstalled: (callback: (event: { buildId: string }) => void) => CleanupFn
  listLocalThemes: () => Promise<LocalThemeSnapshot>
  importLocalTheme: () => Promise<LocalThemeImport | null>
  saveLocalTheme: (theme: Theme, css: string) => Promise<LocalThemeFile>
  deleteLocalTheme: (fileName: string) => Promise<void>
  exportLocalTheme: (theme: Theme, format: "xntheme") => Promise<boolean>
  openThemesDirectory: () => Promise<string>
  onLocalThemesChanged: (callback: (snapshot: LocalThemeSnapshot) => void) => CleanupFn
  /** Состояние LiveOps: production origin по умолчанию, пустой XNLC_LIVEOPS_URL отключает сеть. */
  liveopsStatus: () => Promise<LiveopsStatus>
  /** Ручной выбор темы: контроллер запоминает его и не возвращает авто-ивент. */
  liveopsSelect: (ref: LiveopsThemeRef) => Promise<LiveopsStatus>
  startupThemeSnapshot: string | null
  startupReady: () => Promise<IpcInvokeMap["startup:ready"]["return"]>
  startupUpdateReady: () => Promise<void>
  startupLaunchBuild: (...args: IpcInvokeMap["startup:launch-build"]["args"]) => Promise<IpcInvokeMap["startup:launch-build"]["return"]>
  startupPlayLast: () => Promise<IpcInvokeMap["startup:play-last"]["return"]>
  startupOpenTab: () => Promise<IpcInvokeMap["startup:open-tab"]["return"]>
  onStartupLaunchPending: (callback: () => void) => () => void
  minimize: () => void
  maximize: () => void
  close: () => void
  restore: () => void
  loginElyBy: () => Promise<AuthPayload>
  loginXnSkins: () => Promise<AuthPayload>
  loginMicrosoft: (requestId?: string) => Promise<AuthPayload>
  startXnSkinsDeviceCode: () => Promise<DeviceCodeStart>
  pollXnSkinsDeviceCode: (deviceCode: string) => Promise<DeviceCodePoll>
  startElyByDeviceCode: () => Promise<DeviceCodeStart>
  pollElyByDeviceCode: (deviceCode: string) => Promise<DeviceCodePoll>
  startMicrosoftDeviceCode: (requestId?: string) => Promise<DeviceCodeStart>
  pollMicrosoftDeviceCode: (deviceCode: string, requestId?: string) => Promise<DeviceCodePoll>
  onMicrosoftAuthProgress: (callback: (progress: MicrosoftAuthProgress) => void) => CleanupFn
  // ── Authlib-Injector (Yggdrasil) ──
  authlibListServers: () => Promise<AuthlibInjectorServerSummary[]>
  authlibProbeServer: (url: string) => Promise<AuthlibProbeOutcome>
  authlibAddServer: (server: AuthlibInjectorServer) => Promise<AuthlibAddServerOutcome>
  authlibRemoveServer: (id: string) => Promise<AuthlibRemoveServerResult>
  authlibRefreshServer: (id: string) => Promise<AuthlibInjectorServerSummary | null>
  authlibLogin: (serverId: string, username: string, password: string, profileId?: string) => Promise<AuthlibLoginOutcome>
  /** Прогресс логина по фазам — чтобы окно не выглядело зависшим. */
  onAuthlibLoginProgress: (callback: (progress: AuthlibLoginProgress) => void) => CleanupFn
  authlibEnsureSession: (accountId: string) => Promise<AuthlibSessionOutcome>
  authlibInvalidate: (accountId: string) => Promise<boolean>
  authlibGetProfileTextures: (serverId: string, uuid: string) => Promise<YggdrasilProfileWithTextures | null>
  fetchMinecraftNews: () => Promise<MinecraftNewsEntry[]>
  fetchLauncherNews: (url?: string) => Promise<LauncherNewsEntry[]>
  loadAccounts: () => Promise<PublicAccount[]>
  saveAccount: (account: PublicAccount) => Promise<void>
  setActiveAccount: (id: string) => Promise<void>
  importLegacyAccounts: (accounts: DbAccount[]) => Promise<void>
  removeAccount: (id: string) => Promise<void>
  loadBuildsLight: () => Promise<DbBuildLight[]>
  loadBuildContent: (buildId: string) => Promise<{ mods: unknown[]; resourcepacks: unknown[]; shaders: unknown[]; installedMods: Record<string, string> } | null>
  fetchMissingBuildMods: (buildName: string) => Promise<{ success: boolean; downloaded?: number; failed?: number; missing?: number; error?: string }>
  saveBuilds: (builds: DbBuild[]) => Promise<void>
  insertBuild: (build: DbBuild) => Promise<void>
  updateBuildFields: (buildId: string, fields: Partial<DbBuild>) => Promise<void>
  dbIsFallbackStorage: () => Promise<{ isFallback: boolean }>
  reorderAccounts: (ids: string[]) => Promise<void>
  watchBuildContent: (buildId: string, token: string) => Promise<boolean>
  unwatchBuildContent: (token: string) => Promise<void>
  onBuildContentChanged: (callback: (event: { buildId: string; token: string }) => void) => CleanupFn
  scanBuildIntentContent: (buildName: string) => Promise<BuildIntentScanResult>
  syncBuildIntentContent: (buildName: string, known?: BuildContentManifest) => Promise<BuildContentDelta>
  discoverImportableInstances: () => Promise<ImportableLauncherInstance[]>
  discoverFromPath: (source: string, customPath: string) => Promise<ImportableLauncherInstance[]>
  importGdLauncherInstances: (ids: string[]) => Promise<{ success: boolean; imported: number; error?: string }>
  importLauncherInstances: (ids: string[]) => Promise<{ success: boolean; imported: number; error?: string }>
  modsModrinthSearch: (query: string, contentType?: ModContentType, gameVersion?: string, modLoader?: ModLoaderFilter, sortBy?: ModSort, page?: number, categories?: string[], environment?: ModEnvironment) => Promise<ModSearchResponse>
  modsModrinthDetails: (slug: string) => Promise<ModDetails | null>
  modsModdexReviews: (project: string, page: number, sort?: "newest" | "oldest" | "rating" | "helpful", source?: "modrinth" | "curseforge", type?: "mod" | "modpack") => Promise<ModdexReviews>
  modsModrinthVersions: (slug: string, sha1?: string) => Promise<ModVersion[]>
  modsModrinthPackContents: (slug: string, versionId: string) => Promise<ModpackContents>
  modsCurseforgeSearch: (query: string, contentType?: ModContentType, gameVersion?: string, modLoader?: string, sortBy?: ModSort, page?: number, categories?: string[], environment?: ModEnvironment) => Promise<ModSearchResponse>
  modsCurseforgeDetails: (modId: number) => Promise<ModDetails | null>
  modsCurseforgeDownloadUrl: (fileId: number, modId: number) => Promise<string | null>
  modsResolveDependencies: (version: ModVersion, source: "modrinth" | "curseforge") => Promise<ModDependency[]>
  modsInspectJarDependencies: (url: string, source: "modrinth" | "curseforge") => Promise<JarDependencyInspection>
  /** Требования модов сборки к версии загрузчика (читаются из самих JAR). */
  modsFtbSearch: (query: string, page?: number, options?: { sortBy?: ModSort; categories?: string[]; gameVersion?: string; loader?: string }) => Promise<ModSearchResponse>
  modsFtbCatalogFacets: () => Promise<{ categories: string[]; gameVersions: string[]; loaders: string[] }>
  modsFtbDetails: (id: number) => Promise<ModDetails | null>
  modsFtbChangelog: (id: number, versionId: number) => Promise<string>
  modsModrinthCategories: () => Promise<any[]>
  modsCurseforgeCategories: () => Promise<any[]>
  getMinecraftVersions: () => Promise<MinecraftVersionInfo[]>
  getLatestRelease: () => Promise<string | null>
  getFabricVersions: (mcVersion: string) => Promise<{ version: string; stable: boolean }[]>
  getFabricSupported: () => Promise<string[]>
  getLiteLoaderVersions: (mcVersion: string) => Promise<{ version: string; stable: boolean }[]>
  getLiteLoaderRecommended: (mcVersion: string) => Promise<string | null>
  getLiteLoaderSupported: () => Promise<string[]>
  getQuiltVersions: (mcVersion: string) => Promise<{ version: string; stable: boolean }[]>
  getQuiltSupported: () => Promise<string[]>
  getOptifineVersions: (mcVersion: string) => Promise<{ filename: string; isPreview: boolean }[]>
  getOptifineRecommended: (mcVersion: string) => Promise<string | null>
  getOptifineSupported: () => Promise<string[]>
  getNeoForgeVersions: (mcVersion: string) => Promise<{ version: string; stable: boolean }[]>
  getNeoForgeRecommended: (mcVersion: string) => Promise<string | null>
  getNeoForgeSupported: () => Promise<string[]>
  getForgeVersions: (mcVersion: string) => Promise<{ version: string; stable: boolean }[]>
  getForgeRecommended: (mcVersion: string) => Promise<string | null>
  getForgeSupported: () => Promise<string[]>
  getCustomVersions: () => Promise<string[]>
  getLwjgl3Versions: (mcVersion?: string) => Promise<LwjglVersionInfo[]>
  setOfflineAuth: (username: string) => Promise<AuthSession | null>
  getGameDir: () => Promise<string>
  getAuth: () => Promise<AuthSession | null>
  launchMinecraft: (params: MinecraftLaunchParams) => Promise<{ success: boolean; error?: string }>
  stopMinecraft: () => Promise<void>
  isMinecraftRunning: () => Promise<boolean>
  onMinecraftJavaProgress: (callback: (progress: JavaProgress) => void) => CleanupFn
  onMinecraftDebug: (callback: (message: string) => void) => CleanupFn
  onMinecraftData: (callback: (message: string) => void) => CleanupFn
  onMinecraftDownloadStatus: (callback: (progress: MinecraftProgress) => void) => CleanupFn
  onMinecraftClose: (callback: (info: MinecraftCloseInfo) => void) => CleanupFn

  getSetting: (key: string) => Promise<string | undefined>
  resetSettings: () => Promise<boolean>
  getSettings: (keys: string[]) => Promise<Record<string, string | undefined>>
  setSetting: (key: string, value: string) => Promise<void>
  importLayout: () => Promise<string | null>
  exportLayout: (layout: string) => Promise<boolean>
  getBuildIntentPath: (buildId: string) => Promise<string>
  getDataMoveStatus: () => Promise<{ pendingRoot?: string; error?: string }>
  restartForDataMove: () => Promise<{ success: boolean; error?: string }>
  getInstancesRoot: () => Promise<string>
  pickFolder: (title?: string) => Promise<string | null>
  pickThemeFile: (kind?: "image" | "video", title?: string) => Promise<string | null>
  readThemeMedia: (source: string, maxBytes?: number) => Promise<string | null>
  pickThemeMedia: (kind: "image" | "video" | "font") => Promise<{ source: string; name: string } | null>
  setInstancesRoot: (newRoot: string) => Promise<{ success: boolean; root?: string; requiresRestart?: boolean; error?: string }>
  cancelContentDownload: (downloadId: string) => Promise<boolean>
  saveModToIntent: (buildId: string, url: string, fileName: string) => Promise<string | null>
  saveLocalModToIntent: (buildId: string, localFilePath: string) => Promise<string | null>
  readLocalContentMetadata: (localFilePath: string) => Promise<ContentFileMetadata | null>
  classifyDropPaths: (paths: string[], kind: ContentDropKind) => Promise<ContentDropClassification>
  saveContentToIntent: (buildId: string, contentType: "mod" | "resourcepack" | "shader", url: string, fileName: string) => Promise<string | null>
  saveLocalContentToIntent: (buildId: string, contentType: "mod" | "resourcepack" | "shader", localFilePath: string) => Promise<string | null>
  deleteContentFromIntent: (buildId: string, contentType: "mod" | "resourcepack" | "shader", fileName: string) => Promise<{ success: boolean; error?: string }>
  setBuildIntentPath: (buildId: string, intentPath: string) => Promise<void>
  deleteBuildIntent: (buildName: string) => Promise<{ success: boolean; error?: string }>
  /** Удаляет из папки сборки профили загрузчиков, не совпадающие с выбором. */
  pruneLoaderProfiles: (buildName: string, modLoader?: string, loaderVersion?: string) => Promise<{ removed: string[]; kept: string[] }>
  importModrinthModpack: (buildName: string, projectSlug: string, versionId?: string, targetBuildId?: string) => Promise<ModpackImportResult>
  importCurseforgeModpack: (buildName: string, modId: number, fileId: number, targetBuildId?: string) => Promise<ModpackImportResult>
  importFtbModpack: (buildName: string, modpackId: number, versionId: number, targetBuildId?: string) => Promise<ModpackImportResult>
  openAndImportModpack: (...args: IpcInvokeMap["build:open-and-import"]["args"]) => Promise<IpcInvokeMap["build:open-and-import"]["return"]>
  cancelImportModpack: () => Promise<{ success: boolean }>
  onImportProgress: (callback: (progress: ImportProgress) => void) => CleanupFn
  onBuildExportProgress: (callback: (progress: { current: number; total: number }) => void) => CleanupFn
  onContentDownloadProgress: (callback: (progress: ContentDownloadProgress) => void) => CleanupFn
  openExternal: (url: string) => Promise<void>
  openLauncherFolder: (parts?: string[]) => Promise<{ name: string; directory: boolean }[] | void>
  openPath: (dirPath: string) => Promise<void>
  detectJavaInstallations: (force?: boolean) => Promise<JavaDetectResult[]>
  androidJavaList: () => Promise<IpcInvokeMap["android:java-list"]["return"]>
  androidDiscordStatus: () => Promise<IpcInvokeMap["android:discord-status"]["return"]>
  androidDiscordConfigure: (token: string) => Promise<void>
  androidJavaImport: () => Promise<string | null>
  androidJavaDelete: (name: string) => Promise<boolean>
  pickJavaFile: () => Promise<string | null>
  /** JAR Java-агента для -javaagent сборки. */
  pickAgentJar: () => Promise<string | null>
  /** Свой client.jar или jar-моды сборки: файлы копируются в её каталог. */
  pickBuildJar: (...args: IpcInvokeMap["build:pick-jar"]["args"]) => Promise<IpcInvokeMap["build:pick-jar"]["return"]>
  deleteBuildJarFile: (...args: IpcInvokeMap["build:delete-jar-file"]["args"]) => Promise<IpcInvokeMap["build:delete-jar-file"]["return"]>
  /** Создаёт ярлык запуска сборки на рабочем столе. */
  createBuildShortcut: (buildName: string) => Promise<{ success: boolean; path?: string; error?: string }>
  listWorlds: (buildName: string) => Promise<WorldInfo[]>
  renameWorld: (buildName: string, folder: string, newName: string) => Promise<{ success: boolean; error?: string }>
  deleteWorld: (buildName: string, folder: string) => Promise<{ success: boolean; error?: string }>
  setWorldIcon: (buildName: string, folder: string, dataUrl: string) => Promise<{ success: boolean; error?: string }>
  listWorldDatapacks: (buildName: string, folder: string) => Promise<DatapackInfo[]>
  installDatapackRemote: (buildName: string, folder: string, url: string, fileName: string) => Promise<{ success: boolean; path?: string; error?: string }>
  installDatapackLocal: (buildName: string, folder: string, localFilePath: string) => Promise<{ success: boolean; path?: string; error?: string }>
  deleteWorldDatapack: (buildName: string, folder: string, fileName: string) => Promise<{ success: boolean; error?: string }>
  listScreenshots: (buildName: string) => Promise<ScreenshotInfo[]>
  getScreenshot: (buildName: string, fileName: string) => Promise<string | null>
  deleteScreenshot: (buildName: string, fileName: string) => Promise<{ success: boolean; error?: string }>
  renameScreenshot: (buildName: string, fileName: string, newName: string) => Promise<{ success: boolean; error?: string }>
  listServers: (buildName: string) => Promise<Array<{ name: string; ip: string; resourcePack?: "prompt" | "enabled" | "disabled" }>>
  writeServersDat: (buildName: string, servers: Array<{ name: string; ip: string; resourcePack?: "prompt" | "enabled" | "disabled" }>) => Promise<{ success: boolean; error?: string }>
  copyBuild: (buildName: string, newName: string) => Promise<{ success: boolean; intentPath?: string; error?: string }>
  exportBuildZip: (buildName: string, label: string, categories?: BuildExportCategory[]) => Promise<{ success: boolean; path?: string; error?: string }>
  exportBuildTree: (buildName: string) => Promise<BuildExportTree>
  saveBuildExportIgnore: (buildName: string, blocked: string[]) => Promise<void>
  exportBuildPack: (buildName: string, label: string, format: BuildExportFormat, categories?: BuildExportCategory[], blocked?: string[]) => Promise<{ success: boolean; path?: string; error?: string }>
  exportBuildModlist: (buildName: string, label: string, format: "html" | "markdown" | "json" | "csv" | "plaintext", theme?: ModlistTheme) => Promise<{ success: boolean; path?: string; error?: string }>
  moveBuildIntentToTrash: (dirName: string, metadata?: Record<string, unknown>) => Promise<{ success: boolean; trashName?: string; error?: string }>
  restoreBuildIntentFromTrash: (dirName: string, trashName: string) => Promise<{ success: boolean; build?: Record<string, unknown>; error?: string }>
  purgeBuildTrash: () => Promise<{ success: boolean; error?: string }>
  listTrashBuilds: () => Promise<Array<{ trashName: string; originalName: string; trashedAt: number; icon?: string; modLoader?: string }>>
  deleteTrashItem: (trashName: string) => Promise<{ success: boolean; error?: string }>
  checkBuildContentUpdates: (buildId: string, channel?: UpdateChannel) => Promise<BuildContentUpdates>
  getContentUpdatesCache: () => Promise<Record<string, BuildContentUpdates>>
  getContentUpdatesCounts: () => Promise<Record<string, { mods: number; resourcepacks: number; shaders: number }>>
  dismissContentUpdate: (buildId: string, itemId: string) => Promise<void>
  getStatsOverview: (range?: StatsRange) => Promise<StatsOverview>
  onStatsUpdated: (callback: () => void) => CleanupFn
  onSettingsUpdated: (callback: (data: { key: string; value: string }) => void) => CleanupFn
  scanStorage: () => Promise<StorageScanResult>
  cleanStorage: (target: StorageCleanTarget) => Promise<StorageCleanResult>
  skinsGetProfile: (accountId?: string) => Promise<McProfile | null>
  skinsDeleteSkin: (accountId?: string) => Promise<boolean>
  skinsSetCape: (capeId: string | null, accountId?: string) => Promise<boolean>
  xnConnectNodes: (nodeId?: string) => Promise<IpcInvokeMap["xn-connect:nodes"]["return"]>
  xnConnectUsage: () => Promise<XnConnectUsage | null>
  onXnConnectUsage: (callback: (usage: XnConnectUsage) => void) => CleanupFn
}

// ── ElectrobunAPI (full merged bridge surface) ─────────────────
// Single type for window.electrobunAPI: the base contract plus every
// launcher-specific method that historically lived in src/electrobun.d.ts.

export interface ElectrobunAPIExtra {
  agentClipboardFiles: () => Promise<Array<{ name: string; dataUrl: string }>>
  agentComplete: (request: import("./agent-types.js").AgentTurnRequest) => Promise<import("./agent-types.js").AgentTurnResult>
  agentHardware: () => Promise<import("./agent-types.js").AgentHardware>
  agentCancel: (requestId: string) => Promise<void>
  agentSetArchived: (id: string, archived: boolean) => Promise<void>
  agentListChats: () => Promise<import("./agent-types.js").AgentChatSummary[]>
  agentGetChat: (id: string) => Promise<import("./agent-types.js").AgentChat | null>
  agentSaveChat: (chat: import("./agent-types.js").AgentChat) => Promise<void>
  agentDeleteChat: (id: string) => Promise<void>
  agentBuildFile: (request: import("./agent-types.js").AgentBuildFileRequest) => Promise<{ entries?: string[]; content?: string; success: boolean }>
  agentBuildDestination: (name: string, excludeBuildId?: string) => Promise<{ path: string; available: boolean }>
  agentMcpListTools: () => Promise<import("./agent-types.js").AgentMcpToolInfo[]>
  agentMcpCallTool: (server: string, tool: string, args: Record<string, unknown>) => Promise<unknown>
  agentMcpInstall: (configJson: string) => Promise<import("./agent-types.js").AgentMcpServerSummary[]>
  agentWebSearch: (query: string, limit?: number) => Promise<import("./agent-types.js").AgentWebSearchResponse>
  agentWebFetch: (url: string) => Promise<import("./agent-types.js").AgentWebFetchResponse>
  onAgentDelta: (callback: (data: { requestId: string; text: string }) => void) => CleanupFn
  getAiConfig: () => Promise<import("./agent-types.js").AiConfigStatus>
  saveAiConfig: (config: import("./agent-types.js").AiConfigUpdate) => Promise<void>
  getAiMcpServers: (...args: IpcInvokeMap["ai:mcp-list"]["args"]) => Promise<IpcInvokeMap["ai:mcp-list"]["return"]>
  onAiMcpServersUpdated: (callback: () => void) => CleanupFn
  saveAiMcpServers: (...args: IpcInvokeMap["ai:mcp-save"]["args"]) => Promise<IpcInvokeMap["ai:mcp-save"]["return"]>
  connectAiMcpServer: (...args: IpcInvokeMap["ai:mcp-connect"]["args"]) => Promise<IpcInvokeMap["ai:mcp-connect"]["return"]>
  disconnectAiMcpServer: (...args: IpcInvokeMap["ai:mcp-disconnect"]["args"]) => Promise<IpcInvokeMap["ai:mcp-disconnect"]["return"]>
  listAiModels: (override?: import("./agent-types.js").AiModelDiscovery) => Promise<{ success: boolean; models?: string[]; contextWindows?: Record<string, number>; error?: string }>
  analyzeCrash: (logContent: string, model?: string) => Promise<{ success: boolean; analysis?: string; error?: string }>
  analyzeCrashStream: (requestId: string, logContent: string) => Promise<{ success: boolean; analysis?: string; error?: string }>
  onAiStreamChunk: (callback: (data: { requestId: string; content: string }) => void) => () => void
  onAiStreamDone: (callback: (data: { requestId: string; fullText: string }) => void) => () => void
  onAiStreamError: (callback: (data: { requestId: string; error: string }) => void) => () => void
  getTotalMemory: () => Promise<number>
  reorderAccounts: (ids: string[]) => Promise<void>
  getDataMoveStatus: () => Promise<{ pendingRoot?: string; error?: string }>
  restartForDataMove: () => Promise<{ success: boolean; error?: string }>
  getInstancesRoot: () => Promise<string>
  pickFolder: (title?: string) => Promise<string | null>
  pickThemeFile: (kind?: "image" | "video", title?: string) => Promise<string | null>
  readThemeMedia: (source: string, maxBytes?: number) => Promise<string | null>
  pickThemeMedia: (kind: "image" | "video" | "font") => Promise<{ source: string; name: string } | null>
  setInstancesRoot: (newRoot: string) => Promise<{ success: boolean; root?: string; requiresRestart?: boolean; error?: string }>
  cloudListProviders: () => Promise<Array<{ id: string; name: string }>>
  cloudConnect: (providerId: string, authData?: Record<string, string>) => Promise<{ success: boolean; provider?: string; error?: string }>
  cloudIsConnected: (providerId: string) => Promise<boolean>
  cloudDisconnect: (providerId: string) => Promise<{ success: boolean; error?: string }>
  cloudListFiles: (providerId: string, folderPath?: string) => Promise<{ success: boolean; files?: Array<{ id: string; name: string; size: number; modifiedAt?: string; path: string; isDir: boolean; category?: string; themePreview?: Theme; accountPreview?: import("./domain-types.js").CloudAccountPreview }>; error?: string }>
  cloudDownloadFile: (providerId: string, remotePath: string, localPath: string) => Promise<{ success: boolean; localPath?: string; error?: string; canceled?: boolean }>
  cloudDeleteFile: (providerId: string, remotePath: string) => Promise<{ success: boolean; error?: string }>
  cloudGetQuota: (providerId: string) => Promise<{ used: number; total: number } | null>
  cloudUploadTheme: (providerId: string, themeId: string, uploadId?: string) => Promise<{ success: boolean; id?: string; name?: string; error?: string }>
  cloudImportTheme: (providerId: string, remotePath: string) => Promise<{ success: boolean; id?: string; name?: string; error?: string }>
  cloudUploadBuild: (providerId: string, buildName: string, uploadId?: string, categories?: CloudUploadCategory[]) => Promise<{ success: boolean; id?: string; name?: string; error?: string }>
  cloudUploadServer: (providerId: string, serverId: string, serverName: string, uploadId?: string, categories?: CloudUploadCategory[]) => Promise<{ success: boolean; id?: string; name?: string; error?: string }>
  onContentDownloadProgress: (callback: (progress: ContentDownloadProgress) => void) => () => void
  onCloudUploadProgress: (callback: (data: { id: string; percent: number; stage: "zip" | "upload" }) => void) => () => void
  getFilePath: (file: File) => Promise<string>
  cloudUploadAccount: (providerId: string, account: { id: string; type: string; username: string; uuid?: string }) => Promise<{ success: boolean; id?: string; name?: string; error?: string }>
  cloudDownloadAndImport: (providerId: string, remotePath: string, fileType: string, selectedCategories?: string[]) => Promise<{ success: boolean; error?: string; account?: { id: string; type: string; username: string; uuid?: string } }>
  listWorlds: (buildName: string) => Promise<WorldInfo[]>
  renameWorld: (buildName: string, folder: string, newName: string) => Promise<{ success: boolean; error?: string }>
  copyWorld: (buildName: string, folder: string, newName: string) => Promise<{ success: boolean; folder?: string; error?: string }>
  importWorldZip: (buildName: string, localFilePath: string, newName?: string) => Promise<{ success: boolean; folder?: string; error?: string }>
  importWorldRemote: (buildName: string, url: string, preferredName?: string) => Promise<{ success: boolean; folder?: string; error?: string }>
  deleteWorld: (buildName: string, folder: string) => Promise<{ success: boolean; error?: string }>
  setWorldIcon: (buildName: string, folder: string, dataUrl: string) => Promise<{ success: boolean; error?: string }>
  resetWorldIcon: (buildName: string, folder: string) => Promise<{ success: boolean; error?: string }>
  listWorldDatapacks: (buildName: string, folder: string) => Promise<DatapackInfo[]>
  installDatapackRemote: (buildName: string, folder: string, url: string, fileName: string) => Promise<{ success: boolean; path?: string; error?: string }>
  installDatapackLocal: (buildName: string, folder: string, localFilePath: string) => Promise<{ success: boolean; path?: string; error?: string }>
  deleteWorldDatapack: (buildName: string, folder: string, fileName: string) => Promise<{ success: boolean; error?: string }>
  listScreenshots: (buildName: string) => Promise<ScreenshotInfo[]>
  getScreenshot: (buildName: string, fileName: string) => Promise<string | null>
  deleteScreenshot: (buildName: string, fileName: string) => Promise<{ success: boolean; error?: string }>
  renameScreenshot: (buildName: string, fileName: string, newName: string) => Promise<{ success: boolean; error?: string }>
  listServers: (buildName: string) => Promise<Array<{ name: string; ip: string; resourcePack?: "prompt" | "enabled" | "disabled" }>>
  writeServersDat: (buildName: string, servers: Array<{ name: string; ip: string; resourcePack?: "prompt" | "enabled" | "disabled" }>) => Promise<{ success: boolean; error?: string }>
  pingServer: (address: string) => Promise<ServerStatusResult>
  quickPlayList: (buildName?: string, gameDir?: string) => Promise<QuickPlayEntry[]>
  quickPlayClear: (buildName?: string, gameDir?: string) => Promise<void>
  quickPlayRemove: (buildName: string | undefined, gameDir: string | undefined, entry: QuickPlayEntry) => Promise<void>
  copyBuild: (buildName: string, newName: string) => Promise<{ success: boolean; intentPath?: string; error?: string }>
  renameBuildIntent: (oldName: string, newName: string) => Promise<{ success: boolean; intentPath?: string; error?: string }>
  exportBuildZip: (buildName: string, label: string, categories?: BuildExportCategory[]) => Promise<{ success: boolean; path?: string; error?: string }>
  exportBuildTree: (buildName: string) => Promise<BuildExportTree>
  saveBuildExportIgnore: (buildName: string, blocked: string[]) => Promise<void>
  exportBuildPack: (buildName: string, label: string, format: BuildExportFormat, categories?: BuildExportCategory[], blocked?: string[]) => Promise<{ success: boolean; path?: string; error?: string }>
  exportBuildModlist: (buildName: string, label: string, format: "html" | "markdown" | "json" | "csv" | "plaintext", theme?: ModlistTheme) => Promise<{ success: boolean; path?: string; error?: string }>
  moveBuildIntentToTrash: (dirName: string, metadata?: Record<string, unknown>) => Promise<{ success: boolean; trashName?: string; error?: string }>
  restoreBuildIntentFromTrash: (dirName: string, trashName: string) => Promise<{ success: boolean; build?: Record<string, unknown>; error?: string }>
  purgeBuildTrash: () => Promise<{ success: boolean; error?: string }>
  listTrashBuilds: () => Promise<Array<{ trashName: string; originalName: string; trashedAt: number; icon?: string; modLoader?: string }>>
  deleteTrashItem: (trashName: string) => Promise<{ success: boolean; error?: string }>
  setContentEnabled: (buildName: string, contentType: "mod" | "resourcepack" | "shader", fileName: string, enabled: boolean) => Promise<{ success: boolean; fileName?: string; error?: string }>
  updateCheck: () => Promise<{ available: boolean; version?: string; error?: string }>
  updateDownload: () => Promise<{ success: boolean; error?: string }>
  updateInstall: () => Promise<void>
  updateDefer: () => Promise<{ success: boolean; error?: string }>
  updateGetState: () => Promise<{ status: "idle" | "downloaded" | "downloading" | "preparing"; version?: string; deferred: boolean }>
  updateCancelInstall: () => Promise<boolean>
  updateGetChannel: () => Promise<"stable" | "beta">
  updateSetChannel: (channel: "stable" | "beta") => Promise<{ state: "current" | "selected" | "error"; version?: string; error?: string }>
  onUpdateStatus: (callback: (status: { status: string; version?: string; releaseDate?: string; releaseNotes?: string; error?: string }) => void) => () => void
  onUpdateProgress: (callback: (progress: { percent: number; transferred: number; total: number }) => void) => () => void
  skinsGetProfile: (accountId?: string) => Promise<McProfile | null>
  skinsDeleteSkin: (accountId?: string) => Promise<boolean>
  skinsSetCape: (capeId: string | null, accountId?: string) => Promise<boolean>
  skinsListLibrary: (accountId: string) => Promise<LibrarySkin[]>
  skinsSaveToLibrary: (filePath: string, name: string, variant: "classic" | "slim" | "auto", accountId: string, capeId?: string | null) => Promise<LibrarySkin | null>
  skinsDeleteFromLibrary: (id: string) => Promise<boolean>
  skinsUpdateVariant: (id: string, variant: "classic" | "slim", capeId?: string | null, name?: string) => Promise<boolean>
  skinsApplyLibrarySkin: (skinId: string, accountId: string) => Promise<boolean>
  labyCatalog: (page: number, size?: number, order?: LabyOrder, tags?: string[] | null, query?: string | null) => Promise<LabyCatalogPage>
  labyTags: (locale?: string) => Promise<LabyTag[]>
  labySimilar: (hash: string, tags: string[], slim: boolean) => Promise<LabySkin[]>
  labyPlayer: (username: string) => Promise<LabyPlayer | null>
  labySaveToLibrary: (hash: string, accountId: string, name?: string, slim?: boolean) => Promise<LabyImportResult>
  labyApply: (hash: string, accountId: string, name?: string, slim?: boolean) => Promise<LabyImportResult>
  avatarGetTextures: (username: string, options?: { uuid?: string; type?: string; randomuuid?: string }) => Promise<{ SKIN?: { url: string }; CAPE?: { url: string } } | null>
  avatarGetHead: (options: { username: string; size?: number; uuid?: string; type?: string; randomuuid?: string }) => Promise<{ success: boolean; dataUrl?: string; error?: string }>
  avatarGetSkin: (username: string, options?: { uuid?: string; type?: string; randomuuid?: string }) => Promise<{ success: boolean; dataUrl?: string; error?: string }>
  avatarGetCape: (username: string, options?: { uuid?: string; type?: string; randomuuid?: string }) => Promise<{ success: boolean; dataUrl?: string; error?: string }>
  avatarInvalidateCache: (params?: { username?: string; uuid?: string; type?: string }) => Promise<{ success: boolean }>
  readLocalFile: (filePath: string) => Promise<string | null>
  mcServerList: () => Promise<McServerInfo[]>
  mcServerGet: (id: string) => Promise<McServerInfo | null>
  mcServerHostSettings: (id: string, command: import("./remote-server-types.js").ServerHostSettingsCommand) => Promise<import("./remote-server-types.js").ServerHostSettings>
  mcServerCreate: (data: IpcInvokeMap["mc-server:create"]["args"][0]) => Promise<McServerInfo>
  mcServerInstallPack: (params: { source: "modrinth" | "curseforge"; projectSlug?: string; versionId?: string; modId?: number; fileId?: number; name?: string; icon?: string; port?: number; xmx?: number; xms?: number; extraJavaArgs?: string; javaPath?: string; relayEnabled?: boolean; onlineMode?: boolean; maxPlayers?: number }) => Promise<McServerInfo>
  mcServerAnalyzeJar: (jarPath: string) => Promise<{ minecraftVersion: string | null; loaderId: string | null; loaderLabel: string | null; modId: string | null; mainClass: string | null; error?: string }>
  mcServerUpdate: (id: string, update: Record<string, unknown>) => Promise<void>
  mcServerDelete: (id: string) => Promise<void>
  mcServerRestore: (id: string) => Promise<void>
  mcServerListTrash: () => Promise<McServerInfo[]>
  mcServerPurgeTrash: (deleteTunnel?: boolean) => Promise<void>
  mcServerPermanentDelete: (id: string, deleteTunnel?: boolean) => Promise<void>
  mcServerExportZip: (id: string, serverName: string, categories?: string[]) => Promise<{ success: boolean; path?: string; error?: string }>
  mcServerDuplicate: (id: string) => Promise<McServerInfo | null>
  mcServerStart: (id: string) => Promise<void>
  mcServerStop: (id: string) => Promise<void>
  mcServerKill: (id: string) => Promise<void>
  mcServerCommandPaths: (id: string) => Promise<string[]>
  mcServerSendCommand: (id: string, command: string) => Promise<void>
  mcServerStatus: (id: string) => Promise<McServerState>
  /** Подписка на push-метрики сервера (вместо поллинга из renderer). */
  mcServerMetricsSubscribe: (id: string) => Promise<void>
  mcServerMetricsUnsubscribe: (id: string) => Promise<void>
  onMcServerMetrics: (callback: (data: { id: string; metrics: McServerMetrics }) => void) => CleanupFn
  mcServerLogs: (id: string) => Promise<string[]>
  mcServerInstallState: (id: string) => Promise<{ installing: boolean; progress: { phase: string; percent?: number; bytesTotal?: number; bytesDownloaded?: number; message: string } | null }>
  mcServerOpenFolder: (id: string) => Promise<void>
  mcServerReadProperties: (id: string) => Promise<Record<string, string> | null>
  mcServerWriteProperties: (id: string, properties: Record<string, string>) => Promise<void>
  mcServerGetWhitelist: (id: string) => Promise<McPlayerEntry[]>
  mcServerAddWhitelist: (id: string, username: string) => Promise<void>
  mcServerRemoveWhitelist: (id: string, uuid: string) => Promise<void>
  mcServerGetOps: (id: string) => Promise<McPlayerEntry[]>
  mcServerAddOp: (id: string, username: string) => Promise<void>
  mcServerRemoveOp: (id: string, uuid: string) => Promise<void>
  mcServerGetBanned: (id: string) => Promise<McPlayerEntry[]>
  mcServerBanPlayer: (id: string, username: string) => Promise<void>
  mcServerUnbanPlayer: (id: string, uuid: string) => Promise<void>
  mcServerGetBannedIps: (id: string) => Promise<McPlayerEntry[]>
  mcServerBanIp: (id: string, ip: string) => Promise<void>
  mcServerUnbanIp: (id: string, ip: string) => Promise<void>
  mcServerGetAddresses: (id: string) => Promise<{ local: string; public: string | null; custom: string } | null>
  mcServerCheckEula: (id: string) => Promise<boolean>
  mcServerAcceptEula: (id: string) => Promise<void>

  // ── Server Files ──
  mcServerFsList: (id: string, relativePath: string) => Promise<McFsEntry[]>
  mcServerFsRead: (id: string, relativePath: string) => Promise<string | null>
  mcServerFsWrite: (id: string, relativePath: string, content: string) => Promise<void>
  mcServerFsUpload: (id: string, relativePath: string, name: string, base64: string) => Promise<void>
  mcServerFsDelete: (id: string, relativePath: string) => Promise<void>
  mcServerFsRename: (id: string, oldPath: string, newPath: string) => Promise<void>
  mcServerFsMkdir: (id: string, relativePath: string) => Promise<void>
  mcServerDatapacksList: (id: string) => Promise<{ directory: string; entries: McFsEntry[] }>
  mcServerDatapacksInstall: (id: string, name: string, source: { url?: string; base64?: string; requestId?: string }) => Promise<{ success: boolean; error?: string }>
  mcServerDatapacksCancel: (id: string, requestId: string) => Promise<void>
  mcServerDatapacksDelete: (id: string, name: string) => Promise<{ success: boolean; error?: string }>
  mcServerFsDownload: (id: string, relativePath: string, url: string, fileName: string) => Promise<{ success: boolean; filePath?: string; error?: string }>
  mcServerResolveInstalled: (id: string, relativePath: string) => Promise<Array<{ name: string; sha1: string; projectId?: string; versionId?: string }>>

  // ── XN-Connect Relay ──
  xnConnectAuthorize: () => Promise<boolean>
  xnConnectStart: (serverId: string) => Promise<XnConnectState>
  xnConnectStop: (serverId: string) => Promise<void>
  xnConnectStatus: (serverId: string) => Promise<XnConnectState>
  xnConnectUsage: () => Promise<XnConnectUsage | null>
  onXnConnectState: (callback: (data: { serverId: string; state: XnConnectState }) => void) => () => void
  onXnConnectLog: (callback: (data: { serverId: string; line: string }) => void) => () => void
  onXnConnectAuthState: (callback: (data: { state: XnConnectState }) => void) => () => void
  onXnConnectUsage: (callback: (usage: XnConnectUsage) => void) => () => void

  onMcServerLog: (callback: (data: { id: string; line: string }) => void) => () => void
  onMcServerStateChange: (callback: (data: { id: string; state: McServerState }) => void) => () => void
  onMcServerDownloadProgress: (callback: (data: { id: string; progress: { phase: string; percent?: number; bytesTotal?: number; bytesDownloaded?: number; message: string } }) => void) => () => void
  getPaperVersions: (mcVersion: string) => Promise<{ value: string; label: string; stable?: boolean; recommended?: boolean }[]>
  getPurpurVersions: (mcVersion: string) => Promise<{ value: string; label: string; stable?: boolean; recommended?: boolean }[]>
  getFoliaVersions: (mcVersion: string) => Promise<{ value: string; label: string; stable?: boolean; recommended?: boolean }[]>
  getPaperSupported: () => Promise<string[]>
  getPurpurSupported: () => Promise<string[]>
  getFoliaSupported: () => Promise<string[]>
  getVelocitySupported: () => Promise<string[]>
  getVelocityVersions: (velocityVersion: string) => Promise<{ value: string; label: string; stable?: boolean; recommended?: boolean }[]>
  getWaterfallSupported: () => Promise<string[]>
  getWaterfallVersions: (mcVersion: string) => Promise<{ value: string; label: string; stable?: boolean; recommended?: boolean }[]>
  getSpongeSupported: (spongeType?: string) => Promise<string[]>
  getSpongeVersions: (spongeType: string, mcVersion: string) => Promise<{ value: string; label: string; stable?: boolean; recommended?: boolean }[]>
  modsCurseforgeChangelog: (modId: number, fileId: number) => Promise<string>
}

// Legacy cloud-контракты (`cloudLogin`/`cloudGetFiles`/… token-based) удалены:
// хендлеров и preload-методов для них не было, а имена конфликтовали с новым
// provider-API в ElectrobunAPIExtra. Omit-хирургия больше не нужна.
export type ElectrobunAPI = ElectrobunAPIExplicit & ElectrobunAPIExtra
