// ============================================================
// @xnlc/archives — Server JAR metadata primitives
// Низкоуровневые константы и нормализация метаданных, общие для
// парсера контента и анализа серверных JAR (`@xnlc/servers`).
// Модуль намеренно не тянет ArchiveContext и worker-инфраструктуру.
// ============================================================

/** Паттерн версии Minecraft: 1.20.1, 1.21, 1.7.10, 26.1, 24w14a. */
export const MC_VERSION_PATTERN = /\b(?:1\.\d{1,2}(?:\.\d{1,2})?|[2-9]\d\.\d{1,2}(?:\.\d{1,2})?(?:-snapshot-\d+)?|\d{2}w\d{2}[a-z])\b/i

export const MODLOADER_IDS: readonly string[] = [
  "vanilla", "forge", "fabric", "quilt", "neoforge",
  "paper", "spigot", "bukkit", "purpur", "folia",
  "sponge", "bungeecord", "velocity", "waterfall",
]

/** Метаданные JAR читаются целиком: всё, что больше, заведомо не манифест. */
export const MAX_JAR_METADATA_ENTRY_SIZE = 2_000_000

export const JAR_METADATA_NAMES: ReadonlySet<string> = new Set([
  "meta-inf/manifest.mf",
  "version.json",
  "meta-inf/version.json",
  "fabric.mod.json",
  "meta-inf/mods.toml",
  "meta-inf/neoforge.mods.toml",
  "meta-inf/installer.json",
])

export function findMinecraftVersionInText(text: string): string | null {
  const match = MC_VERSION_PATTERN.exec(text)
  return match ? match[0] : null
}

/** Человекочитаемая метка лоадера → id и каноническое имя. */
export function normalizeLoaderLabel(label: string | null): { loaderId: string | null; loaderLabel: string | null } {
  if (!label) return { loaderId: null, loaderLabel: null }
  const l = label.toLowerCase()
  if (l.includes("neoforge")) return { loaderId: "neoforge", loaderLabel: "NeoForge" }
  if (l.includes("forge")) return { loaderId: "forge", loaderLabel: "Forge" }
  if (l.includes("fabric")) return { loaderId: "fabric", loaderLabel: "Fabric" }
  if (l.includes("quilt")) return { loaderId: "quilt", loaderLabel: "Quilt" }
  if (l.includes("purpur")) return { loaderId: "purpur", loaderLabel: "Purpur" }
  if (l.includes("folia")) return { loaderId: "folia", loaderLabel: "Folia" }
  if (l.includes("spigot")) return { loaderId: "spigot", loaderLabel: "Spigot" }
  if (l.includes("bukkit")) return { loaderId: "bukkit", loaderLabel: "Bukkit" }
  if (l.includes("paper")) return { loaderId: "paper", loaderLabel: "Paper" }
  if (l.includes("velocity")) return { loaderId: "velocity", loaderLabel: "Velocity" }
  if (l.includes("waterfall")) return { loaderId: "waterfall", loaderLabel: "Waterfall" }
  if (l.includes("bungee")) return { loaderId: "bungeecord", loaderLabel: "BungeeCord" }
  if (l.includes("sponge")) return { loaderId: "sponge", loaderLabel: "Sponge" }
  if (l.includes("vanilla") || l.includes("minecraft")) return { loaderId: "vanilla", loaderLabel: "Vanilla" }
  return { loaderId: null, loaderLabel: label }
}
