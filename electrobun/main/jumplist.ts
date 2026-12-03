import { dbHelpers } from "../db"
import { setWindowsJumpList, type JumpListTask } from "../platform/windows-jumplist"
import { appIdentifier, portableAppIdentifier } from "./app-identity"
import { isPortable } from "./profile-path"
import { logRuntime } from "./runtime"

/** Формат записи «последний запуск» из renderer (`settings:set("lastLaunched")`). */
type LastLaunched =
  | { kind: "build"; build: string }
  | { kind: "vanilla"; version: string; loader?: string; loaderVersion?: string }

/**
 * Порядок задач повторяет разделы сайдбара. Служебные вкладки (аккаунты,
 * облако, статистика) в меню не выносим: оно должно оставаться коротким.
 */
const NAVIGATION_TASKS = ["home", "builds", "servers", "skins", "settings", "agent", "logs"] as const
type NavigationTask = (typeof NAVIGATION_TASKS)[number]

type Strings = {
  playLast: string
  playLastPrefix: string
  sections: Record<NavigationTask, string>
}

const RU: Strings = {
  playLast: "Запустить последнее",
  playLastPrefix: "Запустить",
  sections: {
    home: "Главная",
    builds: "Сборки",
    servers: "Серверы",
    skins: "Скины",
    settings: "Настройки",
    agent: "Агент",
    logs: "Логи",
  },
}

const EN: Strings = {
  playLast: "Play last",
  playLastPrefix: "Play",
  sections: {
    home: "Home",
    builds: "Builds",
    servers: "Servers",
    skins: "Skins",
    settings: "Settings",
    agent: "Agent",
    logs: "Logs",
  },
}

function stringsFor(language: string | undefined): Strings {
  return (language ?? "").toLowerCase().startsWith("en") ? EN : RU
}

function parseLastLaunched(raw: string | undefined): LastLaunched | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as {
      kind?: unknown
      build?: unknown
      version?: unknown
      loader?: unknown
      loaderVersion?: unknown
    }
    if (value?.kind === "build" && typeof value.build === "string" && value.build.trim()) {
      return { kind: "build", build: value.build }
    }
    if (value?.kind === "vanilla" && typeof value.version === "string" && value.version.trim()) {
      return {
        kind: "vanilla",
        version: value.version,
        loader: typeof value.loader === "string" && value.loader ? value.loader : undefined,
        loaderVersion: typeof value.loaderVersion === "string" && value.loaderVersion ? value.loaderVersion : undefined,
      }
    }
  } catch {
    // Повреждённое значение не должно ломать панель задач — просто без подписи.
  }
  return null
}

function playLastLabel(last: LastLaunched | null, strings: Strings): string {
  if (!last) return strings.playLast
  if (last.kind === "build") return `${strings.playLastPrefix}: ${last.build}`
  const loader = last.loader ? ` (${last.loader}${last.loaderVersion ? ` ${last.loaderVersion}` : ""})` : ""
  return `${strings.playLastPrefix}: Minecraft ${last.version}${loader}`
}

/**
 * Пересобирает «Задачи» Windows Jump List: переходы по разделам и запуск
 * последнего (сборка или ванильный Minecraft). Вызывается на старте и при
 * изменении `lastLaunched`/`language`; на других ОС ничего не делает.
 */
export async function refreshJumpList(): Promise<void> {
  if (process.platform !== "win32") return
  try {
    const [rawLast, language] = await Promise.all([
      dbHelpers.getSetting("lastLaunched"),
      dbHelpers.getSetting("language"),
    ])
    const strings = stringsFor(language)
    const last = parseLastLaunched(rawLast)
    const tasks: JumpListTask[] = [
      { label: playLastLabel(last, strings), args: "--play-last", description: strings.playLast },
      ...NAVIGATION_TASKS.map(section => ({
        label: strings.sections[section],
        args: `--open-tab ${section}`,
      })),
    ]
    setWindowsJumpList(isPortable ? portableAppIdentifier : appIdentifier, tasks)
  } catch (error) {
    logRuntime(`[JumpList] ${error instanceof Error ? error.message : String(error)}`)
  }
}