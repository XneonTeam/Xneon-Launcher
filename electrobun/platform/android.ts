// ============================================================
// XNLC — Android Platform Facts
//
// Модуль намеренно без зависимостей: его импортируют desktop.ts,
// profile-path, bootstrap и cli, поэтому здесь нельзя трогать FFI,
// native-аддоны или electrobun/main.
// Author: MAINER4IK
// ============================================================

import path from "node:path"

export type AppPlatform = "windows" | "macos" | "linux" | "android"

/**
 * Платформа приложения.
 *
 * SDK на Android сообщает её дважды: `process.platform === "android"` и
 * `ELECTROBUN_HOST_BRIDGE=1` (режим, в котором main-процесс ходит в Kotlin-хост).
 * Второй признак нужен и для тестов без устройства.
 */
export function detectAppPlatform(
  platform: string = process.platform,
  hostBridge: string | undefined = process.env.ELECTROBUN_HOST_BRIDGE,
): AppPlatform {
  if (platform === "android" || hostBridge === "1") return "android"
  if (platform === "win32") return "windows"
  if (platform === "darwin") return "macos"
  return "linux"
}

export const isAndroidPlatform = detectAppPlatform() === "android"

/**
 * Каталоги Android-приложения.
 *
 * `ELECTROBUN_ANDROID_STORAGE` — `filesDir` (приватный каталог приложения),
 * `ELECTROBUN_ANDROID_CACHE_DIR` — `cacheDir`. Оба передаёт Kotlin-хост.
 */
export interface AndroidPaths {
  home: string
  cache: string
}

export function resolveAndroidPaths(
  env: Record<string, string | undefined> = process.env,
  fallbackHome = "/",
): AndroidPaths {
  const home = env.ELECTROBUN_ANDROID_STORAGE || env.ELECTROBUN_ANDROID_FILES_DIR || env.HOME || fallbackHome
  const cache = env.ELECTROBUN_ANDROID_CACHE_DIR || env.ELECTROBUN_ANDROID_STORAGE || home
  return { home, cache }
}

/** Корень данных лаунчера на Android: приватный каталог приложения. */
export function androidLauncherDataRoot(
  env: Record<string, string | undefined> = process.env,
): string {
  if (env.XNEON_BUN_DATA_DIR) return path.resolve(env.XNEON_BUN_DATA_DIR)
  return path.join(resolveAndroidPaths(env).home, "xneonlauncher")
}

/**
 * Чего на Android нет и что должно отключаться явно, а не падать в глубине.
 * Значения — причины отказа, их можно показать пользователю.
 */
export const androidLimitations = {
  serverHosting:
    "Local Minecraft servers cannot run on Android: the app cannot start a Java process.",
  updater:
    "Launcher updates are handled by the Android distribution channel, not by the in-app updater.",
  nestedWebview:
    "Nested webviews are not available on Android: the app has a single system WebView.",
  javaDiscovery:
    "Java detection is unavailable on Android: the runtime is embedded, not a system install.",
} as const
