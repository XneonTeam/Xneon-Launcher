import { existsSync } from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { saveWindowsShortcut } from "./windows-jumplist"
import { detectAppPlatform } from "./android"

/** Иконка сборки, которую нужно повесить на ярлык. */
export type DesktopShortcutIcon = { data: Uint8Array; mime: string }

export type DesktopShortcutOptions = {
  /** Иконка сборки; без неё используется иконка лаунчера. */
  icon?: DesktopShortcutIcon
  /** Каталог для файлов иконок: должен переживать перезапуски лаунчера. */
  iconDirectory?: string
  /** Куда положить ярлык; по умолчанию — рабочий стол (нужно для проверок). */
  directory?: string
  /** Исполняемый файл ярлыка; по умолчанию — launcher.exe (нужно для проверок). */
  target?: string
}

export type DesktopShortcutResult = { path: string }

/** Имя файла ярлыка: без запрещённых символов и висячих точек/пробелов. */
function sanitizeFileName(value: string): string {
  const cleaned = value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/g, "").trim()
  return cleaned || "Minecraft"
}

/**
 * Что запускать ярлыку.
 *
 * На Windows это `launcher.exe` рядом с текущим процессом: SDK-ядро передаёт
 * argv только ему, поэтому ярлык на `bun`/`java` не сработал бы. В dev-сборке
 * `launcher.exe` тоже есть, поэтому фича работает и там.
 */
function launcherTarget(): string {
  if (process.platform === "win32") {
    const launcher = path.join(path.dirname(process.execPath), "launcher.exe")
    if (!existsSync(launcher)) throw new Error("Shortcuts are only available in an installed build")
    return launcher
  }
  return process.execPath
}

/** Аргументы запуска конкретной сборки (контракт `--launch` в electrobun/main/cli.ts). */
function launchArguments(buildName: string): string {
  return `--launch "${buildName.replace(/"/g, '\\"')}"`
}

/** Рабочий стол Windows с учётом перенаправления в OneDrive. */
function windowsDesktopDirectory(): string {
  const oneDrive = process.env.OneDrive?.trim()
  const candidates = [
    path.join(os.homedir(), "Desktop"),
    ...(oneDrive ? [path.join(oneDrive, "Desktop")] : []),
    process.env.USERPROFILE ? path.join(process.env.USERPROFILE, "Desktop") : "",
  ].filter(Boolean)
  return candidates.find(candidate => existsSync(candidate)) ?? path.join(os.homedir(), "Desktop")
}

/** Рабочий стол Linux: XDG_DESKTOP_DIR, user-dirs.dirs, иначе ~/Desktop. */
async function linuxDesktopDirectory(): Promise<string> {
  const configured = process.env.XDG_DESKTOP_DIR?.trim()
  if (configured) return configured
  try {
    const config = await fs.readFile(path.join(os.homedir(), ".config", "user-dirs.dirs"), "utf8")
    const match = config.match(/^\s*XDG_DESKTOP_DIR="([^"]+)"/m)
    if (match) return match[1].replace(/^\$HOME/, os.homedir())
  } catch {
    // Конфиг не обязателен: ниже обычный ~/Desktop.
  }
  const desktop = path.join(os.homedir(), "Desktop")
  return existsSync(desktop) ? desktop : os.homedir()
}

/** Экранирование аргумента для поля Exec в .desktop (правила Desktop Entry). */
function quoteDesktopExec(value: string): string {
  // Кавычки и $ экранируются обратным слэшем; кавычки вокруг — часть синтаксиса.
  return '"' + value.replace(/(["`$\\])/g, "\\$1") + '"'
}

/** Экранирование аргумента для sh в macOS .command. */
function quoteShell(value: string): string {
  return "'" + value.replace(/'/g, "'\\''") + "'"
}

function launcherIconPath(): string | undefined {
  const icon = path.join(path.dirname(process.execPath), "..", "Resources", "app.ico")
  return existsSync(icon) ? icon : undefined
}

/**
 * PNG-иконка в ICO. Windows Vista+ понимает PNG-сжатые записи ICO, поэтому
 * достаточно заголовка + каталога + исходного PNG: перекодировать не нужно.
 */
function pngToIco(png: Buffer): Buffer | null {
  if (png.length < 24) return null
  if (!(png[0] === 0x89 && png[1] === 0x50 && png[2] === 0x4e && png[3] === 0x47)) return null
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(1, 4)
  const entry = Buffer.alloc(16)
  entry.writeUInt8(width >= 256 ? 0 : width, 0)
  entry.writeUInt8(height >= 256 ? 0 : height, 1)
  entry.writeUInt8(0, 2)
  entry.writeUInt8(0, 3)
  entry.writeUInt16LE(1, 4)
  entry.writeUInt16LE(32, 6)
  entry.writeUInt32LE(png.length, 8)
  entry.writeUInt32LE(22, 12)
  return Buffer.concat([header, entry, png])
}

function iconExtension(icon: DesktopShortcutIcon): string | null {
  const mime = icon.mime.toLowerCase()
  if (mime === "image/png") return "png"
  if (mime === "image/jpeg" || mime === "image/jpg") return "jpg"
  if (mime === "image/webp") return "webp"
  if (mime === "image/gif") return "gif"
  return null
}

async function writeIconFile(directory: string, baseName: string, icon: DesktopShortcutIcon): Promise<string | null> {
  const extension = iconExtension(icon)
  if (!extension) return null
  await fs.mkdir(directory, { recursive: true })
  const file = path.join(directory, `${baseName}.${extension}`)
  await fs.writeFile(file, icon.data)
  return file
}

/**
 * Создаёт ярлык запуска сборки на рабочем столе.
 *
 * Windows — `.lnk` через COM Shell Link, macOS — `.command`, Linux — `.desktop`.
 * Имя ярлыка берётся из имени сборки; повторное создание перезаписывает файл.
 * Иконка сборки (если передана) подставляется вместо иконки лаунчера.
 */
export async function createDesktopShortcut(
  buildName: string,
  options: DesktopShortcutOptions = {},
): Promise<DesktopShortcutResult> {
  const name = buildName.trim()
  if (!name) throw new Error("Build name is required")

  const baseName = sanitizeFileName(name)
  const description = `Xneon Launcher — ${name}`

  if (detectAppPlatform() === "android") {
    // На Android ярлык — это pinned shortcut лаунчера телефона (ShortcutManager),
    // а не файл на рабочем столе. Главный процесс создаёт его нативной командой.
    const { createAndroidShortcut } = await import("../main/android-game")
    await createAndroidShortcut(name, options.icon
      ? { base64: Buffer.from(options.icon.data).toString("base64") }
      : undefined)
    return { path: `android-shortcut:${baseName}` }
  }

  const target = options.target ?? launcherTarget()
  const args = launchArguments(name)

  if (process.platform === "win32") {
    const file = path.join(options.directory ?? windowsDesktopDirectory(), `${baseName}.lnk`)
    let icon = launcherIconPath()
    if (options.icon && options.iconDirectory && options.icon.mime.toLowerCase() === "image/png") {
      const ico = pngToIco(Buffer.from(options.icon.data))
      if (ico) {
        await fs.mkdir(options.iconDirectory, { recursive: true })
        const iconFile = path.join(options.iconDirectory, `${baseName}.ico`)
        await fs.writeFile(iconFile, ico)
        icon = iconFile
      }
    }
    saveWindowsShortcut({
      path: file,
      target,
      args,
      description,
      workingDirectory: path.dirname(target),
      icon,
    })
    return { path: file }
  }

  if (process.platform === "darwin") {
    const file = path.join(options.directory ?? path.join(os.homedir(), "Desktop"), `${baseName}.command`)
    await fs.writeFile(file, `#!/bin/sh\nexec ${quoteShell(target)} --launch ${quoteShell(name)}\n`, "utf8")
    await fs.chmod(file, 0o755)
    return { path: file }
  }

  const file = path.join(options.directory ?? await linuxDesktopDirectory(), `${baseName}.desktop`)
  const customIcon = options.icon && options.iconDirectory
    ? await writeIconFile(options.iconDirectory, baseName, options.icon)
    : null
  const content = [
    "[Desktop Entry]",
    "Type=Application",
    `Name=Xneon Launcher — ${name}`,
    `Comment=${description}`,
    `Exec=${quoteDesktopExec(target)} --launch ${quoteDesktopExec(name)}`,
    `Icon=${customIcon ?? "applications-games"}`,
    "Terminal=false",
    "Categories=Game;",
    "",
  ].join("\n")
  await fs.writeFile(file, content, "utf8")
  await fs.chmod(file, 0o755)
  return { path: file }
}