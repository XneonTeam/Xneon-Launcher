import path from "path"
import { URLS } from "@xnlc/urls/minecraft"
import { downloadFile, fetchJson, type OnProgress } from "../download.js"

export async function installVanilla(serverDir: string, gameVersion: string, onProgress?: OnProgress): Promise<string> {
  onProgress?.({ phase: "resolving", message: "Получение манифеста Mojang..." })

  const manifest = await fetchJson(URLS.official.mojang.versionManifestV2)
  const versionEntry = manifest.versions?.find((v: any) => v.id === gameVersion)
  if (!versionEntry) throw new Error(`Версия ${gameVersion} не найдена`)

  const versionDetails = await fetchJson(versionEntry.url)
  const serverDownload = versionDetails.downloads?.server
  if (!serverDownload?.url) throw new Error(`Серверный JAR недоступен для ${gameVersion}`)

  const dest = path.join(serverDir, "server.jar")
  await downloadFile(serverDownload.url, dest, onProgress)

  onProgress?.({ phase: "done", percent: 100, message: "Готово!" })
  return dest
}
