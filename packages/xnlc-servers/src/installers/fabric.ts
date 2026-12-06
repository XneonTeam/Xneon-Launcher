import path from "path"
import { URLS } from "@xnlc/urls/minecraft"
import { downloadFile, fetchJson, type OnProgress } from "../download.js"

export async function installFabric(serverDir: string, gameVersion: string, loaderVersion: string, onProgress?: OnProgress): Promise<string> {
  // 1. Получаем последнюю версию инсталлера
  onProgress?.({ phase: "resolving", message: "Получение информации о Fabric..." })
  const installers = await fetchJson(`${URLS.official.fabric.metaV2}/versions/installer`)
  const latestInstaller = installers.find((i: any) => i.stable)?.version
    || installers[0]?.version
  if (!latestInstaller) throw new Error("Не удалось найти версию Fabric installer")

  // 2. Качаем self-contained server jar
  const url = `${URLS.official.fabric.metaV2}/versions/loader/${gameVersion}/${loaderVersion}/${latestInstaller}/server/jar`
  const dest = path.join(serverDir, "fabric-server-launch.jar")
  await downloadFile(url, dest, onProgress)

  onProgress?.({ phase: "done", percent: 100, message: "Готово!" })
  return dest
}
