import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

// Подмены изолированы в отдельном процессе; обработчики и транзакция настоящие.
const scenario = `
  import { mock } from "bun:test"
  import assert from "node:assert/strict"
  import fs from "node:fs/promises"
  import path from "node:path"
  import { EventEmitter } from "node:events"
  import { createGameActivity } from "./electrobun/main/game-activity.ts"

  const root = process.env.ACTIVE_BUILD_TEST_ROOT
  const directory = path.join(root, "intents", "Pack")
  const marker = path.join(directory, "config.txt")
  await fs.mkdir(directory, { recursive: true })
  await fs.writeFile(marker, "original")
  let running = true, activeDirectory = directory
  const activity = createGameActivity({
    android: true,
    desktopActive: () => false,
    desktopDirectoryActive: () => false,
    androidActive: async () => running,
    androidDirectory: () => activeDirectory,
  })
  const handlers = new Map()
  mock.module("./electrobun/platform/desktop.ts", () => ({ app: new EventEmitter(), rpcRegistry: { handle: (name, fn) => handlers.set(name, fn) }, dialog: {}, nativeImage: {} }))
  mock.module("./electrobun/main/paths.ts", () => ({ getLauncherDataRoot: () => root, getDefaultLauncherDataRoot: () => root, launcherLocationConfig: path.join(root, "location.json") }))
  mock.module("./electrobun/main/runtime.ts", () => ({ getMainWindow: () => null, logRuntime: () => {}, logRuntimeDebug: () => {}, sendToRenderer: () => {} }))
  mock.module("./electrobun/main/minecraft-core.ts", () => ({ isLaunchActive: () => false, isGameDirActive: () => false, isAnyGameActive: activity.active, isActiveGameDirectory: activity.directoryActive, getGameDir: async () => directory }))
  mock.module("./electrobun/main/shared-game-cache.ts", () => ({ prepareInstanceStorageSync: value => value }))
  mock.module("./electrobun/main/stats.ts", () => ({ notifyStatsUpdated: () => {} }))
  mock.module("./electrobun/main/i18n.ts", () => ({ getMainTranslator: async () => key => key }))
  const deleted = []
  let storedName = "Pack"
  mock.module("./electrobun/db/index.ts", () => ({ dbHelpers: { findBuildById: async () => ({ id: "build", name: storedName, intentPath: directory }), loadBuildsLight: async () => [], deleteBuild: async id => deleted.push(id), getSetting: async () => undefined } }))
  mock.module("./electrobun/main/share/auth.ts", () => ({
    shareConfiguration: async () => ({ url: "https://example.invalid", token: "fixture" }),
    shareRequest: async () => ({ id: "user" }),
    shareSession: async () => ({ configured: true, signedIn: true, user: "user" }),
  }))
  mock.module("./electrobun/db/share.ts", () => ({ getShareBinding: () => null, saveShareBinding() {}, finishShareInstall() {}, removeSharePublicationBindings: () => [] }))

  const { registerBuildHandlers } = await import("./electrobun/main/builds/index.ts")
  const { activeBuildImportFailure, prepareModpackInstall } = await import("./electrobun/main/builds/modpack-service.ts")
  const { executeShare } = await import("./electrobun/main/share/service.ts")
  registerBuildHandlers()
  const invoke = (name, ...args) => handlers.get(name)(undefined, ...args)
  const unchanged = async () => assert.equal(await fs.readFile(marker, "utf8"), "original")

  for (const known of [true, false]) {
    activeDirectory = known ? directory : undefined
    const result = await invoke("build:rename-intent", "Pack", "Renamed")
    assert.deepEqual(result, { success: false, error: "runtime.build.busy" })
    await unchanged()
    await assert.rejects(fs.access(path.join(root, "intents", "Renamed")))
  }
  activeDirectory = directory
  for (const operation of ["build:delete-intent", "build:move-intent-to-trash"]) {
    assert.deepEqual(await invoke(operation, "Pack"), { success: false, error: "runtime.build.busy" })
    await unchanged()
  }
  await assert.rejects(fs.access(path.join(root, "intents", ".trash")))
  const failure = await activeBuildImportFailure("Pack", key => key)
  assert.deepEqual(failure, { success: false, error: "runtime.import.running" })
  await assert.rejects(prepareModpackInstall(directory, new AbortController().signal), /runtime.import.running/)
  await unchanged()

  // Игра стартовала после начала установки: повторная проверка перед apply
  // не должна пропустить подготовленный файл в каталог сборки.
  running = false
  const install = await prepareModpackInstall(directory, new AbortController().signal)
  await fs.writeFile(path.join(install.directory, "config.txt"), "replacement")
  running = true
  try {
    await assert.rejects(install.apply(async () => { throw new Error("validation must not run") }), /runtime.import.running/)
    await unchanged()
  } finally { await install.close() }

  await assert.rejects(executeShare({ action: "apply", buildId: "build", previewId: "preview" }, () => {}), error => error.code === "RUNNING")
  await unchanged()

  running = false
  for (const legacy of [false, true]) {
    storedName = legacy ? "Pack 3" : "Pack 2"
    if (!legacy) {
      const renamed = await invoke("build:rename-intent", "Pack", storedName)
      assert.equal(renamed.success, true)
      await assert.rejects(fs.access(directory))
    }
    const result = await invoke("build:move-intent-to-trash", storedName, { id: "build", name: storedName })
    assert.equal(result.success, true, result.error)
    const trashed = path.join(root, "intents", ".trash", result.trashName)
    assert.equal(await fs.readFile(path.join(trashed, "config.txt"), "utf8"), "original")
    await fs.rename(trashed, directory)
  }
  assert.deepEqual(deleted, ["build", "build"])
`

test("активная Android-игра блокирует реальные операции сборки, модпака и Share", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "xnlc-android-active-build-"))
  try {
    const result = Bun.spawnSync([process.execPath, "--no-env-file", "-e", scenario], {
      env: { ...process.env, ACTIVE_BUILD_TEST_ROOT: root },
      stdout: "pipe", stderr: "pipe",
    })
    expect({ code: result.exitCode, stderr: result.stderr.toString() }).toEqual({ code: 0, stderr: "" })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}, 30000)
