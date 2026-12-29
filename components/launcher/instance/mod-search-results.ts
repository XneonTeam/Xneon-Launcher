import type { ModSearchResult } from "./types"

// Сохраняем буквы всех алфавитов и значимые символы вроде «+» в названиях.
function identity(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[\s_-]+/gu, "")
}

export function combinedModResults(pages: Map<number, ModSearchResult[]>, page: number) {
  const slugs = new Set<string>()
  const names = new Set<string>()
  for (const projects of pages.values()) {
    for (const project of projects) {
      if (project.source !== "modrinth") continue
      if (project.slug) slugs.add(identity(project.slug))
      if (project.name) names.add(identity(project.name))
    }
  }
  let duplicates = 0
  const results: ModSearchResult[] = []
  for (const [index, projects] of pages) {
    for (const project of projects) {
      if (project.source === "curseforge" &&
        ((project.slug && slugs.has(identity(project.slug))) || (project.name && names.has(identity(project.name))))) {
        duplicates++
      } else if (index === page) {
        results.push(project)
      }
    }
  }
  return { results, duplicates }
}
