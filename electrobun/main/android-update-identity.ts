import assert from "node:assert/strict"
import path from "node:path"
import packageJson from "../../package.json"
import { appIdentifier } from "./app-identity"
import { resolveAndroidPaths } from "../platform/android"

/**
 * Идентичность установленного Android-пакета. Значения передаёт Kotlin-хост
 * форка; `dev`-сборка не участвует в обновлениях, а package id обязан
 * совпадать с закреплённым `appIdentifier`.
 */
export type AndroidUpdateIdentity = {
  identifier: string
  platform: "android"
  arch: "arm64"
  version: string
  hash: string
  channel: "stable" | "canary"
  packageId: string
  filesDir: string
  cacheDir: string
}

function unsupported(): never {
  throw new Error("unsupported-package")
}

export function readAndroidUpdateIdentity(env: Record<string, string | undefined> = process.env): AndroidUpdateIdentity {
  const packageId = env.ELECTROBUN_ANDROID_PACKAGE
  const appId = env.ELECTROBUN_ANDROID_APP_ID
  const version = env.ELECTROBUN_ANDROID_VERSION
  const hash = env.ELECTROBUN_ANDROID_BUILD_HASH
  const channel = env.ELECTROBUN_ANDROID_CHANNEL
  if (packageId !== appIdentifier || appId !== appIdentifier || version !== packageJson.version ||
    typeof hash !== "string" || !/^[a-z0-9]{1,64}$/.test(hash) ||
    (channel !== "stable" && channel !== "canary")) unsupported()
  const paths = resolveAndroidPaths(env)
  assert.ok(path.isAbsolute(paths.home) && path.isAbsolute(paths.cache), "unsupported-package")
  return {
    identifier: appIdentifier, platform: "android", arch: "arm64", version, hash, channel,
    packageId, filesDir: path.resolve(paths.home), cacheDir: path.resolve(paths.cache),
  }
}
