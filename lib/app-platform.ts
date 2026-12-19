/**
 * Платформа renderer'а.
 *
 * Android-preload Electrobun выставляет `window.__electrobunPlatform = "android"`,
 * десктопный — ничего. Fallback по user agent нужен для старых сборок SDK и
 * для тестов, где preload не выполняется.
 */
export function detectRendererPlatform(
  platform: string | undefined = typeof window === "undefined" ? undefined : window.__electrobunPlatform,
  userAgent: string | undefined = typeof navigator === "undefined" ? undefined : navigator.userAgent,
): string | undefined {
  if (platform) return platform
  if (userAgent && /android/i.test(userAgent)) return "android"
  return undefined
}

/** Android-сборка: нет вложенных webview и локального JVM. */
export function isAndroidRenderer(...args: Parameters<typeof detectRendererPlatform>): boolean {
  return detectRendererPlatform(...args) === "android"
}
