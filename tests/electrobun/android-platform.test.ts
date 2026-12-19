import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  androidLauncherDataRoot,
  androidLimitations,
  detectAppPlatform,
  resolveAndroidPaths,
} from "../../electrobun/platform/android"
import { detectRendererPlatform, isAndroidRenderer } from "../../lib/app-platform"

const temporaryDirectories: string[] = []
const originalEnv = { ...process.env }

function temporaryDirectory(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "xneon-android-test-"))
  temporaryDirectories.push(directory)
  return directory
}

beforeEach(() => {
  for (const key of ["ELECTROBUN_HOST_BRIDGE", "ELECTROBUN_ANDROID_STORAGE", "ELECTROBUN_ANDROID_CACHE_DIR", "XNEON_BUN_DATA_DIR"]) {
    delete process.env[key]
  }
})

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) fs.rmSync(directory, { recursive: true, force: true })
  process.env = { ...originalEnv }
})

describe("detectAppPlatform", () => {
  test("Android отличается от Linux и опознаётся по host bridge", () => {
    expect(detectAppPlatform("android", undefined)).toBe("android")
    expect(detectAppPlatform("linux", "1")).toBe("android")
    expect(detectAppPlatform("linux", undefined)).toBe("linux")
    expect(detectAppPlatform("win32", undefined)).toBe("windows")
    expect(detectAppPlatform("darwin", undefined)).toBe("macos")
  })
})

describe("Android paths", () => {
  test("filesDir и cacheDir берутся из окружения хоста", () => {
    expect(resolveAndroidPaths({
      ELECTROBUN_ANDROID_STORAGE: "/data/user/0/org.xneon.launcher/files",
      ELECTROBUN_ANDROID_CACHE_DIR: "/data/user/0/org.xneon.launcher/cache",
    })).toEqual({
      home: "/data/user/0/org.xneon.launcher/files",
      cache: "/data/user/0/org.xneon.launcher/cache",
    })
  })

  test("без cacheDir кэш остаётся внутри filesDir", () => {
    expect(resolveAndroidPaths({ ELECTROBUN_ANDROID_STORAGE: "/files" })).toEqual({ home: "/files", cache: "/files" })
  })

  test("данные лаунчера не пишутся рядом с filesDir", () => {
    const root = androidLauncherDataRoot({ ELECTROBUN_ANDROID_STORAGE: "/data/user/0/x/files" })
    expect(root).toBe(path.join("/data/user/0/x/files", "xneonlauncher"))
  })

  test("XNEON_BUN_DATA_DIR сохраняет приоритет (тесты и перенос данных)", () => {
    expect(androidLauncherDataRoot({ XNEON_BUN_DATA_DIR: "/tmp/profile", ELECTROBUN_ANDROID_STORAGE: "/files" }))
      .toBe(path.resolve("/tmp/profile"))
  })
})

describe("renderer platform", () => {
  test("preload сообщает android", () => {
    expect(detectRendererPlatform("android", "Mozilla/5.0 (X11; Linux x86_64)")).toBe("android")
    expect(isAndroidRenderer("android", undefined)).toBe(true)
  })

  test("user agent — запасной признак, десктоп остаётся собой", () => {
    expect(detectRendererPlatform(undefined, "Mozilla/5.0 (Linux; Android 16; RMX3472)")).toBe("android")
    expect(detectRendererPlatform(undefined, "Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBeUndefined()
    expect(isAndroidRenderer(undefined, "Mozilla/5.0 (Windows NT 10.0)")).toBe(false)
  })
})

describe("android safeStorage", () => {
  test("шифрует и расшифровывает строку, ключ лежит в приватном каталоге", async () => {
    const root = temporaryDirectory()
    process.env.ELECTROBUN_ANDROID_STORAGE = root
    process.env.ELECTROBUN_HOST_BRIDGE = "1"
    const { androidSafeStorage, resetAndroidMasterKeyCache } = await import("../../electrobun/platform/android-safe-storage")
    resetAndroidMasterKeyCache()

    const blob = androidSafeStorage.encryptString("refresh-token")
    expect(blob.subarray(0, 2).toString("utf8")).toBe("v1")
    expect(androidSafeStorage.decryptString(blob)).toBe("refresh-token")
    expect(blob.toString("utf8")).not.toContain("refresh-token")

    const keyFile = path.join(root, "xneonlauncher", "safeStorage", "master.key")
    expect(fs.statSync(keyFile).size).toBe(32)
  })

  test("повреждённый blob отвергается, а не возвращает мусор", async () => {
    const root = temporaryDirectory()
    process.env.ELECTROBUN_ANDROID_STORAGE = root
    process.env.ELECTROBUN_HOST_BRIDGE = "1"
    const { androidSafeStorage, resetAndroidMasterKeyCache } = await import("../../electrobun/platform/android-safe-storage")
    resetAndroidMasterKeyCache()

    const blob = androidSafeStorage.encryptString("secret").toString("utf8")
    const [prefix, iv, tag, data] = blob.split(".")
    const tampered = Buffer.from([prefix, iv, tag, Buffer.from("AAAA", "utf8").toString("base64")].join("."), "utf8")
    expect(data?.length).toBeGreaterThan(0)
    expect(() => androidSafeStorage.decryptString(tampered)).toThrow()
  })

  test("async-обёртки совпадают по форме с windows-safeStorage", async () => {
    const root = temporaryDirectory()
    process.env.ELECTROBUN_ANDROID_STORAGE = root
    process.env.ELECTROBUN_HOST_BRIDGE = "1"
    const { androidSafeStorage, resetAndroidMasterKeyCache } = await import("../../electrobun/platform/android-safe-storage")
    resetAndroidMasterKeyCache()

    const blob = await androidSafeStorage.encryptStringAsync("value")
    expect(await androidSafeStorage.decryptStringAsync(blob)).toEqual({ result: "value" })
  })
})

describe("android instance lock", () => {
  test("второй экземпляр не блокируется файловым локом", async () => {
    process.env.ELECTROBUN_HOST_BRIDGE = "1"
    const { lockLauncherProfile, unlockLauncherProfile, hasLauncherProfileLock } = await import("../../electrobun/platform/instance-lock")
    expect(lockLauncherProfile(path.join(os.tmpdir(), "xneon-profile"))).toBe(true)
    expect(hasLauncherProfileLock(path.join(os.tmpdir(), "xneon-profile"))).toBe(true)
    unlockLauncherProfile()
    expect(hasLauncherProfileLock(path.join(os.tmpdir(), "xneon-profile"))).toBe(false)
  })
})

describe("android updater surface", () => {
  test("каналы update:* отвечают без updater'а и не подвешивают renderer", async () => {
    const registered = new Map<string, (context: unknown, ...args: unknown[]) => unknown>()
    mock.module("../../electrobun/platform/desktop", () => ({
      rpcRegistry: { handle: (channel: string, handler: (context: unknown, ...args: unknown[]) => unknown) => { registered.set(channel, handler) } },
    }))
    const { registerAndroidUpdater } = await import("../../electrobun/main/updater-android")
    registerAndroidUpdater()

    expect([...registered.keys()].sort()).toEqual([
      "update:cancel-install",
      "update:check",
      "update:defer",
      "update:download",
      "update:get-channel",
      "update:get-state",
      "update:install",
      "update:set-channel",
    ])
    expect(await registered.get("update:get-state")!({})).toEqual({ status: "idle", deferred: false })
    expect(await registered.get("update:get-channel")!({})).toBe("stable")
    expect(await registered.get("update:check")!({})).toEqual({ available: false })
    expect(await registered.get("update:download")!({})).toEqual({ success: false, error: androidLimitations.updater })
  })
})

describe("android build config", () => {
  test("десктопные настройки не мешают Android-блоку", async () => {
    const config = (await import("../../electrobun.config")).default
    const android = (config.build as unknown as { android: Record<string, unknown> }).android
    expect(android.packageId).toBe(config.app.identifier)
    expect(android.backend).toBe('gradle')
    // Bun-рантайм форка и native core собираются только под arm64.
    expect(android.abis).toEqual(["arm64-v8a"])
    expect(android.startView).toBe("launcher")
    // Минимальная версия API Android Runtime и NG-GL4ES.
    expect(android.minSdk).toBe(26)
    expect(android.capabilities).toEqual({
      layouts: { allow: ['saf:pick', 'saf:open', 'saf:read', 'saf:write', 'saf:close'], authorities: ['*'] },
      minecraft: { allow: [
        'game-runtime:news-reader', 'game-runtime:open-folder', 'game-runtime:stage-documents',
        'game-runtime:launch', 'game-runtime:controls', 'game-runtime:device', 'game-runtime:running', 'game-runtime:status', 'game-runtime:stop', 'game-runtime:unpack-java',
      ] },
    })
  })
})
