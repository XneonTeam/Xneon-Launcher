import path from "path"
import fs from "fs/promises"
import { createHash } from "node:crypto"
import { app } from "../../platform/desktop"
import type { LauncherInstance } from "./helpers"
import { fileExists, getInstanceContentDirs, countFilesInDirs, resolveInstanceIconPath, isSupportedImportedLoader, readVersionSelection, uniqPaths } from "./helpers"

type XLauncherRuntime = {
  minecraft?: string
  fabricLoader?: string
  quiltLoader?: string
  forge?: string
  forgeLoader?: string
  neoForged?: string
  neoforgeLoader?: string
  optifine?: string
  liteloader?: string
  liteLoader?: string
}

type XLauncherInstanceJson = {
  name?: string
  description?: string
  icon?: string
  path?: string
  version?: string
  runtime?: XLauncherRuntime
}

type XLauncherRegistry = {
  instances?: unknown[]
  groups?: unknown[]
  linkedDirectories?: unknown[]
}

type InstanceLocation = {
  dir: string
  gameDataRoot?: string
}

function pathKey(value: string): string {
  const resolved = path.resolve(value)
  return process.platform === "win32" ? resolved.toLowerCase() : resolved
}

async function isDirectory(value: string): Promise<boolean> {
  try { return (await fs.stat(value)).isDirectory() } catch { return false }
}

async function readText(file: string): Promise<string | undefined> {
  try { return (await fs.readFile(file, "utf-8")).replace(/^\uFEFF/, "").trim() } catch { return undefined }
}

async function getXLauncherAppDirs(): Promise<string[]> {
  const home = app.getPath("home")
  const isMacOS = process.platform === "darwin"
  const appData = process.platform === "win32"
    ? process.env.APPDATA || path.join(home, "AppData", "Roaming")
    : isMacOS
      ? path.join(home, "Library", "Application Support")
      : process.env.XDG_CONFIG_HOME || path.join(home, ".config")

  const appDirs = [
    path.join(appData, "xmcl"),
    path.join(appData, "X Minecraft Launcher"),
    ...(isMacOS ? [path.join(appData, "xmcl"), path.join(appData, ".minecraftx")] : []),
    path.join(home, ".minecraftx"),
    path.join(home, ".xmcl"),
    ...(!isMacOS ? [path.join(home, ".config", "xmcl")] : []),
  ]

  // Некоторые сборки/форки XMCL используют другое имя папки в appData.
  // Достаточно поверхностно проверить соседние каталоги с root/instances.json.
  try {
    const entries = await fs.readdir(appData, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const lower = entry.name.toLowerCase()
      if (!/xmcl|x-minecraft|x minecraft|x launcher/.test(lower)) continue
      appDirs.push(path.join(appData, entry.name))
    }
  } catch { /* каталог appData может отсутствовать */ }

  return uniqPaths(appDirs)
}

function collectRegistryInstances(value: unknown, result: string[]): void {
  if (typeof value === "string") {
    if (value.trim()) result.push(value.trim())
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) collectRegistryInstances(item, result)
    return
  }
  if (value && typeof value === "object") {
    const record = value as { instances?: unknown }
    if (record.instances !== undefined) collectRegistryInstances(record.instances, result)
  }
}

function collectLinkedDirectories(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const result: string[] = []
  for (const item of value) {
    if (typeof item === "string") {
      if (item.trim()) result.push(item.trim())
      continue
    }
    if (!item || typeof item !== "object") continue
    const record = item as { path?: unknown; enabled?: unknown }
    if (record.enabled === false) continue
    if (typeof record.path === "string" && record.path.trim()) result.push(record.path.trim())
  }
  return result
}

async function scanInstancesContainer(dir: string, add: (dir: string, gameDataRoot?: string) => Promise<boolean>, gameDataRoot?: string): Promise<void> {
  let entries
  try { entries = await fs.readdir(dir, { withFileTypes: true }) } catch { return }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const instanceDir = path.join(dir, entry.name)
    if (await fileExists(path.join(instanceDir, "instance.json"))) {
      await add(instanceDir, gameDataRoot)
    }
  }
}

async function scanLinkedDirectory(root: string, add: (dir: string, gameDataRoot?: string) => Promise<boolean>, gameDataRoot?: string): Promise<void> {
  if (!(await isDirectory(root))) return
  if (await fileExists(path.join(root, "instance.json"))) {
    await add(root, gameDataRoot)
    return
  }
  for (const candidate of [path.join(root, "instances"), path.join(root, ".minecraft", "instances"), path.join(root, "minecraft", "instances")]) {
    await scanInstancesContainer(candidate, add, gameDataRoot)
  }
  await scanInstancesContainer(root, add, gameDataRoot)
}

async function readLauncherRoot(appDir: string): Promise<string> {
  const configured = await readText(path.join(appDir, "root"))
  if (configured && path.isAbsolute(configured) && await isDirectory(configured)) return configured
  return appDir
}

async function discoverFromAppDir(
  appDir: string,
  add: (dir: string, gameDataRoot?: string) => Promise<boolean>,
  addLinked: (dir: string, gameDataRoot?: string) => Promise<void>,
): Promise<void> {
  const gameDataRoot = await readLauncherRoot(appDir)
  await scanInstancesContainer(path.join(gameDataRoot, "instances"), add, gameDataRoot)
  if (pathKey(gameDataRoot) !== pathKey(appDir)) {
    await scanInstancesContainer(path.join(appDir, "instances"), add, gameDataRoot)
  }

  const registryFiles = uniqPaths([
    path.join(appDir, "instances.json"),
    path.join(gameDataRoot, "instances.json"),
  ])
  let registry: XLauncherRegistry | null = null
  for (const file of registryFiles) {
    const text = await readText(file)
    if (!text) continue
    try {
      registry = JSON.parse(text) as XLauncherRegistry
      break
    } catch { /* повреждённый реестр не должен ломать остальные источники */ }
  }
  if (!registry) return

  const entries: string[] = []
  collectRegistryInstances(registry.instances, entries)
  collectRegistryInstances(registry.groups, entries)
  for (const raw of entries) {
    const variants = path.isAbsolute(raw)
      ? [raw]
      : [
          path.join(gameDataRoot, "instances", raw),
          path.join(gameDataRoot, raw),
          ...(pathKey(gameDataRoot) !== pathKey(appDir) ? [path.join(appDir, "instances", raw), path.join(appDir, raw)] : []),
        ]
    for (const candidate of uniqPaths(variants)) {
      if (await fileExists(path.join(candidate, "instance.json"))) {
        await add(candidate, gameDataRoot)
        break
      }
      if (await isDirectory(candidate)) {
        await scanInstancesContainer(candidate, add, gameDataRoot)
        break
      }
    }
  }

  for (const raw of collectLinkedDirectories(registry.linkedDirectories)) {
    const linkedDir = path.isAbsolute(raw) ? raw : path.join(gameDataRoot, raw)
    await addLinked(linkedDir, gameDataRoot)
  }
}

function detectXLauncherModLoader(runtime: XLauncherInstanceJson["runtime"]): string {
  if (!runtime) return "vanilla"
  if (runtime.fabricLoader?.trim()) return "fabric"
  if (runtime.quiltLoader?.trim()) return "quilt"
  if (runtime.forge?.trim() || runtime.forgeLoader?.trim()) return "forge"
  if (runtime.neoForged?.trim() || runtime.neoforgeLoader?.trim()) return "neoforge"
  if (runtime.optifine?.trim()) return "optifine"
  if (runtime.liteloader?.trim() || runtime.liteLoader?.trim()) return "liteloader"
  return "vanilla"
}

function detectXLauncherLoaderVersion(runtime: XLauncherInstanceJson["runtime"]): string | undefined {
  if (!runtime) return undefined
  return runtime.fabricLoader?.trim()
    || runtime.quiltLoader?.trim()
    || runtime.forge?.trim()
    || runtime.forgeLoader?.trim()
    || runtime.neoForged?.trim()
    || runtime.neoforgeLoader?.trim()
    || runtime.optifine?.trim()
    || runtime.liteloader?.trim()
    || runtime.liteLoader?.trim()
    || undefined
}

async function readXLauncherInstance(instanceDir: string, gameDataRoot?: string): Promise<LauncherInstance | null> {
  try {
    const instanceJsonPath = path.join(instanceDir, "instance.json")
    if (!(await fileExists(instanceJsonPath))) return null

    const parsed = JSON.parse((await readText(instanceJsonPath)) || "{}") as XLauncherInstanceJson
    const modsDirs = await getInstanceContentDirs(instanceDir, "mods")
    const rpDirs = await getInstanceContentDirs(instanceDir, "resourcepacks")
    const spDirs = await getInstanceContentDirs(instanceDir, "shaderpacks")

    const iconPath = await resolveInstanceIconPath(parsed.icon, [
      instanceDir,
      path.join(instanceDir, "minecraft"),
      path.join(instanceDir, ".minecraft"),
    ])
    const modLoader = detectXLauncherModLoader(parsed.runtime)
    if (!isSupportedImportedLoader(modLoader)) return null
    const loaderVersion = detectXLauncherLoaderVersion(parsed.runtime)

    let dataRoot = instanceDir
    let versionsDir = path.join(instanceDir, "versions")
    if (!(await isDirectory(versionsDir)) && gameDataRoot) {
      const sharedVersions = path.join(gameDataRoot, "versions")
      if (await isDirectory(sharedVersions)) {
        dataRoot = gameDataRoot
        versionsDir = sharedVersions
      }
    }
    const importedVersion = await readVersionSelection(versionsDir, [modLoader, loaderVersion ?? ""])
    const normalizedDir = pathKey(instanceDir)

    return {
      id: `xlauncher:${createHash("sha1").update(normalizedDir).digest("hex").slice(0, 12)}`,
      name: parsed.name?.trim() || path.basename(instanceDir),
      version: parsed.runtime?.minecraft?.trim() || parsed.version?.trim() || importedVersion?.version || "unknown",
      modLoader,
      loaderVersion,
      icon: iconPath,
      path: instanceDir,
      source: "xlauncher",
      gameDataRoot: dataRoot,
      versionId: importedVersion?.id,
      modCount: await countFilesInDirs(modsDirs),
      resourcepackCount: await countFilesInDirs(rpDirs),
      shaderCount: await countFilesInDirs(spDirs),
    }
  } catch {
    return null
  }
}

export async function discoverXLauncherInstances(customPath?: string): Promise<LauncherInstance[]> {
  const locations = new Map<string, InstanceLocation>()
  const add = async (dir: string, gameDataRoot?: string): Promise<boolean> => {
    const resolved = path.resolve(dir)
    const key = pathKey(resolved)
    if (!(await fileExists(path.join(resolved, "instance.json")))) return false
    if (!locations.has(key)) locations.set(key, { dir: resolved, gameDataRoot })
    return true
  }
  const addLinked = async (dir: string, gameDataRoot?: string): Promise<void> => {
    await scanLinkedDirectory(dir, add, gameDataRoot)
  }

  if (customPath?.trim()) {
    const raw = customPath.trim()
    const stat = await fs.stat(raw).catch(() => null)
    if (!stat) return []
    const target = stat.isFile() ? path.dirname(raw) : raw
    if (!stat.isFile() && await add(target)) {
      // Пользователь указал саму папку сборки с instance.json.
    } else {
      await discoverFromAppDir(target, add, addLinked)
      await scanInstancesContainer(path.join(target, "instances"), add, target)
      if (await isDirectory(target)) {
        await scanInstancesContainer(target, add)
      }
    }
  } else {
    const appDirs = await getXLauncherAppDirs()
    for (const appDir of appDirs) await discoverFromAppDir(appDir, add, addLinked)
    // Старые и альтернативные размещения managed instances.
    const home = app.getPath("home")
    const appData = process.platform === "win32"
      ? process.env.APPDATA || path.join(home, "AppData", "Roaming")
      : process.platform === "darwin"
        ? path.join(home, "Library", "Application Support")
        : process.env.XDG_CONFIG_HOME || path.join(home, ".config")
    for (const legacy of [path.join(home, ".minecraftx", "instances"), path.join(home, ".xmcl", "instances"), path.join(appData, ".minecraftx", "instances")]) {
      await scanInstancesContainer(legacy, add, path.dirname(legacy))
    }
  }

  const instances = await Promise.all([...locations.values()].map(location => readXLauncherInstance(location.dir, location.gameDataRoot)))
  return instances.filter((instance): instance is LauncherInstance => instance !== null).sort((a, b) => a.name.localeCompare(b.name, "ru"))
}
