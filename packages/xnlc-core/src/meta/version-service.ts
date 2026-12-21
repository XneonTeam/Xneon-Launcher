// ============================================================
// XNLC — Version Service
// Handles vanilla version discovery, downloading, and preparation
// Extracted from xnlc.ts monolith
// ============================================================

import * as path from "path";
import * as fs from "fs";
import {
  OSInfo,
  MojangVersionEntry,
  VersionJson,
  DownloadProgressCallback,
} from "../types/index.js";
import { MetaClient } from "./meta-client.js";
import { VersionResolver } from "./version-resolver.js";
import { Downloader } from "../install/downloader.js";
import { LibrariesManager } from "../install/libraries-manager.js";
import { AssetsManager } from "../install/assets-manager.js";
import { androidArtifacts, androidCustomJavaTargetReady, androidJavaReady, prepareArtifacts, prepareAndroidJava, type AndroidTarget } from '../install/android-artifacts.js';
import { androidVersion, androidVersions } from '../launch/android-runtime.js';
import { getRequiredJavaVersion } from '../utils/index.js';
import { getVersionDir, ensureDirSync } from "../utils/index.js";
import {
  PreparationPlan,
  ProgressTracker,
  withStage,
  resolveVersionId,
} from "../utils/shared-helpers.js";

export class XnlcVersionService {
  constructor(
    private metaClient: MetaClient,
    private versionResolver: VersionResolver,
    private downloader: Downloader,
    private librariesManager: LibrariesManager,
    private assetsManager: AssetsManager,
    private gameDir: string,
    private osInfo: OSInfo,
    private instanceDir = gameDir,
    private android?: AndroidTarget,
  ) {}

  // ---------- Version Discovery ----------

  async getMojangVersions(): Promise<MojangVersionEntry[]> {
    return this.metaClient.getAllVersions();
  }

  async getLatestRelease(): Promise<string> {
    return this.metaClient.getLatestRelease();
  }

  async getLatestSnapshot(): Promise<string> {
    return this.metaClient.getLatestSnapshot();
  }

  // ---------- Download & Install ----------

  async downloadVanilla(mcVersion: string, onProgress?: DownloadProgressCallback): Promise<VersionJson> {
    const versionJson = await this.versionResolver.resolveVersion(mcVersion, this.osInfo);
    if (this.android) {
      const dir = getVersionDir(this.gameDir, mcVersion);
      ensureDirSync(dir);
      fs.writeFileSync(path.join(dir, `${mcVersion}.json`), JSON.stringify(versionJson, null, 2));
      await this.installResolved(versionJson, onProgress);
      return versionJson;
    }
    const plan = await this.buildPreparationPlan(versionJson, mcVersion);
    const tracker = new ProgressTracker(plan, onProgress);

    // Download client jar
    const clientDownload = versionJson.downloads?.client;
    if (clientDownload?.url) {
      const versionDir = getVersionDir(this.gameDir, mcVersion);
      ensureDirSync(versionDir);
      const clientDest = path.join(versionDir, `${mcVersion}.jar`);

      await this.downloader.download({
        url: clientDownload.url,
        dest: clientDest,
        sha1: clientDownload.sha1,
        size: clientDownload.size,
        onProgress: withStage("game", tracker.onProgress),
      });
    }

    // Write version.json
    const versionDir = getVersionDir(this.gameDir, mcVersion);
    ensureDirSync(versionDir);
    const versionJsonPath = path.join(versionDir, `${mcVersion}.json`);
    fs.writeFileSync(versionJsonPath, JSON.stringify(versionJson, null, 2));

    // Download libraries
    await this.librariesManager.downloadLibraries(versionJson, withStage("libraries", tracker.onProgress));

    // Download assets
    await this.assetsManager.downloadAssets(versionJson, this.gameDir, withStage("assets", tracker.onProgress), this.instanceDir);

    return versionJson;
  }

  async installResolved(merged: VersionJson, onProgress?: DownloadProgressCallback) {
    const plan = await this.buildPreparationPlan(merged);
    const tracker = new ProgressTracker(plan, onProgress);
    const version = androidVersion(merged, true);
    await this.ensureClientJar(version, withStage('game', tracker.onProgress));
    await this.librariesManager.downloadLibraries(version, withStage('libraries', tracker.onProgress));
    await this.assetsManager.downloadAssets(version, this.gameDir, withStage('assets', tracker.onProgress), this.instanceDir);
    await this.finishPreparation(plan, tracker);
  }

  async finishPreparation(plan: PreparationPlan, tracker: ProgressTracker) {
    if (!this.android || !plan.android) return;
    const { java, javaHome, files } = plan.android;
    await prepareArtifacts(this.android.root, files, this.downloader, tracker.onProgress);
    if (!javaHome) {
      tracker.onProgress({type:'libraries', fileName:`jre-${java}`, downloaded:0, total:0, percent:0});
      await prepareAndroidJava(this.android, java);
    }
    tracker.finishAndroid();
  }

  async buildPreparationPlan(versionJson: VersionJson, versionIdOverride?: string): Promise<PreparationPlan> {
    let android: PreparationPlan['android'];
    if (this.android) {
      const names = versionJson.libraries.map(lib => lib.name);
      const runtime = this.android.javaRuntime;
      const {java, lwjgl} = androidVersions(getRequiredJavaVersion(versionJson), names, runtime?.major ?? this.android.java);
      const ready = runtime ? await androidCustomJavaTargetReady(this.android) : await androidJavaReady(this.android,java);
      if (runtime && !ready) throw new Error(`Android Java runtime is missing or invalid: ${runtime.name}`);
      versionJson = androidVersion(versionJson, true);
      const files = androidArtifacts(java, lwjgl, this.android.renderer, versionJson.libraries.map(lib => lib.name), this.android.turnip);
      android = {java, ...(runtime ? {javaHome: runtime.home} : {}), files:ready ? files.filter(f => !f.source.includes('/runtimes/jre-')) : files};
    }
    const vanillaMeta = this.countVanillaMeta(versionJson, versionIdOverride);
    const libraries = {
      totalFiles: this.librariesManager.countTotalFiles(versionJson),
      totalBytes: this.librariesManager.countTotalSize(versionJson),
    };
    const assets = {
      totalFiles: await this.assetsManager.countAssets(versionJson, this.gameDir),
      totalBytes: await this.assetsManager.countTotalSize(versionJson, this.gameDir),
    };

    const plan: PreparationPlan = {
      totalFiles: vanillaMeta.totalFiles + libraries.totalFiles + assets.totalFiles,
      totalBytes: vanillaMeta.totalBytes + libraries.totalBytes + assets.totalBytes,
    };
    if (android) {
      plan.android = android;
      plan.totalFiles += android.files.length + (android.javaHome ? 0 : 1);
      plan.totalBytes += android.files.reduce((sum, file) => sum + file.size, 0);
    }
    console.log(`Preparation plan for ${resolveVersionId(versionJson, versionIdOverride)}: gameFiles=${vanillaMeta.totalFiles} libraryFiles=${libraries.totalFiles} assetFiles=${assets.totalFiles} totalFiles=${plan.totalFiles} totalBytes=${plan.totalBytes}`);
    return plan;
  }

  private countVanillaMeta(versionJson: VersionJson, versionIdOverride?: string): PreparationPlan {
    let totalFiles = 0;
    let totalBytes = 0;
    const versionId = versionJson.jar ?? resolveVersionId(versionJson, versionIdOverride);

    const clientDownload = versionJson.downloads?.client;
    if (clientDownload?.url) {
      const clientDest = path.join(getVersionDir(this.gameDir, versionId), `${versionId}.jar`);
      if (!fs.existsSync(clientDest)) {
        totalFiles += 1;
        totalBytes += clientDownload.size ?? 0;
      }
    }

    return { totalFiles, totalBytes };
  }

  async ensureClientJar(
    versionJson: VersionJson,
    onProgress?: DownloadProgressCallback,
  ): Promise<void> {
    const clientDownload = versionJson.downloads?.client;
    if (!clientDownload?.url) {
      return;
    }

    const versionId = versionJson.jar ?? resolveVersionId(versionJson);
    const versionDir = getVersionDir(this.gameDir, versionId);
    ensureDirSync(versionDir);

    const clientDest = path.join(versionDir, `${versionId}.jar`);
    // Явный собственный JAR наследуемой версии (например результат OptiFine
    // Patcher) не должен проверяться по размеру и хэшу ванильного downloads.client.
    if (versionJson.jar && versionJson.inheritsFrom && versionJson.jar !== versionJson.inheritsFrom && fs.existsSync(clientDest)) return;
    await this.downloader.download({
      url: clientDownload.url,
      dest: clientDest,
      sha1: clientDownload.sha1,
      size: clientDownload.size,
      onProgress,
    });
  }

  async ensureBaseVanillaInstalled(
    mcVersion: string,
    onProgress?: DownloadProgressCallback,
  ): Promise<void> {
    const baseVersionDir = getVersionDir(this.gameDir, mcVersion);
    const baseVersionJsonPath = path.join(baseVersionDir, `${mcVersion}.json`);
    const baseClientJarPath = path.join(baseVersionDir, `${mcVersion}.jar`);

    if (fs.existsSync(baseVersionJsonPath) && fs.existsSync(baseClientJarPath)) {
      const normalized = await this.versionResolver.resolveVersion(mcVersion, this.osInfo);
      fs.writeFileSync(baseVersionJsonPath, JSON.stringify(normalized, null, 2));
      return;
    }

    if (this.android) {
      // Установщику загрузчика нужен базовый клиент. Зависимости выбираются по итоговому JSON.
      const base = await this.versionResolver.resolveVersion(mcVersion, this.osInfo);
      ensureDirSync(baseVersionDir);
      fs.writeFileSync(baseVersionJsonPath, JSON.stringify(base, null, 2));
      await this.ensureClientJar(base, withStage('game', onProgress));
      return;
    }
    await this.downloadVanilla(mcVersion, onProgress);
  }

  /**
   * sha1 актуальной метадаты версии из манифеста Mojang. null — сети нет или
   * версия вне манифеста, тогда сверять профиль нечем.
   */
  async getVersionMetadataSha1(mcVersion: string): Promise<string | null> {
    const entry = await this.metaClient.getVersionEntry(mcVersion).catch(() => undefined);
    return entry?.sha1 ?? null;
  }

  /**
   * Обновляет манифест версий перед запуском, чтобы правки Mojang (например,
   * замена уязвимой библиотеки) доходили до установленной сборки сразу.
   * false — сети нет, остальные проверки при запуске сеть не трогают.
   */
  async revalidateVersionManifest(): Promise<boolean> {
    return this.metaClient.revalidateManifest();
  }
}
