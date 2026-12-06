import path from "path"
import fs from "fs"
import { SERVER_URLS } from "@xnlc/urls"
import { downloadFile, runStreaming, type OnLog, type OnProgress } from "../download.js"

export async function installSpigot(serverDir: string, gameVersion: string, javaPath: string, onProgress?: OnProgress, onLog?: OnLog): Promise<string> {
  // Spigot requires BuildTools to compile — download BuildTools and run it
  onProgress?.({ phase: "resolving", message: "Скачивание Spigot BuildTools..." })
  const buildToolsUrl = SERVER_URLS.spigotBuildTools
  const buildToolsPath = path.join(serverDir, "BuildTools.jar")
  await downloadFile(buildToolsUrl, buildToolsPath, onProgress)

  onProgress?.({ phase: "extracting", message: "Компиляция Spigot (это может занять время)..." })
  try {
    await runStreaming(
      javaPath,
      ["-jar", buildToolsPath, "--rev", gameVersion],
      { cwd: serverDir, timeout: 600_000 },
      onLog,
    )
  } catch (err: any) {
    throw new Error(`Spigot BuildTools failed: ${err.message}`)
  } finally {
    try { fs.unlinkSync(buildToolsPath) } catch {}
  }

  const jar = path.join(serverDir, `spigot-${gameVersion}.jar`)
  if (fs.existsSync(jar)) {
    onProgress?.({ phase: "done", percent: 100, message: "Готово!" })
    return jar
  }

  throw new Error("Spigot BuildTools не создал server JAR")
}

export async function installBukkit(serverDir: string, gameVersion: string, javaPath: string, onProgress?: OnProgress, onLog?: OnLog): Promise<string> {
  onProgress?.({ phase: "resolving", message: "Скачивание BuildTools..." })
  const buildToolsUrl = SERVER_URLS.spigotBuildTools
  const buildToolsPath = path.join(serverDir, "BuildTools.jar")
  await downloadFile(buildToolsUrl, buildToolsPath, onProgress)

  onProgress?.({ phase: "extracting", message: "Компиляция CraftBukkit (это может занять время)..." })
  try {
    await runStreaming(
      javaPath,
      ["-jar", buildToolsPath, "--rev", gameVersion, "--compile", "craftbukkit"],
      { cwd: serverDir, timeout: 600_000 },
      onLog,
    )
  } catch (err: any) {
    throw new Error(`Bukkit BuildTools failed: ${err.message}`)
  } finally {
    try { fs.unlinkSync(buildToolsPath) } catch {}
  }

  const jar = path.join(serverDir, `craftbukkit-${gameVersion}.jar`)
  if (fs.existsSync(jar)) {
    onProgress?.({ phase: "done", percent: 100, message: "Готово!" })
    return jar
  }

  throw new Error("BuildTools не создал CraftBukkit JAR")
}
