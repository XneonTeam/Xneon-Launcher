import os from "node:os"
import path from "node:path"
import { androidLauncherDataRoot, detectAppPlatform } from "../platform/android"

declare const XNEON_PORTABLE_BUILD: boolean
export const isPortable = typeof XNEON_PORTABLE_BUILD !== "undefined" && XNEON_PORTABLE_BUILD

/**
 * Android не имеет домашнего каталога пользователя в привычном смысле:
 * данные живут в приватном `filesDir`, который передаёт Kotlin-хост.
 */
export const isAndroid = detectAppPlatform() === "android"

export function getDefaultLauncherDataRoot(): string {
  if (isPortable) return path.resolve(path.dirname(process.execPath), "..", "PortableProfile")
  if (isAndroid) return androidLauncherDataRoot()
  if (process.env.XNEON_BUN_DATA_DIR) return path.resolve(process.env.XNEON_BUN_DATA_DIR)
  const home = os.homedir()
  if (process.platform === "win32") return path.join(process.env.APPDATA || path.join(home, ".config"), "xneonlauncher")
  if (process.platform === "darwin") return path.join(home, "Library", "Application Support", "xneonlauncher")
  return path.join(home, ".xneonlauncher")
}

/**
 * На Android каталог данных приватный и единственный, поэтому файл с путём
 * живёт внутри него (как в portable): писать рядом с `filesDir` нельзя.
 */
export const launcherLocationConfig = isPortable || isAndroid || process.env.XNEON_BUN_DATA_DIR
  ? path.join(getDefaultLauncherDataRoot(), "data-location.json")
  : path.join(path.dirname(getDefaultLauncherDataRoot()), ".xneonlauncher-location.json")
