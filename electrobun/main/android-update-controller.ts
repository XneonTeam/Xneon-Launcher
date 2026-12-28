import type { AndroidUpdateIdentity } from "./android-update-identity"
import type { PendingAndroidUpdate } from "./android-update-state"
import type { VerifiedAndroidUpdate } from "./android-update-feed"
import { androidUpdateErrorCode } from "./android-update-errors"
import type { AndroidUpdateStateStore } from "./android-update-state"

export type AndroidUpdateContext = { local: AndroidUpdateIdentity }
export type AndroidControllerPorts = {
  context: () => Promise<AndroidUpdateContext>
  store: Pick<AndroidUpdateStateStore, "getChannel" | "selectChannel" | "peek" | "stage" | "defer">
  resolve: (context: AndroidUpdateContext, channel: "stable" | "canary", signal: AbortSignal) => Promise<VerifiedAndroidUpdate | null>
  download: (context: AndroidUpdateContext, update: VerifiedAndroidUpdate, signal: AbortSignal) => Promise<string>
  cleanupDownload?: (file: string) => Promise<void>
  install: (context: AndroidUpdateContext, pending: PendingAndroidUpdate, signal: AbortSignal) => Promise<void>
  activeLaunch: () => boolean | Promise<boolean>
  send: (status: "idle" | "checking" | "available" | "not-available" | "downloading" | "downloaded" | "preparing" | "error", version?: string, error?: string) => void
}

/** Контроллер Android-обновлений: без restart-handoff, установку APK делает системный installer. */
export function createAndroidUpdateController(ports: AndroidControllerPorts) {
  let available: VerifiedAndroidUpdate | null = null, busy: "check" | "download" | "install" | "channel" | null = null
  let cancellation: AbortController | undefined
  const errorMessage = (error: unknown) => {
    const message = androidUpdateErrorCode(error)
    console.error("[Android updater]", error)
    ports.send("error", undefined, message)
    return message
  }
  const controller = {
    async getChannel() {
      const { local } = await ports.context()
      return await ports.store.getChannel(local.channel) === "canary" ? "beta" as const : "stable" as const
    },
    async setChannel(channel: "stable" | "beta") {
      if (channel !== "stable" && channel !== "beta") throw new Error("unknown-channel")
      if (busy) throw new Error("update-in-progress")
      busy = "channel"
      try {
        const { local } = await ports.context(), target = channel === "beta" ? "canary" : "stable"
        if (await ports.store.getChannel(local.channel) === target) return { state: "current" as const }
        await ports.store.selectChannel(target); available = null; ports.send("idle")
        return { state: "selected" as const }
      } catch (error) { return { state: "error" as const, error: errorMessage(error) } } finally { busy = null }
    },
    async getState() {
      if (busy === "install") return { status: "preparing" as const, deferred: false }
      if (busy === "download") return { status: "downloading" as const, deferred: false }
      const { local } = await ports.context(), pending = await ports.store.peek(local)
      return pending ? { status: "downloaded" as const, version: pending.update.manifest.version, deferred: pending.deferred }
        : { status: "idle" as const, deferred: false }
    },
    async check() {
      if (busy) return { available: false, error: "check-unavailable" }
      busy = "check"; available = null; cancellation = new AbortController()
      try {
        if (await ports.activeLaunch()) return { available: false, error: "check-unavailable" }
        ports.send("checking")
        const context = await ports.context(), channel = await ports.store.getChannel(context.local.channel)
        available = await ports.resolve(context, channel, cancellation.signal)
        ports.send(available ? "available" : "not-available", available?.manifest.version)
        return { available: !!available, version: available?.manifest.version }
      } catch (error) { return { available: false, error: errorMessage(error) } } finally { busy = null; cancellation = undefined }
    },
    async download() {
      if (!available || busy) return { success: false, error: "download-unavailable" }
      busy = "download"; cancellation = new AbortController()
      try {
        if (await ports.activeLaunch()) return { success: false, error: "download-unavailable" }
        ports.send("downloading")
        const context = await ports.context()
        const file = await ports.download(context, available, cancellation.signal)
        try { await ports.store.stage(context.local, available, file) }
        finally { await ports.cleanupDownload?.(file) }
        ports.send("downloaded", available.manifest.version)
        return { success: true }
      } catch (error) { return { success: false, error: errorMessage(error) } } finally { busy = null; cancellation = undefined }
    },
    async defer() {
      if (busy) return { success: false, error: "update-in-progress" }
      try {
        const { local } = await ports.context()
        await ports.store.defer(local)
        return { success: true }
      } catch (error) { return { success: false, error: errorMessage(error) } }
    },
    async install() {
      if (busy) { errorMessage(new Error("update-in-progress")); return }
      busy = "install"; cancellation = new AbortController()
      try {
        if (await ports.activeLaunch()) throw new Error("minecraft-running")
        ports.send("preparing")
        const context = await ports.context()
        cancellation.signal.throwIfAborted()
        if (await ports.activeLaunch()) throw new Error("minecraft-running")
        const pending = await ports.store.peek(context.local)
        if (!pending) throw new Error("update-not-prepared")
        if (await ports.activeLaunch()) throw new Error("minecraft-running")
        await ports.install(context, pending, cancellation.signal)
        // Pending остаётся: система может попросить подтверждение установки,
        // а приложение продолжает работать до решения пользователя.
        ports.send("downloaded", pending.update.manifest.version)
      } catch (error) { errorMessage(error) } finally { busy = null; cancellation = undefined }
    },
    cancel() {
      if (!cancellation) return false
      cancellation.abort(new Error("restart-cancelled"))
      return true
    },
  }
  return controller
}
