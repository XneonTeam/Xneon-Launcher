import { test } from "bun:test"
import { expect } from "bun:test"
import { JAVA_ARGS_PRESETS, trimJavaArgsForPlatform } from "../../components/launcher/server/java-flag-presets"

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

test("пресеты аргументов: Linux-only наборы скрыты на Windows, чужие флаги убраны", () => {
  const forWindows = JAVA_ARGS_PRESETS.filter(preset => !preset.platforms || preset.platforms.includes("win32"))
  expect(forWindows.some(preset => preset.id === "aikar")).toBe(true)
  expect(forWindows.some(preset => preset.id === "hilltty")).toBe(false)
  expect(forWindows.some(preset => preset.id === "meowice")).toBe(false)
  expect(forWindows.some(preset => preset.id === "obydux")).toBe(false)

  expect(trimJavaArgsForPlatform("-XX:+UseNUMA -XX:+UseG1GC -Djava.security.egd=file:/dev/urandom", "win32"))
    .toBe("-XX:+UseG1GC")
  expect(trimJavaArgsForPlatform("-XX:+UseNUMA", "linux")).toBe("-XX:+UseNUMA")
})
