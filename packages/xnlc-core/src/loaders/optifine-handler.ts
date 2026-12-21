// ============================================================
// XNLC — OptiFine Handler
// Ports OptiFine install flow to XNLC
// ============================================================

import * as fs from "fs";
import * as path from "path";
import { execFileSync } from "child_process";
import { randomUUID } from 'node:crypto';
import type { AndroidTarget } from '../install/android-artifacts.js';
import { androidPlan } from '../launch/android-runtime.js';
import { getRequiredJavaVersion } from '../utils/index.js';
import type {
  LoaderInstallResult,
  DownloadProgressCallback,
  VersionJson,
  VersionJsonLibrary,
  InstallationPhase,
} from "../types/index.js";
import { Downloader } from "../install/downloader.js";
import { MetaClient } from "../meta/meta-client.js";
import { ensureDirSync, getLibraryDir, getVersionDir } from "../utils/index.js";
import { URLS } from "../constants/urls.js";
import { listArchiveEntries, readArchiveEntry, readArchiveEntryText } from "@xnlc/archives";
import type { ILoaderHandler } from "./types.js";
import { PROFILE_REVISION } from "../launch/profile-builder.js";

const launchwrapperUrl = () => `${URLS.official.mojang.libraries}/net/minecraft/launchwrapper/1.12/launchwrapper-1.12.jar`;
const LAUNCHWRAPPER_PATH = "net/minecraft/launchwrapper/1.12/launchwrapper-1.12.jar";
const MAIN_CLASS = "net.minecraft.launchwrapper.Launch";

const OPTIFINE_FILE_RE = /(?:preview_)?OptiFine_(\d+\.\d+(?:\.\d+)?)_([A-Z0-9_]+?)_([A-Z0-9]+)\.jar/i;

export interface OptifineVersion {
  mcVersion: string;
  edition: string;
  release: string;
  filename: string;
  downloadUrl: string;
  isPreview: boolean;
}

interface OptifineInstallerInfo {
  mcVersion: string;
  edition: string;
  release: string;
  filename: string;
  downloadUrl: string;
  isPreview: boolean;
  launchWrapperVersion?: string;
}

export function parseOptifineFilename(name: string): Omit<OptifineVersion, "downloadUrl"> | null {
  const match = name.match(OPTIFINE_FILE_RE);
  if (!match) return null;

  return {
    mcVersion: match[1]!,
    edition: match[2]!,
    release: match[3]!,
    filename: name,
    isPreview: name.startsWith("preview_"),
  };
}

export function optifineVersionId(mcVersion: string, filename: string): string {
  const parsed = parseOptifineFilename(filename);
  if (!parsed) {
    throw new Error(`Invalid OptiFine filename: ${filename}`);
  }
  if (parsed.mcVersion !== mcVersion) {
    throw new Error(`OptiFine filename Minecraft mismatch: expected ${mcVersion}, got ${parsed.mcVersion}`);
  }
  return `${mcVersion}-OptiFine_${parsed.edition}_${parsed.release}`;
}

export class OptifineHandler implements ILoaderHandler {
  private javaPath = "java";

  setJavaPath(javaPath: string): void {
    this.javaPath = javaPath;
  }
  constructor(
    private downloader: Downloader,
    private metaClient: MetaClient,
    private gameDir: string,
    private android?: AndroidTarget,
  ) {}

  /**
   * Fetch the OptiFine downloads page once and return all unique
   * Minecraft versions that have at least one OptiFine build available
   * (e.g. "1.7.10", "1.12.2", "1.16.5", …).
   *
   * Ported from optifine-utils getVersions() — single HTTP request
   * instead of per-mc-version polling.
   */
  async getSupportedVersions(): Promise<string[]> {
    const res = await fetch(URLS.official.optifine.downloads);
    if (!res.ok) {
      throw new Error(`Failed to fetch OptiFine downloads: ${res.status}`);
    }

    const html = await res.text();
    const linkRe = /adloadx\?f=([^"&]+)/g;
    const seen = new Set<string>();
    const mcVersions: string[] = [];

    let match: RegExpExecArray | null;
    while ((match = linkRe.exec(html)) !== null) {
      const raw = decodeURIComponent(match[1]!);
      const parsed = parseOptifineFilename(raw);
      if (!parsed) continue;

      if (!seen.has(parsed.mcVersion)) {
        seen.add(parsed.mcVersion);
        mcVersions.push(parsed.mcVersion);
      }
    }

    return mcVersions;
  }

  /**
   * Fetch the OptiFine downloads page once and return ALL available
   * OptiFine builds across every Minecraft version.
   *
   * Ported from optifine-utils getVersions() — single HTTP request.
   */
  async getAllVersions(): Promise<OptifineVersion[]> {
    const res = await fetch(URLS.official.optifine.downloads);
    if (!res.ok) {
      throw new Error(`Failed to fetch OptiFine downloads: ${res.status}`);
    }

    const html = await res.text();
    const linkRe = /adloadx\?f=([^"&]+)/g;
    const seen = new Set<string>();
    const versions: OptifineVersion[] = [];

    let match: RegExpExecArray | null;
    while ((match = linkRe.exec(html)) !== null) {
      const raw = decodeURIComponent(match[1]!);
      if (seen.has(raw)) continue;
      seen.add(raw);

      const parsed = parseOptifineFilename(raw);
      if (!parsed) continue;

      versions.push({
        ...parsed,
        downloadUrl: `${URLS.official.optifine.root}/download?f=${encodeURIComponent(raw)}`,
      });
    }

    return versions;
  }

  async getOptifineVersions(mcVersion: string): Promise<OptifineVersion[]> {
    const res = await fetch(URLS.official.optifine.downloads);
    if (!res.ok) {
      throw new Error(`Failed to fetch OptiFine downloads: ${res.status}`);
    }

    const html = await res.text();
    const linkRe = /adloadx\?f=([^"&]+)/g;
    const seen = new Set<string>();
    const versions: OptifineVersion[] = [];

    let match: RegExpExecArray | null;
    while ((match = linkRe.exec(html)) !== null) {
      const raw = decodeURIComponent(match[1]!);
      if (seen.has(raw)) continue;
      seen.add(raw);

      const parsed = parseOptifineFilename(raw);
      if (!parsed || parsed.mcVersion !== mcVersion) continue;

      versions.push({
        ...parsed,
        downloadUrl: `${URLS.official.optifine.root}/download?f=${encodeURIComponent(raw)}`,
      });
    }

    return versions;
  }

  async getOptifineRecommended(mcVersion: string): Promise<OptifineVersion | undefined> {
    return this.findVersion(mcVersion, (version) => !version.isPreview);
  }

  async getLatestVersion(mcVersion: string): Promise<OptifineVersion | undefined> {
    return this.findVersion(mcVersion, () => true);
  }

  private withPhase(phase: InstallationPhase, onProgress?: DownloadProgressCallback): DownloadProgressCallback | undefined {
    if (!onProgress) return undefined;
    return (progress) => onProgress({ ...progress, installationPhase: phase });
  }

  async install(
    mcVersion: string,
    loaderVersion: string,
    onProgress?: DownloadProgressCallback,
  ): Promise<LoaderInstallResult> {
    const info = await this.resolveInstallerInfo(mcVersion, loaderVersion);
    const profileName = optifineVersionId(info.mcVersion, info.filename);
    const versionDir = getVersionDir(this.gameDir, profileName);
    ensureDirSync(versionDir);
    const installerDest = await this.ensureInstallerDownloaded(info, this.withPhase("downloading-installer", onProgress));

    info.launchWrapperVersion = await this.detectLaunchwrapperVersion(installerDest, info.launchWrapperVersion);

    const vanilla = await this.metaClient.fetchVersionJson(mcVersion);
    const vanillaClientPath = await this.ensureVanillaClientJar(mcVersion, vanilla, this.withPhase("downloading-client", onProgress));

    const versionJson = this.buildVersionJson(info, vanilla);
    const versionJsonPath = path.join(versionDir, `${profileName}.json`);
    await this.extractBundledLaunchwrapper(installerDest, info.launchWrapperVersion);
    const output = path.join(versionDir, `${profileName}.jar`);
    if (this.android) {
      await this.patchAndroid(installerDest, vanillaClientPath, output, vanilla, onProgress);
      // В classpath должен попасть обработанный JAR перед vanilla, а не копия installer.
      versionJson.libraries = versionJson.libraries.filter(l => !l.name.startsWith('optifine:OptiFine:'));
    } else {
      await this.patchClientJar(installerDest, vanillaClientPath, output);
    }
    fs.writeFileSync(versionJsonPath, JSON.stringify(versionJson, null, 2));

    return {
      versionJson,
      versionId: profileName,
    };
  }

  private async ensureInstallerDownloaded(
    info: OptifineInstallerInfo,
    onProgress?: DownloadProgressCallback,
  ): Promise<string> {
    const installerDest = path.join(this.gameDir, "installers", "optifine", info.filename);
    ensureDirSync(path.dirname(installerDest));
    if (!fs.existsSync(installerDest)) {
      await this.downloader.download({
        url: info.downloadUrl,
        dest: installerDest,
        onProgress,
      });
    }
    return installerDest;
  }

  private async ensureVanillaClientJar(
    mcVersion: string,
    vanilla: VersionJson,
    onProgress?: DownloadProgressCallback,
  ): Promise<string> {
    const vanillaClientPath = path.join(getVersionDir(this.gameDir, mcVersion), `${mcVersion}.jar`);
    ensureDirSync(path.dirname(vanillaClientPath));
    if (fs.existsSync(vanillaClientPath)) {
      return vanillaClientPath;
    }

    const clientUrl = vanilla.downloads?.client?.url;
    if (!clientUrl) {
      throw new Error(`No vanilla client download found for Minecraft ${mcVersion}`);
    }

    await this.downloader.download({
      url: clientUrl,
      dest: vanillaClientPath,
      sha1: vanilla.downloads?.client?.sha1,
      size: vanilla.downloads?.client?.size,
      onProgress,
    });

    return vanillaClientPath;
  }

  private async resolveInstallerInfo(mcVersion: string, loaderVersion: string): Promise<OptifineInstallerInfo> {
    const versions = await this.getOptifineVersions(mcVersion);
    const matched = versions.find((version) =>
      version.filename === loaderVersion
      || `${version.edition}_${version.release}` === loaderVersion
      || version.release === loaderVersion,
    );
    if (matched) return { ...matched };

    const parsed = parseOptifineFilename(loaderVersion);
    if (parsed && parsed.mcVersion === mcVersion) {
      return {
        ...parsed,
        downloadUrl: `${URLS.official.optifine.root}/download?f=${encodeURIComponent(loaderVersion)}`,
        launchWrapperVersion: undefined,
      };
    }

    throw new Error(`OptiFine version not found for Minecraft ${mcVersion}: ${loaderVersion}`);
  }

  private async findVersion(
    mcVersion: string,
    predicate: (version: OptifineVersion) => boolean,
  ): Promise<OptifineVersion | undefined> {
    return (await this.getOptifineVersions(mcVersion)).find(predicate);
  }

  private async extractBundledLaunchwrapper(installerJar: string, launchWrapperVersion?: string): Promise<void> {
    const bundleVersion = launchWrapperVersion?.trim();
    const candidates = bundleVersion
      ? [
          `launchwrapper-of-${bundleVersion}.jar`,
          `optifine/launchwrapper-of-${bundleVersion}.jar`,
        ]
      : [];
    if (bundleVersion === '2.0') candidates.push('launchwrapper-2.0.jar');
    candidates.push(
      "launchwrapper-of.jar",
      "optifine/launchwrapper-of.jar",
    );

    // Установщик OptiFine — обычный ZIP: каталог читается без распаковки.
    const names = new Set(
      (await listArchiveEntries(installerJar)).filter((entry) => !entry.directory).map((entry) => entry.name),
    );
    const entryName = candidates.find((name) => names.has(name));
    if (!entryName) {
      return;
    }

    const versionFromEntry = entryName.match(/launchwrapper-of-([^.]+)\.jar$/)?.[1]?.trim();
    const resolvedVersion = bundleVersion || versionFromEntry;
    const dest = resolvedVersion
      ? path.join(getLibraryDir(this.gameDir), "optifine", "launchwrapper", resolvedVersion, `launchwrapper-${resolvedVersion}.jar`)
      : path.join(getLibraryDir(this.gameDir), LAUNCHWRAPPER_PATH);

    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    if (await fs.promises.access(dest).then(() => true, () => false)) return;
    const data = await readArchiveEntry(installerJar, entryName);
    if (data) await fs.promises.writeFile(dest, data);
  }

  private async detectLaunchwrapperVersion(installerJar: string, fallback?: string): Promise<string | undefined> {
    const names = (await listArchiveEntries(installerJar))
      .filter((entry) => !entry.directory)
      .map((entry) => entry.name);

    const versionName = ["launchwrapper-of.txt", "optifine/launchwrapper-of.txt"]
      .find((name) => names.includes(name));
    if (versionName) {
      const version = (await readArchiveEntryText(installerJar, versionName))?.trim();
      if (version && /^[\w-]+(?:\.[\w-]+)*$/.test(version) && names.some(n => n === `launchwrapper-of-${version}.jar` || n === `optifine/launchwrapper-of-${version}.jar`)) {
        return version;
      }
    }

    const bundledJar = names.find((name) => /^(?:optifine\/)?launchwrapper-of-[\w.-]+\.jar$/.test(name));
    const versionFromEntry = bundledJar?.match(/launchwrapper-of-([\w-]+(?:\.[\w-]+)*)\.jar$/)?.[1];
    return versionFromEntry || (names.includes('launchwrapper-2.0.jar') ? '2.0' : fallback);
  }

  private buildVersionJson(info: OptifineInstallerInfo, vanilla: VersionJson): VersionJson {
    const id = optifineVersionId(info.mcVersion, info.filename);
    const isLegacy = !!vanilla.minecraftArguments;
    const tweakClass = "optifine.OptiFineTweaker";

    return {
      ...vanilla,
      id,
      inheritsFrom: info.mcVersion,
      mainClass: MAIN_CLASS,
      jar: id,
      xnlcJarIsOverlay: true,
      xnlcProfileRevision: PROFILE_REVISION,
      // Профиль содержит копию библиотек базовой версии (`...vanilla`), поэтому
      // без маркера обновление метадаты Minecraft до него не доходило бы.
      xnlcBaseMetaSha1: vanilla.xnlcSourceSha1,
      type: "release",
      javaVersion: isLegacy
        ? { component: "jre-legacy", majorVersion: 8 }
        : vanilla.javaVersion,
      minecraftArguments: isLegacy
        ? `${vanilla.minecraftArguments ?? ""} --tweakClass ${tweakClass}`.trim()
        : undefined,
      arguments: !isLegacy
        ? {
            game: ["--tweakClass", tweakClass],
          }
        : undefined,
      libraries: [
        this.buildOptifineLibrary(info),
        this.buildLaunchwrapperLibrary(info.launchWrapperVersion),
        ...(vanilla.libraries ?? []),
      ],
    };
  }

  private buildOptifineLibrary(info: OptifineInstallerInfo): VersionJsonLibrary {
    const version = `${info.mcVersion}_${info.edition}_${info.release}`;
    return {
      name: `optifine:OptiFine:${version}`,
      downloads: {
        artifact: {
          url: info.downloadUrl,
          path: path.join("optifine", "OptiFine", version, `OptiFine-${version}.jar`),
          sha1: "",
          size: 0,
        },
      },
    };
  }

  private buildLaunchwrapperLibrary(launchWrapperVersion?: string): VersionJsonLibrary {
    if (!launchWrapperVersion) {
      return {
        name: "net.minecraft:launchwrapper:1.12",
        downloads: {
          artifact: {
            url: launchwrapperUrl(),
            path: LAUNCHWRAPPER_PATH,
            sha1: "",
            size: 0,
          },
        },
      };
    }

    return {
      name: `optifine:launchwrapper:${launchWrapperVersion}`,
      downloads: {
        artifact: {
          url: launchwrapperUrl(),
          path: path.join("optifine", "launchwrapper", launchWrapperVersion, `launchwrapper-${launchWrapperVersion}.jar`),
          sha1: "",
          size: 0,
        },
      },
    };
  }

  private async patchAndroid(installer: string, client: string, output: string, vanilla: VersionJson, progress?: DownloadProgressCallback) {
    const target = this.android!;
    const stage = `${output}.${randomUUID()}.jar`;
    try {
      const entries = await listArchiveEntries(installer);
      if (entries.some(e => e.name === 'optifine/Patcher.class')) {
        if (!target.runInstaller) throw new Error('Android installer JVM unavailable');
        const names = vanilla.libraries.map(l => l.name);
        const plan = androidPlan(this.gameDir, getRequiredJavaVersion(vanilla), ['-Xmx1024M','-cp',installer],
          'optifine.Patcher', [client,installer,stage], names, target.root, names,
          target.javaRuntime?.major ?? target.java, target.javaRuntime?.home);
        await target.runInstaller(plan, names, progress);
      } else {
        await fs.promises.copyFile(installer,stage);
      }
      if (!(await listArchiveEntries(stage)).some(e => e.name === 'optifine/OptiFineTweaker.class')) {
        throw new Error('Invalid OptiFine overlay: missing OptiFineTweaker');
      }
      await fs.promises.rename(stage,output);
    } finally {
      await fs.promises.rm(stage,{force:true});
    }
  }

  private async patchClientJar(installerJar: string, vanillaClientJar: string, outputJar: string): Promise<void> {
    if (fs.existsSync(outputJar)) {
      return;
    }

    const javaPath = this.javaPath;
    execFileSync(javaPath, [
      "-cp",
      installerJar,
      "optifine.Patcher",
      vanillaClientJar,
      installerJar,
      outputJar,
    ], {
      stdio: "inherit",
      timeout: 300000,
    });

    if (!fs.existsSync(outputJar)) {
      throw new Error("OptiFine patcher completed but output jar was not created");
    }
  }
}
