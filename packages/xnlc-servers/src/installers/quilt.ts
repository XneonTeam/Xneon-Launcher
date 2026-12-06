import path from "path"
import fs from "fs"
import { URLS } from "@xnlc/urls/minecraft"
import { downloadFile, fetchJson, runStreaming, type OnLog, type OnProgress } from "../download.js"

export async function installQuilt(serverDir: string, gameVersion: string, loaderVersion: string, javaPath: string, onProgress?: OnProgress, onLog?: OnLog): Promise<string> {
  // 1. Получаем последнюю версию инсталлера
  onProgress?.({ phase: "resolving", message: "Получение информации о Quilt..." })
  const installers = await fetchJson(`${URLS.official.quilt.metaV3}/versions/installer`)
  const latestInstaller = installers.find((i: any) => i.stable)?.version
    || installers[0]?.version
  if (!latestInstaller) throw new Error("Не удалось найти версию Quilt installer")

  // 2. Скачиваем инсталлер
  const installerUrl = `${URLS.official.quilt.metaV3}/versions/installer/${latestInstaller}/jar`
  const installerPath = path.join(serverDir, "quilt-installer.jar")
  await downloadFile(installerUrl, installerPath, onProgress)

  // 3. Запускаем инсталлер
  onProgress?.({ phase: "extracting", message: "Установка Quilt..." })
  try {
    await runStreaming(
      javaPath,
      ["-jar", installerPath, "install", "server", gameVersion, loaderVersion, `--install-dir=${serverDir}`],
      { cwd: serverDir, timeout: 300_000 },
      onLog,
    )
  } catch (err: any) {
    throw new Error(`Quilt installer failed: ${err.message}`)
  } finally {
    try { fs.unlinkSync(installerPath) } catch {}
  }

  // 4. Проверяем что jar появился
  const jar = path.join(serverDir, "quilt-server-launch.jar")
  if (fs.existsSync(jar)) {
    onProgress?.({ phase: "done", percent: 100, message: "Готово!" })
    return jar
  }

  throw new Error("Quilt installer не создал server JAR")
}
