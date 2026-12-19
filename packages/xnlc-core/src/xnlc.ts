// ============================================================
// XNLC — Main Library Class (Facade)
// Delegates to extracted services for backward compatibility
// Author: MAINER4IK
// ============================================================

import {
  XnlcOptions,
  OSInfo,
  AuthSession,
  LaunchAuth,
  LoaderType,
  VersionSelection,
  VersionJson,
  DownloadProgress,
  DownloadProgressCallback,
  LaunchResult,
  LoaderInstallResult,
  MojangVersionEntry,
} from "./types/index.js";
import { MetaClient } from "./meta/meta-client.js";
import { VersionResolver } from "./meta/version-resolver.js";
import { Downloader } from "./install/downloader.js";
import { LibrariesManager } from "./install/libraries-manager.js";
import { AssetsManager } from "./install/assets-manager.js";
import { NativesExtractor } from "./install/natives-extractor.js";
import { LaunchBuilder } from "./launch/launch-builder.js";
import { JavaRunner } from "./java/java-runner.js";
import { JavaManager } from "./java/java-manager.js";
import { LoaderResolver } from "./loaders/loader-resolver.js";
import { AuthManager } from "./auth/auth-manager.js";
import type { OptifineVersion } from "./loaders/optifine-handler.js";
import { getGameDirStructure, getOSInfo, getRequiredJavaVersion as resolveRequiredJavaVersion } from "./utils/index.js";
import { XnlcVersionService } from "./meta/version-service.js";
import { XnlcLoaderService } from "./install/loader-service.js";
import { XnlcLaunchPipeline } from "./launch/launch-pipeline.js";

export class Xnlc {
  // Core components (public for backward compat)
  public metaClient: MetaClient;
  public versionResolver: VersionResolver;
  public downloader: Downloader;
  public librariesManager!: LibrariesManager;
  public assetsManager: AssetsManager;
  public nativesExtractor!: NativesExtractor;
  public launchBuilder!: LaunchBuilder;
  public javaRunner: JavaRunner;
  public javaManager!: JavaManager;
  public loaderResolver!: LoaderResolver;

  // Services
  private versionService!: XnlcVersionService;
  private loaderService!: XnlcLoaderService;
  private launchPipeline!: XnlcLaunchPipeline;

  // Config
  private options: XnlcOptions;
  public osInfo: OSInfo;

  constructor(options: XnlcOptions) {
    this.options = options;
    this.osInfo = options.os ?? getOSInfo();
    getGameDirStructure(options.gameDir, options.resourceDir, options.javaRoot);

    // Initialize core components
    this.metaClient = new MetaClient(this.options.resourceDir ?? this.options.gameDir);
    this.versionResolver = new VersionResolver(this.metaClient);
    this.downloader = new Downloader();
    this.assetsManager = new AssetsManager(this.downloader);
    this.javaRunner = new JavaRunner();

    // Initialize dependent components
    this.initDependentComponents();

    // Initialize services
    this.versionService = new XnlcVersionService(
      this.metaClient, this.versionResolver, this.downloader,
      this.librariesManager, this.assetsManager, this.options.resourceDir ?? this.options.gameDir, this.osInfo, this.options.gameDir,
      options.android,
    );
    this.loaderService = new XnlcLoaderService(
      this.loaderResolver, this.versionResolver, this.osInfo,
    );
    this.launchPipeline = new XnlcLaunchPipeline(
      this.versionService, this.loaderService, this.versionResolver,
      this.librariesManager, this.assetsManager, this.nativesExtractor,
      this.launchBuilder, this.javaRunner, this.javaManager,
      this.options, this.osInfo,
    );
  }

  private initDependentComponents(): void {
    this.librariesManager = new LibrariesManager(this.options.resourceDir ?? this.options.gameDir, this.osInfo);
    this.nativesExtractor = new NativesExtractor(this.librariesManager);
    this.launchBuilder = new LaunchBuilder(
      this.options.gameDir,
      this.osInfo,
      this.options.launcherName ?? "xnlc",
      this.options.launcherVersion ?? "1.0.0",
      this.options.resourceDir,
    );
    this.javaManager = new JavaManager(this.downloader, this.options.javaRoot ?? this.options.resourceDir ?? this.options.gameDir);
    this.loaderResolver = new LoaderResolver(
      this.downloader,
      this.metaClient,
      this.options.resourceDir ?? this.options.gameDir,
      this.options.customVersionsDir,
      this.options.android,
    );
  }

  // ---------- Version Discovery (→ VersionService) ----------

  async getMojangVersions(): Promise<MojangVersionEntry[]> {
    return this.versionService.getMojangVersions();
  }

  async getLatestRelease(): Promise<string> {
    return this.versionService.getLatestRelease();
  }

  async getLatestSnapshot(): Promise<string> {
    return this.versionService.getLatestSnapshot();
  }

  // ---------- Loader Version Queries (→ LoaderService) ----------

  async getNeoForgeVersions(mcVersion: string): Promise<string[]> {
    return this.loaderService.getNeoForgeVersions(mcVersion);
  }

  async getNeoForgeSupportedVersions(): Promise<string[]> {
    return this.loaderService.getNeoForgeSupportedVersions();
  }

  async getForgeSupportedVersions(): Promise<string[]> {
    return this.loaderService.getForgeSupportedVersions();
  }

  async getNeoForgeRecommended(mcVersion: string): Promise<string | undefined> {
    return this.loaderService.getNeoForgeRecommended(mcVersion);
  }

  async getForgeVersions(mcVersion: string): Promise<string[]> {
    return this.loaderService.getForgeVersions(mcVersion);
  }

  async getForgeRecommended(mcVersion: string): Promise<string | undefined> {
    return this.loaderService.getForgeRecommended(mcVersion);
  }

  async getFabricGameVersions(): Promise<string[]> {
    return this.loaderService.getFabricGameVersions();
  }

  async getFabricLoaderVersions(mcVersion: string): Promise<string[]> {
    return this.loaderService.getFabricLoaderVersions(mcVersion);
  }

  async getQuiltGameVersions(): Promise<string[]> {
    return this.loaderService.getQuiltGameVersions();
  }

  async getLiteLoaderVersions(mcVersion: string): Promise<string[]> {
    return this.loaderService.getLiteLoaderVersions(mcVersion);
  }

  async getLiteLoaderSupportedVersions(): Promise<string[]> {
    return this.loaderService.getLiteLoaderSupportedVersions();
  }

  async getLiteLoaderRecommended(mcVersion: string): Promise<string | undefined> {
    return this.loaderService.getLiteLoaderRecommended(mcVersion);
  }

  async getQuiltLoaderVersions(mcVersion: string): Promise<string[]> {
    return this.loaderService.getQuiltLoaderVersions(mcVersion);
  }

  async getOptifineVersions(mcVersion: string): Promise<OptifineVersion[]> {
    return this.loaderService.getOptifineVersions(mcVersion);
  }

  async getOptifineSupportedVersions(): Promise<string[]> {
    return this.loaderService.getOptifineSupportedVersions();
  }

  async getOptifineAllVersions(): Promise<OptifineVersion[]> {
    return this.loaderService.getOptifineAllVersions();
  }

  async getOptifineRecommended(mcVersion: string): Promise<OptifineVersion | undefined> {
    return this.loaderService.getOptifineRecommended(mcVersion);
  }

  async getCustomVersions(): Promise<string[]> {
    return this.loaderService.getCustomVersions();
  }

  // ---------- Download & Install (→ VersionService / LoaderService) ----------

  async downloadVanilla(mcVersion: string, onProgress?: DownloadProgressCallback): Promise<VersionJson> {
    return this.versionService.downloadVanilla(mcVersion, onProgress);
  }

  async installLoader(
    mcVersion: string,
    loaderType: LoaderType,
    loaderVersion: string,
    onProgress?: DownloadProgressCallback,
  ): Promise<LoaderInstallResult> {
    const result = await this.loaderService.installLoader(mcVersion, loaderType, loaderVersion, onProgress);
    if (this.options.android && result.versionJson) {
      const merged = await this.versionResolver.resolveVersionFromJson(result.versionJson, this.osInfo);
      await this.versionService.installResolved(merged, onProgress);
    }
    return result;
  }

  /**
   * Подбирает совместимую версию загрузчика под версию Minecraft: сохранённая
   * версия Forge/NeoForge/LiteLoader от прежней версии иначе ломает установку.
   */
  async resolveLoaderSelection(selection: VersionSelection): Promise<VersionSelection> {
    return this.loaderService.resolveSelection(selection);
  }

  /** То же, но с отчётом о замене версии загрузчика. */
  async resolveLoaderSelectionWithReport(selection: VersionSelection) {
    return this.loaderService.resolveSelectionWithReport(selection);
  }

  // ---------- Launch (→ LaunchPipeline) ----------

  async prepareAndroid(...args: Parameters<Xnlc['launch']>) {
    if (this.osInfo.os !== 'linux' || this.osInfo.arch !== 'arm64') throw new Error('Android requires Linux arm64 rules');
    const plan = await this.launchPipeline.prepare(true, ...args);
    if (!('schema' in plan)) throw new Error('Missing Android launch plan');
    return plan;
  }

  async launch(
    selection: VersionSelection,
    auth: LaunchAuth,
    config: {
      javaPath?: string;
      jvmArgs?: string[];
      gameArgs?: string[];
      memoryMin?: string;
      memoryMax?: string;
      width?: number;
      height?: number;
      env?: Record<string, string>;
      wrapperCommand?: string;
      /** Свой client.jar сборки (путь относительно gameDir). */
      customJar?: string;
      /** Jar-моды сборки (пути относительно gameDir, в порядке применения). */
      jarMods?: string[];
    } = {},
    onProgress?: DownloadProgressCallback,
  ): Promise<LaunchResult> {
    return this.launchPipeline.launch(selection, auth, config, onProgress);
  }

  // ---------- Auth Helpers ----------

  createOfflineAuth(username: string): LaunchAuth {
    return AuthManager.createOfflineAuth(username);
  }

  // ---------- LWJGL ----------

  /** Подменяет LWJGL 3 в этой сборке (null — штатная версия из метадаты). */
  setLwjglVersionOverride(version?: string | null): void {
    this.metaClient.setLwjglVersionOverride(version);
  }

  /** Версии компонента org.lwjgl3 для выбора; `recommended` — для этой версии MC. */
  async getLwjgl3Versions(mcVersion?: string) {
    return this.metaClient.getLwjgl3Versions(mcVersion);
  }

  // ---------- Getters ----------

  getGameDir(): string {
    return this.options.gameDir;
  }

  getOSInfo(): OSInfo {
    return this.osInfo;
  }

  getRequiredJavaVersion(versionJson: VersionJson, _opts?: { mcVersion?: string; loaderType?: string; loaderVersion?: string }): number {
    return resolveRequiredJavaVersion(versionJson);
  }
}
