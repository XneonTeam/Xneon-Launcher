import { DEFAULT_GAME_RESOLUTION } from "@xnlc/core/game-resolution"
import { androidProfileDefault, defaultControlLayoutId } from "./android-game-settings"

/**
 * Только глобальные настройки, показанные пользователю. Учётные данные,
 * пользовательские темы, раскладки, пути к данным и настройки сборок сюда не входят.
 */
export const RESET_SETTINGS_DEFAULTS: Readonly<Record<string, string>> = {
  authlibInjectorEnabled: "false",
  retroauthInjectorEnabled: "true",
  showSnapshot: "false",
  showBeta: "false",
  showAlpha: "false",
  memoryMin: "512M",
  memoryMax: "4G",
  memoryMode: "slider",
  permGen: "",
  javaPath: "",
  javaArgs: "",
  useBmclapi: "false",
  autoJoinServer: "false",
  server: "",
  serverPort: "25565",
  gameResolutionWidth: String(DEFAULT_GAME_RESOLUTION.width),
  gameResolutionHeight: String(DEFAULT_GAME_RESOLUTION.height),
  forceFullscreen: "false",
  afterLaunch: "nothing",
  autoGameLanguage: "false",
  language: "ru",
  autoApplyLiveOps: "true",
}

/** Сохраняет созданные пользователем пресеты и раскладки геймпадов. */
export function resetAndroidProfile(raw?: string): string {
  let saved: Record<string, unknown> = {}
  try {
    const parsed: unknown = JSON.parse(raw || "{}")
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) saved = parsed as Record<string, unknown>
  } catch { /* Повреждённый профиль заменяется стандартным. */ }
  const preserved = Object.fromEntries(
    ["gamepadPresets", "gamepadProfiles", "gamepadHardware"]
      .filter(key => saved[key] && typeof saved[key] === "object" && !Array.isArray(saved[key]))
      .map(key => [key, saved[key]]),
  )
  return JSON.stringify({ ...androidProfileDefault, ...preserved })
}

export function resetSettingsValues(androidProfile?: string): Record<string, string> {
  return {
    ...RESET_SETTINGS_DEFAULTS,
    "android.game.default": resetAndroidProfile(androidProfile),
    "android.control.default": defaultControlLayoutId,
  }
}

/** Ключи localStorage, которые тоже относятся к параметрам интерфейса. */
export const RESET_LOCAL_STORAGE_KEYS = [
  "xneon-launcher:buildsLayout",
  "xneon-launcher:serversLayout",
] as const
