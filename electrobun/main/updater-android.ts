// ============================================================
// XNLC — Android updater surface
//
// Android-сборка обновляется собственным подписанным Manifest v1: APK
// скачивается, проверяется Ed25519-подписью и SHA-256, затем передаётся
// встроенному плагину `updater` (PackageInstaller) из `electrobun-android`.
// Author: MAINER4IK
// ============================================================

import path from "node:path"
import { rm } from "node:fs/promises"
import Electrobun from "electrobun/main"
import { rpcRegistry } from "../platform/desktop"
import { androidLauncherDataRoot } from "../platform/android"
import { createAndroidUpdateController } from "./android-update-controller"
import { androidUpdateStateStore } from "./android-update-context"
import { readAndroidUpdateIdentity } from "./android-update-identity"
import { resolveVerifiedAndroidUpdate } from "./android-update-feed"
import { downloadAndroidUpdateFile } from "./android-update-download"
import { isAnyGameActive } from "./minecraft-core"
import { sendToRenderer } from "./runtime"

type AndroidHost = {
  Android?: {
    invoke<T>(plugin: string, command: string, args: object, options: { capability: string; timeoutMs?: number }): Promise<T>
  }
}

type AndroidUpdateStatus = {
  state: "idle" | "preparing" | "committed" | "pending-user-action" | "success" | "failed"
  canRequestPackageInstalls: boolean
  message?: string
}

const KNOWN_ERRORS = new Set([
  "update-no-permission", "update-not-prepared", "unsupported-package", "update-verification-failed",
  "update-insufficient-space", "minecraft-running", "restart-cancelled",
])

function invokeUpdater<T>(command: string, args: object = {}, timeoutMs = 30_000) {
  const host = (Electrobun as unknown as AndroidHost).Android
  if (!host) return Promise.reject(new Error("unsupported-package"))
  return host.invoke<T>("updater", command, args, { capability: "updater", timeoutMs })
}

async function openInstallSettings() {
  try { await invokeUpdater<boolean>("openInstallSettings") } catch { /* настройки можно открыть только вручную */ }
}

export function registerAndroidUpdater(): void {
  const store = {
    getChannel: async (fallback: "stable" | "canary") => (await androidUpdateStateStore()).getChannel(fallback),
    selectChannel: async (channel: "stable" | "canary") => (await androidUpdateStateStore()).selectChannel(channel),
    peek: async (local: Parameters<Awaited<ReturnType<typeof androidUpdateStateStore>>["peek"]>[0]) =>
      (await androidUpdateStateStore()).peek(local),
    stage: async (...args: Parameters<Awaited<ReturnType<typeof androidUpdateStateStore>>["stage"]>) =>
      (await androidUpdateStateStore()).stage(...args),
    defer: async (local: Parameters<Awaited<ReturnType<typeof androidUpdateStateStore>>["defer"]>[0]) =>
      (await androidUpdateStateStore()).defer(local),
  }
  const controller = createAndroidUpdateController({
    context: async () => ({ local: readAndroidUpdateIdentity() }),
    store,
    resolve: (context, channel, signal) => resolveVerifiedAndroidUpdate(context.local,
      { channel, platform: "android", arch: "arm64" },
      { signal, allowChannelSwitch: channel !== context.local.channel }),
    download: async (_context, update, signal) => (await downloadAndroidUpdateFile(update.baseUrl, update.manifest.artifact,
      path.join(androidLauncherDataRoot(), "system-cache", "android-update-downloads"), {
        channel: update.manifest.channel, version: update.manifest.version, signal,
        onProgress: progress => sendToRenderer("update:progress", progress),
      })).path,
    cleanupDownload: file => rm(path.dirname(file), { recursive: true, force: true }),
    install: async (_context, pending, signal) => {
      signal.throwIfAborted()
      let status: AndroidUpdateStatus
      try { status = await invokeUpdater<AndroidUpdateStatus>("status") }
      catch { throw new Error("update-no-permission") }
      if (!status.canRequestPackageInstalls) {
        await openInstallSettings()
        throw new Error("update-no-permission")
      }
      signal.throwIfAborted()
      try {
        const prepared = await invokeUpdater<AndroidUpdateStatus>(
          "install",
          { source: pending.path },
          300_000,
        )
        if (prepared.state === "failed") throw new Error(prepared.message || "update-unavailable")
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (message === "update-no-permission" || /cannot install packages|install unknown apps/i.test(message)) {
          await openInstallSettings()
          throw new Error("update-no-permission")
        }
        throw new Error(KNOWN_ERRORS.has(message) ? message : "update-unavailable")
      }
    },
    activeLaunch: isAnyGameActive,
    send: (status, version, error) => sendToRenderer("update:status", { status, version, error }),
  })

  rpcRegistry.handle("update:get-channel", async () => controller.getChannel())
  rpcRegistry.handle("update:get-state", async () => controller.getState())
  rpcRegistry.handle("update:set-channel", async (_event, channel) => controller.setChannel(channel))
  rpcRegistry.handle("update:check", async () => controller.check())
  rpcRegistry.handle("update:download", async () => controller.download())
  rpcRegistry.handle("update:defer", async () => controller.defer())
  rpcRegistry.handle("update:install", async () => controller.install())
  rpcRegistry.handle("update:cancel-install", async () => controller.cancel())
}
