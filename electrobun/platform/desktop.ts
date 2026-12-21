import Electrobun from "electrobun/main"
import { unlockLauncherProfile } from "./instance-lock"
import { BrowserView, BrowserWindow as NativeWindow, BuildConfig, Screen, Utils } from "electrobun/main"
import { EventEmitter } from "node:events"
import os from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { assetBase } from "./assets"
import { invokeHandler, ViewSession } from "./ipc"
import type { LauncherRPC } from "./schema"
import { appendUpload, abortUpload, beginUpload } from "./staged-files"
import packageJson from "../../package.json"
import { enableWindowsWindowTransitions, saveFile, setWindowsAppUserModelId, setWindowsTaskbarIdentity, setWindowsWindowClientWidth, setWindowsWindowIcons } from "./windows-native"
import { launcherOperations } from "./operation-gate"
import { launcherShutdown, registerShutdownTask, SHUTDOWN_PRIORITY } from "./shutdown"
import { launcherEntryUrl } from "./dev-renderer"
import { startNativeSmokeProbe } from "./native-smoke-probe"
import { isAndroidPlatform, resolveAndroidPaths, androidLauncherDataRoot } from "./android"
import { documentId, saveDocument } from './android-documents'
import { stageAndroidDialogPaths } from "./android-dialog-paths"

declare const XNEON_DEV_HMR: boolean

export { rpcRegistry, type RpcContext } from "./ipc"
export { net, protocol } from "./assets"
export { nativeImage } from "./image"
export { safeStorage } from "./windows-native"

/**
 * На Android у процесса нет ни `~`, ни `APPDATA`, ни `/tmp` в привычном виде:
 * домашний каталог и кэш приходят от Kotlin-хоста и живут внутри APK-песочницы.
 */
const androidPaths = isAndroidPlatform ? resolveAndroidPaths() : null
const paths: Record<string, string> = androidPaths
  ? { home: androidPaths.home, appData: androidPaths.home, temp: androidPaths.cache }
  : {
      home: os.homedir(),
      appData: process.env.APPDATA || path.join(os.homedir(), ".config"),
      temp: os.tmpdir(),
    }
const build = BuildConfig.getSync()
const appUserModelId = build.runtime?.appUserModelId
// AUMID нужен и в dev: задачи Windows Jump List регистрируются под ним, и без
// явного AUMID окно получает другой идентификатор, поэтому пункты не видны.
if (typeof appUserModelId === "string") setWindowsAppUserModelId(appUserModelId)

const events = new EventEmitter()
let quitting = false
let restartPending = false
export const app = Object.assign(events, {
  isPackaged: build.isPackaged,
  getVersion: () => packageJson.version,
  getPath(name: string) {
    if (!paths[name]) throw new Error("Unsupported application path: " + name)
    return paths[name]
  },
  setPath(name: string, value: string) { paths[name] = value },
  quit() {
    if (quitting || launcherOperations.blocked) return
    let cancelled = false
    events.emit("before-quit", { preventDefault() { cancelled = true } })
    if (cancelled) return
    quitting = true
    launcherOperations.blocked = true
    void launcherShutdown.run(restartPending ? "restart" : "quit")
  },
  exit: (status = 0) => process.exit(status),
  relaunch() { restartPending = true },
})
registerShutdownTask("active-operations", () => launcherOperations.drain(4000), { priority: SHUTDOWN_PRIORITY.notice, timeoutMs: 4500 })
launcherShutdown.onExit(() => {
    events.emit("will-quit")
    if (restartPending) {
      unlockLauncherProfile()
      const launcher = path.join(path.dirname(process.execPath), process.platform === "win32" ? "launcher.exe" : "launcher")
      const child = spawn(launcher, process.argv.slice(2), { cwd: path.dirname(launcher), detached: true, stdio: "ignore", windowsHide: true })
      child.on("error", error => console.error("[Desktop] Restart failed", error))
      child.unref()
    }
    Utils.quit()
})
Electrobun.events.on("reopen", () => app.emit("reopen"))
Electrobun.events.on("before-quit", event => {
  if (launcherShutdown.finished) return
  // Установщик отдельно разрешает SDK approval только после prepare("update").
  event.response = { allow: false }
  if (!launcherOperations.blocked) app.quit()
})

const windows = new Map<number, DesktopWindow>()
type WindowOptions = { width: number; height: number; show?: boolean; launcher?: boolean; startupTheme?: string | null }

/**
 * Достаёт URL из detail события webview. Electrobun отдаёт его по-разному:
 * строкой (`will-navigate`), JSON-строкой (`new-window-open` из preload),
 * объектом `{ url, isCmdClick, ... }` (нативный `new-window-open`) — поэтому
 * разбираем все варианты, а не полагаемся на один.
 */
function detailUrl(value: unknown): string | null {
  if (typeof value === "string") {
    const text = value.trim()
    if (!text) return null
    if (text.startsWith("{")) {
      try {
        return detailUrl(JSON.parse(text))
      } catch {
        return null
      }
    }
    return text
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>
    return detailUrl(record.url ?? record.detail ?? record.data ?? record.href)
  }
  return null
}

/** URL из события webview: `{ data: { detail } }`, `{ data: url }` или голый detail. */
function eventUrl(event: unknown): string | null {
  const data = (event as { data?: unknown } | null)?.data
  return detailUrl(data) ?? detailUrl(event)
}

/**
 * На Android Electrobun отдаёт `views://launcher/index.html` как
 * `https://appassets.local/views/launcher/index.html`: навигацию по этому хосту
 * тоже считаем внутренней, иначе восстановление процесса/переходы уводят
 * страницу лаунчера во внешний браузер.
 */
function isAppNavigation(url: string, base: string) {
  try {
    const target = new URL(url)
    const app = new URL(base)
    if (target.protocol === app.protocol && target.host === app.host) return true
    return isAndroidPlatform && target.protocol === "https:" && target.host === "appassets.local"
  } catch {
    return false
  }
}

function openExternalQuietly(url: string) {
  void shell.openExternal(url).catch(error => console.error("[Desktop] Could not open external URL", error))
}

export class DesktopWindow extends EventEmitter {
  private readonly native: NativeWindow
  private clearTaskbarIdentity?: () => void
  readonly viewSession: ViewSession
  private currentUrl: string

  constructor(options: WindowOptions) {
    super()
    const launcherUrl = launcherEntryUrl(build.channel, typeof XNEON_DEV_HMR !== "undefined" && XNEON_DEV_HMR)
    const rpc = options.launcher ? BrowserView.defineRPC<LauncherRPC>({
      handlers: {
        requests: {
          invoke: request => invokeHandler(this.viewSession, request),
          stageFileBegin: ({ name, size }) => launcherOperations.run(() => beginUpload(name, size)),
          stageFileChunk: ({ id, encoded, final }) => launcherOperations.run(() => appendUpload(id, encoded, final)),
          stageFileAbort: ({ id }) => launcherOperations.run(async () => { await abortUpload(id); return true }),
          bootstrap: () => ({ assetBase: assetBase() }),
        },
        messages: {
          windowControl: ({ action }) => {
            switch (action) {
              case "minimize": this.minimize(); break
              case "maximize":
                if (this.isMaximized()) this.unmaximize()
                else this.maximize()
                break
              case "restore":
                if (this.isMinimized()) this.restore()
                this.show()
                this.focus()
                break
              case "close": this.close(); break
            }
          },
        },
      },
    }) : undefined
    this.currentUrl = options.launcher ? launcherUrl : "about:blank"
    const title = "Xneon Launcher"
    const windowsLauncher = process.platform === "win32" && options.launcher
    this.native = new NativeWindow({
      title,
      frame: { width: options.width, height: options.height },
      renderer: process.platform === "linux" ? "cef" : "native",
      titleBarStyle: windowsLauncher ? "hiddenInset" : options.launcher ? "hidden" : "default",
      hidden: windowsLauncher || options.show === false,
      url: this.currentUrl,
      sandbox: !options.launcher,
      allowedProtocols: { views: Boolean(options.launcher), appData: false },
      navigationRules: options.launcher ? JSON.stringify(["^*", launcherUrl, `${launcherUrl}#*`]) : undefined,
      preload: options.launcher
        ? "window.xneonStartupTheme = " + JSON.stringify(options.startupTheme ?? null)
        : undefined,
      rpc,
    })
    const windowHandle = windowsLauncher ? this.native.ptr : null
    let releaseWindowIcons: (() => void) | undefined
    if (windowHandle) {
      try {
        enableWindowsWindowTransitions(windowHandle)
      } catch (error) {
        console.warn("[Desktop] Could not enable Windows window transitions:", error)
      }
    }
    if (windowHandle && process.platform === "win32") {
      try {
        releaseWindowIcons = setWindowsWindowIcons(windowHandle)
      } catch (error) {
        console.warn("[Desktop] Could not set Windows window icons:", error)
      }
      try {
        if (typeof appUserModelId === "string") {
          this.clearTaskbarIdentity = setWindowsTaskbarIdentity(windowHandle, appUserModelId, title)
        }
      } catch (error) {
        console.warn("[Desktop] Could not set Windows taskbar properties:", error)
      }
    }
    this.viewSession = new ViewSession(this.native.webview.id, event => rpc?.send.launcherEvent(event))
    const stopNativeProbe = options.launcher && (process.platform === "darwin" || (process.platform === "win32" && !!process.env?.XNEON_BUN_DATA_DIR))
      ? startNativeSmokeProbe(script => this.native.webview.executeJavascript(script)) : () => {}
    windows.set(this.viewSession.id, this)
    const forwardNavigation = (event: unknown, channel: string) => {
      const data = (event as { data: unknown }).data
      const url = typeof data === "string" ? data : (data as { detail?: string } | null)?.detail
      if (!url) return
      this.currentUrl = url
      this.viewSession.emit(channel, {}, url)
    }
    // Окно лаунчера не должно уходить со своей страницы: как в Electron, любые
    // внешние ссылки (в том числе обычные `<a href>` из Markdown-ов CurseForge)
    // открываем в системном браузере. `new-window-open` приходит только через
    // глобальный emitter (`BrowserView.on` этот тип не принимает), поэтому
    // подписываемся на конкретный webview по его id.
    let detachExternalLinks: (() => void) | undefined
    if (options.launcher) {
      const webviewId = this.native.webview.id
      const newWindowEvent = `new-window-open-${webviewId}`
      const willNavigateEvent = `will-navigate-${webviewId}`
      const handleNewWindow = (event: unknown) => {
        const url = eventUrl(event)
        if (url && !isAppNavigation(url, launcherUrl)) openExternalQuietly(url)
      }
      const handleWillNavigate = (event: unknown) => {
        const url = eventUrl(event)
        if (!url) return
        if (isAppNavigation(url, launcherUrl)) {
          forwardNavigation(event, "will-navigate")
          return
        }
        openExternalQuietly(url)
      }
      Electrobun.events.on(newWindowEvent, handleNewWindow)
      Electrobun.events.on(willNavigateEvent, handleWillNavigate)
      detachExternalLinks = () => {
        Electrobun.events.off(newWindowEvent, handleNewWindow)
        Electrobun.events.off(willNavigateEvent, handleWillNavigate)
      }
    }
    this.native.on("close", () => {
      stopNativeProbe()
      detachExternalLinks?.()
      releaseWindowIcons?.()
      windows.delete(this.viewSession.id)
      this.viewSession.destroy()
      this.emit("closed")
      if (windows.size === 0) app.emit("window-all-closed")
    })
    if (!options.launcher) this.native.webview.on("will-navigate", event => forwardNavigation(event, "will-navigate"))
    this.native.webview.on("did-navigate", event => forwardNavigation(event, "did-navigate"))
    this.native.webview.on("did-navigate-in-page", event => forwardNavigation(event, "did-navigate-in-page"))
    if (windowsLauncher) {
      // SDK задаёт размер с рамкой. Выравниваем именно Client Width до показа окна.
      if (windowHandle) setWindowsWindowClientWidth(windowHandle, options.width)
      this.native.center()
      if (options.show !== false) this.native.show()
    }
  }

  static getAllWindows() { return [...windows.values()] }
  isDestroyed() { return this.viewSession.isDestroyed() }
  async loadURL(url: string) { this.native.webview.loadURL(url) }
  show() { this.native.show() }
  activate() { this.native.activate() }
  focus() { this.activate() }
  close() {
    if (this.isDestroyed()) return
    try {
      this.clearTaskbarIdentity?.()
    } catch (error) {
      console.warn("[Desktop] Could not clear Windows taskbar properties:", error)
    }
    this.clearTaskbarIdentity = undefined
    this.native.close()
  }
  minimize() { this.native.minimize() }
  maximize() { this.native.maximize() }
  unmaximize() { this.native.unmaximize() }
  restore() { this.native.unminimize() }
  isMinimized() { return this.native.isMinimized() }
  isMaximized() { return this.native.isMaximized() }
}

export const viewSession = { fromId: (id: number) => windows.get(id)?.viewSession }
export const screen = {
  getPrimaryDisplay: () => Screen.getPrimaryDisplay(),
  getAllDisplays: () => Screen.getAllDisplays().map(display => ({
    ...display, size: display.bounds, displayFrequency: 0,
  })),
}
export const shell = {
  async openExternal(url: string) {
    if (!["https:", "http:", "mailto:"].includes(new URL(url).protocol) || !Utils.openExternal(url)) {
      throw new Error("Could not open external URL")
    }
  },
  async openPath(file: string) {
    if (isAndroidPlatform) {
      const id = documentId(androidLauncherDataRoot(), file)
      const {openAndroidFolder} = await import('../main/android-game')
      if (!await openAndroidFolder(id)) throw new Error('Could not open document')
      return ''
    }
    return Utils.openPath(file) ? '' : 'Could not open path'
  },
  showItemInFolder: Utils.showItemInFolder,
}

type DialogOptions = { properties?: string[]; defaultPath?: string; title?: string; filters?: { name: string; extensions: string[] }[] }
export const dialog = {
  async showOpenDialog(_window: DesktopWindow, options: DialogOptions) {
    const directory = Boolean(options.properties?.includes("openDirectory"))
    let filePaths = await Utils.openFileDialog({
      startingFolder: options.defaultPath ?? app.getPath("home"),
      canChooseFiles: !directory,
      canChooseDirectory: directory,
      allowsMultipleSelection: Boolean(options.properties?.includes("multiSelections")),
      allowedFileTypes: options.filters?.flatMap(filter => filter.extensions).join(",") || "*",
    })
    if (isAndroidPlatform && filePaths.length) {
      const {stageAndroidDocuments} = await import('../main/android-game')
      filePaths = await stageAndroidDialogPaths(filePaths, directory, stageAndroidDocuments)
    }
    return { canceled: filePaths.length === 0, filePaths }
  },
  async showSaveDialog(_window: DesktopWindow, options: DialogOptions) {
    if (androidPaths) {
      const {documents, grant} = await import('../main/layout-documents')
      const saf = documents()
      const name = path.basename(options.defaultPath || 'export.bin')
      const uri = (await saf.pick({mode:'create', name, mimeType:'application/octet-stream'}, grant))?.[0]?.uri
      return {canceled:!uri, filePath:uri, async write(produce:(file:string)=>Promise<unknown>) {
        if (!uri) throw new Error('Export cancelled')
        await saveDocument(androidPaths!.cache, name, produce, async file => {
          const writer = (await saf.write(uri,grant)).getWriter()
          try {
            for await (const chunk of Bun.file(file).stream()) {
              for (let i = 0; i < chunk.length; i += 65536) await writer.write(chunk.subarray(i, i + 65536))
            }
            await writer.close()
          } catch (error) { await writer.abort().catch(()=>{}); throw error }
        })
      }}
    }
    const result = await saveFile(options.defaultPath, options.filters)
    return {...result, write: (produce:(file:string)=>Promise<unknown>) => produce(result.filePath!)}
  },
}
export const clipboard = {
  async read() {
    const image = Utils.clipboardReadImage()
    return image ? [{ types: ["image/png"], getType: async (_type: string) => new Blob([new Uint8Array(image)]) }] : []
  },
}
