import { expect, test } from "bun:test"

test("Android server notification: адрес XN Connect, очередь и ошибки моста", () => {
  const result = Bun.spawnSync([process.execPath, "tests/helpers/android-server-notification-probe.ts"], {
    stdout: "pipe",
    stderr: "pipe",
  })
  expect(result.exitCode, result.stderr.toString()).toBe(0)
  expect(result.stdout.toString()).toContain("android-server-notification-probe ok")
})
