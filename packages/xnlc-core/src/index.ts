// ============================================================
// XNLC — Library Entry Point
// Author: MAINER4IK
// ============================================================

export { Xnlc } from "./xnlc.js";
export type { AndroidLaunchPlan } from './launch/android-runtime.js';
export { androidVersions } from "./launch/android-runtime.js";
export { androidCustomJavaReady, androidJavaArtifacts, androidJavaReady, prepareAndroidJava, prepareAndroidServerJava } from "./install/android-artifacts.js";
export type { AndroidJavaRuntime, AndroidTarget } from "./install/android-artifacts.js";

// Types
export type {
  OSType,
  ArchType,
  OSInfo,
  VersionType,
  MojangVersionEntry,
  MojangVersionManifest,
  VersionJson,
  VersionJsonLibrary,
  VersionJsonDownload,
  VersionJsonDownloads,
  VersionJsonAssetIndex,
  VersionJsonJavaVersion,
  VersionJsonRule,
  VersionJsonArguments,
  VersionJsonLogging,
  ResolvedLibrary,
  AssetIndex,
  AssetIndexEntry,
  AuthMode,
  AuthSession,
  OfflineAuth,
  LoaderType,
  LoaderVersion,
  LoaderInstallResult,
  LaunchConfig,
  LaunchResult,
  DownloadProgress,
  DownloadProgressCallback,
  XnlcOptions,
  VersionSelection,
  FabricGameVersion,
  FabricLoaderVersion,
  FabricProfileJson,
  QuiltGameVersion,
  QuiltLoaderVersion,
  QuiltLoaderMetadata,
} from "./types/index.js";

// Core
export { MetaClient } from "./meta/meta-client.js";
export { VersionResolver } from "./meta/version-resolver.js";
export { Downloader } from "./install/downloader.js";
export { LibrariesManager } from "./install/libraries-manager.js";
export { AssetsManager } from "./install/assets-manager.js";
export { NativesExtractor } from "./install/natives-extractor.js";
export { LaunchBuilder } from "./launch/launch-builder.js";
export {
  DEFAULT_GAME_RESOLUTION,
  GAME_RESOLUTION_MAX,
  GAME_RESOLUTION_MIN,
  isGameResolutionDimension,
  NO_GAME_RESOLUTION,
  parseGameResolutionDimension,
  resolveGameFullscreen,
  resolveGameResolution,
  toGameResolution,
} from "./launch/game-resolution.js";
export type { GameResolution, GameResolutionInput } from "./launch/game-resolution.js";
export { JavaRunner } from "./java/java-runner.js";
export { JavaManager } from "./java/java-manager.js";

// Loaders
export { ForgeHandler } from "./loaders/forge-handler.js";
export { NeoForgeHandler } from "./loaders/neoforge-handler.js";
export { FabricHandler } from "./loaders/fabric-handler.js";
export { FabricLegacyHandler } from "./loaders/fabric-legacy-handler.js";
export { LiteLoaderHandler } from "./loaders/liteloader-handler.js";
export { QuiltHandler } from "./loaders/quilt-handler.js";
export { OptifineHandler } from "./loaders/optifine-handler.js";
export type { OptifineVersion } from "./loaders/optifine-handler.js";
export { CustomVersionHandler } from "./loaders/custom-version-handler.js";
export { LoaderResolver } from "./loaders/loader-resolver.js";
export type { ILoaderHandler } from "./loaders/types.js";

// Services
export { XnlcVersionService } from "./meta/version-service.js";
export { XnlcLoaderService } from "./install/loader-service.js";
export { XnlcLaunchPipeline } from "./launch/launch-pipeline.js";

// Core - Singleton
export { getLoaderMetaClient } from "./meta/loader-meta-client-singleton.js";
export { LoaderMetaClient } from "./meta/loader-meta-client.js";

// Auth
export { AuthManager } from "./auth/auth-manager.js";
export {
  collectSupportedVersions,
  createLaunchAuth,
  ensureAuthlibInjector,
  ensureRetroAuthInjector,
  getDefaultMinecraftRoot,
  getDefaultMinecraftRootFromEnv,
  resolveLaunchRequest,
} from "./launch/launch-utils.js";
export type {
  AuthorizationAccount,
  LaunchRequestOptions,
  MinecraftRootOptions,
  MinecraftRootEnvOptions,
  ResolvedLaunchRequest,
  XnlcHandlerLike,
} from "./launch/launch-utils.js";

// Utils
export {
  getOSInfo,
  getNativesClassifier,
  getNativesClassifierOld,
  getOSRuleName,
  getArchRule,
  libraryNameToPath,
  libraryNameToParts,
  sha1Hash,
  sha1HashSync,
  generateOfflineUUID,
  cleanEnvForGame,
  ensureDirSync,
  getGameDirStructure,
  getVersionDir,
  getLibraryDir,
  getNativesDir,
  getAssetsDir,
  getAssetIndexDir,
  getAssetObjectsDir,
  getLogsDir,
  getRuntimeDir,
  getModsDir,
  getConfigDir,
  getResourcepacksDir,
  getSavesDir,
  getScreenshotsDir,
  getShaderpacksDir,
  getCrashReportsDir,
  parseMavenCoordinate,
  mavenCoordinateToPath,
  checkRules,
  formatBytes,
  isLegacyVersion,
  isLegacyFabric,
  normalizeJavaPath,
} from "./utils/index.js";

// Handler - Simple API
export { XnlcHandler, createDefaultHandler } from "./cli/handler.js";
export type { DefaultHandlerOptions, HandlerOptions, LaunchOptions, VersionInfo, ModLoaderInfo } from "./cli/handler.js";

// Utils - Version JSON
export { getRequiredJavaVersion } from "./utils/version-json.js";

// Utils - Output Relay
export { OutputRelay } from "./utils/output-relay.js";
export type { OutputRelayCallback } from "./utils/output-relay.js";

// Config - BMCLAPI
export { applyBmclapiEnv } from "./config.js";

// Errors
export { LaunchError } from "./errors/launch-error.js";

// Retry / Backoff
export { withRetry, fetchWithRetry, isRetryableError } from "./net/retry.js";
export type { RetryOptions } from "./net/retry.js";
