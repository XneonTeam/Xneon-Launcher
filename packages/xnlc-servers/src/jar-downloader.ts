// ============================================================
// @xnlc/servers — JAR installer facade
// Публичные операции установки серверных ядер и листинги версий.
// Конкретные установщики живут в `./installers/*`, а HTTP/файловые
// примитивы — в `./download.ts`. Здесь остаются только точка
// входа `ensureServerJar` и запросы листингов версий.
// ============================================================

import path from "path"
import fs from "fs"
import { SERVER_URLS } from "@xnlc/urls"
import { fetchJson, findExistingJar, type LoaderVersionEntry, type McVersionEntry, type OnLog, type OnProgress } from "./download.js"
import { installVanilla } from "./installers/vanilla.js"
import { installFabric } from "./installers/fabric.js"
import { installForge } from "./installers/forge.js"
import { installNeoForge } from "./installers/neoforge.js"
import { installQuilt } from "./installers/quilt.js"
import { installPaperMCProject } from "./installers/papermc.js"
import { installPurpur } from "./installers/purpur.js"
import { installSpigot, installBukkit } from "./installers/spigot.js"
import { installSponge, getSpongeBuilds, getSpongeSupportedVersions, type SpongeType } from "./installers/sponge.js"
import { installBungeeCord } from "./installers/bungee.js"

// Публичные типы остаются доступными через этот модуль.
export type { DownloadProgress, LoaderVersionEntry, McVersionEntry } from "./download.js"
export type { SpongeType }
export { getSpongeBuilds, getSpongeSupportedVersions }

// ── Paper supported MC versions ───────────────────────

export async function getPaperVersions(): Promise<McVersionEntry[]> {
  const res = await fetchJson(`${SERVER_URLS.paperApi}/projects/paper`)
  const versionsObj: Record<string, string[]> = res?.versions || {}
  const allVersions: string[] = []
  for (const group of Object.values(versionsObj)) {
    if (Array.isArray(group)) allVersions.push(...group)
  }
  return allVersions.map((v) => ({
    version: v,
    stable: !v.includes("rc") && !v.includes("pre"),
  }))
}

// ── Purpur supported MC versions ──────────────────────

export async function getPurpurVersions(): Promise<McVersionEntry[]> {
  const res = await fetchJson(SERVER_URLS.purpurApi)
  const versions: string[] = res?.versions || []
  return versions.map((v) => ({
    version: v,
    stable: true,
  }))
}

// ── Folia supported MC versions ───────────────────────

export async function getFoliaVersions(): Promise<McVersionEntry[]> {
  const res = await fetchJson(`${SERVER_URLS.paperApi}/projects/folia`)
  const versionsObj: Record<string, string[]> = res?.versions || {}
  const allVersions: string[] = []
  for (const group of Object.values(versionsObj)) {
    if (Array.isArray(group)) allVersions.push(...group)
  }
  return allVersions.map((v) => ({
    version: v,
    stable: !v.includes("rc") && !v.includes("pre"),
  }))
}

// ── Paper builds (loader versions) ────────────────────

export async function getPaperBuilds(gameVersion: string): Promise<LoaderVersionEntry[]> {
  const url = `${SERVER_URLS.paperApi}/projects/paper/versions/${gameVersion}/builds`
  const res = await fetchJson(url)
  const builds: any[] = Array.isArray(res) ? res : res?.value || []
  return builds.map((b: any) => {
    const isStable = b.channel === "STABLE"
    return {
      value: String(b.id),
      label: `Build ${b.id}${isStable ? " (stable)" : ""}`,
      stable: isStable,
      recommended: isStable,
    }
  })
}

// ── Purpur builds (loader versions) ───────────────────

export async function getPurpurBuilds(gameVersion: string): Promise<LoaderVersionEntry[]> {
  const res = await fetchJson(`${SERVER_URLS.purpurApi}/${gameVersion}`)
  const buildsList: string[] = res?.builds?.all || []
  const latestBuild = String(res?.builds?.latest || "")
  return buildsList.map((b: string) => ({
    value: b,
    label: `Build ${b}`,
    stable: true,
    recommended: b === latestBuild,
  })).reverse()
}

// ── Folia builds (loader versions) ────────────────────

export async function getFoliaBuilds(gameVersion: string): Promise<LoaderVersionEntry[]> {
  const url = `${SERVER_URLS.paperApi}/projects/folia/versions/${gameVersion}/builds`
  const res = await fetchJson(url)
  const builds: any[] = Array.isArray(res) ? res : res?.value || []
  return builds.map((b: any) => {
    const isStable = b.channel === "STABLE"
    return {
      value: String(b.id),
      label: `Build ${b.id}${isStable ? " (stable)" : ""}`,
      stable: isStable,
      recommended: isStable,
    }
  })
}

// ── Velocity versions (proxy, NOT tied to MC) ─────────

export async function getVelocityVersions(): Promise<McVersionEntry[]> {
  const res = await fetchJson(`${SERVER_URLS.paperApi}/projects/velocity`)
  const versionsObj: Record<string, string[]> = res?.versions || {}
  const allVersions: string[] = []
  for (const group of Object.values(versionsObj)) {
    if (Array.isArray(group)) allVersions.push(...group)
  }
  return allVersions.filter(v => !v.includes("SNAPSHOT")).map((v) => ({
    version: v,
    stable: true,
  }))
}

export async function getVelocityBuilds(velocityVersion: string): Promise<LoaderVersionEntry[]> {
  const url = `${SERVER_URLS.paperApi}/projects/velocity/versions/${velocityVersion}/builds`
  const res = await fetchJson(url)
  const builds: any[] = Array.isArray(res) ? res : res?.value || []
  return builds.map((b: any) => {
    const isStable = b.channel === "RECOMMENDED" || b.channel === "STABLE"
    return {
      value: String(b.id),
      label: `Build ${b.id}${isStable ? ` (${b.channel.toLowerCase()})` : ""}`,
      stable: isStable,
      recommended: b.channel === "RECOMMENDED",
    }
  })
}

// ── Waterfall versions (proxy, tied to MC) ────────────

export async function getWaterfallVersions(): Promise<McVersionEntry[]> {
  const res = await fetchJson(`${SERVER_URLS.paperApi}/projects/waterfall`)
  const versionsObj: Record<string, string[]> = res?.versions || {}
  const allVersions: string[] = []
  for (const group of Object.values(versionsObj)) {
    if (Array.isArray(group)) allVersions.push(...group)
  }
  return allVersions.map((v) => ({
    version: v,
    stable: true,
  }))
}

export async function getWaterfallBuilds(gameVersion: string): Promise<LoaderVersionEntry[]> {
  const url = `${SERVER_URLS.paperApi}/projects/waterfall/versions/${gameVersion}/builds`
  const res = await fetchJson(url)
  const builds: any[] = Array.isArray(res) ? res : res?.value || []
  return builds.map((b: any) => {
    const isStable = b.channel === "RECOMMENDED" || b.channel === "STABLE"
    return {
      value: String(b.id),
      label: `Build ${b.id}${isStable ? ` (${b.channel.toLowerCase()})` : ""}`,
      stable: isStable,
      recommended: b.channel === "RECOMMENDED",
    }
  })
}

// ── Main entry ───────────────────────────────────────

export async function ensureServerJar(
  serverDir: string,
  modloader: string,
  gameVersion: string,
  modloaderVersion: string | undefined,
  javaPath: string,
  onProgress?: OnProgress,
  customJarName?: string | null,
  onLog?: OnLog,
): Promise<string> {
  // Custom JAR has priority — use it directly instead of downloading
  if (customJarName) {
    const customPath = path.join(serverDir, customJarName)
    if (fs.existsSync(customPath)) {
      onProgress?.({ phase: "done", percent: 100, message: "Используется свой JAR" })
      return customPath
    }
  }

  // Check if JAR already exists
  const existing = findExistingJar(serverDir, modloader)
  if (existing) {
    onProgress?.({ phase: "done", percent: 100, message: "JAR уже загружен" })
    return existing
  }

  if (!fs.existsSync(serverDir)) {
    fs.mkdirSync(serverDir, { recursive: true })
  }

  switch (modloader) {
    case "vanilla":
      return await installVanilla(serverDir, gameVersion, onProgress)
    case "fabric":
      return await installFabric(serverDir, gameVersion, modloaderVersion || "0.16.14", onProgress)
    case "forge": {
      if (!modloaderVersion) {
        // Try to get latest forge version from promotions
        onProgress?.({ phase: "resolving", message: "Получение версии Forge..." })
        const meta = await fetchJson(SERVER_URLS.forgePromotions)
        modloaderVersion = meta?.promos?.[`${gameVersion}-latest`] || meta?.promos?.[`${gameVersion}-recommended`]
        if (!modloaderVersion) throw new Error(`Forge version not found for ${gameVersion}. Specify manually.`)
      }
      return await installForge(serverDir, gameVersion, modloaderVersion, javaPath, onProgress, onLog)
    }
    case "neoforge":
      if (!modloaderVersion) throw new Error("NeoForge requires a loader version")
      return await installNeoForge(serverDir, modloaderVersion, javaPath, onProgress, onLog)
    case "quilt":
      if (!modloaderVersion) throw new Error("Quilt requires a loader version")
      return await installQuilt(serverDir, gameVersion, modloaderVersion, javaPath, onProgress, onLog)
    case "paper":
      return await installPaperMCProject(serverDir, "paper", gameVersion, modloaderVersion, onProgress)
    case "folia":
      return await installPaperMCProject(serverDir, "folia", gameVersion, modloaderVersion, onProgress)
    case "velocity":
      return await installPaperMCProject(serverDir, "velocity", gameVersion, modloaderVersion, onProgress)
    case "waterfall":
      return await installPaperMCProject(serverDir, "waterfall", gameVersion, modloaderVersion, onProgress)
    case "purpur":
      return await installPurpur(serverDir, gameVersion, modloaderVersion, onProgress)
    case "spigot":
      return await installSpigot(serverDir, gameVersion, javaPath, onProgress, onLog)
    case "bukkit":
      return await installBukkit(serverDir, gameVersion, javaPath, onProgress, onLog)
    case "sponge":
    case "spongevanilla":
      return await installSponge(serverDir, gameVersion, modloaderVersion, "spongevanilla", javaPath, onProgress)
    case "spongeforge":
      return await installSponge(serverDir, gameVersion, modloaderVersion, "spongeforge", javaPath, onProgress)
    case "spongeneo":
      return await installSponge(serverDir, gameVersion, modloaderVersion, "spongeneo", javaPath, onProgress)
    case "bungeecord":
      return await installBungeeCord(serverDir, onProgress)
    default:
      throw new Error(`Unsupported modloader: ${modloader}`)
  }
}
