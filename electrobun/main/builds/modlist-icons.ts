import fs from "node:fs/promises"
import path from "node:path"
import { readContentMetadataFromPath } from "./metadata"

export async function readModlistIcons(intent: string, mods: readonly { slug?: string }[]): Promise<string[]> {
  const icons = Array<string>(mods.length).fill("")
  const folder = path.join(intent, "mods")
  const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => [])
  const files = new Map<string, string>()
  for (const entry of entries) {
    if (!entry.isFile() || !/\.(jar|zip|litemod)(\.disabled)?$/i.test(entry.name)) continue
    const slug = entry.name.replace(/\.disabled$/i, "")
    if (!files.has(slug) || slug === entry.name) files.set(slug, entry.name)
  }

  // Ограничиваем число одновременно открытых архивов на больших сборках.
  let next = 0
  async function worker() {
    while (next < mods.length) {
      const index = next++
      const file = files.get(mods[index]?.slug ?? "")
      if (!file) continue
      try {
        const { icon_url } = await readContentMetadataFromPath(path.join(folder, file))
        if (icon_url?.startsWith("data:image/")) icons[index] = icon_url
      } catch { /* Повреждённый архив не должен прерывать экспорт. */ }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  return icons
}
