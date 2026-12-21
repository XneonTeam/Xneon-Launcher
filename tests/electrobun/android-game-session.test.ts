import { expect, test } from "bun:test"
import { startAndroidGameSession } from "../../electrobun/main/android-game-session"
import type { ActiveGameSession } from "../../electrobun/main/session-tracker"

test("Android записывает время сборки один раз и показывает активную сессию", async () => {
  let now = 100_000
  let active: ActiveGameSession | null = null
  const updates: unknown[] = []
  const records: unknown[] = []
  let notifications = 0
  const finish = startAndroidGameSession({buildId:"build-1", buildName:"Сборка", mcVersion:"1.21"}, {
    now: () => now, setActive: value => { active = value },
    updatePlaytime: async (...value) => { updates.push(value) },
    record: async value => { records.push(value) }, notify: () => { notifications++ },
  })
  expect(active).toMatchObject({buildId:"build-1", startedAt:100_000})
  now += 10_900
  await finish()
  await finish()
  expect(active).toBeNull()
  expect(updates).toEqual([["build-1", 10]])
  expect(records).toEqual([{buildId:"build-1", buildName:"Сборка", startedAt:100_000, endedAt:110_900, duration:10}])
  expect(notifications).toBe(2)
})

test("Android записывает обычный Minecraft без изменения времени сборки", async () => {
  let now = 2000
  let updates = 0
  const records: string[] = []
  const finish = startAndroidGameSession({mcVersion:"1.20"}, {
    now: () => now, setActive: () => {},
    updatePlaytime: async () => { updates++ },
    record: async value => { records.push(value.buildId) }, notify: () => {},
  })
  now += 3000
  await finish()
  expect(updates).toBe(0)
  expect(records).toEqual(["minecraft:1.20"])
})
