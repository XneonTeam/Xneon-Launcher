import { existsSync, readFileSync } from "node:fs"
import { isAbsolute } from "node:path"
import { spawnSync } from "node:child_process"

const localDevkit = new URL("../.hutch/xneon-devkit.local", import.meta.url)
if (process.platform === "win32" && !process.env.CI && process.env.XNLC_ANDROID_TARGET !== "1"
  && !process.env.HUTCH_ELECTROBUN_DEVKIT_ROOT && process.env.XNEON_USE_UPSTREAM !== "1" && existsSync(localDevkit)) {
  const root = readFileSync(localDevkit, "utf8").trim()
  if (!isAbsolute(root)) throw new Error("Expected absolute local Electrobun devkit path")
  process.env.HUTCH_ELECTROBUN_DEVKIT_ROOT = root
  console.log("Local Electrobun devkit:", root)
}

if (process.env.CI && process.env.XNEON_USE_UPSTREAM !== "1" && !process.env.HUTCH_ELECTROBUN_DEVKIT_ROOT) {
  throw new Error("CI requires HUTCH_ELECTROBUN_DEVKIT_ROOT pointing to the unified Electrobun devkit")
}

const hutch = process.env.XNEON_HUTCH_EXECUTABLE || "hutch"
const rawArgs = process.argv.slice(2)
const bunModeArg = rawArgs.find(arg => arg.startsWith("--bun-mode="))
const bunMode = bunModeArg?.slice("--bun-mode=".length)
if (bunMode && !["runtime", "compile", "compile-trim", "aot", "aot-trim", "aot-file"].includes(bunMode)) {
  throw new Error("Invalid Bun compilation mode: " + bunMode)
}
const args = rawArgs.filter(arg => !arg.startsWith("--bun-mode="))
const envIndex = args.indexOf("--env")
const channel = args.find(arg => arg.startsWith("--env="))?.slice(6)
  ?? (envIndex < 0 ? undefined : args[envIndex + 1])
  ?? "stable"
if (!["stable", "canary", "dev"].includes(channel)) throw new Error("Invalid build channel: " + channel)
const result = spawnSync(hutch, ["electrobun", ...args], {
  stdio: "inherit",
  env: { ...process.env, XNEON_ARTIFACT_CHANNEL: channel, XNEON_BUILD_BUN: process.execPath, ...(bunMode ? { XNEON_BUN_MODE: bunMode } : {}) },
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1

if (process.exitCode === 0 && args[0] === "build" && channel !== "dev") {
  const normalized = spawnSync(process.execPath, ["scripts/normalize-update-artifacts.ts", channel], { stdio: "inherit" })
  if (normalized.error) throw normalized.error
  process.exitCode = normalized.status ?? 1
}

if (process.exitCode === 0 && process.platform === "win32" && args[0] === "build" && channel !== "dev") {
  // NSIS нужен обоим каналам: это единственный способ сменить канал из приложения,
  // потому что SDK не принимает манифест другого канала.
  const installer = spawnSync(process.execPath, ["scripts/build-windows-distribution.ts", channel], { stdio: "inherit" })
  if (installer.error) throw installer.error
  process.exitCode = installer.status ?? 1
}
