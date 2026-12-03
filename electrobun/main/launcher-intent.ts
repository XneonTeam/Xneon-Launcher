/**
 * Одноразовые намерения запуска из Windows Jump List и CLI.
 *
 * Задача панели задач запускает новый процесс launcher.exe с аргументом, а
 * single-instance `forwardCli` передаёт его уже открытому окну. Намерение
 * хранится здесь, пока renderer не заберёт его через `startup:play-last` /
 * `startup:open-tab`, поэтому холодный старт и работающее приложение
 * обрабатываются одинаково.
 */

export const LAUNCHER_SECTIONS = [
  "home",
  "builds",
  "accounts",
  "settings",
  "cloud",
  "skins",
  "servers",
  "stats",
  "logs",
  "agent",
] as const

export type LauncherSection = (typeof LAUNCHER_SECTIONS)[number]

export function isLauncherSection(value: unknown): value is LauncherSection {
  return typeof value === "string" && (LAUNCHER_SECTIONS as readonly string[]).includes(value)
}

type IntentKind = "play-last" | "open-tab"
type IntentHandler = (kind: IntentKind, section?: LauncherSection) => void

let handler: IntentHandler | null = null
let pendingPlayLast = false
let pendingOpenTab: LauncherSection | null = null

export function setLauncherIntentHandler(fn: IntentHandler | null): void {
  handler = fn
}

export function requestPlayLast(): void {
  pendingPlayLast = true
  handler?.("play-last")
}

export function requestOpenTab(section: LauncherSection): void {
  pendingOpenTab = section
  handler?.("open-tab", section)
}

export function consumePlayLast(): boolean {
  const value = pendingPlayLast
  pendingPlayLast = false
  return value
}

export function consumeOpenTab(): LauncherSection | null {
  const value = pendingOpenTab
  pendingOpenTab = null
  return value
}