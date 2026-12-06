import path from "path"
import { SERVER_URLS } from "@xnlc/urls"
import { downloadFile, type OnProgress } from "../download.js"

export async function installPurpur(serverDir: string, gameVersion: string, buildVersion?: string, onProgress?: OnProgress): Promise<string> {
  onProgress?.({ phase: "resolving", message: "Получение информации о Purpur..." })

  let downloadUrl: string
  let filename: string

  if (buildVersion) {
    downloadUrl = `${SERVER_URLS.purpurApi}/${gameVersion}/${buildVersion}/download`
    filename = `purpur-${gameVersion}-${buildVersion}.jar`
  } else {
    downloadUrl = `${SERVER_URLS.purpurApi}/${gameVersion}/latest/download`
    filename = `purpur-${gameVersion}-latest.jar`
  }

  const dest = path.join(serverDir, filename)
  await downloadFile(downloadUrl, dest, onProgress)
  onProgress?.({ phase: "done", percent: 100, message: "Готово!" })
  return dest
}
