import fs from "fs/promises"
import path from "path"
import { logRuntime, logRuntimeDebug } from "./runtime"
import { withGameOption } from "./mc-options"

// ============================================================
// XNLC — Fullscreen перед запуском игры
//
// Полноэкранный режим хранится в options.txt строкой `fullscreen:true|false`.
// Значение выставляет лаунчер перед стартом игры; остальные строки файла не
// трогаются. Если режим не выбран (undefined), файл не переписывается — игра
// открывается так, как её оставил игрок.
// ============================================================

/**
 * Если режим выбран — записывает его в options.txt перед запуском.
 * Ошибки не прерывают запуск: игра всё равно стартует.
 */
export async function syncMinecraftFullscreen(gameDir: string, fullscreen: boolean | undefined): Promise<void> {
  if (typeof fullscreen !== "boolean") return
  try {
    await fs.mkdir(gameDir, { recursive: true })
    const optionsPath = path.join(gameDir, "options.txt")

    let content = ""
    try {
      content = await fs.readFile(optionsPath, "utf8")
    } catch {
      // options.txt ещё не создан — игра запишет остальные настройки сама.
    }

    const next = withGameOption(content, "fullscreen", String(fullscreen))
    if (next === content) return

    await fs.writeFile(optionsPath, next, "utf8")
    logRuntime(`[Window] Fullscreen ${fullscreen ? "on" : "off"} in ${optionsPath}`)
  } catch (error) {
    logRuntimeDebug(`[Window] Failed to set fullscreen: ${String(error)}`)
  }
}
