// ============================================================
// @xnlc/types — Launch Types
// Minecraft launch parameters, progress, and related structures
// ============================================================

export type MinecraftLaunchParams = {
  version: string
  modLoader: "vanilla" | "forge" | "fabric" | "quilt" | "liteloader" | "optifine" | "neoforge" | "custom"
  loaderVersion?: string
  /** Папка профиля внутри versions или абсолютный путь к нему. */
  customVersionPath?: string
  account: {
    type: string
    username: string
    uuid?: string
    id?: string
    /** Authlib-Injector: id authorization server (для разрешения в serverUrl при запуске) */
    serverId?: string
  }
  memory: { min: string; max: string }
  javaPath?: string
  javaArgs?: string
  /** Экспериментальная подмена версии LWJGL 3 (компонент org.lwjgl3). */
  lwjglVersion?: string
  /** Свой client.jar сборки (путь относительно каталога сборки). */
  customJar?: string
  /** Jar-моды сборки (пути относительно каталога сборки, в порядке применения). */
  jarMods?: string[]
  width?: number
  height?: number
  /** Полноэкранный режим: true/false переписывает options.txt, undefined — не трогать. */
  forceFullscreen?: boolean
  gameDirectory?: string
  /** @deprecated Use gameDirectory instead */
  gameDir?: string
  authlibInjectorEnabled?: boolean
  retroauthInjectorEnabled?: boolean
  buildName?: string
  buildId?: string
  server?: string
  serverPort?: string
  /** Quick Play: launch directly into a singleplayer world */
  quickPlaySingleplayer?: string
  /** Quick Play: launch directly into a multiplayer server */
  quickPlayMultiplayer?: string
  /** Pre-launch command executed before the game starts (supports $INST_* placeholders) */
  preLaunchCommand?: string
  /** Post-launch command executed after the game exits (supports $INST_* placeholders) */
  postLaunchCommand?: string
  /** Wrapper command prepended to the java invocation (e.g. optirun, primusrun) */
  wrapperCommand?: string
  /** Custom environment variables for the game process */
  customEnv?: Record<string, string>
  /** Offline username override (launch as offline with a specific nickname) */
  offlineUsername?: string
}

/** Версия LWJGL 3, доступная для выбора в сборке (экспериментально). */
export type LwjglVersionInfo = {
  version: string
  releaseTime?: string
  type?: string
  /** Версия, которую метадата Minecraft предлагает для этой версии игры. */
  recommended: boolean
}

export type MinecraftProgress = {
  removedLoaders?: string[]
  type?: string
  installationPhase?: string
  task?: number
  total?: number
  current?: number
  fileName?: string
  downloaded?: number
  downloadedBytes?: number
  percent?: number
  currentFile?: number
  totalFiles?: number
  name?: string
  breakdown?: {
    classes: { current: number; total: number }
    assets: { current: number; total: number }
    natives: { current: number; total: number }
  }
}

export type JavaProgress = {
  type: "download" | "extract"
  percent: number
  message: string
  downloaded?: number
  total?: number
}

/**
 * Итог завершения процесса игры. `crashed` — игра упала (ненулевой код выхода
 * или свежий crash-report в `<gameDir>/crash-reports`), а не вышла штатно.
 */
export type MinecraftCloseInfo = {
  code: number
  crashed: boolean
  /** Путь к crash-report, если игра успела его записать. */
  crashReport?: string
  /** Процесс остановил сам лаунчер (Стоп/новый запуск) — это не краш. */
  stoppedByLauncher?: boolean
}

export type LaunchRequestOptions = {
  mcVersion?: string
  version?: string
  modLoader?: string
  loaderType?: string
  loaderVersion?: string
  customVersionPath?: string
  memoryMin?: string
  memoryMax?: string
  javaPath?: string
  width?: number
  height?: number
  /** Экспериментальная подмена версии LWJGL 3 (компонент org.lwjgl3). */
  lwjglVersion?: string
  /** Свой client.jar сборки (путь относительно каталога сборки). */
  customJar?: string
  /** Jar-моды сборки (пути относительно каталога сборки, в порядке применения). */
  jarMods?: string[]
}

export type ResolvedLaunchRequest = {
  mcVersion: string
  loaderType: string
  loaderVersion?: string
  customVersionPath?: string
  memoryMin: string
  memoryMax: string
  javaPath?: string
  width: number
  height: number
  lwjglVersion?: string
  /** Свой client.jar сборки (путь относительно каталога сборки). */
  customJar?: string
  /** Jar-моды сборки (пути относительно каталога сборки, в порядке применения). */
  jarMods?: string[]
}
