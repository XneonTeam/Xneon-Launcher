import path from "node:path"
import { androidLauncherDataRoot } from "../platform/android"
import { readAndroidUpdateIdentity } from "./android-update-identity"
import { AndroidUpdateStateStore } from "./android-update-state"

let cached: { key: string; store: AndroidUpdateStateStore } | undefined

/** Состояние обновлений Android лежит в приватном профиле лаунчера. */
export async function androidUpdateStateStore(env: Record<string, string | undefined> = process.env) {
  const local = readAndroidUpdateIdentity(env)
  const root = path.resolve(androidLauncherDataRoot(env))
  const key = `${root}\0${local.filesDir}`
  if (cached?.key !== key) {
    cached = { key, store: new AndroidUpdateStateStore(path.join(root, "system-cache", "android-updates"), local.filesDir) }
  }
  return cached.store
}
