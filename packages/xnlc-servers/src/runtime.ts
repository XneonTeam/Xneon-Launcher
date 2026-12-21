import { spawn } from "child_process"
import { StringDecoder } from "string_decoder"

export type ServerProcessSpec = {
  id?: string
  javaPath: string
  args: string[]
  cwd: string
  heapMb: number
  title: string
  port?: number
  maxPlayers?: number
}

export interface ServerProcessHandle {
  readonly pid?: number
  write(data: string): void | Promise<void>
  kill(signal?: string): void | Promise<void>
  onStdout(listener: (data: string) => void): () => void
  onStderr(listener: (data: string) => void): () => void
  onError(listener: (error: Error) => void): () => void
  onExit(listener: (code: number | null, signal: string | null) => void): () => void
}

export type JavaRunSpec = {
  javaPath: string
  args: string[]
  cwd: string
  timeout: number
  onLog?: (line: string) => void
  heapMb?: number
  title?: string
}

export interface ServerRuntimeHost {
  spawnServer(spec: ServerProcessSpec): Promise<ServerProcessHandle>
  runJava(spec: JavaRunSpec): Promise<void>
}

type ServerEvent =
  | { type: "stdout"; data: string }
  | { type: "stderr"; data: string }
  | { type: "error"; error: Error }
  | { type: "exit"; code: number | null; signal: string | null }

/**
 * События процесса до появления подписчиков. spawnServer() резолвится по
 * событию spawn, поэтому первые строки вывода, ошибка или мгновенный выход
 * могут прийти раньше, чем ServerManager повесит слушатели.
 */
export class BufferedServerHandle implements ServerProcessHandle {
  readonly pid?: number
  private readonly backend: {
    write(data: string): void | Promise<void>
    kill(signal?: string): void | Promise<void>
  }
  private readonly listeners = {
    stdout: new Set<(data: string) => void>(),
    stderr: new Set<(data: string) => void>(),
    error: new Set<(error: Error) => void>(),
    exit: new Set<(code: number | null, signal: string | null) => void>(),
  }
  private queue: ServerEvent[] = []

  constructor(backend: {
    write(data: string): void | Promise<void>
    kill(signal?: string): void | Promise<void>
  }, pid?: number) {
    this.backend = backend
    this.pid = pid
  }

  write(data: string): void | Promise<void> {
    return this.backend.write(data)
  }

  kill(signal?: string): void | Promise<void> {
    return this.backend.kill(signal)
  }

  onStdout(listener: (data: string) => void): () => void {
    return this.subscribe(this.listeners.stdout, listener)
  }

  onStderr(listener: (data: string) => void): () => void {
    return this.subscribe(this.listeners.stderr, listener)
  }

  onError(listener: (error: Error) => void): () => void {
    return this.subscribe(this.listeners.error, listener)
  }

  onExit(listener: (code: number | null, signal: string | null) => void): () => void {
    return this.subscribe(this.listeners.exit, listener)
  }

  pushStdout(data: string): void {
    if (!data) return
    this.push({ type: "stdout", data })
  }

  pushStderr(data: string): void {
    if (!data) return
    this.push({ type: "stderr", data })
  }

  pushError(error: Error): void {
    this.push({ type: "error", error })
  }

  pushExit(code: number | null, signal: string | null): void {
    this.push({ type: "exit", code, signal })
  }

  private push(event: ServerEvent): void {
    this.queue.push(event)
    this.flush()
  }

  private subscribe<L extends (...args: any[]) => void>(set: Set<L>, listener: L): () => void {
    set.add(listener)
    this.flush()
    return () => { set.delete(listener) }
  }

  private flush(): void {
    if (!this.queue.length) return
    const pending: ServerEvent[] = []
    for (const event of this.queue) {
      switch (event.type) {
        case "stdout": {
          const targets = [...this.listeners.stdout]
          if (!targets.length) { pending.push(event); break }
          for (const listener of targets) {
            try { listener(event.data) } catch { /* подписчик не должен ронять поток событий */ }
          }
          break
        }
        case "stderr": {
          const targets = [...this.listeners.stderr]
          if (!targets.length) { pending.push(event); break }
          for (const listener of targets) {
            try { listener(event.data) } catch { /* см. выше */ }
          }
          break
        }
        case "error": {
          const targets = [...this.listeners.error]
          if (!targets.length) { pending.push(event); break }
          for (const listener of targets) {
            try { listener(event.error) } catch { /* см. выше */ }
          }
          break
        }
        case "exit": {
          const targets = [...this.listeners.exit]
          if (!targets.length) { pending.push(event); break }
          for (const listener of targets) {
            try { listener(event.code, event.signal) } catch { /* см. выше */ }
          }
          break
        }
      }
    }
    this.queue = pending
  }
}

function spawnDesktopServer(spec: ServerProcessSpec): Promise<ServerProcessHandle> {
  return new Promise((resolve, reject) => {
    const child = spawn(spec.javaPath, spec.args, {
      cwd: spec.cwd,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      detached: false,
    })
    let settled = false
    const stdoutDecoder = new StringDecoder("utf8")
    const stderrDecoder = new StringDecoder("utf8")

    child.once("spawn", () => {
      if (settled) return
      settled = true
      const handle = new BufferedServerHandle({
        write(data) {
          return new Promise<void>((done, fail) => {
            const stdin = child.stdin
            if (!stdin || stdin.destroyed) { fail(new Error("Server stdin is closed")); return }
            stdin.write(data, error => error ? fail(error) : done())
          })
        },
        kill(signal) {
          if (child.exitCode !== null || child.signalCode !== null) return
          child.kill(signal as NodeJS.Signals | undefined)
        },
      }, child.pid)
      child.stdout?.on("data", (chunk: Buffer) => handle.pushStdout(stdoutDecoder.write(chunk)))
      child.stderr?.on("data", (chunk: Buffer) => handle.pushStderr(stderrDecoder.write(chunk)))
      child.on("error", error => handle.pushError(error))
      child.on("close", (code, signal) => {
        const out = stdoutDecoder.end()
        if (out) handle.pushStdout(out)
        const err = stderrDecoder.end()
        if (err) handle.pushStderr(err)
        handle.pushExit(code, signal)
      })
      resolve(handle)
    })

    child.once("error", error => {
      if (settled) return
      settled = true
      reject(error)
    })
  })
}

function runDesktopJava(spec: JavaRunSpec): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(spec.javaPath, spec.args, { cwd: spec.cwd, windowsHide: true })
    const decoder = new StringDecoder("utf8")
    const tail: string[] = []
    let carry = ""
    let settled = false

    const emit = (line: string) => {
      const value = line.trimEnd()
      if (!value) return
      tail.push(value)
      if (tail.length > 30) tail.shift()
      spec.onLog?.(value)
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
      reject(new Error(`Установщик превысил лимит ${Math.round(spec.timeout / 1000)} с`))
    }, spec.timeout)

    child.on("error", (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(error)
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

const defaultHost: ServerRuntimeHost = {
  spawnServer: spawnDesktopServer,
  runJava: runDesktopJava,
}

let currentHost: ServerRuntimeHost = defaultHost

/** Подменяет исполнение java-процессов (Android использует свой процесс :server). */
export function configureServerHost(host: ServerRuntimeHost | null): void {
  currentHost = host ?? defaultHost
}

export function getServerHost(): ServerRuntimeHost {
  return currentHost
}
