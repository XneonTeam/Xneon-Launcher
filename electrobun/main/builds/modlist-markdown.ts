import { loaderLabel } from "./modlist-html"

/** Строка списка модов для Markdown-экспорта. */
export type ModlistMarkdownRow = {
  index: number
  name: string
  slug: string
  version: string
  author: string
  source?: string
  /** Id проекта CurseForge — ссылка на карточку, если slug не подходит. */
  projectId?: string
}

/** Сборка для шапки — загрузчик и версия игры, как в её карточке. */
export type ModlistMarkdownBuild = {
  modLoader?: string
  gameVersion?: string
}

const oneLine = (value: string) => value.replace(/\r?\n/g, " ").trim()
/** Внутри таблицы `|` разделяет ячейки — экранируем. */
const cell = (value: string) => oneLine(value).replace(/\|/g, "\\|")
/** Текст ссылки не должен ломать её квадратные скобки; внутри таблицы ещё и `|`. */
const linkText = (value: string) => oneLine(value).replace(/([\\[\]|])/g, "\\$1")

function modUrl(row: ModlistMarkdownRow): string | undefined {
  if (row.source === "modrinth" && row.slug) return `https://modrinth.com/mod/${encodeURIComponent(row.slug)}`
  if (row.source === "curseforge" && row.projectId) return `https://www.curseforge.com/projects/${encodeURIComponent(row.projectId)}`
  if (row.source === "curseforge" && row.slug) return `https://www.curseforge.com/minecraft/mc-mods/${encodeURIComponent(row.slug)}`
  return undefined
}

/** Список авторов через запятую — не один пользователь, ссылку не даём. */
function authorUrl(row: ModlistMarkdownRow): string | undefined {
  if (row.source !== "modrinth" || !row.author || row.author.includes(",")) return undefined
  return `https://modrinth.com/user/${encodeURIComponent(row.author.trim())}`
}

/**
 * Markdown-модлист в оформлении лаунчера: заголовок сборки, загрузчик и
 * версия игры, таблица модов со ссылками на карточки и авторов.
 */
export function renderModlistMarkdown(name: string, rows: ModlistMarkdownRow[], build?: ModlistMarkdownBuild): string {
  const meta = [
    build?.modLoader ? `**Загрузчик:** ${loaderLabel(build.modLoader)}` : "",
    build?.gameVersion ? `**Версия игры:** ${cell(build.gameVersion)}` : "",
  ].filter(Boolean).join(" · ")

  const parts = [`# ${oneLine(name)}`]
  if (meta) parts.push("", meta)
  if (rows.length === 0) {
    parts.push("", "_В сборке нет модов_")
    return `${parts.join("\n")}\n`
  }

  const lines = rows.map(row => {
    const url = modUrl(row), author = authorUrl(row)
    const mod = url ? `[${linkText(row.name)}](${url})` : linkText(row.name)
    const authorCell = row.author
      ? author ? `[${linkText(row.author)}](${author})` : cell(row.author)
      : "—"
    const version = row.version && row.version !== "local" ? `\`${cell(row.version)}\`` : "—"
    return `| ${row.index} | ${mod} | ${version} | ${authorCell} |`
  })

  parts.push("", "| # | Мод | Версия | Автор |", "| -: | --- | --- | --- |", ...lines)
  return `${parts.join("\n")}\n`
}
