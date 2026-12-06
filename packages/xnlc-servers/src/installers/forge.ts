import path from "path"
import fs from "fs"
import { URLS } from "@xnlc/urls/minecraft"
import { downloadFile, findArgsFile, runStreaming, type OnLog, type OnProgress } from "../download.js"

export async function installForge(serverDir: string, gameVersion: string, forgeVersion: string, javaPath: string, onProgress?: OnProgress, onLog?: OnLog): Promise<string> {
  // If an args file already exists (previous install), reuse it
  const existingArgs = findArgsFile(serverDir, "net/minecraftforge/forge")
  if (existingArgs) {
    onProgress?.({ phase: "done", percent: 100, message: "Forge уже установлен" })
    return existingArgs
  }

  // 1. Скачиваем инсталлер
  onProgress?.({ phase: "resolving", message: "Скачивание Forge installer..." })
  const installerUrl = `${URLS.official.forge.maven}/net/minecraftforge/forge/${gameVersion}-${forgeVersion}/forge-${gameVersion}-${forgeVersion}-installer.jar`
  const installerPath = path.join(serverDir, "forge-installer.jar")
  await downloadFile(installerUrl, installerPath, onProgress)

  // 2. Запускаем инсталлер
  onProgress?.({ phase: "extracting", message: "Установка Forge..." })
  try {
    await runStreaming(javaPath, ["-jar", installerPath, "--installServer"], { cwd: serverDir, timeout: 300_000 }, onLog)
  } catch (err: any) {
    throw new Error(`Forge installer failed: ${err.message}`)
  } finally {
    try { fs.unlinkSync(installerPath) } catch {}
  }

  // 3. Ищем launcher jar или args file
  const jar = findForgeLauncherJar(serverDir)
  if (jar) {
    onProgress?.({ phase: "done", percent: 100, message: "Готово!" })
    return jar
  }

  // 4. Для Forge 1.17+ ищем unix_args.txt / win_args.txt
  const argsFile = findArgsFile(serverDir, "net/minecraftforge/forge")
  if (argsFile) {
    onProgress?.({ phase: "done", percent: 100, message: "Готово!" })
    return argsFile
  }

  throw new Error("Forge installer не создал server JAR")
}

function findForgeLauncherJar(serverDir: string): string | null {
  // Pre-1.17: forge-X.X.X-shim.jar или forge-X.X.X universal.jar
  const patterns = ["forge-*-shim.jar", "forge-*-server.jar", "forge-*-universal.jar"]
  const files = fs.readdirSync(serverDir)
  for (const pattern of patterns) {
    const base = pattern.replace(/\*/g, "")
    const match = files.find(f => f.startsWith(base.replace(/-$/, "")) && f.endsWith(".jar"))
    if (match) return path.join(serverDir, match)
  }
  return null
}
