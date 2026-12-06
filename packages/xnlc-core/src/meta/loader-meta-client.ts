// ============================================================
// XNLC — Loader Meta Client
// Client for component metadata (version manifests, libraries)
// ============================================================

import { URLS } from "../constants/urls.js";
import { LoaderMetaIndex, LoaderMetaVersion } from "../types/index.js";
import { fetchWithTimeout, withRetry } from "../net/retry.js";

/** Таймаут одного запроса к Prism meta, чтобы офлайн не вешал запуск. */
const DEFAULT_TIMEOUT_MS = 10_000;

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
}
