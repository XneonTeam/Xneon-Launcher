import { useCallback } from "react"
import { useTranslation } from "react-i18next"
import { DEFAULT_GAME_RESOLUTION, NO_GAME_RESOLUTION, resolveGameFullscreen, resolveGameResolution, toGameResolution, type GameResolution } from "@xnlc/core/game-resolution"
import type { Account } from "@/src/AccountsContext"
import { useAccounts } from "@/src/AccountsContext"
import { useLaunchControls } from "@/src/LaunchLogsContext"
import { normalizeMemorySize } from "@/lib/memory"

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
  memoryMode?: "slider" | "manual"
  /** Своя память сборки — независимо от «своей Java». */
  memoryOverride?: boolean
  permGen?: string
  javaAgents?: Array<{ id?: string; name?: string; path: string; args?: string; enabled?: boolean }>
  /** Экспериментальная подмена LWJGL 3 (компонент org.lwjgl3). */
  lwjglVersion?: string
  /** Свой client.jar сборки (путь относительно каталога сборки). */
  customJar?: { file: string; name: string }
  /** Jar-моды сборки в порядке применения. */
  jarMods?: Array<{ id?: string; name?: string; file: string; enabled?: boolean }>
  windowOverride?: boolean
  windowWidth?: number
  windowHeight?: number
  fullscreenOverride?: boolean
  forceFullscreen?: boolean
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

/** Кавычки для JVM-аргумента: пути с пробелами воркер разбирает по кавычкам. */
function quoteJvmArg(value: string): string {
  return /\s/.test(value) ? `"${value.replace(/"/g, "")}"` : value
}

export function formatLoaderLabel(modLoader: string, loaderVersion?: string) {
  return loaderVersion ? `${modLoader} ${loaderVersion}` : modLoader
}

type LaunchSettings = {
  authlibEnabled: string | undefined
  savedJavaArgs: string | undefined
  savedMemoryMin: string | undefined
  savedMemoryMax: string | undefined
  /** Размер окна из общих настроек: всегда проверенная пара. */
  gameResolution: GameResolution
  /** Общий полноэкранный режим. */
  forceFullscreen: boolean
  savedPermGen: string | undefined
  savedAutoJoinServer: string | undefined
  savedServer: string | undefined
  savedServerPort: string | undefined
}

/** Пара сторон окна хранится как два обычных числа. */const GAME_RESOLUTION_WIDTH_KEY = "gameResolutionWidth"
const GAME_RESOLUTION_HEIGHT_KEY = "gameResolutionHeight"

/** Ключи прежней схемы: нужны, пока пара не переведена в новые ключи. */
const LEGACY_RESOLUTION_KEYS = ["customWidth", "customHeight", "useCustomResolution", "selectedResolution"] as const

type SettingsApi = NonNullable<typeof window.electrobunAPI>

/**
 * Прежние настройки размера окна: своё разрешение либо подпись пресета.
 * Возвращает пару только если обе стороны разобрались.
 */
function legacyGameResolution(settings: Record<string, string | undefined>): GameResolution | undefined {
  const owned = settings.useCustomResolution === "true"
    ? toGameResolution(settings.customWidth, settings.customHeight)
    : undefined
  if (owned) return owned
  const preset = /(\d{1,5})\s*x\s*(\d{1,5})/i.exec(settings.selectedResolution ?? "")
  return preset ? toGameResolution(preset[1], preset[2]) : undefined
}

/**
 * Размер окна из общих настроек. Значение по умолчанию — 854x480, как у
 * клиента, который стартует без выбранного размера. Прежние ключи
 * переводятся в пару чисел при первом чтении, чтобы ничего не потерять.
 */
export async function readGameResolution(api: SettingsApi | undefined = window.electrobunAPI): Promise<GameResolution> {
  if (!api) return DEFAULT_GAME_RESOLUTION
  const saved = await api.getSettings([GAME_RESOLUTION_WIDTH_KEY, GAME_RESOLUTION_HEIGHT_KEY, ...LEGACY_RESOLUTION_KEYS])
  const current = toGameResolution(saved[GAME_RESOLUTION_WIDTH_KEY], saved[GAME_RESOLUTION_HEIGHT_KEY])
  if (current) return current
  const migrated = legacyGameResolution(saved) ?? DEFAULT_GAME_RESOLUTION
  await Promise.all([
    api.setSetting(GAME_RESOLUTION_WIDTH_KEY, String(migrated.width)),
    api.setSetting(GAME_RESOLUTION_HEIGHT_KEY, String(migrated.height)),
  ]).catch(() => {})
  return migrated
}

/** Общий полноэкранный режим из настроек лаунчера. */
export async function readGameFullscreen(api: SettingsApi | undefined = window.electrobunAPI): Promise<boolean> {
  if (!api) return false
  return (await api.getSetting("forceFullscreen")) === "true"
}

export async function loadLaunchSettings(): Promise<LaunchSettings> {
  const api = window.electrobunAPI
  const gameResolution = await readGameResolution(api)
  if (!api) {
    return { authlibEnabled: undefined, savedJavaArgs: undefined, savedMemoryMin: undefined, savedMemoryMax: undefined, gameResolution, forceFullscreen: false, savedPermGen: undefined, savedAutoJoinServer: undefined, savedServer: undefined, savedServerPort: undefined }
  }
  const [
    authlibEnabled,
    savedJavaArgs,
    savedMemoryMin,
    savedMemoryMax,
    savedPermGen,
    savedAutoJoinServer,
    savedServer,
    savedServerPort,
    forceFullscreenSetting,
  ] = await Promise.all([
    api.getSetting("authlibInjectorEnabled"),
    api.getSetting("javaArgs"),
    api.getSetting("memoryMin"),
    api.getSetting("memoryMax"),
    api.getSetting("permGen"),
    api.getSetting("autoJoinServer"),
    api.getSetting("server"),
    api.getSetting("serverPort"),
    api.getSetting("forceFullscreen"),
  ])
  return { authlibEnabled, savedJavaArgs, savedMemoryMin, savedMemoryMax, gameResolution, forceFullscreen: forceFullscreenSetting === "true", savedPermGen, savedAutoJoinServer, savedServer, savedServerPort }
}

/** Размер окна из общих настроек. */
export function resolveLaunchDimensions(settings: Pick<LaunchSettings, "gameResolution">): GameResolution {
  return settings.gameResolution
}

/** Своя пара сборки важнее общей; половинчатая пара — не выбор. */
export function resolveBuildLaunchDimensions(
  build: { windowOverride?: boolean; windowWidth?: number; windowHeight?: number } | null | undefined,
  settings: Pick<LaunchSettings, "gameResolution">,
): GameResolution {
  return resolveGameResolution(
    build?.windowOverride ? { width: build.windowWidth, height: build.windowHeight } : null,
    settings.gameResolution,
  )
}

/** Свой полноэкранный режим сборки важнее общего; undefined — не трогать файл игры. */
export function resolveBuildFullscreen(
  build: { fullscreenOverride?: boolean; forceFullscreen?: boolean } | null | undefined,
  settings: Pick<LaunchSettings, "forceFullscreen">,
): boolean | undefined {
  return resolveGameFullscreen(
    build?.fullscreenOverride ? build.forceFullscreen === true : null,
    settings.forceFullscreen,
  )
}

/**
 * Что передать в запуск: в полноэкранном режиме размер не задаётся — клиент
 * открывается на весь дисплей, и лаунчер не назначает ему никакого окна.
 */
export function resolveLaunchWindow(
  build: { windowOverride?: boolean; windowWidth?: number; windowHeight?: number; fullscreenOverride?: boolean; forceFullscreen?: boolean } | null | undefined,
  settings: Pick<LaunchSettings, "gameResolution" | "forceFullscreen">,
): { width: number; height: number; forceFullscreen?: boolean } {
  const fullscreen = resolveBuildFullscreen(build, settings)
  if (fullscreen === true) return { ...NO_GAME_RESOLUTION, forceFullscreen: true }
  const dimensions = resolveBuildLaunchDimensions(build, settings)
  return fullscreen === false ? { ...dimensions, forceFullscreen: false } : dimensions
}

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
    const { width, height, forceFullscreen } = resolveLaunchWindow(build, settings)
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

    // Per-build Java override (java path, extra JVM args)
    const useBuildJava = build.javaOverride === true
    // Память переопределяется отдельным тумблером: своя Java и своя память
    // независимы — сборке может понадобиться больше ОЗУ без смены Java.
    const useBuildMemory = build.memoryOverride === true
    const manualMemory = useBuildMemory && build.memoryMode === "manual"
    const manualMin = manualMemory ? normalizeMemorySize(build.memoryMin) : undefined
    const manualMax = manualMemory ? normalizeMemorySize(build.memoryMax) : undefined
    const memoryMin = manualMemory
      ? (manualMin ?? "512M")
      : (useBuildMemory && build.memoryMin ? build.memoryMin : settings.savedMemoryMin || "512M")
    const memoryMax = manualMemory
      ? (manualMax ?? (settings.savedMemoryMax || "4G"))
      : (useBuildMemory && build.memoryMax ? build.memoryMax : settings.savedMemoryMax || "4G")
    const buildJavaPath = useBuildJava && build.javaPath ? build.javaPath : undefined
    const normalizedJavaPath = normalizeJavaPath(buildJavaPath ?? await window.electrobunAPI.getSetting("javaPath"))

    // Java-агенты — обычные JVM-аргументы -javaagent:<jar>[=<args>]. Они
    // принадлежат сборке, а не профилю Java, поэтому не зависят от javaOverride.
    const agentArgs = (Array.isArray(build.javaAgents) ? build.javaAgents : [])
      .filter(agent => agent?.enabled !== false && typeof agent?.path === "string" && agent.path.trim())
      .map(agent => {
        const args = agent.args?.trim()
        // Кавычки вокруг всего аргумента: воркер разбирает строку по пробелам,
        // а путь и параметры агента могут их содержать.
        return quoteJvmArg(`-javaagent:${agent.path.trim()}${args ? `=${args}` : ""}`)
      })
    // PermGen существует только до Java 9: своя — вместе со своей памятью,
    // иначе берём общую из настроек.
    const permGenValue = (useBuildMemory ? (build.permGen ?? "") : (settings.savedPermGen ?? "")).trim()
    const permGenArg = permGenValue
      ? `-XX:MaxPermSize=${normalizeMemorySize(permGenValue) ?? permGenValue}`
      : ""
    const javaArgs = [
      useBuildJava ? (build.javaArgs ?? "") : (settings.savedJavaArgs ?? ""),
      permGenArg,
      ...agentArgs,
    ].filter(Boolean).join(" ")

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

    let result: { success: boolean; error?: string }
    try {
      result = await window.electrobunAPI.launchMinecraft({
        version: build.version,
        modLoader: build.modLoader as import("@xnlc/types").MinecraftLaunchParams["modLoader"],
        ...(build.loaderVersion ? { loaderVersion: build.loaderVersion } : {}),
        ...(build.customVersionPath ? { customVersionPath: build.customVersionPath } : {}),
        account: { id: account.id, type: account.type, username: account.username, uuid: account.uuid },
        memory: { min: memoryMin, max: memoryMax },
        width,
        height,
        ...(forceFullscreen === undefined ? {} : { forceFullscreen }),
        authlibInjectorEnabled: usesSkinInjector && settings.authlibEnabled !== "false",
        retroauthInjectorEnabled: usesSkinInjector,
        buildName: build.name,
        buildId: build.id,
        gameDir: intentPath,
        ...(normalizedJavaPath ? { javaPath: normalizedJavaPath } : {}),
        ...(javaArgs ? { javaArgs } : {}),
        ...(build.lwjglVersion?.trim() ? { lwjglVersion: build.lwjglVersion.trim() } : {}),
        ...(build.customJar?.file ? { customJar: build.customJar.file } : {}),
        ...(Array.isArray(build.jarMods) && build.jarMods.some(mod => mod?.enabled !== false && mod?.file)
          ? { jarMods: build.jarMods.filter(mod => mod?.enabled !== false && mod?.file).map(mod => mod.file) }
          : {}),
        ...quickPlayParams,
        ...(build.preLaunchCommand ? { preLaunchCommand: build.preLaunchCommand } : {}),
        ...(build.postLaunchCommand ? { postLaunchCommand: build.postLaunchCommand } : {}),
        ...(build.wrapperCommand ? { wrapperCommand: build.wrapperCommand } : {}),
        ...(Object.keys(envRecord).length > 0 ? { customEnv: envRecord } : {}),
      })
    } catch (error) {
      result = { success: false, error: error instanceof Error ? error.message : String(error) }
    }

    if (result.success) {
      patchLaunchUi({ isLaunching: false, phase: "idle", progress: 100, status: t("launcherStatus.starting") })
      await options?.acknowledge?.(undefined)
      setIsRunning(true)
      saveLastLaunchedPrefs(build.name, "instance")
      saveLastLaunchedSetting({ kind: "build", build: build.name })
      const afterLaunch = await window.electrobunAPI?.getSetting("afterLaunch")
      if (afterLaunch === "minimize") window.electrobunAPI?.minimize()
      else if (afterLaunch === "close") window.electrobunAPI?.close()
    } else {
      const message = result.error ?? "Ошибка запуска"
      // Ошибка до старта процесса игры (например, неподдерживаемый рендерер):
      // снимаем фазу запуска и прогресс, иначе полоса и live-уведомление
      // остаются навсегда, а переход в логи был только у краша процесса.
      patchLaunchUi({
        isLaunching: false,
        phase: "idle",
        progress: null,
        status: message,
        downloadedBytes: 0,
        totalBytes: null,
        currentFile: null,
        totalFiles: null,
        currentFileName: null,
      })
      addLog(`[Лаунчер] ${message}`, "error")
      window.dispatchEvent(new CustomEvent("launcher:open-logs", { detail: { crash: true } }))
      await options?.acknowledge?.(result.error ?? "Minecraft launch failed.")
    }
  }, [activeAccount, accounts, addLog, clearLogs, patchLaunchUi, setIsRunning, t])

  return { isRunning, launchUi, launchInstance }
}
