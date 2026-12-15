import type { ModlistTheme } from "@xnlc/types"
import { LOADER_DISPLAY_NAMES, LOADER_ICON_ALIASES, LOADER_SVG_ICONS } from "../../../components/launcher/instance/loader-icons"

/** Строка списка модов для HTML-шаблона. */
export type ModlistHtmlRow = {
  index: number
  name: string
  slug: string
  version: string
  author: string
  /** Обложка мода; если нет — страница покажет инициал. */
  iconUrl?: string
  /** Аватар автора из Modrinth; для CurseForge остаются инициалы. */
  authorAvatarUrl?: string
}

/** Сборка для шапки страницы — те же данные, что видны в её карточке в лаунчере. */
export type ModlistBuildInfo = {
  modLoader?: string
  gameVersion?: string
  /** Иконка сборки уже как data URL — чтобы файл открывался и без сети. */
  iconUrl?: string
}

/** Тема лаунчера по умолчанию, если окно почему-то не передало свою. */
const DEFAULT_THEME: ModlistTheme = {
  background: "#010203",
  card: "#020204",
  foreground: "#ffffff",
  muted: "#07090d",
  mutedForeground: "#a2a8b3",
  border: "#0d1014",
  primary: "#f64b00",
  primaryForeground: "#030303",
  radius: "0.75rem",
  fontSans: "system-ui, -apple-system, 'Segoe UI', sans-serif",
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

/** Только то, что безопасно вставить в `src`: внешние https-картинки и data:image. */
function imageUrl(value: string | undefined): string {
  const url = (value ?? "").trim()
  if (!url) return ""
  return /^(https:\/\/|data:image\/)/i.test(url) ? url : ""
}

/** «Sodium» → «S», «jellysquid3» → «J», «some author» → «SA». */
function initials(value: string): string {
  const parts = value.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return "?"
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase()
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
}

/** Подпись загрузчика как в карточке сборки лаунчера. */
export function loaderLabel(loaderId: string): string {
  const id = loaderId.trim().toLowerCase()
  if (!id) return ""
  return LOADER_DISPLAY_NAMES[id] ?? id.charAt(0).toUpperCase() + id.slice(1)
}

/** SVG загрузчика из общих иконок лаунчера; цвет задаёт акцент темы. */
function loaderIcon(loaderId: string): string {
  const id = loaderId.trim().toLowerCase()
  const svg = LOADER_SVG_ICONS[LOADER_ICON_ALIASES[id] ?? id]
  if (!svg) return ""
  return `<span class="loader" aria-hidden="true">${svg}</span>`
}

/** Значения приходят из computed style темы — вырезаем только то, что сломало бы `<style>`. */
function cssValue(value: string | undefined, fallback: string): string {
  const next = (value ?? "").replace(/[<>{}]/g, "").trim()
  return next || fallback
}

function themeColorScheme(theme: ModlistTheme): "light" | "dark" {
  const match = /^#([0-9a-f]{6})$/i.exec(theme.background.trim())
  if (!match) return "dark"
  const value = Number.parseInt(match[1], 16)
  const luminance = (0.2126 * ((value >> 16) & 255) + 0.7152 * ((value >> 8) & 255) + 0.0722 * (value & 255)) / 255
  return luminance > 0.5 ? "light" : "dark"
}

/**
 * HTML-страница со списком модов в оформлении лаунчера: карточка сборки с
 * названием, загрузчиком и версией, его фон, акцент, шрифт и полоса прокрутки,
 * плюс поиск по таблице.
 */
export function renderModlistPage(name: string, rows: ModlistHtmlRow[], theme?: ModlistTheme, build?: ModlistBuildInfo): string {
  const t = theme ?? DEFAULT_THEME
  const colorScheme = themeColorScheme(t)
  const vars = [
    `--bg:${cssValue(t.background, DEFAULT_THEME.background)}`,
    `--card:${cssValue(t.card, DEFAULT_THEME.card)}`,
    `--fg:${cssValue(t.foreground, DEFAULT_THEME.foreground)}`,
    `--muted:${cssValue(t.muted, DEFAULT_THEME.muted)}`,
    `--muted-fg:${cssValue(t.mutedForeground, DEFAULT_THEME.mutedForeground)}`,
    `--border:${cssValue(t.border, DEFAULT_THEME.border)}`,
    `--primary:${cssValue(t.primary, DEFAULT_THEME.primary)}`,
    `--primary-fg:${cssValue(t.primaryForeground, DEFAULT_THEME.primaryForeground)}`,
    `--radius:${cssValue(t.radius, DEFAULT_THEME.radius)}`,
    `--font:${cssValue(t.fontSans, DEFAULT_THEME.fontSans)}`,
  ].join(";")

  const loaderId = String(build?.modLoader ?? "").trim().toLowerCase()
  const buildIcon = imageUrl(build?.iconUrl)
  const buildIconHtml = buildIcon
    ? `<img src="${escapeHtml(buildIcon)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">`
    : loaderIcon(loaderId) || `<span class="initials">${escapeHtml(initials(name))}</span>`
  const chips = [
    loaderId ? `<span class="chip">${loaderIcon(loaderId)}${escapeHtml(loaderLabel(loaderId))}</span>` : "",
    build?.gameVersion ? `<span class="chip version">${escapeHtml(build.gameVersion)}</span>` : "",
  ].filter(Boolean).join("")

  const body = rows.length === 0
    ? `<tr><td colspan="5" class="empty">В сборке нет модов</td></tr>`
    : rows.map(row => {
      const search = `${row.name} ${row.slug} ${row.version} ${row.author}`.toLowerCase()
      const icon = imageUrl(row.iconUrl)
      const avatar = imageUrl(row.authorAvatarUrl)
      const iconCell = `<span class="mod-icon">${escapeHtml(initials(row.name))}${icon ? `<img src="${escapeHtml(icon)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}</span>`
      const authorCell = row.author
        ? `<span class="author-cell"><span class="avatar">${escapeHtml(initials(row.author))}${avatar ? `<img src="${escapeHtml(avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}</span><span class="author-name">${escapeHtml(row.author)}</span></span>`
        : ""
      return `<tr data-search="${escapeHtml(search)}">`
        + `<td class="num">${row.index}</td>`
        + `<td><div class="mod">${iconCell}<span class="name">${escapeHtml(row.name)}</span></div></td>`
        + `<td class="slug col-slug">${escapeHtml(row.slug)}</td>`
        + `<td class="col-version">${row.version ? `<span class="ver">${escapeHtml(row.version)}</span>` : ""}</td>`
        + `<td class="author col-author">${authorCell}</td>`
        + `</tr>`
    }).join("")

  return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(name)} — моды</title>
<style>
:root { color-scheme: ${colorScheme}; ${vars} }
* { box-sizing: border-box; }
html, body { margin: 0; }
body {
  min-height: 100vh;
  background: var(--bg);
  color: var(--fg);
  font-family: var(--font);
  -webkit-font-smoothing: antialiased;
}
.wrap { max-width: 1000px; margin: 0 auto; padding: clamp(24px, 5vw, 48px) clamp(14px, 4vw, 32px); }
.top {
  display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap;
  margin-bottom: 18px;
}
.build {
  display: flex; align-items: center; gap: 12px; min-width: 0; width: fit-content;
  max-width: min(460px, 100%); padding: 10px 12px;
  border: 1px solid var(--border); border-radius: var(--radius);
  background: color-mix(in srgb, var(--muted) 40%, transparent);
}
.build-icon {
  width: 64px; height: 64px; flex: none; border-radius: var(--radius); overflow: hidden;
  display: grid; place-items: center; color: var(--primary);
}
.build-icon img { width: 100%; height: 100%; object-fit: cover; }
.build-icon .loader { display: inline-flex; width: 40px; height: 40px; }
.build-icon svg { width: 100%; height: 100%; display: block; }
.build-icon .initials { font-size: 20px; font-weight: 700; color: var(--muted-fg); }
.build-text { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
h1 { margin: 0; font-size: 20px; font-weight: 700; line-height: 1.25; letter-spacing: -0.01em; overflow-wrap: anywhere; }
.chips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12px; color: var(--muted-fg); }
.chip {
  display: inline-flex; align-items: center; gap: 6px; padding: 2px 8px;
  border: 1px solid var(--border); border-radius: 8px;
  background: color-mix(in srgb, var(--muted) 30%, transparent);
}
.chip .loader { display: inline-flex; width: 14px; height: 14px; color: var(--primary); }
.chip svg { width: 100%; height: 100%; display: block; }
.chip.version { font-variant-numeric: tabular-nums; }
.search { position: relative; display: flex; align-items: center; flex: 0 1 280px; min-width: min(280px, 100%); }
.search svg { position: absolute; left: 11px; width: 15px; height: 15px; color: var(--muted-fg); pointer-events: none; }
.search input {
  width: 100%; height: 38px; padding: 0 12px 0 34px; font: inherit; font-size: 13px;
  color: var(--fg); background: color-mix(in srgb, var(--muted) 70%, transparent);
  border: 1px solid var(--border); border-radius: 10px; outline: none;
}
.search input::placeholder { color: var(--muted-fg); }
.search input:focus { border-color: var(--primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--primary) 22%, transparent); }
.card {
  background: var(--card); border: 1px solid var(--border);
  border-radius: calc(var(--radius) * 1.4); overflow: hidden;
  box-shadow: 0 24px 60px -40px rgba(0, 0, 0, .8);
}
/* Как глобальные правила лаунчера: только webkit-стили, без scrollbar-color,
   иначе Chromium рисует системный ползунок и эти правила игнорирует. */
.table-wrap { max-height: min(70vh, 760px); overflow: auto; }
.table-wrap::-webkit-scrollbar { width: 6px; height: 6px; }
.table-wrap::-webkit-scrollbar-track { background: var(--muted); border-radius: calc(var(--radius) * 3 / 12); }
.table-wrap::-webkit-scrollbar-thumb { background: var(--border); border-radius: calc(var(--radius) * 3 / 12); }
.table-wrap::-webkit-scrollbar-thumb:hover { background: var(--primary); }
table { width: 100%; border-collapse: collapse; font-size: 14px; }
thead th {
  position: sticky; top: 0; z-index: 1; text-align: left; padding: 11px 16px;
  font-size: 10.5px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: var(--muted-fg);
  background: color-mix(in srgb, var(--card) 94%, var(--bg)); border-bottom: 1px solid var(--border);
}
tbody td { padding: 8px 16px; border-bottom: 1px solid color-mix(in srgb, var(--border) 70%, transparent); vertical-align: middle; }
tbody tr:last-child td { border-bottom: 0; }
tbody tr { transition: background-color .15s ease; }
tbody tr:hover { background: color-mix(in srgb, var(--primary) 8%, transparent); }
.num { width: 56px; color: var(--muted-fg); font-variant-numeric: tabular-nums; }
.mod { display: flex; align-items: center; gap: 10px; min-width: 0; }
.mod-icon {
  position: relative; width: 30px; height: 30px; flex: none; border-radius: 8px; overflow: hidden;
  display: grid; place-items: center;
  font-size: 11px; font-weight: 700; color: var(--muted-fg);
  background: color-mix(in srgb, var(--muted) 55%, transparent);
  border: 1px solid color-mix(in srgb, var(--border) 85%, transparent);
}
.mod-icon img, .avatar img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.name { font-weight: 600; }
.slug { color: var(--muted-fg); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; }
.ver {
  display: inline-block; padding: 2px 9px; border-radius: 999px; white-space: nowrap;
  font-size: 11.5px; font-weight: 700; color: var(--primary);
  background: color-mix(in srgb, var(--primary) 16%, transparent);
  border: 1px solid color-mix(in srgb, var(--primary) 30%, transparent);
}
.author { color: var(--muted-fg); }
.author-cell { display: flex; align-items: center; gap: 8px; min-width: 0; }
.avatar {
  position: relative; width: 22px; height: 22px; flex: none; border-radius: 50%; overflow: hidden;
  display: grid; place-items: center;
  font-size: 8.5px; font-weight: 700; letter-spacing: 0.02em; color: var(--primary);
  background: color-mix(in srgb, var(--primary) 16%, transparent);
  border: 1px solid color-mix(in srgb, var(--primary) 26%, transparent);
}
.author-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.empty, #empty { padding: 48px 20px; text-align: center; color: var(--muted-fg); font-size: 13px; }
@media (max-width: 640px) {
  .col-slug, .col-author { display: none; }
  .build { max-width: 100%; }
  .search { flex-basis: 100%; }
}
</style>
</head>
<body>
<div class="wrap">
  <header class="top">
    <div class="build">
      <div class="build-icon">${buildIconHtml}</div>
      <div class="build-text">
        <h1>${escapeHtml(name)}</h1>
        ${chips ? `<div class="chips">${chips}</div>` : ""}
      </div>
    </div>
    <label class="search">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path></svg>
      <input id="filter" type="search" placeholder="Поиск по модам…" autocomplete="off" aria-label="Поиск по модам">
    </label>
  </header>
  <div class="card">
    <div class="table-wrap">
      <table>
        <thead><tr><th class="num">#</th><th>Название</th><th class="col-slug">Slug</th><th class="col-version">Версия</th><th class="col-author">Автор</th></tr></thead>
        <tbody id="rows">${body}</tbody>
      </table>
      <div id="empty" hidden>Ничего не найдено</div>
    </div>
  </div>
</div>
<script>
(function () {
  var input = document.getElementById("filter");
  var rows = Array.prototype.slice.call(document.querySelectorAll("#rows tr[data-search]"));
  var empty = document.getElementById("empty");
  if (!input) return;
  input.addEventListener("input", function () {
    var query = input.value.trim().toLowerCase();
    var visible = 0;
    rows.forEach(function (row) {
      var match = !query || (row.getAttribute("data-search") || "").indexOf(query) !== -1;
      row.hidden = !match;
      if (match) visible++;
    });
    empty.hidden = visible !== 0 || rows.length === 0 ? true : false;
  });
})();
</script>
</body>
</html>`
}
