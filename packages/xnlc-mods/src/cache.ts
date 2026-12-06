// ============================================================
// @xnlc/mods — дисковый кэш каталога FTB
// Сетевой клиент (`ftb-client.ts`) только просит прочитать или
// записать снимок каталога. Путь к файлу задаёт main-процесс.
// ============================================================

import type { ModSearchResult } from "./types.js"

/**
 * Дисковый кэш живёт заметно дольше памяти: устаревший каталог отдаём сразу и
 * обновляем фоном. Совсем старый (больше недели) считаем недействительным.
 */
const CATALOG_DISK_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

/** Версия формата кэша: старые файлы без загрузчиков/версий считаем устаревшими. */
export const CATALOG_CACHE_VERSION = 4

export interface CachedCatalog {
  at: number
  v: number
  items: ModSearchResult[]
}

let catalogCacheFile: string | null = null

/** Путь задаёт main-процесс; `null` отключает дисковый кэш. */
export function setFtbCatalogCacheFile(file: string | null): void {
  catalogCacheFile = file
}

export async function readCatalogCacheFile(): Promise<CachedCatalog | null> {
  if (!catalogCacheFile) return null
  try {
    const fs = await import("node:fs/promises")
    const raw = await fs.readFile(catalogCacheFile, "utf-8")
    const parsed = JSON.parse(raw) as CachedCatalog
    if (!parsed?.at || !Array.isArray(parsed.items)) return null
    if (parsed.v !== CATALOG_CACHE_VERSION) return null
    // Устаревший каталог (но не старше недели) тоже годится: он отдаётся сразу,
    // а сеть догоняет фоном — ждать пользователю не нужно.
    if (Date.now() - parsed.at > CATALOG_DISK_MAX_AGE_MS) return null
    return parsed
  } catch {
    return null
  }
}

export async function writeCatalogCacheFile(value: CachedCatalog): Promise<void> {
  if (!catalogCacheFile) return
  try {
    const fs = await import("node:fs/promises")
    const path = await import("node:path")
    await fs.mkdir(path.dirname(catalogCacheFile), { recursive: true })
    await fs.writeFile(catalogCacheFile, JSON.stringify(value), "utf-8")
  } catch {
    // кэш не критичен: при ошибке просто скачаем каталог в следующий раз
  }
}
