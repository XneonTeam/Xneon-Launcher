import { expect, test } from "bun:test"
import os from "node:os"
import path from "node:path"
import packageJson from "../../package.json"
import { appIdentifier } from "../../electrobun/main/app-identity"
import { readAndroidUpdateIdentity } from "../../electrobun/main/android-update-identity"

const root = path.resolve(os.tmpdir(), "xneon-android-identity")
const base: Record<string, string | undefined> = {
  ELECTROBUN_ANDROID_PACKAGE: appIdentifier,
  ELECTROBUN_ANDROID_APP_ID: appIdentifier,
  ELECTROBUN_ANDROID_VERSION: packageJson.version,
  ELECTROBUN_ANDROID_BUILD_HASH: "abc123",
  ELECTROBUN_ANDROID_CHANNEL: "stable",
  ELECTROBUN_ANDROID_STORAGE: path.join(root, "files"),
  ELECTROBUN_ANDROID_CACHE_DIR: path.join(root, "cache"),
}

test("валидная stable-сборка читает идентичность и абсолютные каталоги", () => {
  expect(readAndroidUpdateIdentity(base)).toEqual({
    identifier: appIdentifier, platform: "android", arch: "arm64", version: packageJson.version,
    hash: "abc123", channel: "stable", packageId: appIdentifier,
    filesDir: path.resolve(base.ELECTROBUN_ANDROID_STORAGE!), cacheDir: path.resolve(base.ELECTROBUN_ANDROID_CACHE_DIR!),
  })
})

test("canary-сборка и пустой cacheDir допустимы (cache падает обратно на filesDir)", () => {
  const identity = readAndroidUpdateIdentity({ ...base, ELECTROBUN_ANDROID_CHANNEL: "canary", ELECTROBUN_ANDROID_CACHE_DIR: "" })
  expect(identity.channel).toBe("canary")
  expect(identity.cacheDir).toBe(path.resolve(base.ELECTROBUN_ANDROID_STORAGE!))
})

test("неверные package/app/version/hash/channel и относительные пути дают unsupported-package", () => {
  const invalid: Array<Record<string, string | undefined>> = [
    { ...base, ELECTROBUN_ANDROID_PACKAGE: "org.other.app" },
    { ...base, ELECTROBUN_ANDROID_APP_ID: "org.other.app" },
    { ...base, ELECTROBUN_ANDROID_PACKAGE: undefined },
    { ...base, ELECTROBUN_ANDROID_APP_ID: undefined },
    { ...base, ELECTROBUN_ANDROID_VERSION: "0.0.0" },
    { ...base, ELECTROBUN_ANDROID_VERSION: undefined },
    { ...base, ELECTROBUN_ANDROID_BUILD_HASH: "ABC123" },
    { ...base, ELECTROBUN_ANDROID_BUILD_HASH: "bad-hash" },
    { ...base, ELECTROBUN_ANDROID_BUILD_HASH: "" },
    { ...base, ELECTROBUN_ANDROID_BUILD_HASH: "a".repeat(65) },
    { ...base, ELECTROBUN_ANDROID_CHANNEL: "dev" },
    { ...base, ELECTROBUN_ANDROID_CHANNEL: "beta" },
    { ...base, ELECTROBUN_ANDROID_CHANNEL: undefined },
    { ...base, ELECTROBUN_ANDROID_STORAGE: "relative/files" },
    { ...base, ELECTROBUN_ANDROID_CACHE_DIR: "relative/cache" },
  ]
  for (const env of invalid) expect(() => readAndroidUpdateIdentity(env), JSON.stringify(env)).toThrow(/unsupported-package/)
})
