/** Ссылка на карточку мода в каталоге — общая для Markdown и CSV. */
export type ModlistSourceRef = {
  slug?: string
  source?: string
  /** Id проекта CurseForge — ссылка на карточку, если slug не подходит. */
  projectId?: string
}

export function modSourceUrl(mod: ModlistSourceRef): string | undefined {
  if (mod.source === "modrinth" && mod.slug) return `https://modrinth.com/mod/${encodeURIComponent(mod.slug)}`
  if (mod.source === "curseforge" && mod.projectId) return `https://www.curseforge.com/projects/${encodeURIComponent(mod.projectId)}`
  if (mod.source === "curseforge" && mod.slug) return `https://www.curseforge.com/minecraft/mc-mods/${encodeURIComponent(mod.slug)}`
  return undefined
}
