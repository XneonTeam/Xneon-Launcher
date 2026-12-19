import { createHash, randomUUID } from "node:crypto"
import { mkdir, readFile, writeFile, unlink } from "node:fs/promises"
import { chmodSync, constants } from "node:fs"
import { createConnection, createServer, type Socket } from "node:net"
import path from "node:path"
import { launcherOperations } from "../platform/operation-gate"
import { hasLauncherProfileLock } from "../platform/instance-lock"
import { unixPrivateDirectory } from "../platform/unix-file-lock"
import { removeStaleUnixSocket } from "../platform/unix-socket"
import { registerShutdownTask, SHUTDOWN_PRIORITY } from "../platform/shutdown"
import { isLauncherSection, requestOpenTab, requestPlayLast, type LauncherSection } from "./launcher-intent"
import { detectAppPlatform } from "../platform/android"

const maxFrame = 4096
const responseTimeout = 15 * 60 * 1000
const validName = (name: unknown): name is string =>
  typeof name === "string" && Boolean(name.trim()) && name.length <= 150 && !/[\u0000-\u001f]/.test(name)

export function parseCliLaunch(args: string[]): string | null {
  const index = args.indexOf("--launch")
  if (index < 0) return null
  const name = args[index + 1]
  if (!validName(name) || name.startsWith("--")) throw new Error("Usage: --launch <buildName>")
  return name
}

/**
 * Одноразовое действие из ярлыка/задачи Windows: открыть раздел, запустить
 * прошлую игру или выйти. Запуск конкретной сборки (`--launch`) идёт прежним
 * путём с подтверждением от renderer, поэтому в намерения не входит.
 */
export type CliIntent =
  | { kind: "play-last" }
  | { kind: "open-tab"; section: LauncherSection }

function isCliIntent(value: unknown): value is CliIntent {
  if (!value || typeof value !== "object") return false
  const intent = value as { kind?: unknown; section?: unknown }
  if (intent.kind === "play-last") return true
  return intent.kind === "open-tab" && isLauncherSection(intent.section)
}

export function parseCliRequest(args: string[]): { build: string | null; intent: CliIntent | null } {
  // Явный `--launch` сильнее навигации: это прежний контракт автозапуска сборки.
  const build = parseCliLaunch(args)
  if (build !== null) return { build, intent: null }
  const openIndex = args.indexOf("--open-tab")
  if (openIndex >= 0) {
    const section = args[openIndex + 1]
    if (!isLauncherSection(section)) throw new Error("Usage: --open-tab <section>")
    return { build: null, intent: { kind: "open-tab", section } }
  }
  if (args.includes("--play-last")) return { build: null, intent: { kind: "play-last" } }
  return { build: null, intent: null }
}

function applyCliIntent(intent: CliIntent): void {
  if (intent.kind === "play-last") requestPlayLast()
  else requestOpenTab(intent.section)
}

type Completion = (error?: string) => void
type Command = { id: string; build: string | null; done: Completion; owner?: number }
export class CliQueue {
  private readonly commands: Command[] = []
  private focus?: () => void
  private changed?: () => void
  private closed = false

  enqueue(build: string | null, done: Completion): () => void {
    if (this.closed || this.commands.length >= 32) {
      done("Launcher is closing or its command queue is full.")
      return () => {}
    }
    const command = { id: randomUUID(), build, done }
    this.commands.push(command)
    this.notify()
    return () => {
      const index = this.commands.indexOf(command)
      if (index >= 0 && this.commands[index].owner === undefined) {
        this.commands.splice(index, 1)
        this.notify()
      }
    }
  }

  attach(focus: () => void, changed: () => void) {
    this.focus = focus
    this.changed = changed
    this.notify()
  }

  detach(owner: number) {
    this.focus = undefined
    this.changed = undefined
    const active = this.commands[0]
    if (active?.owner === owner) this.finish(active.id, owner, "The launcher window closed during command execution.")
  }

  private notify() {
    if (!this.focus) return
    // Запрос фокуса не ждёт завершения запуска игры.
    for (const command of [...this.commands]) {
      if (command.build !== null) continue
      this.commands.splice(this.commands.indexOf(command), 1)
      this.focus()
      command.done()
    }
    if (this.peek()) {
      this.focus()
      this.changed?.()
    }
  }

  peek() {
    const command = this.commands[0]
    return command && command.build !== null && command.owner === undefined
      ? { id: command.id, build: command.build }
      : null
  }

  claim(id: string, owner: number) {
    const command = this.peek()
    if (command?.id !== id) return null
    this.commands[0].owner = owner
    return command
  }

  finish(id: string, owner: number, error?: string) {
    const command = this.commands[0]
    if (!command || command.id !== id || command.owner !== owner) return
    this.commands.shift()
    command.done(error)
    this.notify()
  }

  close(error: string) {
    this.closed = true
    for (const command of this.commands.splice(0)) command.done(error)
  }
}

export const cli = new CliQueue()

export function launcherCliEndpoint(profile: string) {
  const windows = process.platform === "win32"
  const absolute = path.resolve(profile)
  const hash = createHash("sha256").update(windows ? absolute.toLowerCase() : absolute).digest("hex").slice(0, 32)
  const pipe = windows ? "\\\\.\\pipe\\XneonLauncher-" + hash : path.join(unixPrivateDirectory(), hash + ".sock")
  return { pipe, tokenPath: profile + ".cli" }
}

function readFrame(socket: Socket, onFrame: (data: unknown) => void) {
  let frame = ""
  socket.setEncoding("utf8")
  const receive = (chunk: string) => {
    frame += chunk
    if (Buffer.byteLength(frame) > maxFrame) return socket.destroy(new Error("CLI frame too large"))
    const end = frame.indexOf("\n")
    if (end < 0) return
    socket.off("data", receive)
    let message
    try { message = JSON.parse(frame.slice(0, end)) }
    catch { return socket.destroy(new Error("Invalid CLI response")) }
    onFrame(message)
  }
  socket.on("data", receive)
}

export async function startCliListener(profile: string) {
  if (detectAppPlatform() === "android") {
    throw new Error("The launcher CLI is unavailable on Android: there is a single launcher process")
  }
  const { pipe, tokenPath } = launcherCliEndpoint(profile)
  const unix = process.platform !== "win32"
  if (unix) removeStaleUnixSocket(pipe, hasLauncherProfileLock(profile))
  const token = randomUUID()
  await mkdir(path.dirname(tokenPath), { recursive: true })
  await writeFile(tokenPath, token, { mode: 0o600, flag: constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0) })
  if (unix) chmodSync(tokenPath, 0o600)
  const sockets = new Set<Socket>()
  const server = createServer(socket => {
    sockets.add(socket)
    socket.once("close", () => sockets.delete(socket))
    socket.on("error", () => socket.destroy())
    socket.setTimeout(5000, () => socket.destroy())
    readFrame(socket, data => {
      const request = data as { token?: string; build?: string | null; intent?: unknown } | null
      const intent = request?.intent ?? null
      const build = request?.build ?? null
      if (request?.token !== token || (build !== null && !validName(build)) ||
          (intent !== null && !isCliIntent(intent)) || launcherOperations.blocked) {
        socket.end(JSON.stringify({ error: launcherOperations.blocked ? "Launcher is preparing to restart." : "Invalid launcher command" }) + "\n")
        return
      }
      socket.setTimeout(responseTimeout)
      if (intent) {
        if (!socket.destroyed) socket.end(JSON.stringify({ error: null }) + "\n")
        applyCliIntent(intent)
        return
      }
      const cancel = cli.enqueue(build, error => {
        if (!socket.destroyed) socket.end(JSON.stringify({ error: error?.slice(0, 500) ?? null }) + "\n")
      })
      socket.once("close", cancel)
    })
  })
  server.maxConnections = 64
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(pipe, () => {
      try { if (unix) chmodSync(pipe, 0o600) }
      catch (error) { server.close(); reject(error); return }
      server.off("error", reject)
      server.on("error", error => cli.close(error.message))
      resolve()
    })
  })
  server.unref()
  registerShutdownTask("launcher-cli", async reason => {
    // SDK update ещё может быть отменён: listener остаётся под gate до нативного
    // handoff и закрывается вместе с процессом. При обычном quit закрываем явно.
    if (reason === "update") return
    cli.close("Primary launcher is closing.")
    const timer = setTimeout(() => { for (const socket of sockets) socket.destroy() }, 500)
    try {
      if (server.listening) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
      const current = await readFile(tokenPath, "utf8").catch(error => { if (error.code === "ENOENT") return ""; throw error })
      if (current === token) await unlink(tokenPath)
    } finally { clearTimeout(timer) }
  }, { priority: SHUTDOWN_PRIORITY.network, timeoutMs: 1500 })
  return server
}

export async function forwardCli(profile: string, build: string | null, intent: CliIntent | null = null) {
  if (detectAppPlatform() === "android") return
  const { pipe, tokenPath } = launcherCliEndpoint(profile)
  const deadline = Date.now() + 5000
  let delivered = false
  do {
    try {
      const token = await readFile(tokenPath, "utf8")
      await new Promise<void>((resolve, reject) => {
        const socket = createConnection(pipe)
        socket.setTimeout(5000, () => socket.destroy(new Error("Launcher did not acknowledge the command.")))
        socket.once("error", reject)
        socket.once("close", () => reject(new Error("Primary launcher closed before acknowledging the command.")))
        socket.once("connect", () => {
          delivered = true
          socket.setTimeout(responseTimeout)
          socket.write(JSON.stringify({ token, build, intent }) + "\n")
        })
        readFrame(socket, data => {
          const result = data as { error?: string | null } | null
          socket.destroy()
          if (result?.error === null) resolve()
          else reject(new Error(result?.error || "Invalid launcher acknowledgement."))
        })
      })
      return
    } catch (error) {
      if (delivered || Date.now() >= deadline) throw error
      await new Promise(resolve => setTimeout(resolve, 100))
    }
  } while (true)
}
