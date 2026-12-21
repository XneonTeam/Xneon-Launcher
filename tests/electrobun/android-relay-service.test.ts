import { expect, test } from "bun:test"

test("Android relay foreground service: владельцы, очередь команд и повтор после ошибки", () => {
  const result = Bun.spawnSync([process.execPath, "tests/helpers/android-relay-service-probe.ts"], {
    stdout: "pipe",
    stderr: "pipe",
  })
  expect(result.exitCode, result.stderr.toString()).toBe(0)
  expect(result.stdout.toString()).toContain("android-relay-service-probe ok")
})
