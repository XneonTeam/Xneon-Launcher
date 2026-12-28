// Android update controller: канал, check/download/install/defer, busy-состояния,
// отмена, блокировка запущенной игрой и коды ошибок.
import { expect, test } from "bun:test"
import assert from "node:assert/strict"
import { createAndroidUpdateController } from "../../electrobun/main/android-update-controller"
import { androidUpdateErrorCode } from "../../electrobun/main/android-update-errors"
import { appIdentifier } from "../../electrobun/main/app-identity"

function controllerFixture() {
  const events: string[] = []
  const local = {
    identifier: appIdentifier, platform: "android" as const, arch: "arm64" as const,
    version: "1.0.8", hash: "old123", channel: "stable" as const,
    packageId: appIdentifier, filesDir: "/files", cacheDir: "/cache",
  }
  let pending: any = null, selected: "stable" | "canary" = "stable"
  const update: any = { manifest: { version: "1.0.9", channel: "stable", hash: "new123", platform: "android", arch: "arm64" } }
  const ports: any = {
    context: async () => ({ local }),
    store: {
      getChannel: async () => selected,
      selectChannel: async (value: "stable" | "canary") => { selected = value; pending = null; events.push(`channel:${value}`) },
      peek: async () => pending,
      stage: async (_local: unknown, value: unknown, file: string) => {
        events.push(`stage:${file}`)
        pending = { update: value, path: file, deferred: false }
      },
      defer: async () => { events.push("defer"); pending.deferred = true },
    },
    resolve: async () => { events.push("resolve"); return update },
    download: async () => { events.push("download"); return "/payload" },
    cleanupDownload: async (file: string) => { events.push(`cleanup:${file}`) },
    install: async () => { events.push("install") },
    activeLaunch: () => false,
    send: (status: string, version?: string, error?: string) => {
      events.push(error ? `status:${status}:${error}` : version ? `status:${status}:${version}` : `status:${status}`)
    },
  }
  return {
    ports, events, local, update, controller: createAndroidUpdateController(ports),
    setPending: (value: boolean, deferred = false) => { pending = value ? { update, path: "/payload", deferred } : null },
    getPending: () => pending,
  }
}

test("асинхронная проверка Android-сессии блокирует установку APK", async () => {
  const { controller, ports, events, setPending } = controllerFixture()
  setPending(true)
  ports.activeLaunch = async () => true
  await controller.install()
  expect(events).toContain("status:error:minecraft-running")
  expect(events).not.toContain("install")
})

test("выбор канала сохраняется и не запускает сеть или установку", async () => {
  const { controller, events } = controllerFixture()
  expect(await controller.getChannel()).toBe("stable")
  expect(await controller.setChannel("beta")).toEqual({ state: "selected" })
  expect(await controller.getChannel()).toBe("beta")
  expect(events).toEqual(["channel:canary", "status:idle"])
  expect(await controller.setChannel("beta")).toEqual({ state: "current" })
  expect(events).toEqual(["channel:canary", "status:idle"])
  await expect(controller.setChannel("invalid" as any)).rejects.toThrow("unknown-channel")
})

test("check/download/defer и состояние восстанавливаются", async () => {
  const { controller, events } = controllerFixture()
  expect(await controller.getState()).toEqual({ status: "idle", deferred: false })
  expect(await controller.check()).toEqual({ available: true, version: "1.0.9" })
  expect(await controller.download()).toEqual({ success: true })
  expect(await controller.defer()).toEqual({ success: true })
  expect(await controller.getState()).toEqual({ status: "downloaded", version: "1.0.9", deferred: true })
  expect(events).toEqual([
    "status:checking", "resolve", "status:available:1.0.9",
    "status:downloading", "download", "stage:/payload", "cleanup:/payload", "status:downloaded:1.0.9",
    "defer",
  ])
})

test("отсутствие обновления и busy-состояния возвращают коды без запуска параллельных операций", async () => {
  const { controller, ports, update, events } = controllerFixture()
  expect(await controller.download()).toEqual({ success: false, error: "download-unavailable" })
  ports.resolve = async () => null
  expect(await controller.check()).toEqual({ available: false, version: undefined })
  expect(events).toContain("status:not-available")

  // check в полёте блокирует повторный check.
  let releaseResolve!: () => void, resolveEntered!: () => void
  const resolveStarted = new Promise<void>(resolve => { resolveEntered = resolve })
  events.length = 0
  ports.resolve = async () => { resolveEntered(); await new Promise<void>(resolve => { releaseResolve = resolve }); return update }
  const checking = controller.check()
  await resolveStarted
  expect(await controller.check()).toEqual({ available: false, error: "check-unavailable" })
  releaseResolve()
  expect(await checking).toEqual({ available: true, version: "1.0.9" })

  // download в полёте: getState -> downloading, check/download/setChannel/install заблокированы.
  let releaseDownload!: () => void, downloadEntered!: () => void
  const downloadStarted = new Promise<void>(resolve => { downloadEntered = resolve })
  events.length = 0
  ports.download = async () => { downloadEntered(); await new Promise<void>(resolve => { releaseDownload = resolve }); return "/payload" }
  const downloading = controller.download()
  await downloadStarted
  expect(await controller.getState()).toEqual({ status: "downloading", deferred: false })
  expect(await controller.check()).toEqual({ available: false, error: "check-unavailable" })
  expect(await controller.download()).toEqual({ success: false, error: "download-unavailable" })
  expect(await controller.defer()).toEqual({ success: false, error: "update-in-progress" })
  await expect(controller.setChannel("beta")).rejects.toThrow("update-in-progress")
  await controller.install()
  expect(events).toContain("status:error:update-in-progress")
  releaseDownload()
  expect(await downloading).toEqual({ success: true })
})

test("install передаёт pending системному установщику и не очищает pending", async () => {
  const { controller, events, setPending, getPending } = controllerFixture()
  await controller.install()
  expect(events).toEqual(["status:preparing", "status:error:update-not-prepared"])
  expect(events).not.toContain("install")

  events.length = 0
  setPending(true)
  await controller.install()
  expect(events).toEqual(["status:preparing", "install", "status:downloaded:1.0.9"])
  expect(getPending()).not.toBeNull()
})

test("запущенная Minecraft блокирует check, download и install", async () => {
  const { controller, ports, events, setPending } = controllerFixture()
  expect(await controller.check()).toEqual({ available: true, version: "1.0.9" })
  ports.activeLaunch = () => true
  expect(await controller.check()).toEqual({ available: false, error: "check-unavailable" })
  expect(await controller.download()).toEqual({ success: false, error: "download-unavailable" })
  setPending(true)
  events.length = 0
  await controller.install()
  expect(events).toEqual(["status:error:minecraft-running"])
})

test("ошибки диска и проверки превращаются в локализуемые коды, cleanup выполняется всегда", async () => {
  const { controller, ports, events } = controllerFixture()
  await controller.check()
  ports.download = async () => { throw Object.assign(new Error("disk full"), { code: "ENOSPC" }) }
  expect(await controller.download()).toEqual({ success: false, error: "update-insufficient-space" })
  expect(events).toContain("status:error:update-insufficient-space")

  events.length = 0
  ports.download = async () => "/payload"
  ports.store.stage = async () => { throw Object.assign(new Error("signature bad"), { code: "ERR_ASSERTION" }) }
  expect(await controller.download()).toEqual({ success: false, error: "update-verification-failed" })
  expect(events).toEqual(["status:downloading", "cleanup:/payload", "status:error:update-verification-failed"])
})

test("во время install getState сообщает preparing, повторный install отклоняется", async () => {
  const { controller, ports, events, setPending } = controllerFixture()
  setPending(true)
  let release!: () => void, entered!: () => void
  const started = new Promise<void>(resolve => { entered = resolve })
  ports.install = () => { events.push("install"); entered(); return new Promise<void>(resolve => { release = resolve }) }
  const installing = controller.install()
  await started
  expect(await controller.getState()).toEqual({ status: "preparing", deferred: false })
  await controller.install()
  expect(events).toContain("status:error:update-in-progress")
  release()
  await installing
  expect(events.filter(event => event === "install")).toHaveLength(1)
})

test("cancel прерывает скачивание и возвращает restart-cancelled", async () => {
  const { controller, ports, events } = controllerFixture()
  await controller.check()
  expect(controller.cancel()).toBe(false)
  let started!: () => void
  const ready = new Promise<void>(resolve => { started = resolve })
  ports.download = (_context: unknown, _update: unknown, signal: AbortSignal) => new Promise<string>((_resolve, reject) => {
    started()
    signal.addEventListener("abort", () => reject(signal.reason), { once: true })
  })
  const downloading = controller.download()
  await ready
  expect(controller.cancel()).toBe(true)
  expect(await downloading).toEqual({ success: false, error: "restart-cancelled" })
  expect(controller.cancel()).toBe(false)
  expect(events).toContain("status:error:restart-cancelled")
})

test("androidUpdateErrorCode различает место, права, отсутствие файла и проверку", () => {
  expect(androidUpdateErrorCode(Object.assign(new Error("disk"), { code: "ENOSPC" }))).toBe("update-insufficient-space")
  expect(androidUpdateErrorCode(Object.assign(new Error("permissions"), { code: "EACCES" }))).toBe("update-no-permission")
  expect(androidUpdateErrorCode(Object.assign(new Error("missing"), { code: "ENOENT" }))).toBe("update-not-prepared")
  try { assert.equal(1, 2, "signature details") } catch (error) { expect(androidUpdateErrorCode(error)).toBe("update-verification-failed") }
  expect(androidUpdateErrorCode(new Error("restart-cancelled"))).toBe("restart-cancelled")
})
