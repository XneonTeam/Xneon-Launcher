import path from "path"
import { SERVER_URLS } from "@xnlc/urls"
import { downloadFile, type OnProgress } from "../download.js"

export async function installBungeeCord(serverDir: string, onProgress?: OnProgress): Promise<string> {
  onProgress?.({ phase: "resolving", message: "Скачивание BungeeCord..." })
  const url = SERVER_URLS.bungeeJar
  const dest = path.join(serverDir, "BungeeCord.jar")
  await downloadFile(url, dest, onProgress)
  onProgress?.({ phase: "done", percent: 100, message: "Готово!" })
  return dest
}
