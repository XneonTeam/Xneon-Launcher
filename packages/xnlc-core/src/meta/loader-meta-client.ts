// ============================================================
// XNLC — Loader Meta Client
// Client for component metadata (version manifests, libraries)
// ============================================================

import { URLS } from "../constants/urls.js";
import { LoaderMetaIndex, LoaderMetaLibrary, LoaderMetaVersion, VersionJsonLibrary, VersionJsonRule } from "../types/index.js";
import { libraryNameToPath } from "../utils/index.js";
import { fetchWithTimeout, withRetry } from "../net/retry.js";

/** Таймаут одного запроса к каталогу метаданных компонентов, чтобы офлайн не вешал запуск. */
const DEFAULT_TIMEOUT_MS = 10_000;

/** Версия компонента LWJGL 3, доступная для выбора в сборке. */
export interface Lwjgl3VersionInfo {
  version: string;
  releaseTime?: string;
  type?: string;
  /** Версия, которую компонент `net.minecraft` предлагает для этой версии игры. */
  recommended: boolean;
}

export interface LoaderMetaRequestOptions {
  /** Таймаут HTTP-запроса; 0 — без таймаута. */
  timeoutMs?: number;
  /** Число повторов; для проверок при запуске лучше 0. */
  retries?: number;
}

export class LoaderMetaClient {
  private get baseUrl(): string { return URLS.official.loader.meta; }

  async getIndex(uid: string, options: LoaderMetaRequestOptions = {}): Promise<LoaderMetaIndex> {
    return withRetry(async () => {
      const res = await fetchWithTimeout(
        `${this.baseUrl}/${uid}/index.json`,
        undefined,
        options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      );
      if (!res.ok) throw new Error(`Failed to fetch component index for ${uid}: ${res.status}`);
      return res.json() as Promise<LoaderMetaIndex>;
    }, { retries: options.retries });
  }

  async getVersion(uid: string, version: string, options: LoaderMetaRequestOptions = {}): Promise<LoaderMetaVersion> {
    return withRetry(async () => {
      const res = await fetchWithTimeout(
        `${this.baseUrl}/${uid}/${version}.json`,
        undefined,
        options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      );
      if (!res.ok) throw new Error(`Failed to fetch component version ${uid}:${version}: ${res.status}`);
      return res.json() as Promise<LoaderMetaVersion>;
    }, { retries: options.retries });
  }

  async resolveLwjgl3Version(mcVersion: string): Promise<string | null> {
    const index = await this.getIndex("net.minecraft");
    const entry = index.versions.find(v => v.version === mcVersion);
    if (!entry) return null;
    const lwjglReq = entry.requires.find(r => r.uid === "org.lwjgl3");
    if (!lwjglReq) return null;
    return lwjglReq.suggests || lwjglReq.equals || null;
  }

  async fetchLwjgl3Component(mcVersion: string): Promise<{ libraries: any[]; version: string } | null> {
    const lwjglVersion = await this.resolveLwjgl3Version(mcVersion);
    if (!lwjglVersion) return null;
    const component = await this.getVersion("org.lwjgl3", lwjglVersion);
    return {
      libraries: [...(component.libraries || []), ...((component as any)["+libraries"] || [])],
      version: lwjglVersion,
    };
  }

  /**
   * Список версий компонента `org.lwjgl3` для выбора в сборке.
   *
   * `recommended` — версия, которую компонент `net.minecraft` предлагает
   * (`suggests`) для указанной версии игры; при её отсутствии ничего не
   * помечается. Порядок — от новых к старым.
   */
  async getLwjgl3Versions(mcVersion?: string): Promise<Lwjgl3VersionInfo[]> {
    const index = await this.getIndex("org.lwjgl3");
    let recommended: string | null = null;
    if (mcVersion) {
      try {
        recommended = await this.resolveLwjgl3Version(mcVersion);
      } catch {
        // Сеть недоступна — список всё равно показываем, просто без пометки.
      }
    }
    return index.versions
      .map(entry => ({
        version: entry.version,
        releaseTime: entry.releaseTime,
        type: (entry as { type?: string }).type,
        recommended: recommended !== null && entry.version === recommended,
      }))
      .sort((a, b) => (b.releaseTime ?? "").localeCompare(a.releaseTime ?? ""));
  }

  /**
   * Библиотеки компонента `org.lwjgl3` в формате Mojang version.json.
   *
   * Каталог метаданных кодирует архитектуру в `rules[].os.name` (`windows-arm64`,
   * `osx-arm64`, `linux-arm64`), а наш `checkRules` сравнивает имя ОС напрямую.
   * Поэтому суффикс переносится в `os.arch`, иначе на macOS arm64 не осталось
   * бы ни одной нативной библиотеки.
   */
  async fetchLwjgl3Libraries(version: string, options: LoaderMetaRequestOptions = {}): Promise<VersionJsonLibrary[]> {
    const component = await this.getVersion("org.lwjgl3", version, options);
    const libraries = [...(component.libraries ?? []), ...(component["+libraries"] ?? [])];
    return libraries.map(library => this.normalizeLoaderLibrary(library));
  }

  private normalizeLoaderLibrary(library: LoaderMetaLibrary): VersionJsonLibrary {
    const artifact = library.downloads?.artifact;
    const downloads = artifact && !artifact.path
      ? {
        ...library.downloads,
        artifact: { ...artifact, path: libraryNameToPath(library.name) },
      }
      : library.downloads;
    return {
      ...library,
      downloads,
      rules: this.normalizeLoaderRules(library.rules),
    };
  }

  private normalizeLoaderRules(rules?: VersionJsonRule[]): VersionJsonRule[] | undefined {
    if (!rules) return undefined;
    return rules.map(rule => {
      const name = rule.os?.name;
      const match = name?.match(/^(windows|osx|linux)-(arm64|x86|arm32|aarch64)$/);
      if (!match) return rule;
      const arch = match[2] === "arm64" || match[2] === "aarch64"
        ? "aarch64"
        : match[2] === "x86" ? "x86" : "arm32";
      return { ...rule, os: { ...rule.os, name: match[1], arch } };
    });
  }
}
