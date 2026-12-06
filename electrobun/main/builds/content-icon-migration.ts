import { isDbAvailable, vacuumDatabase } from "../../db/core"
import { listBuildsWithLegacyIcons, listContentIconMigrations, markContentIconMigration, updateBuildContentColumns } from "../../db/builds"
import { listResourcesWithLegacyIcons, updateResourceIcons } from "../../db/resources"
import { listReferencedContentIconFiles } from "../../db/content-icons"
import { getSetting, setSetting } from "../../db/settings"
import { logRuntime } from "../runtime"
import { storeContentIcon, sweepContentIcons } from "./content-icon-assets"

const DONE_KEY = "contentIconsMigrated"
const RESOURCES_DONE_KEY = "contentIconsResourcesMigrated"
const VACUUM_KEY = "contentIconsVacuumed"
const SWEEP_KEY = "contentIconsSweptAt"
const SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000
const CONTENT_KEYS = ["mods", "resourcepacks", "shaders"] as const

const yieldToEventLoop = () => new Promise<void>(resolve => setImmediate(resolve))

/**
 * Разовая (и безопасно повторяемая) миграция встроенных data-URL иконок в
 * файловое хранилище с компактной ссылкой `xnl-icon:<sha256>.<ext>`.
 *
 * Порядок: сначала файл на диске, потом UPDATE строки, потом маркер в
 * `content_icon_migrations`. Прерывание на любом шаге оставляет сборку в
 * рабочем состоянии: старый base64 читается, новый файл уже существует,
 * повторный проход идемпотентен.
 */
export async function migrateLegacyContentIcons(): Promise<{ builds: number; icons: number }> {
  if (!isDbAvailable()) return { builds: 0, icons: 0 }

  const builds = await migrateBuildIcons()
  const resourceIcons = await migrateResourceIcons()
  await sweepOnce()
  scheduleVacuumOnce()
  return { builds: builds.builds, icons: builds.icons + resourceIcons }
}

async function migrateBuildIcons(): Promise<{ builds: number; icons: number }> {
  if (await getSetting(DONE_KEY) === "1") return { builds: 0, icons: 0 }

  const rows = listBuildsWithLegacyIcons()
  const done = new Set(listContentIconMigrations())
  let migratedBuilds = 0
  let migratedIcons = 0

  for (const row of rows) {
    if (done.has(row.id)) continue
    const columns: Partial<Record<(typeof CONTENT_KEYS)[number], string>> = {}
    for (const key of CONTENT_KEYS) {
      const raw = row[key]
      if (!raw || !raw.includes("data:image/")) continue
      let parsed: unknown
      try {
        parsed = JSON.parse(raw)
      } catch {
        // Повреждённый JSON не трогаем: его восстановит обычный путь чтения.
        continue
      }
      if (!Array.isArray(parsed)) continue
      let changed = false
      const next: unknown[] = []
      for (const item of parsed) {
        if (!item || typeof item !== "object") {
          next.push(item)
          continue
        }
        const icon = (item as { icon_url?: unknown }).icon_url
        if (typeof icon !== "string" || !icon.startsWith("data:image/")) {
          next.push(item)
          continue
        }
        const stored = await storeContentIcon(icon)
        if (stored === icon) {
          next.push(item)
          continue
        }
        changed = true
        migratedIcons += 1
        next.push({ ...(item as Record<string, unknown>), icon_url: stored })
      }
      if (changed) columns[key] = JSON.stringify(next)
    }

    if (Object.keys(columns).length > 0) updateBuildContentColumns(row.id, columns)
    markContentIconMigration(row.id)
    if (Object.keys(columns).length > 0) migratedBuilds += 1
    // Большие JSON не должны держать main-поток: между сборками уступаем цикл.
    await yieldToEventLoop()
  }

  await setSetting(DONE_KEY, "1")
  if (migratedBuilds > 0) logRuntime(`[Icons] Перенесено в файловое хранилище: сборок ${migratedBuilds}, иконок ${migratedIcons}`)
  return { builds: migratedBuilds, icons: migratedIcons }
}

/**
 * Кэш метаданных `resources.icon` мигрируется отдельно от JSON сборок:
 * именно здесь лежат исходные data-URL, из которых собирается список модов.
 * Пачки ограничены, поэтому большая БД не блокирует main надолго.
 */
async function migrateResourceIcons(): Promise<number> {
  if (await getSetting(RESOURCES_DONE_KEY) === "1") return 0

  const seen = new Set<string>()
  let migrated = 0
  for (;;) {
    const rows = listResourcesWithLegacyIcons(200).filter(row => !seen.has(row.sha1))
    if (rows.length === 0) break
    const updates: Array<{ sha1: string; previous: string; icon: string }> = []
    for (const row of rows) {
      seen.add(row.sha1)
      try {
        const stored = await storeContentIcon(row.icon)
        // Неподдерживаемый/слишком большой формат не должен остаться в БД
        // мегабайтной строкой; превью для него всё равно не построить.
        updates.push({ sha1: row.sha1, previous: row.icon, icon: stored === row.icon ? "" : stored })
      } catch {
        updates.push({ sha1: row.sha1, previous: row.icon, icon: "" })
      }
    }
    await updateResourceIcons(updates)
    migrated += updates.length
    await yieldToEventLoop()
    if (rows.length < 200) break
  }

  if (listResourcesWithLegacyIcons(1).length === 0) await setSetting(RESOURCES_DONE_KEY, "1")
  if (migrated > 0) logRuntime(`[Icons] Кэш ресурсов переведён на компактные ссылки: ${migrated}`)
  return migrated
}

/**
 * Удаление осиротевших файлов раз в сутки. Ссылки читаются из БД, а свежие
 * файлы защищены grace-периодом: скан мог записать иконку до сохранения сборки.
 */
async function sweepOnce(): Promise<void> {
  const previous = Number(await getSetting(SWEEP_KEY) ?? 0)
  if (Number.isFinite(previous) && previous > 0 && Date.now() - previous < SWEEP_INTERVAL_MS) return
  try {
    const removed = await sweepContentIcons(listReferencedContentIconFiles())
    await setSetting(SWEEP_KEY, String(Date.now()))
    if (removed > 0) logRuntime(`[Icons] Удалено неиспользуемых файлов: ${removed}`)
  } catch (error) {
    logRuntime(`[Icons] Очистка хранилища не удалась: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * VACUUM откладываем: он блокирует запись и заметно нагружает диск. К этому
 * моменту окно уже открыто, поэтому пауза в 30 секунд прячет работу за
 * обычным простоем.
 */
function scheduleVacuumOnce(): void {
  void (async () => {
    if (await getSetting(VACUUM_KEY) === "1") return
    setTimeout(() => {
      try {
        vacuumDatabase()
        void setSetting(VACUUM_KEY, "1")
      } catch {}
    }, 30_000).unref()
  })()
}
