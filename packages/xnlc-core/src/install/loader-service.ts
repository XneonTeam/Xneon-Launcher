// ============================================================
// XNLC — Loader Service
// Handles mod loader version queries, installation, and resolution
// Extracted from xnlc.ts monolith
// ============================================================

import * as fs from "fs";
import {
  OSInfo,
  LoaderType,
  VersionSelection,
  VersionJson,
  DownloadProgressCallback,
  LoaderInstallResult,
  InstallationPhase,
} from "../types/index.js";
import { LoaderResolver } from "../loaders/loader-resolver.js";
import { parseOptifineFilename, OptifineVersion } from "../loaders/optifine-handler.js";
import {
  getRequiredJavaVersion as resolveJavaVersion,
} from "../utils/index.js";
import { VersionResolver } from "../meta/version-resolver.js";
import { getLoaderMetaClient } from "../meta/loader-meta-client-singleton.js";
import { compareVersionParts } from "../utils/shared-helpers.js";

/**
 * Результат разрешения выбора загрузчика. `loaderVersionChanged` нужен
 * вызывающей стороне, чтобы сохранить подобранную версию в сборку: иначе в БД
 * остаётся несовместимая версия от прежней версии Minecraft.
 */
export interface LoaderSelectionResolution {
  selection: VersionSelection;
  loaderVersionChanged: boolean;
  previousLoaderVersion?: string;
}

export interface LoaderSelectionOptions {
  /**
   * Не ходить в сеть за индексами каталога метаданных. Нужно, когда проверка манифеста
   * Mojang уже показала, что интернета нет: запуск не должен ждать таймауты.
   */
  skipNetworkChecks?: boolean;
}

/** Компонент каталога метаданных, которым представлен загрузчик. */
const LOADER_META_UID: Partial<Record<LoaderType, string>> = {
  forge: "net.minecraftforge",
  neoforge: "net.neoforged",
  liteloader: "com.mumfrey.liteloader",
  fabric: "net.fabricmc.fabric-loader",
  "fabric-legacy": "net.fabricmc.fabric-loader",
  quilt: "org.quiltmc.quilt-loader",
};

export class XnlcLoaderService {
  setInstallerJava(javaPath: string): void {
    this.loaderResolver.getOptifineHandler().setJavaPath(javaPath);
  }
  constructor(
    private loaderResolver: LoaderResolver,
    private versionResolver: VersionResolver,
    private osInfo: OSInfo,
  ) {}

  // ---------- Loader Version Queries ----------

  async getNeoForgeVersions(mcVersion: string): Promise<string[]> {
    return this.loaderResolver.getNeoForgeHandler().getVersions(mcVersion);
  }

  async getNeoForgeSupportedVersions(): Promise<string[]> {
    return this.loaderResolver.getNeoForgeHandler().getSupportedMinecraftVersions();
  }

  async getForgeSupportedVersions(): Promise<string[]> {
    return (await this.loaderResolver.getForgeHandler().getSupportedMinecraftVersions()) || [];
  }

  async getNeoForgeRecommended(mcVersion: string): Promise<string | undefined> {
    return (await this.loaderResolver.getNeoForgeHandler().getRecommendedVersion(mcVersion)) || undefined;
  }

  async getForgeVersions(mcVersion: string): Promise<string[]> {
    return this.loaderResolver.getForgeHandler().getVersions(mcVersion);
  }

  async getForgeRecommended(mcVersion: string): Promise<string | undefined> {
    return (await this.loaderResolver.getForgeHandler().getRecommendedVersion(mcVersion)) || undefined;
  }

  async getFabricGameVersions(): Promise<string[]> {
    return this.loaderResolver.getFabricHandler().getGameVersions();
  }

  async getFabricLoaderVersions(mcVersion: string): Promise<string[]> {
    return this.loaderResolver.getFabricHandler().getLoaderVersionsForGame(mcVersion);
  }

  async getQuiltGameVersions(): Promise<string[]> {
    return this.loaderResolver.getQuiltHandler().getGameVersions();
  }

  async getLiteLoaderVersions(mcVersion: string): Promise<string[]> {
    return this.loaderResolver.getLiteLoaderHandler().getVersions(mcVersion);
  }

  async getLiteLoaderSupportedVersions(): Promise<string[]> {
    return this.loaderResolver.getLiteLoaderHandler().getSupportedMinecraftVersions();
  }

  async getLiteLoaderRecommended(mcVersion: string): Promise<string | undefined> {
    return (await this.loaderResolver.getLiteLoaderHandler().getRecommendedVersion(mcVersion)) || undefined;
  }

  async getQuiltLoaderVersions(mcVersion: string): Promise<string[]> {
    return this.loaderResolver.getQuiltHandler().getLoaderVersionsForGame(mcVersion);
  }

  async getOptifineVersions(mcVersion: string): Promise<OptifineVersion[]> {
    return this.loaderResolver.getOptifineHandler().getOptifineVersions(mcVersion);
  }

  async getOptifineSupportedVersions(): Promise<string[]> {
    return this.loaderResolver.getOptifineHandler().getSupportedVersions();
  }

  async getOptifineAllVersions(): Promise<OptifineVersion[]> {
    return this.loaderResolver.getOptifineHandler().getAllVersions();
  }

  async getOptifineRecommended(mcVersion: string): Promise<OptifineVersion | undefined> {
    return this.loaderResolver.getOptifineHandler().getOptifineRecommended(mcVersion);
  }

  async getCustomVersions(): Promise<string[]> {
    return this.loaderResolver.getCustomVersionHandler().listCustomVersions();
  }

  // ---------- Loader Installation ----------

  private getLoaderInstallationPhase(loaderType: LoaderType): InstallationPhase {
    switch (loaderType) {
      case "neoforge":
        return "installing-loader";
      case "fabric":
      case "fabric-legacy":
      case "liteloader":
      case "quilt":
        return "downloading-libraries";
      case "optifine":
        return "installing-loader";
      default:
        return "installing";
    }
  }

  async installLoader(
    mcVersion: string,
    loaderType: LoaderType,
    loaderVersion: string,
    onProgress?: DownloadProgressCallback,
  ): Promise<LoaderInstallResult> {
    const actualLoaderType = this.loaderResolver.determineLoaderType(mcVersion, loaderType, loaderVersion);
    const installPhase = this.getLoaderInstallationPhase(actualLoaderType);
    
    onProgress?.({
      type: actualLoaderType,
      installationPhase: installPhase,
      percent: 0,
    });

    return this.loaderResolver.installLoader(
      mcVersion,
      actualLoaderType,
      loaderVersion,
      onProgress,
    );
  }

  // ---------- Version Resolution ----------

  async resolveSelection(
    selection: VersionSelection,
    options: LoaderSelectionOptions = {},
  ): Promise<VersionSelection> {
    return (await this.resolveSelectionWithReport(selection, options)).selection;
  }

  /**
   * Разрешает выбор и сообщает, пришлось ли заменить версию загрузчика.
   *
   * При смене версии Minecraft в UI меняется только `version`, а `loaderVersion`
   * остаётся от прежней версии. Для Forge/NeoForge/LiteLoader это отказ
   * установки («requires Minecraft …»), для Fabric/Quilt — профиль на
   * несуществующем intermediary.
   */
  async resolveSelectionWithReport(
    selection: VersionSelection,
    options: LoaderSelectionOptions = {},
  ): Promise<LoaderSelectionResolution> {
    const loaderType = selection.loaderType ?? "vanilla";
    if (loaderType === "vanilla" || loaderType === "custom") {
      return { selection: { ...selection, loaderType }, loaderVersionChanged: false };
    }

    const requestedVersion = (selection.loaderVersion ?? "").trim();
    if (!requestedVersion) {
      const fallback = await this.resolveDefaultLoaderVersion(selection.mcVersion, loaderType);
      return {
        selection: { ...selection, loaderType, loaderVersion: fallback },
        loaderVersionChanged: false,
      };
    }

    if (await this.isLoaderVersionCompatible(loaderType, requestedVersion, selection.mcVersion, options)) {
      const normalized = await this.normalizeExplicitLoaderSelection({ ...selection, loaderType });
      const changed = (normalized.loaderVersion ?? "") !== requestedVersion;
      return {
        selection: normalized,
        loaderVersionChanged: changed,
        previousLoaderVersion: changed ? requestedVersion : undefined,
      };
    }

    const fallback = await this.tryResolveFallbackLoaderVersion(
      loaderType,
      requestedVersion,
      selection.mcVersion,
    );
    if (!fallback) {
      return { selection: { ...selection, loaderType }, loaderVersionChanged: false };
    }
    console.log(
      `[LoaderService] ${loaderType} ${requestedVersion} несовместим с Minecraft ${selection.mcVersion}; использую ${fallback}`,
    );
    return {
      selection: { ...selection, loaderType, loaderVersion: fallback },
      loaderVersionChanged: true,
      previousLoaderVersion: requestedVersion,
    };
  }

  /**
   * Совместима ли конкретная версия загрузчика с версией Minecraft.
   *
   * Если индекс компонента недоступен (офлайн), возвращаем true: блокировать
   * запуск уже установленной сборки из-за сети нельзя.
   */
  async isLoaderVersionCompatible(
    loaderType: LoaderType,
    loaderVersion: string,
    mcVersion: string,
    options: LoaderSelectionOptions = {},
  ): Promise<boolean> {
    if (loaderType === "optifine") {
      const parsed = parseOptifineFilename(loaderVersion);
      return parsed ? parsed.mcVersion === mcVersion : true;
    }

    if (options.skipNetworkChecks) return true;

    const uid = LOADER_META_UID[loaderType];
    if (!uid) return true;

    // Fabric и Quilt не привязаны к версии MC: их зависимость — intermediary,
    // который существует отдельной версией на каждую версию Minecraft. Для
    // fabric-legacy проверка версии по индексу каталога метаданных не годится: её версии
    // приходят из Fabric API.
    if (uid === "net.fabricmc.fabric-loader" || uid === "org.quiltmc.quilt-loader") {
      if (loaderType !== "fabric-legacy") {
        const loaderIndex = await this.tryGetComponentIndex(uid);
        // Индекс недоступен — сеть не должна блокировать уже установленную сборку.
        if (!loaderIndex) return true;
        if (!loaderIndex.versions.some((entry) => entry.version === loaderVersion)) {
          return false;
        }
      }
      const intermediary = await this.tryGetComponentIndex("net.fabricmc.intermediary");
      if (!intermediary) return true;
      return intermediary.versions.some((entry) => entry.version === mcVersion);
    }

    const index = await this.tryGetComponentIndex(uid);
    if (!index) return true;

    const entry = index.versions.find((candidate) => candidate.version === loaderVersion);
    if (!entry) return false;

    const requiredMinecraft = entry.requires?.find((requirement) => requirement.uid === "net.minecraft")?.equals;
    return !requiredMinecraft || requiredMinecraft === mcVersion;
  }

  private async tryGetComponentIndex(uid: string) {
    try {
      // Короткий таймаут и без повторов: проверка не должна задерживать запуск.
      return await getLoaderMetaClient().getIndex(uid, { timeoutMs: 4_000, retries: 0 });
    } catch {
      return null;
    }
  }

  /**
   * Подбор совместимой версии для замены несовместимой. null — подобрать не
   * удалось (нет версий или нет сети); тогда лучше оставить выбор пользователя.
   */
  private async tryResolveFallbackLoaderVersion(
    loaderType: LoaderType,
    requestedVersion: string,
    mcVersion: string,
  ): Promise<string | null> {
    try {
      return (await this.resolveDefaultLoaderVersion(mcVersion, loaderType)) || null;
    } catch (error) {
      console.warn(
        `[LoaderService] Не удалось подобрать ${loaderType} для Minecraft ${mcVersion}, оставляю ${requestedVersion}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  private async normalizeExplicitLoaderSelection(selection: VersionSelection): Promise<VersionSelection> {
    if (selection.loaderType !== "quilt" || !selection.loaderVersion) {
      return selection;
    }

    const requiredJavaVersion = await this.getRequiredJavaVersionForMinecraft(selection.mcVersion);
    if (this.isCompatibleQuiltLoaderVersion(selection.loaderVersion, requiredJavaVersion)) {
      return selection;
    }

    const fallbackVersion = await this.resolveDefaultLoaderVersion(selection.mcVersion, "quilt");
    console.log(`Quilt loader ${selection.loaderVersion} is incompatible with Minecraft ${selection.mcVersion} on Java ${requiredJavaVersion}; using ${fallbackVersion} instead`);
    return {
      ...selection,
      loaderVersion: fallbackVersion,
    };
  }

  private async resolveDefaultLoaderVersion(
    mcVersion: string,
    loaderType: LoaderType,
  ): Promise<string> {
    switch (loaderType) {
      case "forge": {
        const recommended = await this.getForgeRecommended(mcVersion);
        if (recommended) return recommended;
        const versions = await this.getForgeVersions(mcVersion);
        if (versions[0]) return versions[0];
        break;
      }
      case "neoforge": {
        const recommended = await this.getNeoForgeRecommended(mcVersion);
        if (recommended) return recommended;
        const versions = await this.getNeoForgeVersions(mcVersion);
        if (versions.length > 0) return versions.at(-1)!;
        break;
      }
      case "fabric": {
        const versions = await this.getFabricLoaderVersions(mcVersion);
        if (versions[0]) return versions[0];
        break;
      }
      case "liteloader": {
        const recommended = await this.getLiteLoaderRecommended(mcVersion);
        if (recommended) return recommended;
        const versions = await this.getLiteLoaderVersions(mcVersion);
        if (versions[0]) return versions[0];
        break;
      }
      case "quilt": {
        const versions = await this.getQuiltLoaderVersions(mcVersion);
        const stable = versions.find((v) => !v.includes("-beta") && !v.includes("-pre") && !v.includes("-rc"));
        if (stable) return stable;
        if (versions[0]) return versions[0];
        break;
      }
      case "optifine": {
        const recommended = await this.getOptifineRecommended(mcVersion);
        if (recommended?.filename) return recommended.filename;
        const versions = await this.getOptifineVersions(mcVersion);
        if (versions[0]?.filename) return versions[0].filename;
        break;
      }
      default:
        break;
    }

    throw new Error(`No ${loaderType} versions found for Minecraft ${mcVersion}`);
  }

  getProfileName(
    mcVersion: string,
    loaderType: LoaderType,
    loaderVersion: string,
  ): string {
    const actualLoaderType = this.loaderResolver.determineLoaderType(mcVersion, loaderType, loaderVersion);
    const parsedOptifine = loaderType === "optifine" ? parseOptifineFilename(loaderVersion) : null;
    switch (actualLoaderType) {
      // Имена профилей — исторический формат `<загрузчик>-<версия>-<mc>`.
      case "neoforge":
        return `neoforge-${loaderVersion}-${mcVersion}`;
      case "forge":
        return `forge-${loaderVersion}-${mcVersion}`;
      case "fabric":
      case "fabric-legacy":
        return `fabric-loader-${loaderVersion}-${mcVersion}`;
      case "liteloader":
        return `liteloader-${loaderVersion}-${mcVersion}`;
      case "quilt":
        return `quilt-loader-${loaderVersion}-${mcVersion}`;
      case "optifine":
        return parsedOptifine
          ? `${mcVersion}-OptiFine_${parsedOptifine.edition}_${parsedOptifine.release}`
          : `${mcVersion}-OptiFine_${loaderVersion}`;
      case "custom":
        return loaderVersion;
      default:
        return mcVersion;
    }
  }

  // ---------- Private Helpers ----------

  private async getRequiredJavaVersionForMinecraft(mcVersion: string): Promise<number> {
    const baseVersionJson = await this.versionResolver.resolveVersion(mcVersion, this.osInfo);
    return resolveJavaVersion(baseVersionJson);
  }

  private isCompatibleQuiltLoaderVersion(loaderVersion: string, requiredJavaVersion: number): boolean {
    if (requiredJavaVersion >= 25) {
      return compareVersionParts(loaderVersion, "0.29.0") >= 0;
    }

    if (requiredJavaVersion >= 24) {
      return compareVersionParts(loaderVersion, "0.27.0") >= 0;
    }

    return true;
  }
}
