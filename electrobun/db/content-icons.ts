import { isDbAvailable, queryAll } from "./core"

/**
 * Имена файлов из маркеров `xnl-icon:<sha256>.<ext>`. Ссылки живут в трёх
 * местах: JSON контента сборки, `resources.icon` и настройки (например, кэш
 * обновлений). Собираем их множеством, чтобы mark-and-sweep не удалил файл,
 * на который ещё ссылается хотя бы одна запись.
 */
const markerPattern = /xnl-icon:([a-f0-9]{64}\.(?:png|jpeg|gif|webp|bmp|ico|svg))/g

function collect(value: unknown, out: Set<string>): void {
  if (typeof value !== "string" || !value.includes("xnl-icon:")) return
  for (const match of value.matchAll(markerPattern)) out.add(match[1])
}

export function listReferencedContentIconFiles(): string[] {
  if (!isDbAvailable()) return []
  const out = new Set<string>()

  // Только строки с маркером: тяжёлый JSON без иконок не читается вовсе.
  const builds = queryAll<Record<string, unknown>>(
    `SELECT mods, resourcepacks, shaders, icon, coverImage FROM builds
     WHERE instr(COALESCE(mods, ''), 'xnl-icon:') > 0
        OR instr(COALESCE(resourcepacks, ''), 'xnl-icon:') > 0
        OR instr(COALESCE(shaders, ''), 'xnl-icon:') > 0
        OR instr(COALESCE(icon, ''), 'xnl-icon:') > 0
        OR instr(COALESCE(coverImage, ''), 'xnl-icon:') > 0`,
  )
  for (const row of builds) {
    collect(row.mods, out)
    collect(row.resourcepacks, out)
    collect(row.shaders, out)
    collect(row.icon, out)
    collect(row.coverImage, out)
  }

  for (const row of queryAll<{ icon: string }>("SELECT icon FROM resources WHERE icon LIKE 'xnl-icon:%'")) collect(row.icon, out)

  // Кэш обновлений контента хранит маркеры вместо session URL.
  for (const row of queryAll<{ value: string }>("SELECT value FROM settings WHERE value LIKE '%xnl-icon:%'")) collect(row.value, out)

  return [...out]
}
