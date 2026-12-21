import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { mock } from "bun:test"
import packageJson from "../../package.json"
import { appIdentifier } from "../../electrobun/main/app-identity.ts"

// Изолированный probe: updater-android тянет desktop/runtime/minecraft-core,
// поэтому моки ставим здесь, чтобы не протекать в общий тестовый процесс.
const root = fs.mkdtempSync(path.join(os.tmpdir(), "xneon-android-updater-"))
const files = path.join(root, "files")
const cache = path.join(root, "cache")
const data = path.join(root, "data")
for (const directory of [files, cache, data]) fs.mkdirSync(directory, { recursive: true })

process.env.ELECTROBUN_HOST_BRIDGE = "1"
process.env.ELECTROBUN_ANDROID_STORAGE = files
process.env.ELECTROBUN_ANDROID_CACHE_DIR = cache
process.env.XNEON_BUN_DATA_DIR = data
process.env.ELECTROBUN_ANDROID_PACKAGE = appIdentifier
process.env.ELECTROBUN_ANDROID_APP_ID = appIdentifier
process.env.ELECTROBUN_ANDROID_VERSION = packageJson.version
process.env.ELECTROBUN_ANDROID_BUILD_HASH = "fixture123"
process.env.ELECTROBUN_ANDROID_CHANNEL = "stable"

const registered = new Map<string, (context: unknown, ...args: unknown[]) => unknown>()
const invocations: Array<{ plugin: string; command: string; args: unknown }> = []

mock.module("../../electrobun/platform/desktop", () => ({
  rpcRegistry: { handle: (channel: string, handler: (context: unknown, ...args: unknown[]) => unknown) => { registered.set(channel, handler) } },
  app: { getPath: () => root },
  DesktopWindow: class {},
}))
mock.module("../../electrobun/main/runtime", () => ({
  sendToRenderer: () => {},
}))
mock.module("../../electrobun/main/minecraft-core", () => ({
  isLaunchActive: () => false,
}))
mock.module("electrobun/main", () => ({
  default: {
    Android: {
      invoke: async (plugin: string, command: string, args: unknown) => {
        invocations.push({ plugin, command, args })
        return true
      },
    },
  },
}))

try {
  const { registerAndroidUpdater } = await import("../../electrobun/main/updater-android.ts")
  registerAndroidUpdater()

  assert.deepEqual([...registered.keys()].sort(), [
    "update:cancel-install",
    "update:check",
    "update:defer",
    "update:download",
    "update:get-channel",
    "update:get-state",
    "update:install",
    "update:set-channel",
  ])
  const invoke = (channel: string, ...args: unknown[]) => registered.get(channel)!({}, ...args)

  assert.deepEqual(await invoke("update:get-state"), { status: "idle", deferred: false })
  assert.equal(await invoke("update:get-channel"), "stable")
  assert.deepEqual(await invoke("update:download"), { success: false, error: "download-unavailable" })
  assert.equal(await invoke("update:cancel-install"), false)

  // Смена канала сохраняется в state.json и отражается в get-channel.
  assert.deepEqual(await invoke("update:set-channel", "beta"), { state: "selected" })
  assert.equal(await invoke("update:get-channel"), "beta")
  assert.deepEqual(await invoke("update:set-channel", "beta"), { state: "current" })
  assert.deepEqual(await invoke("update:set-channel", "stable"), { state: "selected" })
  assert.equal(await invoke("update:get-channel"), "stable")
  await assert.rejects(invoke("update:set-channel", "invalid"), /unknown-channel/)

  // Установка без подготовленного обновления не вызывает системный установщик.
  await invoke("update:install")
  assert.equal(invocations.length, 0)
} finally {
  fs.rmSync(root, { recursive: true, force: true })
}

console.log("android-updater-probe ok")
