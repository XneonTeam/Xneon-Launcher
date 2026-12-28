import fs from "node:fs/promises"
import { prepareInstanceStorageSync } from "../shared-game-cache"
import { randomUUID } from "crypto"
import path from "path"
import { dbHelpers } from "../../db"
import { ensureBuildIntentDir, getBuildIntentPath, scanIntentDir } from "../builds"
import { publicContentIcons } from "../builds/content-icon-assets"
import { sendImportProgress } from "../builds/helpers"
import { discoverGdLauncherInstances } from "./gdlauncher"
import { discoverMmcLikeInstances } from "./mmc-like"
import { discoverXLauncherInstances } from "./xlauncher"
import { discoverModrinthAppInstances } from "./modrinthapp"
import { discoverMillidaInstances } from "./millida"
import { importInstanceVersions } from "./version-files"
import type { LauncherInstance } from "./helpers"
import { fileExists, copyDirContents, readIconAsDataUrl, resolveMcDir } from "./helpers"

const XLAUNCHER_SHARED_DIRS = new Set([
  "instance.json",
  "modpack-metadata.json",
  "libraries",
  "versions",
  "assets",
  "runtime",
  "jre",
  "temp",
])

function samePath(left: string, right: string): boolean {
  const a = path.resolve(left)
  const b = path.resolve(right)
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b
}

export type { LauncherInstance }
export { discoverGdLauncherInstances }

const discoveredInstances = new Map<string, LauncherInstance>()

export async function discoverAllInstances(): Promise<LauncherInstance[]> {
  const [gd, mmcLike, xlauncher, modrinthapp, millida] = await Promise.all([
    discoverGdLauncherInstances(),
    discoverMmcLikeInstances(),
    discoverXLauncherInstances(),
    discoverModrinthAppInstances(),
    discoverMillidaInstances(),
  ])
  const found = [...gd, ...mmcLike, ...xlauncher, ...modrinthapp, ...millida]
  const paths = await Promise.all(found.map(async instance => {
    const canonical = await fs.realpath(instance.path).catch(() => path.resolve(instance.path))
    return process.platform === "win32" ? canonical.toLowerCase() : canonical
  }))
  const seenPaths = new Set<string>()
  const all = found.filter((_instance, index) => {
    if (seenPaths.has(paths[index])) return false
    seenPaths.add(paths[index])
    return true
  }).sort((a, b) => a.name.localeCompare(b.name, "ru"))

  const hydrated = await Promise.all(
    all.map(async (instance) => ({
      ...instance,
      icon: await readIconAsDataUrl(instance.icon),
    }))
  )
  discoveredInstances.clear()
  for (const instance of hydrated) discoveredInstances.set(instance.id, instance)
  return hydrated
}

export type ImportSource = "gdlauncher" | "prism" | "multimc" | "polymc" | "xlauncher" | "modrinthapp" | "millida"

export async function discoverInstancesFromPath(source: ImportSource, customPath: string): Promise<LauncherInstance[]> {
  let instances: LauncherInstance[] = []

  switch (source) {
    case "gdlauncher":
      instances = await discoverGdLauncherInstances(customPath)
      break
    case "prism":
    case "multimc":
    case "polymc":
      instances = await discoverMmcLikeInstances(customPath, source)
      break
    case "xlauncher":
      instances = await discoverXLauncherInstances(customPath)
      break
    case "modrinthapp":
      instances = await discoverModrinthAppInstances(customPath)
      break
    case "millida":
      instances = await discoverMillidaInstances(customPath)
      break
  }

  const hydrated = await Promise.all(
    instances.map(async (instance) => ({
      ...instance,
      icon: await readIconAsDataUrl(instance.icon),
    }))
  )
  for (const [id, instance] of discoveredInstances) {
    if (instance.source === source) discoveredInstances.delete(id)
  }
  for (const instance of hydrated) discoveredInstances.set(instance.id, instance)
  return hydrated
}

export async function getDiscoveredInstancesByIds(selectedIds: Set<string>): Promise<LauncherInstance[]> {
  const cached = [...discoveredInstances.values()].filter((entry) => selectedIds.has(entry.id))
  if (cached.length > 0) return cached
  return (await discoverAllInstances()).filter((entry) => selectedIds.has(entry.id))
}

export async function importLauncherInstance(instance: LauncherInstance) {
  let intentPath = getBuildIntentPath(instance.name)
  const hadIntentBefore = await fs.access(intentPath).then(() => true).catch(() => false)
  try {
    intentPath = await ensureBuildIntentDir(instance.name).catch(error => {
      throw new Error(`Не удалось создать папку сборки «${instance.name}»: ${error instanceof Error ? error.message : String(error)}`)
    })

    // При повторном импорте старой сборки снимаем только управляемые ссылки.
    if (process.env.XNLC_RESOURCE_DIR) prepareInstanceStorageSync(intentPath)
    const srcRoot = await resolveMcDir(instance.path)
    if (!samePath(srcRoot, intentPath)) {
      // Copy the entire minecraft directory contents into the intent (like Ctrl+C / Ctrl+V).
      sendImportProgress(0, 100, "import.phase.copying", instance.name, { operation: "launcher", source: "local", title: instance.name, phase: "copying" })
      const copyOptions = instance.source === "xlauncher"
        ? { skipTopLevelNames: XLAUNCHER_SHARED_DIRS, skipSymlinks: true }
        : {}
      await copyDirContents([srcRoot], intentPath, (copied, total) => {
        const percent = total > 0 ? Math.round((copied / total) * 85) : 90
        sendImportProgress(percent, 100, "import.phase.copying", instance.name)
      }, copyOptions)
    }
    const importedVersion = await importInstanceVersions(instance, srcRoot, intentPath)
    if (importedVersion.versionId) {
      sendImportProgress(90, 100, "import.phase.preparing", instance.name)
    }
    sendImportProgress(90, 100, "import.phase.scanning", instance.name)
    const scanned = (await publicContentIcons(await scanIntentDir(intentPath, (done, total) => {
      const fraction = total > 0 ? done / total : 0
      const percent = Math.round(90 + fraction * 10)
      sendImportProgress(percent, 100, "import.phase.scanning", instance.name)
    })))!

    sendImportProgress(100, 100, "import.phase.complete", instance.name)

    // Read icon
    const iconDataUrl = await readIconAsDataUrl(instance.icon)

    const sourceNames: Record<string, string> = {
      gdlauncher: "GDLauncher",
      prism: "Prism Launcher",
      multimc: "MultiMC",
      polymc: "PolyMC",
      xlauncher: "X Launcher",
      modrinthapp: "Modrinth App",
      millida: "Millida Launcher",
    }

    return {
      id: randomUUID(),
      name: instance.name,
      description: `Импортировано из ${sourceNames[instance.source] || instance.source}`,
      version: instance.version,
      modLoader: instance.modLoader,
      loaderVersion: instance.loaderVersion,
      customVersionPath: importedVersion.versionId,
      icon: iconDataUrl,
      coverImage: iconDataUrl || undefined,
      mods: scanned.mods,
      resourcepacks: scanned.resourcepacks,
      shaders: scanned.shaders,
      createdAt: new Date().toISOString(),
      source: "local" as const,
      intentPath,
      installedMods: scanned.installedMods,
      playtime: 0,
    }
  } catch (error) {
    if (!hadIntentBefore) await fs.rm(intentPath, { recursive: true, force: true }).catch(() => {})
    throw error instanceof Error ? error : new Error(String(error))
  }
}
