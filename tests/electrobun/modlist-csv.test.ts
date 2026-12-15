import { test } from "bun:test"
import { expect } from "bun:test"
import { renderModlistCsv } from "../../electrobun/main/builds/modlist-csv"

test("модлист CSV: таблица с ссылками, BOM и CRLF", () => {
  const csv = renderModlistCsv([
    { index: 1, name: "Sodium", slug: "sodium", version: "0.5.8", author: "jellysquid3", source: "modrinth" },
    { index: 2, name: "Example", slug: "example", version: "1.0", author: "Someone", source: "curseforge", projectId: "238222" },
    { index: 3, name: "Local Mod", slug: "", version: "local", author: "" },
  ])

  expect(csv.startsWith("\uFEFF#;Name;Slug;Version;Author;Source;URL\r\n")).toBe(true)
  expect(csv).toContain("1;Sodium;sodium;0.5.8;jellysquid3;modrinth;https://modrinth.com/mod/sodium\r\n")
  expect(csv).toContain("2;Example;example;1.0;Someone;curseforge;https://www.curseforge.com/projects/238222\r\n")
  expect(csv).toContain("3;Local Mod;;local;;;\r\n")
})

test("модлист CSV: экранирование разделителя, кавычек и формул", () => {
  const csv = renderModlistCsv([
    { index: 1, name: 'A;B "quoted"', slug: "a", version: "1", author: "=SUM(A1)" },
  ])
  expect(csv).toContain('1;"A;B ""quoted""";a;1;\'=SUM(A1);;\r\n')
})

test("модлист CSV: пустая сборка остаётся таблицей с заголовком", () => {
  expect(renderModlistCsv([])).toBe("\uFEFF#;Name;Slug;Version;Author;Source;URL\r\n")
})
