import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8")

test("карточки сборок не включают HTML5 drag на тач-устройствах", () => {
  const source = read("components/launcher/instance/instance-list.tsx")
  expect(source).toContain('matchMedia("(hover: hover) and (pointer: fine)")')
  expect(source).toContain("draggable={dragEnabled && !isTrashing}")
  expect(source).toContain("clearDragState()")
  expect(source).toContain("setGroupContextMenu(null); setBuildContextMenu(null); setModlistMenuFor(null); clearDragState()")
  expect(source).toContain("e.preventDefault(); e.stopPropagation(); clearDragState(); setBuildContextMenu")
})

test("карточки серверов не включают HTML5 drag на тач-устройствах", () => {
  const page = read("components/launcher/servers-page.tsx")
  const tile = read("components/launcher/server-tile.tsx")
  expect(page).toContain('matchMedia("(hover: hover) and (pointer: fine)")')
  expect(page).toContain("draggable={dragEnabled}")
  expect(page).toContain("clearServerDragState()")
  expect(page).toContain("onMenuOpenChange")
  expect(page).toContain("setPressedServerId")
  expect(tile).toContain("onMenuOpenChange")
})

test("кастомные hover-стили не залипают на тач-устройствах", () => {
  const opaque = read("src/theme-opaque-surfaces.css")
  const hoverStart = opaque.indexOf('hover:bg-accent/5')
  const mediaStart = opaque.lastIndexOf("@media (hover: hover)", hoverStart)
  expect(mediaStart).toBeGreaterThanOrEqual(0)
  expect(opaque.slice(mediaStart, hoverStart)).not.toContain("}")
  expect(read("src/index.css")).toContain("@media (hover: hover)")
})
