// Handles LiteLoader installation via loader meta
// Author: MAINER4IK
import * as path from "path";
import * as fs from "fs";
import { 
  LoaderInstallResult, 
  DownloadProgressCallback, 
  VersionJson 
} from "../types/index.js";
import { Downloader } from "../install/downloader.js";
import type { LoaderMetaClient } from "../meta/loader-meta-client.js";
import { getLoaderMetaClient } from "../meta/loader-meta-client-singleton.js";
import { MetaClient } from "../meta/meta-client.js";
import type { ILoaderHandler } from "./types.js";
import { ProfileBuilder } from "../launch/profile-builder.js";
import { ensureDirSync } from "../utils/sync.js";
import { resolveLiteLoaderLibrary } from "../utils/liteloader.js";

export class LiteLoaderHandler implements ILoaderHandler {
  private loaderMetaClient: LoaderMetaClient;

  constructor(
    private downloader: Downloader,
    private metaClient: MetaClient,
    private gameDir: string,
  ) {
    this.loaderMetaClient = getLoaderMetaClient();
  }

  async getVersions(mcVersion: string): Promise<string[]> {
    const index = await this.loaderMetaClient.getIndex("com.mumfrey.liteloader");
    return index.versions
      .filter(v => v.requires.some(r => r.uid === "net.minecraft" && r.equals === mcVersion))
      .map(v => v.version);
  }

  async getSupportedMinecraftVersions(): Promise<string[]> {
    const index = await this.loaderMetaClient.getIndex("com.mumfrey.liteloader");
    const mcVersions = new Set<string>();
    index.versions.forEach(v => {
      v.requires.forEach(r => {
        if (r.uid === "net.minecraft" && r.equals) mcVersions.add(r.equals);
      });
    });
    return Array.from(mcVersions).sort();
  }

  async getRecommendedVersion(mcVersion: string): Promise<string | null> {
    const index = await this.loaderMetaClient.getIndex("com.mumfrey.liteloader");
    const matching = index.versions.filter(v =>
      v.requires.some(r => r.uid === "net.minecraft" && r.equals === mcVersion),
    );
    const recommended = matching.find(v => v.recommended === true);
    if (recommended) return recommended.version;
    const releases = matching
      .filter(v => v.type !== "snapshot")
      .sort((a, b) => Date.parse(b.releaseTime) - Date.parse(a.releaseTime));
    return releases[0]?.version ?? matching[0]?.version ?? null;
  }

  async install(
    mcVersion: string,
    liteloaderVersion: string,
    onProgress?: DownloadProgressCallback,
  ): Promise<LoaderInstallResult> {
    console.log(`[LiteLoaderHandler] Installing LiteLoader ${liteloaderVersion} for Minecraft ${mcVersion}`);

    const metaLite = await this.loaderMetaClient.getVersion("com.mumfrey.liteloader", liteloaderVersion);
    if (!metaLite) throw new Error(`LiteLoader ${liteloaderVersion} not found in loader meta`);

    const baseMcJson = await this.metaClient.fetchVersionJson(mcVersion);
    
    const profileName = `liteloader-${liteloaderVersion}-${mcVersion}`;
    const versionDir = path.join(this.gameDir, "versions", profileName);
    ensureDirSync(versionDir);

    const requiredMinecraft = metaLite.requires.find(r => r.uid === "net.minecraft")?.equals;
    if (requiredMinecraft && requiredMinecraft !== mcVersion) {
      throw new Error(`LiteLoader ${liteloaderVersion} requires Minecraft ${requiredMinecraft}, got ${mcVersion}`);
    }
    const builder = new ProfileBuilder();
    builder.setMinecraftBase(baseMcJson);
    builder.applyComponent({ uid: "net.minecraft", version: mcVersion, ...baseMcJson });
    builder.applyComponent({
      uid: "com.mumfrey.liteloader", version: liteloaderVersion,
      name: metaLite.name,
      requires: metaLite.requires,
      conflicts: metaLite.conflicts,
      order: metaLite.order,
      mainClass: metaLite.mainClass, minecraftArguments: metaLite.minecraftArguments,
      arguments: metaLite.arguments,
      libraries: (metaLite.libraries ?? []).map(resolveLiteLoaderLibrary),
      plusLibraries: metaLite["+libraries"]?.map(resolveLiteLoaderLibrary),
      traits: metaLite["+traits"],
      tweakers: metaLite["+tweakers"], gameArgs: metaLite["+gameArgs"], jvmArgs: metaLite["+jvmArgs"],
      jarMods: metaLite.jarMods?.map(resolveLiteLoaderLibrary),
      mods: metaLite.mods?.map(resolveLiteLoaderLibrary),
      mavenFiles: metaLite.mavenFiles?.map(resolveLiteLoaderLibrary),
      agents: [
        ...(metaLite.agents ?? []),
        ...(metaLite["+agents"] ?? []),
      ].map(resolveLiteLoaderLibrary),
    });
    const versionJson = builder.build();
    versionJson.id = profileName;
    versionJson.time = new Date().toISOString();
    versionJson.releaseTime = metaLite.releaseTime;
    versionJson.type = "modified";

    const jsonPath = path.join(versionDir, `${profileName}.json`);
    fs.writeFileSync(jsonPath, JSON.stringify(versionJson, null, 2));

    return {
      versionId: profileName,
      versionJson,
    };
  }
}
