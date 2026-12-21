import { app, DesktopWindow, rpcRegistry } from "../platform/desktop"
import { readStartupTheme } from "./startup-theme"
import { setMainWindow, getMainWindow, logRuntime, initRuntimePaths, sendToRenderer } from "./runtime"
import { applyPendingInstancesMove } from "./paths"
import { initDatabase } from "../db"
import { clearSettingsCache } from "../db/settings"
import { registerUpdater } from "./updater"
import { refreshAuthServersInBackground } from "./authlib"
import { cleanupOrphanGameSessions } from "./stats"
import { loadInstancesRoot } from "./builds/helpers"
import { recoverManagedModpackInstalls } from "./builds/modpack-persistence"
import { migrateIntentDirNames } from "./builds/dir-migration"
import { migrateLegacyContentIcons } from "./builds/content-icon-migration"
import { launcherOperations } from "../platform/operation-gate"
import { cli } from "./cli"
import { consumeOpenTab, consumePlayLast, setLauncherIntentHandler } from "./launcher-intent"
import { refreshJumpList } from "./jumplist"
import { unixUpdateStartupBarrier } from "../platform/unix-update-startup-barrier"
import { confirmUnixUpdateStartup } from "./unix-update-lifecycle"
import { detectAppPlatform } from "../platform/android"

async function registerPlatformUpdater() {
  const platform = detectAppPlatform()
  if (platform === "windows") registerUpdater()
  else if (platform === "android") {
    const { registerAndroidUpdater } = await import("./updater-android")
    registerAndroidUpdater()
  } else (await import("./unix-updater")).registerUnixUpdater()
}

let finishStartup: (error: string | null) => void
const startupReady = new Promise<string | null>(resolve => { finishStartup = resolve })
export function createWindow() {
  const win = new DesktopWindow({
    // Ширина внутренней области интерфейса, без рамки Windows.
    width: 1280,
    height: 800,
    launcher: true,
    startupTheme: readStartupTheme(),
  })
  setMainWindow(win)
  cli.attach(() => {
    if (win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.activate()
  }, () => sendToRenderer("startup:launch-pending", null))
  setLauncherIntentHandler((kind, section) => {
    logRuntime(`[Intent] ${kind}${section ? "=" + section : ""}`)
    if (win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.activate()
    // Тот же сигнал, что и для CLI-запуска сборки: renderer перечитывает
    // pending-намерения (`startup:play-last` / `startup:open-tab`).
    sendToRenderer("startup:launch-pending", null)
  })
  win.on("closed", () => {
    cli.detach(win.viewSession.id)
    setLauncherIntentHandler(null)
    setMainWindow(null)
  })
  return win
}

export function registerWindowLifecycle() {
  rpcRegistry.handle("startup:ready", () => startupReady)
  rpcRegistry.handle("startup:update-ready", async ({ sender }) => {
    const error = await startupReady
    if (error) throw new Error(error)
    if (getMainWindow()?.viewSession.id !== sender.id) throw new Error("Invalid startup acknowledgement sender")
    await confirmUnixUpdateStartup()
  })
  rpcRegistry.handle("startup:launch-build", ({ sender }, action) => {
    if (!action) return cli.peek()
    if (action.kind === "claim") return cli.claim(action.id, sender.id)
    if (action.kind === "finish") cli.finish(action.id, sender.id, action.error)
    return null
  })
  // Намерения Jump List забираются один раз: повторный опрос не перезапустит игру.
  rpcRegistry.handle("startup:play-last", () => consumePlayLast())
  rpcRegistry.handle("startup:open-tab", () => consumeOpenTab())

  void Promise.resolve().then(startLauncher).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    logRuntime(`[App] startup failed: ${message}`)
    cli.close(message)
    finishStartup(message)
  })

  app.on("window-all-closed", () => {
    logRuntime("[App] window-all-closed")
    if (process.platform !== "darwin") app.quit()
  })
  app.on("will-quit", () => cli.close("Primary launcher is closing."))
}

async function startLauncher() {
  // Один документ: HTML показывает splash, renderer ждёт startup:ready.
  createWindow()
  await initDatabase()
  const trial = unixUpdateStartupBarrier.active
  if (trial) {
    await initRuntimePaths()
    await loadInstancesRoot()
    await registerPlatformUpdater()
    finishStartup(null)
    // Renderer должен смонтировать React для health; необратимые внешние side effects ждут commit.
    await unixUpdateStartupBarrier.wait()
  }
  // Только диск-кэш до первого рендера; сеть обновляет ивент в фоне.
  await import("./liveops").then(({ startLiveops }) => startLiveops()).catch(error => logRuntime(`[LiveOps] ${String(error)}`))
  await initRuntimePaths()
  await loadInstancesRoot()
  await recoverManagedModpackInstalls()
  // Backup привязан к прежнему real root: сначала восстановление, потом перенос.
  applyPendingInstancesMove()
  // Перенос обновляет instancesPath отдельным SQLite-соединением.
  clearSettingsCache()
  await loadInstancesRoot()
  logRuntime("[App] database initialized")
  // Иконки контента: фоновая и безопасно повторяемая миграция из base64 в
  // файловое хранилище. Не блокирует старт — старый формат читается как есть.
  void migrateLegacyContentIcons().catch(error => logRuntime(`[Icons] ${error instanceof Error ? error.message : String(error)}`))
  // Задачи панели задач читают lastLaunched/language из базы, поэтому после initDatabase().
  void refreshJumpList()
  // Android не хостит серверы: XN-Connect hosts поднимать нечего.
  if (detectAppPlatform() !== "android") {
    void import("./remote-servers/index.js").then(({ startRemoteServerHosts }) => {
      const refresh = () => {
        if (!launcherOperations.blocked) void launcherOperations.run(startRemoteServerHosts)
      }
      refresh()
      const timer = setInterval(refresh, 15000)
      timer.unref()
    }).catch((error: unknown) => {
      logRuntime(`[Remote servers] Could not initialize hosts: ${error instanceof Error ? error.message : String(error)}`)
    })
  }
  void launcherOperations.run(refreshAuthServersInBackground).catch(error => logRuntime(`[Authlib] ${String(error)}`))

  // Каталог инстансов нужен миграции: она переименовывает папки сборок,
  // созданные старым (слишком строгим) правилом санитайзера имён.
  const renamedIntentDirs = await migrateIntentDirNames().catch(() => 0)
  if (renamedIntentDirs > 0) {
    logRuntime(`[App] intent dirs migrated: ${renamedIntentDirs}`)
  }

  // Уборка осиротевшей статистики: сборок нет в БД, но сборки из корзины
  // восстановимы — их сессии защищены снапшотами до очистки корзины.
  try {
    const removedSessions = await cleanupOrphanGameSessions()
    if (removedSessions > 0) logRuntime(`[DB] Очищено записей статистики удалённых сборок: ${removedSessions}`)
  } catch (error) {
    logRuntime(`[DB] Не удалось очистить статистику удалённых сборок: ${error instanceof Error ? error.message : String(error)}`)
  }

  // Ярлык сборки на Android: pinned shortcut запускает приложение с именем
  // сборки во extra. Холодный старт забираем сразу, тёплый — событием плагина.
  if (detectAppPlatform() === "android") {
    const { onAndroidShortcut, pendingAndroidShortcut } = await import("./android-game")
    const consumeShortcut = async () => {
      try {
        const build = (await pendingAndroidShortcut())?.trim()
        if (!build) return
        logRuntime(`[Shortcut] Launching build: ${build}`)
        cli.enqueue(build, error => { if (error) logRuntime(`[Shortcut] ${error}`) })
        sendToRenderer("startup:launch-pending", null)
      } catch (error) {
        logRuntime(`[Shortcut] ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    onAndroidShortcut(() => { void consumeShortcut() })
    await consumeShortcut()
  }

  if (!trial) { await registerPlatformUpdater(); finishStartup(null) }

  app.on("reopen", () => {
    if (DesktopWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
}
