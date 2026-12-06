import { withArchiveEntries } from "@xnlc/archives"
import * as toml from "toml"
import { JAR_METADATA_NAMES, MAX_JAR_METADATA_ENTRY_SIZE, MODLOADER_IDS, findMinecraftVersionInText, normalizeLoaderLabel } from "@xnlc/parser/server-metadata"

export interface JarAnalysisResult {
  minecraftVersion: string | null
  loaderId: string | null
  loaderLabel: string | null
  modId: string | null
  mainClass: string | null
  error?: string
}

export async function analyzeServerJar(jarPath: string): Promise<JarAnalysisResult> {
  const result: JarAnalysisResult = {
    minecraftVersion: null,
    loaderId: null,
    loaderLabel: null,
    modId: null,
    mainClass: null,
  }

  if (!jarPath) {
    result.error = "Файл не найден"
    return result
  }

  let names: string[] = []
  const contents = new Map<string, Buffer>()
  try {
    await withArchiveEntries(jarPath, async (infos, read) => {
      names = infos.map(file => file.name)
      for (const file of infos) {
        const name = file.name.toLowerCase()
        if (!file.directory && !file.symlink && JAR_METADATA_NAMES.has(name) && !contents.has(name)) {
          contents.set(name, await read(file))
        }
      }
    }, { maxEntrySize: MAX_JAR_METADATA_ENTRY_SIZE, maxTotalSize: 16 * 1024 * 1024 })
  } catch (error) {
    result.error = error instanceof Error && "code" in error && error.code === "IO_ERROR"
      ? "Файл не найден" : "Не удалось прочитать метаданные JAR"
    return result
  }

  const readText = (entryName: string): string | null => {
    return contents.get(entryName.toLowerCase())?.toString("utf8") ?? null
  }

  // ---------- 1. MANIFEST.MF ----------
  for (const path of ["META-INF/MANIFEST.MF", "META-INF/manifest.mf"]) {
    const text = readText(path)
    if (text == null) continue
    const mainMatch = /Main-Class:\s*([^\r\n]+)/i.exec(text)
    if (mainMatch) result.mainClass = mainMatch[1].trim()

    const implTitle = /Implementation-Title:\s*([^\r\n]+)/i.exec(text)
    if (implTitle) {
      const norm = normalizeLoaderLabel(implTitle[1].trim())
      if (norm.loaderId && !result.loaderId) {
        result.loaderId = norm.loaderId
        result.loaderLabel = norm.loaderLabel
      }
    }

    for (const key of ["Minecraft-Version:", "Minecraft-Version-Id:", "Implementation-Version:"]) {
      const m = new RegExp(`${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*([^\\r\\n]+)`, "i").exec(text)
      if (m) {
        const version = findMinecraftVersionInText(m[1])
        if (version && !result.minecraftVersion) {
          result.minecraftVersion = version
        }
      }
    }
    break
  }

  // ---------- 2. version.json (ванильный/Paper/Purpur) ----------
  if (!result.minecraftVersion) {
    for (const path of ["version.json", "META-INF/version.json"]) {
      const text = readText(path)
      if (text == null) continue
      try {
        const data = JSON.parse(text)
        const version = data.id || data.name || data.version
        if (version) {
          result.minecraftVersion = String(version)
        }
      } catch {}
      if (result.minecraftVersion) break
    }
  }

  // ---------- 3. fabric.mod.json ----------
  for (const name of names) {
    if (name.toLowerCase() === "fabric.mod.json") {
      if (!result.loaderId) {
        result.loaderId = "fabric"
        result.loaderLabel = "Fabric"
      }
      const text = readText(name)
      if (text != null) {
        try {
          const data = JSON.parse(text)
          result.modId = typeof data.id === "string" && data.id.length ? data.id : null
          if (!result.minecraftVersion && data.depends?.minecraft) {
            const version = findMinecraftVersionInText(String(data.depends.minecraft))
            if (version) result.minecraftVersion = version
          }
        } catch {}
      }
      break
    }
  }

  // ---------- 4. Forge/NeoForge mods.toml ----------
  for (const name of ["META-INF/neoforge.mods.toml", "META-INF/mods.toml"]) {
    if (names.some(candidate => candidate.toLowerCase() === name.toLowerCase())) {
      if (!result.loaderId) {
        const neo = name.includes("neoforge")
        result.loaderId = neo ? "neoforge" : "forge"
        result.loaderLabel = neo ? "NeoForge" : "Forge"
      }
      const text = readText(name)
      if (text != null) {
        try {
          const data = toml.parse(text)
          const mods = Array.isArray(data.mods) ? data.mods : []
          if (typeof mods[0]?.modId === "string" && mods[0].modId.length) result.modId = mods[0].modId
          if (!result.minecraftVersion) {
            const dependencies = Object.values(data.dependencies ?? {}).flat() as Array<{ modId?: string; versionRange?: string }>
            const raw = dependencies.find(item => item?.modId === "minecraft")?.versionRange ?? data.minecraft_version ?? data.minecraft ?? ""
            const version = findMinecraftVersionInText(String(raw))
            if (version) result.minecraftVersion = version
          }
        } catch {
          // fallback: regex
          const m = /(?:minecraft_version|minecraft)\s*=\s*["']?([^"'\r\n]+)/i.exec(text)
          if (m) {
            const version = findMinecraftVersionInText(m[1])
            if (version && !result.minecraftVersion) result.minecraftVersion = version
          }
        }
      }
      break
    }
  }

  // ---------- 5. installer.json (Arclight и подобные) ----------
  const installerText = readText("META-INF/installer.json")
  if (installerText != null) {
    try {
      const data = JSON.parse(installerText)
      const installer = data.installer ?? {}
      if (installer.minecraft && !result.minecraftVersion) {
        result.minecraftVersion = String(installer.minecraft)
      }
      if (installer.neoforge && result.loaderId !== "neoforge") {
        result.loaderId = result.loaderId ? `${result.loaderId} + NeoForge` : "neoforge"
        result.loaderLabel = result.loaderLabel ? `${result.loaderLabel} + NeoForge` : "NeoForge"
      }
      if (installer.forge && !result.loaderId) {
        result.loaderId = "forge"
        result.loaderLabel = "Forge"
      }
      if (installer.fabricLoader && !/fabric/i.test(result.loaderId ?? "")) {
        result.loaderId = result.loaderId ? `${result.loaderId} + Fabric` : "fabric"
        result.loaderLabel = result.loaderLabel ? `${result.loaderLabel} + Fabric` : "Fabric"
      }
    } catch {}
  }

  // ---------- 6. Определение лоадера по структуре, если ещё не найден ----------
  if (!result.loaderId) {
    if (names.some((p: string) => p.startsWith("org/bukkit/") || p.startsWith("org/spigotmc/"))) {
      result.loaderId = "paper"
      result.loaderLabel = "Bukkit/Spigot/Paper-совместимый"
    } else if (names.some((p: string) => p.startsWith("net/minecraftforge/"))) {
      result.loaderId = "forge"
      result.loaderLabel = "Forge"
    } else if (names.some((p: string) => p.startsWith("net/fabricmc/"))) {
      result.loaderId = "fabric"
      result.loaderLabel = "Fabric"
    }
  }

  // Очистка loaderId: если он содержит "+", это гибрид — для запуска берём базовый id
  if (result.loaderId && result.loaderId.includes("+")) {
    const base = result.loaderId.split("+")[0].trim().toLowerCase()
    if (MODLOADER_IDS.includes(base)) {
      result.loaderId = base
    } else {
      result.loaderId = null
    }
  }

  return result
}
