import { test } from "bun:test"
import { expect } from "bun:test"
import { renderModlistMarkdown } from "../../electrobun/main/builds/modlist-markdown"

test("модлист Markdown: шапка сборки, таблица и ссылки", () => {
  const md = renderModlistMarkdown("Fabulously Optimized", [
    { index: 1, name: "Sodium", slug: "sodium", version: "0.5.8", author: "jellysquid3", source: "modrinth" },
    { index: 2, name: "Example", slug: "example", version: "1.0", author: "Someone", source: "curseforge", projectId: "238222" },
    { index: 3, name: "A|B", slug: "", version: "local", author: "" },
  ], { modLoader: "fabric", gameVersion: "26.3" })

  expect(md).toContain("# Fabulously Optimized")
  expect(md).toContain("**Загрузчик:** Fabric · **Версия игры:** 26.3")
  expect(md).toContain("| 1 | [Sodium](https://modrinth.com/mod/sodium) | `0.5.8` | [jellysquid3](https://modrinth.com/user/jellysquid3) |")
  expect(md).toContain("| 2 | [Example](https://www.curseforge.com/projects/238222) | `1.0` | Someone |")
  // Внутри таблицы разделитель экранируется, а неизвестная версия и автор — прочерк.
  expect(md).toContain("| 3 | A\\|B | — | — |")
})

test("модлист Markdown: несколько авторов без ссылки и пустая сборка", () => {
  const md = renderModlistMarkdown("Pack", [
    { index: 1, name: "Mod", slug: "mod", version: "", author: "a, b", source: "modrinth" },
  ])
  expect(md).not.toContain("https://modrinth.com/user/a, b")
  expect(md).toContain("| a, b |")
  expect(renderModlistMarkdown("Empty", [])).toContain("_В сборке нет модов_")
})
