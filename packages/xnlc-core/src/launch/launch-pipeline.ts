// ============================================================
// XNLC — Launch Pipeline
// Handles the full launch flow: resolve, prepare, build, run
// Extracted from xnlc.ts monolith
// ============================================================

import * as path from "path";
import * as fs from "fs";
import {
  XnlcOptions,
  OSInfo,
  LaunchAuth,
  VersionSelection,
  LaunchResult,
  VersionJson,
  DownloadProgressCallback,
} from "../types/index.js";
import { VersionResolver } from "../meta/version-resolver.js";
import { LibrariesManager } from "../install/libraries-manager.js";
import { AssetsManager } from "../install/assets-manager.js";
import { NativesExtractor } from "../install/natives-extractor.js";
import { LaunchBuilder } from "./launch-builder.js";
import { androidPlan, androidVersion, type AndroidLaunchPlan } from './android-runtime.js';
import { JavaRunner } from "../java/java-runner.js";
import { JavaManager } from "../java/java-manager.js";
import { getVersionDir } from "../utils/index.js";
import {
  shouldRepairOptifineProfile as checkRepairOptifine,
  shouldRepairLiteLoaderProfile as checkRepairLiteLoader,
  getRequiredJavaVersion as resolveJavaVersion,
} from "../utils/index.js";
import {
  ProgressTracker,
  withStage,
  formatLibrarySummary,
} from "../utils/shared-helpers.js";
import { XnlcVersionService } from "../meta/version-service.js";
import { XnlcLoaderService } from "../install/loader-service.js";
import { PROFILE_REVISION } from "./profile-builder.js";
import { LegacyPreparation } from "./legacy-preparation.js";

/** Загрузчики, чьи профили собирает ProfileBuilder (для них проверяем ревизию). */
const PROFILE_BUILDER_LOADERS = new Set(["forge", "neoforge", "optifine", "liteloader", "fabric", "fabric-legacy", "quilt"]);

export class XnlcLaunchPipeline {
  constructor(
    private versionService: XnlcVersionService,
    private loaderService: XnlcLoaderService,
    private versionResolver: VersionResolver,
    private librariesManager: LibrariesManager,
    private assetsManager: AssetsManager,
    private nativesExtractor: NativesExtractor,
    private launchBuilder: LaunchBuilder,
    private javaRunner: JavaRunner,
    private javaManager: JavaManager,
    private options: XnlcOptions,
    private osInfo: OSInfo,
  ) {}

  // ---------- Launch ----------

  async launch(...args: Parameters<XnlcLaunchPipeline['prepare']> extends [unknown, ...infer Rest] ? Rest : never): Promise<LaunchResult> {
    const result = await this.prepare(false, ...args);
    if ('schema' in result) throw new Error('Unexpected Android launch plan');
    return result;
  }

  async prepare(
    android: boolean,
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
  ): Promise<LaunchResult | AndroidLaunchPlan> {
    this.ensureLauncherProfiles();
    console.log(`Launch requested selection=${JSON.stringify(selection)} config=${JSON.stringify({
      javaPath: config.javaPath ?? "",
      memoryMin: config.memoryMin ?? "",
      memoryMax: config.memoryMax ?? "",
      width: config.width ?? 0,
      height: config.height ?? 0,
      jvmArgs: config.jvmArgs?.length ?? 0,
      gameArgs: config.gameArgs?.length ?? 0,
    })}`);

    // Свежий манифест до разрешения версии: Mojang правит sha1 метадаты, когда
    // обновляет библиотеку уже выпущенной версии. Суточный кэш манифеста иначе
    // откладывал бы такое обновление до следующего дня. Если сети нет, проверка
    // индексов каталога метаданных ниже пропускается, чтобы не ждать второй таймаут.
    const manifestAvailable = await this.versionService.revalidateVersionManifest();

    const resolvedSelection = await this.loaderService.resolveSelection(selection, {
      skipNetworkChecks: !manifestAvailable,
    });
    const { loaderType, customVersionPath } = resolvedSelection;
    let javaRuntime: Awaited<ReturnType<JavaManager["findOrDownloadJava"]>> | null = null;

    // Order requirement: Java -> Vanilla -> Modloader.
    // For non-custom launches we can resolve required Java from base vanilla metadata first.
    if (!android && !customVersionPath && loaderType !== "custom") {
      const baseVersionJson = await this.versionResolver.resolveVersion(resolvedSelection.mcVersion, this.osInfo);
      console.log(`Base version metadata resolved id=${baseVersionJson.id} javaComponent=${baseVersionJson.javaVersion?.majorVersion ?? "unknown"} ${formatLibrarySummary(baseVersionJson)}`);
      const requiredJavaVersion = resolveJavaVersion(baseVersionJson);
      console.log(`Required Java version before install: ${requiredJavaVersion}`);
      javaRuntime = await this.javaManager.findOrDownloadJava(
        requiredJavaVersion,
        config.javaPath ?? this.options.javaPath,
        undefined,
        baseVersionJson.javaVersion,
      );
      this.logJavaRuntime(javaRuntime);
    }

    if (loaderType === "optifine" && javaRuntime) this.loaderService.setInstallerJava(javaRuntime.path);
    const versionJson = await this.resolveLaunchVersion(resolvedSelection, onProgress);
    console.log(`Launch version resolved id=${versionJson.id} inheritsFrom=${versionJson.inheritsFrom ?? ""} mainClass=${versionJson.mainClass} ${formatLibrarySummary(versionJson)}`);
    
    // For custom versions with inheritsFrom, resolve inheritance to get base Minecraft libraries
    // Otherwise use the resolved versionJson directly
    const merged = customVersionPath
      ? (versionJson.inheritsFrom
        ? await this.versionResolver.resolveVersionFromJson(versionJson, this.osInfo)
        : versionJson)
      : loaderType === "vanilla"
        ? await this.versionResolver.resolveVersion(versionJson.id, this.osInfo)
        : await this.versionResolver.resolveVersionFromJson(versionJson, this.osInfo);
    const resolvedJson = android ? androidVersion(merged, true) : merged;
    console.log(`Final resolved JSON id=${resolvedJson.id} inheritsFrom=${resolvedJson.inheritsFrom ?? ""} mainClass=${resolvedJson.mainClass} assetIndex=${resolvedJson.assetIndex?.id ?? ""} ${formatLibrarySummary(resolvedJson)}`);

    const plan = await this.versionService.buildPreparationPlan(merged);
    const tracker = new ProgressTracker(plan, onProgress);

    // Step 4: Ensure the client jar exists for the launch target.
    await this.versionService.ensureClientJar(resolvedJson, withStage("game", tracker.onProgress));
    console.log(`Client jar ensured for ${resolvedJson.id}`);

    // Step 5: Download libraries for resolved version
    await this.librariesManager.downloadLibraries(resolvedJson, withStage("libraries", tracker.onProgress));
    const libraries = this.librariesManager.resolveLibraries(resolvedJson);
    // JAR-патчи сборки: файлы лежат внутри каталога сборки, поэтому путь из БД
    // резолвится относительно gameDir и не может выйти за его пределы.
    const customJarPath = this.resolveBuildFile(config.customJar);
    const userJarMods = (config.jarMods ?? []).map((file) => this.resolveBuildFile(file)).filter((file): file is string => Boolean(file));
    const clientJarPath = await new LegacyPreparation(this.options.gameDir, undefined, this.options.resourceDir).prepare(
      resolvedJson,
      withStage("libraries", tracker.onProgress),
      { customJarPath, jarMods: userJarMods },
    );

    // Step 6: Download assets
    await this.assetsManager.downloadAssets(resolvedJson, this.options.resourceDir ?? this.options.gameDir, withStage("assets", tracker.onProgress), this.options.gameDir);
    console.log(`Assets download stage completed for assetIndex=${resolvedJson.assetIndex?.id ?? ""}`);

    // Step 7: Extract natives
    if (android) await this.versionService.finishPreparation(plan, tracker);
    if (android && this.options.android?.checkGraphics) {
      const jar = resolvedJson.jar || resolvedJson.inheritsFrom || resolvedJson.id;
      await this.options.android.checkGraphics(clientJarPath ?? path.join(this.options.resourceDir ?? this.options.gameDir, 'versions', jar, `${jar}.jar`));
    }
    if (!android) {
      const nativesDir = await this.nativesExtractor.extractNatives(resolvedJson, this.options.gameDir, this.options.resourceDir);
      console.log(`Natives extracted to ${nativesDir}`);
    }

    // Fallback for custom version paths where required Java is unknown before resolving version JSON.
    if (!android && !javaRuntime) {
      const requiredJavaVersion = resolveJavaVersion(resolvedJson);
      console.log(`Required Java version after full resolve: ${requiredJavaVersion}`);
      javaRuntime = await this.javaManager.findOrDownloadJava(
        requiredJavaVersion,
        config.javaPath ?? this.options.javaPath,
        undefined,
        resolvedJson.javaVersion,
      );
    }

    const javaPath = javaRuntime?.path ?? '';
    const major = javaRuntime?.version ?? resolveJavaVersion(resolvedJson);
    const java8PerformancePack = !android && major === 8 && this.javaManager.isJava8PerformancePack(javaPath);
    let prepared: AndroidLaunchPlan | undefined;

    // Step 9: Build launch command
    const fullCommand = this.launchBuilder.build(
      resolvedJson,
      libraries,
      auth,
      {
        javaPath,
        javaMajorVersion: major,
        onArguments: android ? (jvm, main, game) => {
          if (!this.options.android) throw new Error('Missing Android target');
          const names = merged.libraries.map(lib => lib.name);
          prepared = androidPlan(this.options.gameDir, major, jvm, main, game, names, this.options.android.root, resolvedJson.libraries.map(lib => lib.name), this.options.android.javaRuntime?.major ?? this.options.android.java, this.options.android.javaRuntime?.home, config.env);
        } : undefined,
        java8PerformancePack,
        clientJarPath,
        hasJarMods: userJarMods.length > 0,
        memoryMin: config.memoryMin,
        memoryMax: config.memoryMax,
        width: config.width,
        height: config.height,
        extraJvmArgs: [...(this.options.defaultJvmArgs ?? []), ...(config.jvmArgs ?? [])],
        extraGameArgs: config.gameArgs ?? [],
      }
    );
    console.log(`Launch command built with ${fullCommand.length} segments`);

    if (android) {
      if (!prepared) throw new Error('Missing Android launch plan');
      return prepared;
    }
    // Step 10: Launch
    return this.javaRunner.launch(fullCommand, this.options.gameDir, {
      javaMajorVersion: major,
      java8PerformancePack,
      env: config.env,
      wrapperCommand: config.wrapperCommand,
    });
  }

  // ---------- Private Helpers ----------

  /** Резолвит путь JAR-патча сборки внутри gameDir, не выпуская за его пределы. */
  private resolveBuildFile(relative?: string): string | undefined {
    if (!relative || !relative.trim()) return undefined;
    const root = path.resolve(this.options.gameDir);
    const resolved = path.resolve(root, relative);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
      throw new Error(`Build JAR is outside the instance directory: ${relative}`);
    }
    if (!fs.existsSync(resolved)) throw new Error(`Build JAR not found: ${relative}`);
    return resolved;
  }

  private async resolveLaunchVersion(
    selection: VersionSelection,
    onProgress?: DownloadProgressCallback,
  ): Promise<VersionJson> {
    const {
      mcVersion,
      loaderType = "vanilla",
      loaderVersion,
      customVersionPath,
    } = selection;
    
    if (customVersionPath) {
      const result = await this.loaderService.installLoader(mcVersion, "custom", customVersionPath, onProgress);
      // Импортированные профили Modrinth требуют процессоров установщика.
      // CustomVersionHandler их не выполняет: пересобираем известный загрузчик.
      if (Array.isArray(result.versionJson?.processors) && result.versionJson.processors.length > 0
        && (loaderType === "forge" || loaderType === "neoforge") && loaderVersion) {
        await this.versionService.ensureBaseVanillaInstalled(mcVersion, onProgress);
        const installed = await this.loaderService.installLoader(mcVersion, loaderType, loaderVersion, onProgress);
        return installed.versionJson!;
      }
      return result.versionJson!;
    }

    if (loaderType === "vanilla") {
      if (this.options.android) return this.versionResolver.resolveVersion(mcVersion, this.osInfo);
      return this.versionService.downloadVanilla(mcVersion, onProgress);
    }

    if (loaderType === "custom") {
      if (!customVersionPath) {
        throw new Error("Custom version path is required for custom loaders");
      }
      const result = await this.loaderService.installLoader(mcVersion, "custom", customVersionPath, onProgress);
      return result.versionJson!;
    }

    await this.versionService.ensureBaseVanillaInstalled(mcVersion, onProgress);

    if (!loaderVersion) {
      throw new Error(`Failed to resolve ${loaderType} version for Minecraft ${mcVersion}`);
    }

    const profileName = this.loaderService.getProfileName(mcVersion, loaderType, loaderVersion);
    const versionJsonPath = this.getVersionJsonPath(profileName);
    await this.ensureInstalledVersion(selection, versionJsonPath, onProgress);
    if (!fs.existsSync(versionJsonPath)) {
      throw new Error(`Version JSON not found at ${versionJsonPath}`);
    }
    return this.readVersionJson(versionJsonPath);
  }

  private async ensureInstalledVersion(
    selection: VersionSelection,
    versionJsonPath: string,
    onProgress?: DownloadProgressCallback,
  ): Promise<void> {
    const { mcVersion, loaderType = "vanilla", loaderVersion } = selection;
    if (!loaderVersion) return;

    if (!fs.existsSync(versionJsonPath)) {
      await this.loaderService.installLoader(mcVersion, loaderType, loaderVersion, onProgress);
    }

    if (!fs.existsSync(versionJsonPath)) {
      return;
    }

    const current = this.readVersionJson(versionJsonPath);

    // Профили, собранные ProfileBuilder, могли остаться от старой версии лаунчера
    // со сломанным набором библиотек (например без JNA для Forge на Windows) —
    // пересобираем их при устаревшей ревизии.
    if (PROFILE_BUILDER_LOADERS.has(loaderType) && (current.xnlcProfileRevision ?? 0) < PROFILE_REVISION) {
      await this.loaderService.installLoader(mcVersion, loaderType, loaderVersion, onProgress);
      return;
    }

    // Профиль собран из устаревшей метадаты Minecraft: Forge/NeoForge/OptiFine
    // копируют библиотеки базовой версии к себе, поэтому новый version.json сам
    // до них не дойдёт — пересобираем из свежей метадаты.
    if (current.xnlcBaseMetaSha1) {
      const actualSha1 = await this.versionService.getVersionMetadataSha1(mcVersion);
      if (actualSha1 && actualSha1 !== current.xnlcBaseMetaSha1) {
        console.log(`[Launch] Метадата Minecraft ${mcVersion} изменилась — пересобираю профиль ${current.id}`);
        await this.loaderService.installLoader(mcVersion, loaderType, loaderVersion, onProgress);
        return;
      }
    }

    // Старый обработчик сохранял JSON до выполнения Patcher, даже если JVM не стартовала.
    const brokenAndroidOverlay = loaderType === 'optifine' && this.options.android && (
      current.libraries.some(lib => lib.name.startsWith('optifine:OptiFine:')) ||
      !fs.existsSync(versionJsonPath.replace(/\.json$/, '.jar'))
    );
    if (loaderType === "optifine" && (brokenAndroidOverlay || this.shouldRepairOptifineProfile(current))) {
      await this.loaderService.installLoader(mcVersion, loaderType, loaderVersion, onProgress);
      return;
    }

    if (loaderType === "liteloader" && this.shouldRepairLiteLoaderProfile(current)) {
      await this.loaderService.installLoader(mcVersion, loaderType, loaderVersion, onProgress);
      return;
    }
  }

  private readVersionJson(versionJsonPath: string): VersionJson {
    return JSON.parse(fs.readFileSync(versionJsonPath, "utf-8")) as VersionJson;
  }

  private getVersionJsonPath(profileName: string): string {
    return path.join(getVersionDir(this.options.resourceDir ?? this.options.gameDir, profileName), `${profileName}.json`);
  }

  private shouldRepairOptifineProfile(versionJson: VersionJson): boolean {
    return checkRepairOptifine(versionJson, this.osInfo);
  }

  private shouldRepairLiteLoaderProfile(versionJson: VersionJson): boolean {
    return checkRepairLiteLoader(versionJson);
  }

  private ensureLauncherProfiles(): void {
    const launcherProfilesPath = path.join(this.options.gameDir, "launcher_profiles.json");
    if (!fs.existsSync(launcherProfilesPath)) {
      fs.writeFileSync(launcherProfilesPath, JSON.stringify({ profiles: {} }, null, 2));
    }
  }

  private logJavaRuntime(runtime: any): void {
    console.log(`Resolved Java runtime ready: ${runtime.path} (version ${runtime.version}, vendor ${runtime.vendor})`);
  }
}
