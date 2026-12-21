import { registerStagedFileCleanup } from "../platform/staged-files"
import { configureLauncherScan } from "./scan-mode"
try { require("dotenv/config") } catch {}
import { app, safeStorage } from "../platform/desktop"
import { configureAccountSecrets } from "../db/account-secrets"
import { registerShutdownTask, SHUTDOWN_PRIORITY } from "../platform/shutdown"
import { registerThemeFiles } from "./theme-files.js"
import "./auth"

import { registerSystemHandlers } from "./system"
import { registerWindowLifecycle } from "./window"
import { xnConnectManager } from "./xn-connect-manager"
import { markIpcRegistrationComplete } from "../platform/ipc"
import { logRuntime } from "./runtime"
import { unixUpdateStartupBarrier } from "../platform/unix-update-startup-barrier"
import { detectAppPlatform } from "../platform/android"
import { setAndroidRelayServiceErrorHandler } from "./android-relay-service"
import { registerAndroidJavaHandlers } from "./android-java"

configureLauncherScan()
setAndroidRelayServiceErrorHandler(error => {
  logRuntime(`[XN-Connect] Foreground service error: ${error instanceof Error ? error.message : String(error)}`)
})

configureAccountSecrets(safeStorage)
registerStagedFileCleanup()
registerThemeFiles()
// Критические каналы (окно, настройки, аккаунты, обновления) — сразу: без них
// renderer не сможет отрисоваться и прочитать базовое состояние.
registerWindowLifecycle()
registerSystemHandlers()
registerAndroidJavaHandlers()

/**
 * Остальные обработчики регистрируются отложенно: их модули (сборки, скины,
 * серверы, агент) тянут тяжёлые зависимости и не нужны до первого кадра.
 * Вызов, пришедший раньше, ждёт `markIpcRegistrationComplete` в platform/ipc,
 * поэтому «незарегистрированный канал» больше не всплывает как ошибка старта.
 */
async function registerDeferredHandlers(): Promise<void> {
  const [
    mods, builds, cloud, minecraft, worlds, servers, quickPlay, ai, skins, share, avatar,
    mcServers, remoteServers, serverHistory, hostSettings, stats, storage, xnConnect, authlib, liveops,
  ] = await Promise.all([
    import("./mods"),
    import("./builds"),
    import("./cloud/handlers"),
    import("./minecraft"),
    import("./worlds"),
    import("./servers"),
    import("./quick-play"),
    import("./ai-agent"),
    import("./skins"),
    import("./share"),
    import("./avatar"),
    import("./mc-server-handlers"),
    import("./remote-servers"),
    import("./remote-servers/history-handlers"),
    import("./remote-servers/host-settings"),
    import("./stats"),
    import("./storage"),
    import("./xn-connect-handlers"),
    import("./authlib"),
    import("./liveops"),
  ])

  mods.registerModsHandlers()
  builds.registerBuildHandlers()
  cloud.registerCloudHandlers()
  minecraft.registerMinecraftHandlers()
  worlds.registerWorldsHandlers()
  servers.registerServerHandlers()
  quickPlay.registerQuickPlayHandlers()
  ai.registerAiAgent()
  skins.registerSkinsHandlers()
  share.registerShareHandlers()
  avatar.registerAvatarHandlers()
  mcServers.registerMcServerHandlers()
  remoteServers.registerRemoteServerHandlers()
  serverHistory.registerServerHistoryHandlers()
  hostSettings.registerServerHostSettingsHandlers()
  stats.registerStatsHandlers()
  storage.registerStorageHandlers()
  xnConnect.registerXnConnectHandlers()
  authlib.registerAuthlibHandlers()
  liveops.registerLiveopsHandlers()
}

void registerDeferredHandlers()
  .catch(error => logRuntime(`[IPC] Deferred handler registration failed: ${error instanceof Error ? error.message : String(error)}`))
  .finally(() => markIpcRegistrationComplete())

import("@xnlc/mods").catch(() => {})
// Discord RPC работает через локальный сокет Discord-клиента; на Android его нет.
if (detectAppPlatform() !== "android") {
  void unixUpdateStartupBarrier.wait().then(() => import("./discord-rpc.js")).catch(() => {})
}
else {
  void import("./discord-android").then(module => module.startAndroidDiscord()).catch(() => {})
}

/**
 * При выходе закрываем туннели XN-Connect: метод существовал, но не вызывался,
 * и relay-сессии оставались висеть после закрытия лаунчера.
 */
registerShutdownTask("xn-connect", () => xnConnectManager.stopAll(), { priority: SHUTDOWN_PRIORITY.network, timeoutMs: 2500 })
