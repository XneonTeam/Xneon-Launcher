import path from "path"
import fs from "fs"
import { URLS } from "@xnlc/urls/minecraft"
import { downloadFile, findArgsFile, findExistingJar, runStreaming, type OnLog, type OnProgress } from "../download.js"

export async function installNeoForge(serverDir: string, neoforgeVersion: string, javaPath: string, onProgress?: OnProgress, onLog?: OnLog): Promise<string> {
  // If an args file already exists (previous install), reuse it
  const existingArgs = findArgsFile(serverDir, "net/neoforged/neoforge", neoforgeVersion)
  if (existingArgs) {
    onProgress?.({ phase: "done", percent: 100, message: "NeoForge уже установлен" })
    return existingArgs
  }

  // 1. Скачиваем инсталлер
  onProgress?.({ phase: "resolving", message: "Скачивание NeoForge installer..." })
  const installerUrl = `${URLS.official.neoforge.maven}/net/neoforged/neoforge/${neoforgeVersion}/neoforge-${neoforgeVersion}-installer.jar`
  const installerPath = path.join(serverDir, "neoforge-installer.jar")
  await downloadFile(installerUrl, installerPath, onProgress)

  // 2. Запускаем инсталлер
  onProgress?.({ phase: "extracting", message: "Установка NeoForge..." })
  try {
    await runStreaming(javaPath, ["-jar", installerPath, "--installServer"], { cwd: serverDir, timeout: 300_000 }, onLog)
  } catch (err: any) {
    throw new Error(`NeoForge installer failed: ${err.message}`)
  } finally {
    try { fs.unlinkSync(installerPath) } catch {}
  }

  // 3. Ищем args file
  const argsFile = findArgsFile(serverDir, "net/neoforged/neoforge", neoforgeVersion)
  if (argsFile) {
    onProgress?.({ phase: "done", percent: 100, message: "Готово!" })
    return argsFile
  }

  // 4. Ищем JAR напрямую
  const jar = findExistingJar(serverDir, "neoforge")
  if (jar) {
    onProgress?.({ phase: "done", percent: 100, message: "Готово!" })
    return jar
  }

  throw new Error("NeoForge installer не создал server JAR")
}
