import { expect, test } from "bun:test"
import path from "node:path"
import { createGameActivity } from "../../electrobun/main/game-activity"

test("активная Android-сессия защищает нормализованный каталог, но не соседний", async () => {
  let running = true
  let directory: string | undefined = path.resolve("intents", "active")
  const activity = createGameActivity({
    android: true,
    desktopActive: () => false,
    desktopDirectoryActive: () => false,
    androidActive: async () => running,
    androidDirectory: () => directory,
  })
  expect(await activity.active()).toBe(true)
  expect(await activity.directoryActive(path.join("intents", "active", "..", "active"))).toBe(true)
  expect(await activity.directoryActive(path.join("intents", "other"))).toBe(false)
  directory = undefined
  expect(await activity.directoryActive(path.join("intents", "other"))).toBe(true)
  running = false
  expect(await activity.active()).toBe(false)
  expect(await activity.directoryActive(path.join("intents", "active"))).toBe(false)
})

test("desktop-проверки делегируются оркестратору", async () => {
  const activity = createGameActivity({
    android: false,
    desktopActive: () => true,
    desktopDirectoryActive: dir => dir === "active",
    androidActive: async () => { throw new Error("Android не должен вызываться") },
    androidDirectory: () => undefined,
  })
  expect(await activity.active()).toBe(true)
  expect(await activity.directoryActive("active")).toBe(true)
  expect(await activity.directoryActive("other")).toBe(false)
})
