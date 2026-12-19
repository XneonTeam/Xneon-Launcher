import { readWindowsLauncherArgs } from "./windows-native"
import { readUnixLauncherArgs } from "./unix-launcher-args"
import { detectAppPlatform } from "./android"

/**
 * Аргументы запуска из `ps`/`/proc` родителя нужны, чтобы второй экземпляр
 * лаунчера передал первому `--launch`/`--open-tab`. На Android экземпляр один,
 * а родитель — Kotlin-хост, поэтому аргументов нет.
 */
export async function readLauncherArgs(): Promise<string[]> {
  if (detectAppPlatform() === "android") return []
  return process.platform === "win32" ? readWindowsLauncherArgs() : readUnixLauncherArgs()
}
