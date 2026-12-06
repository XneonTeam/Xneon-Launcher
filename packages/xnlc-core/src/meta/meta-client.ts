// ============================================================
// XNLC — Meta Client
// Fetches version data from Mojang API
// Author: MAINER4IK
// ============================================================

import { MojangVersionManifest, MojangVersionEntry, VersionJson } from "../types/index.js";
import { URLS } from "../constants/urls.js";
import { rewriteMinecraftUrl } from "@xnlc/urls/minecraft";
import type { LoaderMetaClient } from "./loader-meta-client.js";
import type { Lwjgl3VersionInfo } from "./loader-meta-client.js";
import { getLoaderMetaClient } from "./loader-meta-client-singleton.js";
import { withRetry, fetchWithTimeout } from "../net/retry.js";
import * as path from "path";
import * as fs from "fs/promises";
import { libraryNameToPath } from "../utils/index.js";
import { isCombatVersion, withCombatVersions } from "./combat-versions.js";
import type { LoaderMetaVersion, VersionJsonAssetIndex, VersionJsonLibrary, VersionJsonLogging, VersionJsonDownload } from "../types/index.js";

declare const fetch: typeof globalThis.fetch;


// Disk TTL cache for the version manifest, so the full Mojang manifest isn't
// re-downloaded on every app start. Directory is provided by the host app via
// the XNLC_META_CACHE_DIR env var (set by the Electron main process).
const MANIFEST_TTL_MS = 24 * 60 * 60 * 1000;
/** Таймаут обычного запроса манифеста (списки версий в UI). */
const MANIFEST_TIMEOUT_MS = 10_000;
/** Таймаут скачивания version.json: он крупнее индекса, но не безграничный. */
const VERSION_JSON_TIMEOUT_MS = 15_000;

function getManifestCacheFile(): string | null {
  const dir = process.env.XNLC_META_CACHE_DIR;
  if (!dir) return null;
  return path.join(dir, "version_manifest_v2.json");
}

async function persistManifest(data: MojangVersionManifest): Promise<void> {
  const file = getManifestCacheFile();
  if (!file) return;
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify(data), "utf-8");
  } catch {
    // ignore cache write failures
  }
}

interface CachedManifest {
  data: MojangVersionManifest;
  fresh: boolean;
  ageMs: number;
}

async function loadCachedManifest(): Promise<CachedManifest | null> {
  const file = getManifestCacheFile();
  if (!file) return null;
  try {
    const stat = await fs.stat(file);
    const data = JSON.parse(await fs.readFile(file, "utf-8")) as MojangVersionManifest;
    const ageMs = Date.now() - stat.mtimeMs;
    return { data, fresh: ageMs <= MANIFEST_TTL_MS, ageMs };
  } catch {
    return null;
  }
}

/** Не перекачивать манифест перед запуском, если он моложе этого окна. */
const MANIFEST_REVALIDATE_MS = 10 * 60 * 1000;
/** Таймаут обновления манифеста перед запуском: сеть не должна задерживать игру. */
const MANIFEST_REVALIDATE_TIMEOUT_MS = 5_000;

export interface FetchManifestOptions {
  /** Игнорировать память и диск и скачать манифест заново. */
  forceRefresh?: boolean;
  /** Таймаут HTTP-запроса; без него сетевой сбой может висеть минутами. */
  timeoutMs?: number;
  /** Число повторов; для обновления перед запуском лучше 0. */
  retries?: number;
}

export class MetaClient {
  private cache: Map<string, VersionJson> = new Map();
  private manifestCache: MojangVersionManifest | null = null;
  private loaderClient: LoaderMetaClient;
  /** Выбранная в сборке версия LWJGL 3; null — штатная из version.json. */
  private lwjglVersionOverride: string | null = null;
  /** Библиотеки компонента org.lwjgl3 по версии: один запуск может резолвить её дважды. */
  private lwjglLibrariesCache: Map<string, VersionJsonLibrary[]> = new Map();

  constructor(private resourceDir?: string) {
    this.loaderClient = getLoaderMetaClient();
  }

  /** Включает подмену LWJGL 3 на выбранную версию компонента `org.lwjgl3`. */
  setLwjglVersionOverride(version?: string | null): void {
    const normalized = version?.trim();
    this.lwjglVersionOverride = normalized ? normalized : null;
  }

  getLwjglVersionOverride(): string | null {
    return this.lwjglVersionOverride;
  }

  async getLwjgl3Versions(mcVersion?: string): Promise<Lwjgl3VersionInfo[]> {
    return this.loaderClient.getLwjgl3Versions(mcVersion);
  }

  /**
   * Заменяет все библиотеки группы `org.lwjgl:` на выбранную версию LWJGL 3.
   *
   * Работает только с версиями, где уже есть LWJGL 3: у старых версий
   * (LWJGL 2, группа `org.lwjgl.lwjgl:`) подмена сломала бы запуск. Ошибка
   * сети не отменяет запуск — сборка остаётся на штатной версии из метадаты.
   */
  async applyLwjglOverride(versionJson: VersionJson): Promise<VersionJson> {
    const version = this.lwjglVersionOverride;
    if (!version) return versionJson;
    const libraries = versionJson.libraries ?? [];
    if (!libraries.some(library => library.name.startsWith("org.lwjgl:"))) return versionJson;

    try {
      const componentLibraries = await this.getLwjglLibraries(version);
      if (componentLibraries.length === 0) return versionJson;
      const kept = libraries.filter(library => !library.name.startsWith("org.lwjgl:"));
      console.log(
        `[MetaClient] LWJGL override ${version} for ${versionJson.id}: ` +
        `${libraries.length - kept.length} → ${componentLibraries.length} libraries`,
      );
      return { ...versionJson, libraries: [...kept, ...componentLibraries] };
    } catch (error) {
      console.warn(
        `[MetaClient] Не удалось подменить LWJGL на ${version}, используется штатная версия: ${errorMessage(error)}`,
      );
      return versionJson;
    }
  }

  private async getLwjglLibraries(version: string): Promise<VersionJsonLibrary[]> {
    const cached = this.lwjglLibrariesCache.get(version);
    if (cached) return cached;
    const libraries = await this.loaderClient.fetchLwjgl3Libraries(version, { timeoutMs: 15_000, retries: 1 });
    this.lwjglLibrariesCache.set(version, libraries);
    return libraries;
  }

  async fetchManifest(options: FetchManifestOptions = {}): Promise<MojangVersionManifest> {
    if (!options.forceRefresh && this.manifestCache) return this.manifestCache;

    const cached = await loadCachedManifest();
    if (!options.forceRefresh && cached?.fresh) {
      this.manifestCache = withCombatVersions(cached.data);
      return this.manifestCache;
    }

    try {
      const res = await withRetry(
        () => fetchWithTimeout(
          URLS.official.mojang.versionManifestV2,
          undefined,
          options.timeoutMs ?? MANIFEST_TIMEOUT_MS,
        ),
        { retries: options.retries },
      );
      if (!res.ok) {
        throw new Error(`Failed to fetch version manifest: ${res.status} ${res.statusText}`);
      }

      const data = (await res.json()) as MojangVersionManifest;
      this.manifestCache = withCombatVersions(data);
      await persistManifest(data);
      return this.manifestCache;
    } catch (err) {
      // Network is unavailable but we have an older cached manifest — use it
      // as a fallback so installed versions can still be shown and launched offline.
      // При forceRefresh вызывающий сам решает, что делать с ошибкой: по ней
      // определяется, есть ли сеть, и нужно ли пропускать остальные проверки.
      if (!options.forceRefresh && cached?.data) {
        console.warn("[MetaClient] Network unavailable — using stale cached version manifest");
        this.manifestCache = withCombatVersions(cached.data);
        return this.manifestCache;
      }
      throw err;
    }
  }

  /**
   * Обновляет манифест перед запуском, не дожидаясь суточного TTL дискового
   * кэша. Mojang меняет sha1 метадаты, когда обновляет библиотеку уже
   * выпущенной версии, и установленная сборка должна подхватить это при
   * ближайшем запуске. Ошибки сети не пробрасываются.
   *
   * Возвращает false, если сеть недоступна: тогда остальные проверки при
   * запуске не должны снова ходить в сеть.
   */
  async revalidateManifest(options: { minAgeMs?: number; timeoutMs?: number } = {}): Promise<boolean> {
    const cached = await loadCachedManifest();
    const minAgeMs = options.minAgeMs ?? MANIFEST_REVALIDATE_MS;
    if (cached && cached.ageMs < minAgeMs) return true;

    try {
      await this.fetchManifest({
        forceRefresh: true,
        timeoutMs: options.timeoutMs ?? MANIFEST_REVALIDATE_TIMEOUT_MS,
        retries: 0,
      });
      return true;
    } catch (error) {
      console.warn(`[MetaClient] Не удалось обновить манифест версий: ${errorMessage(error)}`);
      return false;
    }
  }

  async getVersionEntry(versionId: string): Promise<MojangVersionEntry | undefined> {
    const manifest = await this.fetchManifest();
    return manifest.versions.find((v) => v.id === versionId);
  }

  /** Запись манифеста или null, если манифест недоступен (офлайн). */
  private async tryGetVersionEntry(versionId: string): Promise<MojangVersionEntry | null> {
    try {
      return (await this.getVersionEntry(versionId)) ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Возвращает метадату версии.
   *
   * Установленный `versions/<id>/<id>.json` больше не считается истиной в
   * последней инстанции: он сверяется с sha1 из манифеста через маркер
   * `xnlcSourceSha1`, и при расхождении скачивается заново. Без этой сверки
   * лаунчер продолжал запускать старый набор библиотек после того, как Mojang
   * обновил метадату версии.
   */
  async fetchVersionJson(versionId: string): Promise<VersionJson> {
    if (this.cache.has(versionId)) {
      return this.cache.get(versionId)!;
    }

    const installed = await this.readInstalledVersionJson(versionId);
    const entry = await this.tryGetVersionEntry(versionId);

    // Версия вне манифеста (combat snapshot, локальный профиль) — обновлять
    // нечем; берём установленное. Для версии из манифеста сравниваем маркер.
    if (installed && (!entry || installed.xnlcSourceSha1 === entry.sha1)) {
      this.normalizeLegacyVersion(installed, versionId);
      this.cache.set(versionId, installed);
      return installed;
    }

    if (!entry) {
      if (isCombatVersion(versionId)) {
        const data = await this.fetchCombatVersion(versionId);
        this.normalizeLegacyVersion(data, versionId);
        this.cache.set(versionId, data);
        return data;
      }
      throw new Error(`Version "${versionId}" not found in manifest`);
    }

    let data: VersionJson;
    try {
      const res = await withRetry(
        () => fetchWithTimeout(rewriteMinecraftUrl(entry.url), undefined, VERSION_JSON_TIMEOUT_MS),
        { retries: 1 },
      );
      if (!res.ok) {
        throw new Error(`Failed to fetch version JSON for "${versionId}": ${res.status} ${res.statusText}`);
      }
      data = (await res.json()) as VersionJson;
      data.xnlcSourceSha1 = entry.sha1;
    } catch (err) {
      // Offline: fall back to the locally installed version JSON, if present,
      // so already-downloaded versions can still be launched without a network.
      if (installed) {
        console.warn(
          `[MetaClient] Не удалось обновить метадату ${versionId}, использую установленную: ${errorMessage(err)}`,
        );
        this.normalizeLegacyVersion(installed, versionId);
        this.cache.set(versionId, installed);
        return installed;
      }
      throw err;
    }

    // Try to enrich version data with loader meta for better stability
    try {
      const metaVersion = await this.loaderClient.getVersion("net.minecraft", versionId);
      if (metaVersion) {
        console.log(`[MetaClient] Enriching Minecraft ${versionId} with loader meta for better stability`);

        // DON'T replace all libraries. Loader meta net.minecraft component only contains 
        // the main jar and some specific libraries. Mojang's JSON contains everything.
        // We only want to update libraries that loader meta also has (to get their fixed URLs).
        if (metaVersion.libraries && metaVersion.libraries.length > 0) {
          const metaLibs = new Map(metaVersion.libraries.map((lib: any) => [lib.name, lib]));
          
          data.libraries = data.libraries.map(lib => {
            const metaLib = metaLibs.get(lib.name);
            if (metaLib) {
              return {
                ...lib,
                downloads: metaLib.downloads || lib.downloads,
                rules: metaLib.rules || lib.rules,
                natives: metaLib.natives || lib.natives,
                extract: metaLib.extract || lib.extract,
              };
            }
            return lib;
          });

          // Add libraries that are in loader meta but NOT in Mojang
          for (const [name, mLib] of metaLibs) {
            if (!data.libraries.some(l => l.name === name)) {
              data.libraries.push({
                name: mLib.name,
                downloads: mLib.downloads,
                rules: mLib.rules,
                natives: mLib.natives,
                extract: mLib.extract,
              });
            }
          }
        }

        // Merge arguments if present
        if (metaVersion.arguments) {
          data.arguments = {
            game: [...(metaVersion.arguments.game || []), ...(data.arguments?.game || [])],
            jvm: [...(metaVersion.arguments.jvm || []), ...(data.arguments?.jvm || [])],
          };
        }

        // Use loader meta's mainClass if available
        if (metaVersion.mainClass) {
          data.mainClass = metaVersion.mainClass;
        }

        // Copy traits
        if (metaVersion["+traits"]) {
          (data as any).traits = Array.from(new Set([...((data as any).traits || []), ...metaVersion["+traits"]]));
        }
      }
    } catch (e) {
      console.warn(`[MetaClient] Failed to fetch loader meta for Minecraft ${versionId}; using raw Mojang data`);
    }

    this.normalizeLegacyVersion(data, versionId);
    this.cache.set(versionId, data);
    await this.persistInstalledVersionJson(versionId, data);
    return data;
  }

  async getLatestRelease(): Promise<string> {
    const manifest = await this.fetchManifest();
    return manifest.latest.release;
  }

  private async fetchCombatVersion(versionId: string): Promise<VersionJson> {
    const component = await this.loaderClient.getVersion("net.minecraft", versionId) as LoaderMetaVersion & {
      mainJar?: { downloads?: { artifact?: VersionJsonDownload } };
      assetIndex?: VersionJsonAssetIndex;
      compatibleJavaMajors?: number[];
      compatibleJavaName?: string;
      logging?: NonNullable<VersionJsonLogging["client"]>;
    };
    const client = component.mainJar?.downloads?.artifact;
    if (!client?.url || !component.mainClass || !component.assetIndex?.url) {
      throw new Error(`Incomplete combat snapshot metadata: ${versionId}`);
    }

    const libraries: VersionJsonLibrary[] = [...(component.libraries ?? []), ...(component["+libraries"] ?? [])];
    // Каталог метаданных хранит LWJGL отдельным обязательным компонентом. Без него JAR
    // скачивается, но запуск заканчивается ClassNotFoundException.
    for (const requirement of component.requires ?? []) {
      const requiredVersion = requirement.equals ?? (requirement as { suggests?: string }).suggests;
      if (requirement.uid !== "org.lwjgl3" || !requiredVersion) {
        throw new Error(`Unsupported combat snapshot dependency: ${requirement.uid}`);
      }
      const lwjgl = await this.loaderClient.getVersion(requirement.uid, requiredVersion);
      libraries.push(...(lwjgl.libraries ?? []), ...(lwjgl["+libraries"] ?? []));
    }

    return {
      id: versionId,
      type: "snapshot",
      releaseTime: component.releaseTime,
      mainClass: component.mainClass,
      minecraftArguments: component.minecraftArguments,
      arguments: component.arguments,
      downloads: { client },
      assetIndex: component.assetIndex,
      assets: component.assetIndex.id,
      javaVersion: { component: component.compatibleJavaName ?? "jre-legacy", majorVersion: component.compatibleJavaMajors?.[0] ?? 8 },
      logging: component.logging ? { client: component.logging } : undefined,
      traits: component["+traits"],
      libraries,
    };
  }

  private normalizeLegacyVersion(data: VersionJson, versionId: string): void {
    // Компоненты каталога метаданных допускают отсутствие path; процессоры старого Forge
    // читают vanilla JSON напрямую и требуют явного downloads.artifact.path.
    for (const library of data.libraries ?? []) {
      const artifact = library.downloads?.artifact;
      if (artifact && !artifact.path) artifact.path = libraryNameToPath(library.name);
      for (const [classifier, entry] of Object.entries(library.downloads?.classifiers ?? {})) {
        if (!entry.path) entry.path = libraryNameToPath(library.name).replace(/\.jar$/, `-${classifier}.jar`);
      }
    }
    // Для старого Mojang JSON эти признаки нужны даже без доступа к каталогу метаданных.
    if (/^1\.[0-5](?:\.\d+)?$/.test(versionId) || data.type === "old_beta") {
      data.traits = Array.from(new Set([...(data.traits ?? []), "legacyLaunch"]));
    }
  }

  async getLatestSnapshot(): Promise<string> {
    const manifest = await this.fetchManifest();
    return manifest.latest.snapshot;
  }

  private installedVersionFile(versionId: string): string | null {
    const root = this.resourceDir ?? process.env.XNLC_GAME_DIR;
    if (!root) return null;
    return path.join(root, "versions", versionId, `${versionId}.json`);
  }

  private async readInstalledVersionJson(versionId: string): Promise<VersionJson | null> {
    const file = this.installedVersionFile(versionId);
    if (!file) return null;
    try {
      return JSON.parse(await fs.readFile(file, "utf-8")) as VersionJson;
    } catch {
      return null;
    }
  }

  /**
   * Перезаписывает установленный JSON свежей метадатой. Иначе
   * `ensureBaseVanillaInstalled` писал бы обратно тот же устаревший файл,
   * который только что прочитал.
   */
  private async persistInstalledVersionJson(versionId: string, data: VersionJson): Promise<void> {
    const file = this.installedVersionFile(versionId);
    if (!file) return;
    try {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, JSON.stringify(data, null, 2), "utf-8");
    } catch (error) {
      console.warn(`[MetaClient] Не удалось сохранить метадату ${versionId}: ${errorMessage(error)}`);
    }
  }

  async getVersionsByType(type: string): Promise<MojangVersionEntry[]> {
    const manifest = await this.fetchManifest();
    return manifest.versions.filter((v) => v.type === type);
  }

  async getAllVersions(): Promise<MojangVersionEntry[]> {
    const manifest = await this.fetchManifest();
    return manifest.versions;
  }

  clearCache(): void {
    this.cache.clear();
    this.manifestCache = null;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
