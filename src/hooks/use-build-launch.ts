import { useCallback } from "react"
import { useTranslation } from "react-i18next"
import type { Account } from "@/src/AccountsContext"
import { useAccounts } from "@/src/AccountsContext"
import { useLaunchControls } from "@/src/LaunchLogsContext"

export type BuildLaunchParams = {
  id: string
  name: string
  version: string
  modLoader: string
  loaderVersion?: string
  customVersionPath?: string
  intentPath?: string
  javaOverride?: boolean
  javaPath?: string
  javaArgs?: string
  memoryMin?: string
  memoryMax?: string
  windowOverride?: boolean
  windowWidth?: number
  windowHeight?: number
  serverOverride?: boolean
  server?: string
  serverPort?: string
  preLaunchCommand?: string
  postLaunchCommand?: string
  wrapperCommand?: string
  customEnv?: string
  defaultAccountId?: string
}

/** Запуск из карточки быстрой игры: мир (singleplayer) либо адрес сервера. */
export type QuickPlayLaunchRequest = {
  type: "singleplayer" | "multiplayer"
  address: string
}

/** Превращает запрос быстрой игры в аргументы запуска Minecraft. */
export function toQuickPlayParams(quickPlay?: QuickPlayLaunchRequest): {
  quickPlaySingleplayer?: string
  quickPlayMultiplayer?: string
} {
  if (!quickPlay) return {}
  return quickPlay.type === "singleplayer"
    ? { quickPlaySingleplayer: quickPlay.address }
    : { quickPlayMultiplayer: quickPlay.address }
}

export function saveLastLaunchedPrefs(version: string, modLoader: string, loaderVersion?: string) {
  try {
    localStorage.setItem("xneon-launcher:lastVersion", version)
    localStorage.setItem("xneon-launcher:lastModLoader", modLoader)
    if (loaderVersion) localStorage.setItem("xneon-launcher:lastLoaderVersion", loaderVersion)
    else localStorage.removeItem("xneon-launcher:lastLoaderVersion")
  } catch {
    // ignore storage errors
  }
}

/** Последний успешный запуск для подписи задачи Windows Jump List. */
export type LastLaunchedEntry =
  | { kind: "build"; build: string }
  | { kind: "vanilla"; version: string; loader?: string; loaderVersion?: string }

/**
 * Дублирует последний запуск в настройки (main), чтобы задача панели задач
 * называлась «Запустить: <имя>». Восстановление выбора на главной по-прежнему
 * идёт из localStorage — здесь только ярлык.
 */
export function saveLastLaunchedSetting(entry: LastLaunchedEntry) {
  try {
    void window.electrobunAPI?.setSetting("lastLaunched", JSON.stringify(entry)).catch(() => {})
  } catch {
    // ignore storage errors
  }
}

export function normalizeJavaPath(javaPath?: string) {
  if (!javaPath) return javaPath
  return javaPath.replace(/(^|[\\/])javaw\.exe$/i, "$1java.exe")
}

export function formatLoaderLabel(modLoader: string, loaderVersion?: string) {
  return loaderVersion ? `${modLoader} ${loaderVersion}` : modLoader
}

type LaunchSettings = {
  authlibEnabled: string | undefined
  savedJavaArgs: string | undefined
  savedMemoryMin: string | undefined
  savedMemoryMax: string | undefined
  savedUseCustomRes: string | undefined
  savedCustomW: string | undefined
  savedCustomH: string | undefined
  savedResLabel: string | undefined
  savedAutoJoinServer: string | undefined
  savedServer: string | undefined
  savedServerPort: string | undefined
}

export async function loadLaunchSettings(): Promise<LaunchSettings> {
  const api = window.electrobunAPI
  if (!api) {
    return { authlibEnabled: undefined, savedJavaArgs: undefined, savedMemoryMin: undefined, savedMemoryMax: undefined, savedUseCustomRes: undefined, savedCustomW: undefined, savedCustomH: undefined, savedResLabel: undefined, savedAutoJoinServer: undefined, savedServer: undefined, savedServerPort: undefined }
  }
  const [
    authlibEnabled,
    savedJavaArgs,
    savedMemoryMin,
    savedMemoryMax,
    savedUseCustomRes,
    savedCustomW,
    savedCustomH,
    savedResLabel,
    savedAutoJoinServer,
    savedServer,
    savedServerPort,
  ] = await Promise.all([
    api.getSetting("authlibInjectorEnabled"),
    api.getSetting("javaArgs"),
    api.getSetting("memoryMin"),
    api.getSetting("memoryMax"),
    api.getSetting("useCustomResolution"),
    api.getSetting("customWidth"),
    api.getSetting("customHeight"),
    api.getSetting("selectedResolution"),
    api.getSetting("autoJoinServer"),
    api.getSetting("server"),
    api.getSetting("serverPort"),
  ])
  return { authlibEnabled, savedJavaArgs, savedMemoryMin, savedMemoryMax, savedUseCustomRes, savedCustomW, savedCustomH, savedResLabel, savedAutoJoinServer, savedServer, savedServerPort }
}

function resolveLaunchDimensions(settings: LaunchSettings): { width: number; height: number } {
  let launchWidth = 1280
  let launchHeight = 720
  if (settings.savedUseCustomRes === "true" && settings.savedCustomW && settings.savedCustomH) {
    launchWidth = parseInt(settings.savedCustomW, 10) || 1280
    launchHeight = parseInt(settings.savedCustomH, 10) || 720
  } else if (settings.savedResLabel) {
    const match = settings.savedResLabel.match(/(\d+)\s*x\s*(\d+)/i)
    if (match) {
      launchWidth = parseInt(match[1], 10) || 1280
      launchHeight = parseInt(match[2], 10) || 720
    }
  }
  return { width: launchWidth, height: launchHeight }
}

export { resolveLaunchDimensions }

export function useBuildLaunch({ account: activeAccount }: { account?: Account }) {
  const { t } = useTranslation()
  const { accounts } = useAccounts()
  const { isRunning, setIsRunning, clearLogs, addLog, launchUi, patchLaunchUi } = useLaunchControls()

  const launchInstance = useCallback(async (build: BuildLaunchParams, options?: { quickPlay?: QuickPlayLaunchRequest; acknowledge?: (error?: string) => Promise<void> }) => {
    const account = accounts.find(account => account.id === build.defaultAccountId) ?? activeAccount
    if (!account || !window.electrobunAPI) {
      await options?.acknowledge?.("No active account. Please select an account first.")
      return
    }

    const settings = await loadLaunchSettings()
    const buildWindow = build.windowOverride === true && build.windowWidth && build.windowHeight
    const { width, height } = buildWindow
      ? { width: build.windowWidth, height: build.windowHeight }
      : resolveLaunchDimensions(settings)
    const intentPath = await window.electrobunAPI.getBuildIntentPath(build.name) ?? ""

    // Custom environment variables (KEY=VALUE per line) → Record<string,string>.
    const envRecord: Record<string, string> = {}
    for (const line of (build.customEnv ?? "").split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith("#")) continue
      const eq = trimmed.indexOf("=")
      if (eq > 0) envRecord[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim()
    }

    const usesSkinInjector = account.type === "xnskins" || account.type === "elyby"

    // Per-build auto-join server override (falls back to global launcher settings)
    const useBuildServer = build.serverOverride === true
    const server = useBuildServer
      ? (build.server ?? "")
      : (settings.savedAutoJoinServer === "true" ? (settings.savedServer ?? "") : "")
    const serverPort = useBuildServer
      ? (build.serverPort ?? "")
      : (settings.savedServerPort ?? "")
    const serverEnabled = !!server.trim()

    // Быстрая игра из карточки важнее авто-подключения из настроек/сборки.
    const quickPlayParams = options?.quickPlay
      ? toQuickPlayParams(options.quickPlay)
      : (serverEnabled ? { quickPlayMultiplayer: `${server.trim()}:${serverPort.trim() || "25565"}` } : {})

    // Per-build Java override (memory, java path, extra JVM args)
    const useBuildJava = build.javaOverride === true
    const memoryMin = useBuildJava && build.memoryMin ? build.memoryMin : settings.savedMemoryMin || "512M"
    const memoryMax = useBuildJava && build.memoryMax ? build.memoryMax : settings.savedMemoryMax || "4G"
    const buildJavaPath = useBuildJava && build.javaPath ? build.javaPath : undefined
    const normalizedJavaPath = normalizeJavaPath(buildJavaPath ?? await window.electrobunAPI.getSetting("javaPath"))
    const javaArgs = useBuildJava
      ? (build.javaArgs ?? "")
      : (settings.savedJavaArgs ?? "")

    patchLaunchUi({
      isLaunching: true,
      progress: 0,
      status: t("launcherStatus.preparing"),
      phase: "launching",
      downloadedBytes: 0,
      totalBytes: null,
      currentFile: null,
      totalFiles: null,
      currentFileName: null,
    })
    clearLogs()
    addLog(`[Запуск] Сборка ${build.name} · ${formatLoaderLabel(build.modLoader, build.loaderVersion)} · ${account.username}`)

    const result = await window.electrobunAPI.launchMinecraft({
      version: build.version,
      modLoader: build.modLoader as import("@xnlc/types").MinecraftLaunchParams["modLoader"],
      ...(build.loaderVersion ? { loaderVersion: build.loaderVersion } : {}),
      ...(build.customVersionPath ? { customVersionPath: build.customVersionPath } : {}),
      account: { id: account.id, type: account.type, username: account.username, uuid: account.uuid },
      memory: { min: memoryMin, max: memoryMax },
      width,
      height,
      authlibInjectorEnabled: usesSkinInjector && settings.authlibEnabled !== "false",
      retroauthInjectorEnabled: usesSkinInjector,
      buildName: build.name,
      buildId: build.id,
      gameDir: intentPath,
      ...(normalizedJavaPath ? { javaPath: normalizedJavaPath } : {}),
      ...(javaArgs ? { javaArgs } : {}),
      ...quickPlayParams,
      ...(build.preLaunchCommand ? { preLaunchCommand: build.preLaunchCommand } : {}),
      ...(build.postLaunchCommand ? { postLaunchCommand: build.postLaunchCommand } : {}),
      ...(build.wrapperCommand ? { wrapperCommand: build.wrapperCommand } : {}),
      ...(Object.keys(envRecord).length > 0 ? { customEnv: envRecord } : {}),
    })

    patchLaunchUi(result.success
      ? { isLaunching: false, phase: "idle", progress: 100, status: t("launcherStatus.starting") }
      : { isLaunching: false, status: result.error ?? "Ошибка запуска" })
    if (!result.success) addLog(`[Лаунчер] ${result.error ?? "Ошибка запуска"}`, "error")
    await options?.acknowledge?.(result.success ? undefined : result.error ?? "Minecraft launch failed.")
    if (result.success) {
      setIsRunning(true)
      saveLastLaunchedPrefs(build.name, "instance")
      saveLastLaunchedSetting({ kind: "build", build: build.name })
      const afterLaunch = await window.electrobunAPI?.getSetting("afterLaunch")
      if (afterLaunch === "minimize") window.electrobunAPI?.minimize()
      else if (afterLaunch === "close") window.electrobunAPI?.close()
    }
  }, [activeAccount, accounts, addLog, clearLogs, patchLaunchUi, setIsRunning, t])

  return { isRunning, launchUi, launchInstance }
}
