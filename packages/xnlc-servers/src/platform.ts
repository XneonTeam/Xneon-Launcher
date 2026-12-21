// ============================================================
// @xnlc/servers — Platform Capabilities
//
// Локальный сервер работает везде: на десктопе это отдельный процесс java,
// на Android — Java-процесс внутри foreground-сервиса приложения (:server)
// через встроенную в APK JVM. Платформенные детали спрятаны за ServerRuntimeHost.
// Author: MAINER4IK
// ============================================================

export type ServerPlatformId = "windows" | "macos" | "linux" | "android"

export function detectServerPlatform(platform: string = process.platform): ServerPlatformId {
  if (platform === "android") return "android"
  if (platform === "win32") return "windows"
  if (platform === "darwin") return "macos"
  return "linux"
}

/** Можно ли поднимать локальный сервер на этой платформе. */
export function serverHostingSupported(_platform: string = process.platform): boolean {
  return true
}

/**
 * Историческая проверка перед файловыми операциями и spawn. Хостинг доступен
 * на всех платформах, поэтому проверка ничего не запрещает.
 */
export function assertServerHostingSupported(_platform: string = process.platform): void {}
