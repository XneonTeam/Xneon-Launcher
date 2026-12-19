// ============================================================
// @xnlc/servers — Platform Capabilities
//
// Хостинг сервера — это процесс java, поэтому на Android он недоступен:
// приложение не может исполнить java из своего каталога (W^X), а JRE под
// Android лаунчер не поставляет. Пинг статуса и разбор JAR работают везде.
// Author: MAINER4IK
// ============================================================

export type ServerPlatformId = "windows" | "macos" | "linux" | "android"

export function detectServerPlatform(platform: string = process.platform): ServerPlatformId {
  if (platform === "android") return "android"
  if (platform === "win32") return "windows"
  if (platform === "darwin") return "macos"
  return "linux"
}

/** Можно ли поднимать локальный сервер процессом java на этой платформе. */
export function serverHostingSupported(platform: string = process.platform): boolean {
  return detectServerPlatform(platform) !== "android"
}

/**
 * Отказ до любых файловых операций и spawn: UI должен показать понятную
 * причину, а не «ENOENT java».
 */
export function assertServerHostingSupported(platform: string = process.platform): void {
  if (serverHostingSupported(platform)) return
  const error = new Error(
    "Local Minecraft servers are not supported on this platform: the launcher cannot run a Java process. " +
      "Use server status and JAR analysis instead of hosting.",
  )
  error.name = "ServerHostingUnsupportedError"
  throw error
}
