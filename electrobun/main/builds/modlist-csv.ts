import { modSourceUrl } from "./modlist-links"

/** Строка списка модов для CSV-экспорта. */
export type ModlistCsvRow = {
  index: number
  name: string
  slug: string
  version: string
  author: string
  source?: string
  projectId?: string
}

/**
 * Поле CSV по RFC 4180: кавычки только когда нужны. Значение, начинающееся
 * с `=`, `+`, `-` или `@`, экранируем — иначе Excel примет его за формулу.
 */
function field(value: string): string {
  let text = value.replace(/\r?\n/g, " ").trim()
  if (/^[=+\-@]/.test(text)) text = `'${text}`
  return /[;"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** Таблица модов для Excel: `;` как в русской локали, CRLF и BOM для кириллицы. */
export function renderModlistCsv(rows: ModlistCsvRow[]): string {
  const header = ["#", "Name", "Slug", "Version", "Author", "Source", "URL"]
  const lines = rows.map(row => [
    String(row.index),
    row.name,
    row.slug,
    row.version,
    row.author,
    row.source ?? "",
    modSourceUrl(row) ?? "",
  ].map(field).join(";"))
  return `\uFEFF${[header.join(";"), ...lines].join("\r\n")}\r\n`
}
