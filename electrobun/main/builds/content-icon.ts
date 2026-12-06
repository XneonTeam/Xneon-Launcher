import { probeImage } from "@xnlc/parser"

/** Список показывает 40px: 128px хватает и для экрана с высоким DPI. */
export const CONTENT_ICON_SIZE = 128
const PNG_PREFIX = "data:image/png;base64,"
const extensionByMime: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpeg", "image/gif": "gif", "image/webp": "webp",
  "image/bmp": "bmp", "image/x-icon": "ico", "image/svg+xml": "svg",
}

/** Расширение файла хранилища для MIME иконки; неизвестный формат не превращается в PNG. */
export function contentIconExtension(mimeType: string): string | null {
  return extensionByMime[mimeType] ?? null
}

/**
 * Уменьшает PNG-превью до {@link CONTENT_ICON_SIZE}. Работает с сырыми байтами:
 * base64 существует только на старых границах (SQLite, data URL из архива).
 * Нативный Bun.Image декодирует и кодирует вне main-потока, поэтому скан не
 * блокирует UI и не держит пиксельные буферы в JS-куче.
 */
export async function normalizeContentIconBytes(bytes: Uint8Array, mimeType: string): Promise<{ bytes: Uint8Array; extension: string }> {
  const extension = contentIconExtension(mimeType)
  if (!extension) throw new Error(`Unsupported content icon type: ${mimeType}`)
  // Не-PNG форматы сохраняются как есть: иконки модов почти всегда PNG, а
  // принудительная перекодировка сжимаемых/анимированных форматов не нужна.
  if (mimeType !== "image/png") return { bytes, extension }
  try {
    // Бюджет пикселей проверяется до декодирования — как и в probeImage.
    const info = probeImage(bytes)
    if (info.width <= CONTENT_ICON_SIZE && info.height <= CONTENT_ICON_SIZE) return { bytes, extension }
    const resized = await new Bun.Image(bytes)
      .resize(CONTENT_ICON_SIZE, CONTENT_ICON_SIZE, { filter: "box", fit: "inside", withoutEnlargement: true })
      .png({ compressionLevel: 9 })
      .bytes()
    return { bytes: resized, extension }
  } catch {
    // Ошибка превью не должна скрывать мод или менять существующий формат.
    return { bytes, extension }
  }
}

/** Старый строковый вид: нормализует data URL и возвращает его же при отказе. */
export async function normalizeContentIcon(icon: string): Promise<string> {
  if (!icon.startsWith(PNG_PREFIX)) return icon
  try {
    const bytes = Buffer.from(icon.slice(PNG_PREFIX.length), "base64")
    const normalized = await normalizeContentIconBytes(bytes, "image/png")
    if (normalized.bytes === bytes) return icon
    return PNG_PREFIX + Buffer.from(normalized.bytes).toString("base64")
  } catch {
    return icon
  }
}

// Готовые изображения принадлежат дисковому content-icon-assets. Не держим
// параллельный base64-кеш поверх scanner/resources.
export function getContentIconCacheStats() { return { entries: 0, estimatedBytes: 0 } }

/** Старый снимок сборки читается раньше скана: не показываем оригиналы даже на один кадр. */
export async function normalizeBuildContentIcons<T extends { mods: unknown[]; resourcepacks: unknown[]; shaders: unknown[] }>(content: T | null): Promise<T | null> {
  if (!content) return content
  let next = content
  for (const key of ["mods", "resourcepacks", "shaders"] as const) {
    if (!Array.isArray(content[key])) continue
    let changed = false
    const items = await Promise.all(content[key].map(async item => {
      if (!item || typeof item !== "object" || !("icon_url" in item) || typeof item.icon_url !== "string") return item
      const icon = await normalizeContentIcon(item.icon_url)
      if (icon === item.icon_url) return item
      changed = true
      return { ...item, icon_url: icon }
    }))
    if (changed) next = { ...next, [key]: items }
  }
  return next
}
