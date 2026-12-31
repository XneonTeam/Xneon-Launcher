import fs from "node:fs/promises"
import path from "node:path"
import { readArchiveEntriesText } from "@xnlc/archives"

const literal = /^[a-z0-9_:.+-]{1,80}$/i

export function pluginPaths(text: string): string[] {
  const commands = (Bun.YAML.parse(text) as { commands?: unknown } | null)?.commands
  if (!commands || typeof commands !== "object" || Array.isArray(commands)) return []
  const result = new Set<string>()
  for (const [name, raw] of Object.entries(commands)) {
    const meta = raw as { aliases?: unknown; usage?: unknown } | null
    const aliases = Array.isArray(meta?.aliases) ? meta.aliases.slice(0, 32) : [meta?.aliases]
    for (const root of [name, ...aliases]) {
      if (typeof root !== "string" || !literal.test(root)) continue
      result.add(root)
      if (typeof meta?.usage !== "string") continue
      for (const line of meta.usage.slice(0, 2048).split(/\r?\n/)) {
        const [head, ...tokens] = line.trim().replace(/^\//, "").split(/\s+/)
        if (![name, root, "<command>"].includes(head)) continue
        let prefix = root
        for (const token of tokens.slice(0, 8)) {
          const options = token.replace(/^[<[]|[>\]]$/g, "").split("|")
          if (options.length === 1 && !literal.test(token)) break
          for (const option of options.slice(0, 32)) {
            if (literal.test(option)) result.add(prefix + " " + option)
          }
          if (options.length !== 1) break
          prefix += " " + token
        }
      }
    }
    if (result.size >= 4096) break
  }
  return [...result].slice(0, 4096)
}

export async function serverCommandPaths(directory: string) {
  const folder = path.join(directory, "plugins")
  if (!(await fs.lstat(folder).catch(() => null))?.isDirectory()) return []
  const entries = await fs.readdir(folder, { withFileTypes: true })
  const paths = new Set<string>()
  for (const entry of entries) {
    if (!entry.isFile() || !/\.jar$/i.test(entry.name)) continue
    try {
      const descriptors = await readArchiveEntriesText(path.join(folder, entry.name),
        ["plugin.yml", "paper-plugin.yml"], { maxEntrySize: 512 * 1024, maxTotalSize: 1024 * 1024 })
      for (const text of descriptors.values()) {
        for (const command of pluginPaths(text)) paths.add(command)
      }
    } catch { /* Пропускаем повреждённые или недоступные плагины. */ }
    if (paths.size >= 8192) break
  }
  return [...paths].slice(0, 8192)
}

// Bukkit выводит справку в stdout, иногда сразу несколько строк в одном событии.
export function helpRoots(line: string): string[] {
  const roots: string[] = []
  for (const raw of line.split(/\r?\n/)) {
    const text = raw.replace(/\x1b\[[0-9;]*m|§[0-9a-fklmnorx]/gi, "")
      .replace(/^(?:\[[^\]\n]*\]\s*)+:?\s*/, "").trim()
    const match = /^\/(\/?[\w.+-]+(?::\/?[\w.+-]+)?)(?=:|\s|$)/.exec(text)
    if (match && match[1].length <= 100) roots.push(match[1])
  }
  return roots
}

const requests = new Map<string, Promise<string[]>>()
const listeners = new Map<string, (line: string) => void>()

export function collectHelpLine(id: string, line: string) {
  listeners.get(id)?.(line)
}

export function forgetHelp(id: string) {
  listeners.delete(id)
  requests.delete(id)
}

export function livePluginCommands(id: string, send: (command: string) => Promise<void>) {
  const cached = requests.get(id)
  if (cached) return cached
  const request = new Promise<string[]>(resolve => {
    const roots = new Set<string>()
    let idle: ReturnType<typeof setTimeout> | undefined
    const finish = () => {
      clearTimeout(limit)
      clearTimeout(idle)
      if (listeners.get(id) === receive) {
        listeners.delete(id)
        if (!roots.size) requests.delete(id)
      }
      resolve([...roots])
    }
    const receive = (line: string) => {
      const names = helpRoots(line)
      if (!names.length) return
      for (const name of names) roots.add(name)
      if (roots.size >= 8192) return finish()
      clearTimeout(idle)
      idle = setTimeout(finish, 300)
    }
    const limit = setTimeout(finish, 3000)
    listeners.set(id, receive)
    void send("bukkit:help").catch(finish)
  })
  requests.set(id, request)
  return request
}
