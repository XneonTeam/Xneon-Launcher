import { expect, test } from "bun:test"

test("Android server host: пути, Java, метрики, spawn/runJava/ensureJava через :server", () => {
  const result = Bun.spawnSync([process.execPath, "tests/helpers/android-server-probe.ts"], {
    stdout: "pipe",
    stderr: "pipe",
  })
  expect(result.exitCode, result.stderr.toString()).toBe(0)
  expect(result.stdout.toString()).toContain("android-server-probe ok")
})
