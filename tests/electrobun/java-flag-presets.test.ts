import { test } from "bun:test"
import { expect } from "bun:test"
import { JAVA_ARGS_PRESETS } from "../../components/launcher/server/java-flag-presets"

test("пресеты аргументов сервера: уникальные id и источники", () => {
  const ids = JAVA_ARGS_PRESETS.map(preset => preset.id)
  expect(new Set(ids).size).toBe(ids.length)
  expect(ids).toContain("benchmarked")
  expect(ids).toContain("benchmarked-zgc")
  expect(JAVA_ARGS_PRESETS.find(preset => preset.id === "benchmarked-zgc")?.flags).toContain("-XX:+UseZGC")
  for (const preset of JAVA_ARGS_PRESETS) {
    expect(preset.flags.length).toBeGreaterThan(0)
    expect(preset.source?.startsWith("https://")).toBe(true)
    // Память и запуск задаёт сам лаунчер, в наборе их быть не должно.
    expect(/-Xm[sx]/.test(preset.flags)).toBe(false)
    expect(preset.flags).not.toContain("-jar")
    expect(preset.flags).not.toContain("server.jar")
  }
})
