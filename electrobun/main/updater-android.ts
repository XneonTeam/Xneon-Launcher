// ============================================================
// XNLC — Android updater surface
//
// Android-сборка обновляется каналом распространения (APK/AAB), а не
// внутрипроцессным установщиком Electrobun: нативного updater'а и
// `posix_spawn`-handoff на Android нет. Каналы `update:*` всё равно
// регистрируются, чтобы renderer не висел на незарегистрированном запросе.
// Author: MAINER4IK
// ============================================================

import { rpcRegistry } from "../platform/desktop"
import { androidLimitations } from "../platform/android"

export function registerAndroidUpdater(): void {
  let channel: "stable" | "beta" = "stable"

  rpcRegistry.handle("update:get-channel", async () => channel)
  rpcRegistry.handle("update:set-channel", async (_event, next: "stable" | "beta") => {
    channel = next === "beta" ? "beta" : "stable"
    return { state: "selected" as const }
  })
  rpcRegistry.handle("update:get-state", async () => ({ status: "idle" as const, deferred: false }))
  rpcRegistry.handle("update:check", async () => ({ available: false }))
  rpcRegistry.handle("update:download", async () => ({ success: false, error: androidLimitations.updater }))
  rpcRegistry.handle("update:install", async () => { throw new Error(androidLimitations.updater) })
  rpcRegistry.handle("update:cancel-install", async () => false)
  rpcRegistry.handle("update:defer", async () => ({ success: false, error: androidLimitations.updater }))
}
