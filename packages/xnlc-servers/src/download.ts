// ============================================================
// @xnlc/servers — общие примитивы скачивания и установки ядер
// HTTP, ретраи, потоковый вывод установщика и поиск уже
// установленных файлов. Не знает о конкретных ядрах.
// ============================================================

declare const XNLC_APPLICATION_USER_AGENT: string | undefined
const XNLC_USER_AGENT = typeof XNLC_APPLICATION_USER_AGENT === "string" ? XNLC_APPLICATION_USER_AGENT : "xnlc-servers"

import path from "path"
import fs from "fs"
import https from "https"
import http from "http"
import { spawn } from "child_process"
import { StringDecoder } from "string_decoder"
import { rewriteMinecraftUrl } from "@xnlc/urls/minecraft"
import { assertServerHostingSupported } from "./platform.js"

export interface DownloadProgress {
  phase: "resolving" | "downloading" | "extracting" | "done" | "error"
  percent?: number
  bytesTotal?: number
  bytesDownloaded?: number
  message: string
}

export type OnProgress = (progress: DownloadProgress) => void
/** Строка вывода установщика ядра — уходит в консоль сервера. */
export type OnLog = (line: string) => void

export interface LoaderVersionEntry {
  value: string
  label: string
  stable?: boolean
  recommended?: boolean
}

export interface McVersionEntry {
  version: string
  stable?: boolean
}

/**
 * Запускает процесс и построчно отдаёт его вывод наружу.
 *
 * `execFile` копит stdout и stderr до завершения процесса, поэтому установка Forge
 * или многоминутная компиляция Spigot выглядели как зависание: вывод показывался
 * только в тексте ошибки, а консоль сервера всё это время оставалась пустой.
 * Здесь строки уходят сразу, а хвост сохраняется для сообщения при ненулевом коде.
 */
export function runStreaming(
  file: string,
  args: string[],
  options: { cwd: string; timeout: number },
  onLog?: OnLog,
): Promise<void> {
  // Установщики ядер — это `java -jar`, а на Android java запустить нельзя.
  assertServerHostingSupported()
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd: options.cwd, windowsHide: true })
    const decoder = new StringDecoder("utf8")
    const tail: string[] = []
    let carry = ""
    let settled = false

    const emit = (line: string) => {
      const value = line.trimEnd()
      if (!value) return
      tail.push(value)
      if (tail.length > 30) tail.shift()
      onLog?.(value)
    }

    // Строку может разорвать между чанками, поэтому неполный хвост держим до
    // следующего куска, а не отдаём наружу огрызком.
    const consume = (chunk: Buffer) => {
      carry += decoder.write(chunk)
      const parts = carry.split(/\r?\n/)
      carry = parts.pop() ?? ""
      for (const part of parts) emit(part)
    }

    child.stdout?.on("data", consume)
    child.stderr?.on("data", consume)

    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      child.kill()
      reject(new Error(`Установщик превысил лимит ${Math.round(options.timeout / 1000)} с`))
    }, options.timeout)

    child.on("error", (err) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(err)
    })

    child.on("close", (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      carry += decoder.end()
      if (carry.trim()) emit(carry)
      if (code === 0) resolve()
      else reject(new Error(`Процесс завершился с кодом ${code}${tail.length ? `\n${tail.join("\n")}` : ""}`))
    })
  })
}

// ── HTTP helpers ─────────────────────────────────────

const MAX_RETRIES = 3
const RETRY_DELAY_MS = 1500

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function fetchJsonOnce(url: string): Promise<any> {
  url = rewriteMinecraftUrl(url)
  return new Promise((resolve, reject) => {
    const client = url.startsWith("https") ? https : http
    client.get(url, { headers: { "User-Agent": XNLC_USER_AGENT } }, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return fetchJsonOnce(res.headers.location).then(resolve, reject)
      }
      if (res.statusCode !== 200) {
        reject(new Error(`HTTP ${res.statusCode} for ${url}`))
        return
      }
      let data = ""
      res.on("data", (chunk: Buffer) => { data += chunk.toString() })
      res.on("end", () => {
        try { resolve(JSON.parse(data)) }
        catch { reject(new Error(`Invalid JSON from ${url}`)) }
      })
    }).on("error", reject)
  })
}

export async function fetchJson(url: string): Promise<any> {
  let lastErr: Error | undefined
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await fetchJsonOnce(url)
    } catch (err: any) {
      lastErr = err
      if (attempt < MAX_RETRIES) await sleep(RETRY_DELAY_MS * attempt)
    }
  }
  throw lastErr
}

function downloadFileOnce(url: string, dest: string, onProgress?: OnProgress): Promise<void> {
  url = rewriteMinecraftUrl(url)
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest)
    const client = url.startsWith("https") ? https : http

    const req = client.get(url, { headers: { "User-Agent": XNLC_USER_AGENT } }, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        file.close()
        try { fs.unlinkSync(dest) } catch {}
        return downloadFileOnce(res.headers.location, dest, onProgress).then(resolve, reject)
      }

      if (res.statusCode !== 200) {
        file.close()
        try { fs.unlinkSync(dest) } catch {}
        return reject(new Error(`HTTP ${res.statusCode} downloading ${url}`))
      }

      const total = parseInt(res.headers["content-length"] || "0", 10) || 0
      let downloaded = 0

      res.on("data", (chunk: Buffer) => {
        downloaded += chunk.length
        if (onProgress && total > 0) {
          onProgress({
            phase: "downloading",
            percent: Math.round((downloaded / total) * 100),
            bytesTotal: total,
            bytesDownloaded: downloaded,
            message: `Скачивание... ${formatBytes(downloaded)} / ${formatBytes(total)}`,
          })
        }
      })

      res.on("error", (err) => {
        file.close()
        try { fs.unlinkSync(dest) } catch {}
        reject(err)
      })

      res.pipe(file)
      file.on("finish", () => { file.close(); resolve() })
    })

    req.on("error", (err) => {
      file.close()
      try { fs.unlinkSync(dest) } catch {}
      reject(err)
    })
  })
}

export async function downloadFile(url: string, dest: string, onProgress?: OnProgress): Promise<void> {
  let lastErr: Error | undefined
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await downloadFileOnce(url, dest, onProgress)
    } catch (err: any) {
      lastErr = err
      onProgress?.({
        phase: "downloading",
        message: attempt < MAX_RETRIES
          ? `Скачивание не удалось (${err.message}), повтор ${attempt}/${MAX_RETRIES}...`
          : `Скачивание не удалось: ${err.message}`,
      })
      if (attempt < MAX_RETRIES) await sleep(RETRY_DELAY_MS * attempt)
    }
  }
  throw lastErr
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

// ── Shared helpers ───────────────────────────────────

export function findExistingJar(serverDir: string, modloader: string): string | null {
  if (!fs.existsSync(serverDir)) return null

  const files = fs.readdirSync(serverDir).filter(f => f.endsWith(".jar"))

  // Priority: modloader-specific names first, then server.jar
  const knownJars: string[] = []
  if (modloader === "fabric") {
    knownJars.push("fabric-server-launch.jar", "fabric-server-*.jar")
  } else if (modloader === "quilt") {
    knownJars.push("quilt-server-launch.jar", "quilt-server-*.jar")
  } else if (modloader === "forge") {
    knownJars.push("forge-*-shim.jar", "forge-*-server.jar", "forge-*-universal.jar")
  } else if (modloader === "neoforge") {
    knownJars.push("neoforge-*-server.jar")
  } else if (modloader === "paper") {
    knownJars.push("paper-*.jar")
  } else if (modloader === "folia") {
    knownJars.push("folia-*.jar")
  } else if (modloader === "purpur") {
    knownJars.push("purpur-*.jar")
  } else if (modloader === "spigot") {
    knownJars.push("spigot-*.jar")
  } else if (modloader === "bukkit") {
    knownJars.push("craftbukkit-*.jar")
  } else if (modloader === "sponge" || modloader === "spongevanilla") {
    knownJars.push("spongevanilla-*.jar")
  } else if (modloader === "spongeforge") {
    knownJars.push("spongeforge-*.jar")
  } else if (modloader === "spongeneo") {
    knownJars.push("spongeneo-*.jar")
  } else if (modloader === "velocity") {
    knownJars.push("velocity-*.jar")
  } else if (modloader === "waterfall") {
    knownJars.push("waterfall-*.jar")
  } else if (modloader === "bungeecord") {
    knownJars.push("BungeeCord.jar")
  }
  knownJars.push("server.jar")

  for (const name of knownJars) {
    if (name.includes("*")) {
      const [prefix, suffix] = name.split("*")
      const match = files.find(f => f.startsWith(prefix) && f.endsWith(suffix))
      if (match) return path.join(serverDir, match)
    } else {
      if (files.includes(name)) return path.join(serverDir, name)
    }
  }

  return null
}

export function findArgsFile(serverDir: string, vendorPath: string, preferredVersion?: string): string | null {
  const filePattern = process.platform === "win32" ? "win_args.txt" : "unix_args.txt"
  const vendorDir = path.join(serverDir, "libraries", vendorPath)

  if (!fs.existsSync(vendorDir)) return null

  try {
    const versions = fs.readdirSync(vendorDir).filter(v => {
      const p = path.join(vendorDir, v, "libraries", filePattern)
      return fs.existsSync(p)
    }).sort()

    if (versions.length === 0) {
      // Check direct path without /libraries/ subfolder
      const allVersions = fs.readdirSync(vendorDir).sort()
      for (const ver of allVersions) {
        const directPath = path.join(vendorDir, ver, filePattern)
        if (fs.existsSync(directPath)) {
          return path.join("libraries", vendorPath, ver, filePattern)
        }
      }
      return null
    }

    const target = preferredVersion && versions.includes(preferredVersion)
      ? preferredVersion
      : versions[versions.length - 1]

    return path.join("libraries", vendorPath, target, "libraries", filePattern)
  } catch {
    return null
  }
}
