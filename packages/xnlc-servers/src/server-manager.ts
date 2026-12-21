import path from "path"
import fs from "fs"
import os from "os"
import type { McServerInfo, McServerState, McServerMetrics } from "@xnlc/types" with { "resolution-mode": "import" }
import { EULA_PROMPT_PATTERN, isStartupDoneLine, isStoppingLine } from "./startup-detection.js"
import { getServerHost, type ServerProcessHandle } from "./runtime.js"

export type ProcessMetricsSample = { cpuMilliseconds: number; workingSetBytes: number }
export type ProcessMetricsReader = (pid: number) => ProcessMetricsSample | null | Promise<ProcessMetricsSample | null>

/** Фаза процесса сервера. `running` ставится только по маркеру готовности. */
type ServerPhase = "starting" | "running" | "stopping"

type RunningServer = {
  handle: ServerProcessHandle
  startTime: number
  logBuffer: string[]
  resolvedJarPath?: string
  phase: ServerPhase
  /** Момент, когда сервер подтвердил готовность (для логов/диагностики). */
  readyAt?: number
  /** Пишет строку в буфер и в консоль лаунчера. */
  pushLine: (line: string) => void
  /** Процесс убит лаунчером, а не завершился сам. */
  killedByLauncher?: boolean
  /** Промис текущей остановки: повторные stop() ждут его. */
  stopPromise?: Promise<void>
  /** Терминальные события уже обработаны (идемпотентность exit/error). */
  exited: boolean
  exitPromise: Promise<void>
  resolveExit: () => void
  stdoutCarry: string
  stderrCarry: string
}

const MAX_LOG_BUFFER = 2000
const GRACEFUL_TIMEOUT_MS = 30_000
// Сколько ждём фактической смерти процесса после SIGKILL. Перезапуск не должен
// висеть вечно, но и стартовать второй процесс поверх живого нельзя.
const KILL_TIMEOUT_MS = 5_000
/**
 * Страховка от «вечного starting»: если маркер готовности так и не появился
 * (нестандартная сборка, кастомный jar), через это время считаем сервер
 * запущенным и пишем предупреждение в консоль. Без такой страховки сервер
 * оставался бы в starting навсегда — нам важнее не подвешивать UI.
 */
const STARTUP_FALLBACK_MS = 180_000

export class ServerManager {
  private processMetricsReader?: ProcessMetricsReader
  setProcessMetricsReader(reader: ProcessMetricsReader): void { this.processMetricsReader = reader }
  private running = new Map<string, RunningServer>()
  /**
   * Консоль до старта процесса: установка ядра и компиляция BuildTools.
   * Логи запущенного сервера лежат в `RunningServer.logBuffer`, но до старта его
   * ещё нет — без отдельного буфера консоль пустовала всё время установки.
   */
  private installLogs = new Map<string, string[]>()

  /**
   * Текущее состояние сервера. `running` отдаётся только после того, как сервер
   * подтвердил готовность строкой вида `Done (5.123s)! For help, type "help"`
   * (startup-маркер, как это делают панели игровых серверов) — до этого он
   * `starting`, даже если процесс уже запущен.
   */
  getState(id: string): McServerState {
    const r = this.running.get(id)
    if (!r || r.exited) return { status: "stopped" }
    if (r.phase === "starting") return { status: "starting", startTime: r.startTime }
    if (r.phase === "stopping") return { status: "stopping" }
    return { status: "running", startTime: r.startTime, pid: r.handle.pid ?? 0 }
  }

  private metricsCache = new Map<string, McServerMetrics>()
  private metricsPending = new Map<string, Promise<McServerMetrics>>()
  /** Предыдущий замер CPU-времени процесса — база для расчёта загрузки по дельте. */
  private cpuSamples = new Map<string, { ticks: number; at: number }>()
  private samplerTimer: ReturnType<typeof setInterval> | null = null

  /**
   * Возвращает метрики немедленно, без обращения к ОС.
   *
   * Значения приходят из фонового сэмплера: renderer не ждёт обращения к ОС.
   * Платформенный порт читает метрики средствами ОС; менеджер считает только дельты.
   */
  getMetricsSync(id: string): McServerMetrics {
    const r = this.running.get(id)
    if (!r || r.exited) return { cpuPercent: 0, memoryMb: 0, uptimeSeconds: 0 }
    const cached = this.metricsCache.get(id)
    return {
      cpuPercent: cached?.cpuPercent ?? 0,
      memoryMb: cached?.memoryMb ?? 0,
      uptimeSeconds: Math.floor((Date.now() - r.startTime) / 1000),
    }
  }

  /**
   * Фоновый цикл сбора метрик для всех запущенных серверов.
   *
   * Один таймер на менеджер: каждый тик последовательно обновляет кэш для каждого
   * живого сервера. Останавливается, когда запущенных серверов нет.
   */
  startMetricsSampler(intervalMs = 1000): void {
    if (this.samplerTimer !== null) return
    const tick = async () => {
      if (this.running.size === 0) {
        this.stopMetricsSampler()
        return
      }
      for (const [id, r] of this.running) {
        if (r.exited) continue
        // Последовательно обновляем снимки живых серверов.
        try { await this.getMetrics(id) } catch { /* процесс мог завершиться */ }
      }
    }
    this.samplerTimer = setInterval(() => { void tick() }, intervalMs)
    this.samplerTimer.unref?.()
  }

  stopMetricsSampler(): void {
    if (this.samplerTimer !== null) {
      clearInterval(this.samplerTimer)
      this.samplerTimer = null
    }
  }

  async getMetrics(id: string): Promise<McServerMetrics> {
    const r = this.running.get(id)
    if (!r || r.exited) {
      this.metricsCache.delete(id)
      this.metricsPending.delete(id)
      this.cpuSamples.delete(id)
      return { cpuPercent: 0, memoryMb: 0, uptimeSeconds: 0 }
    }

    const pending = this.metricsPending.get(id)
    if (pending) return pending

    const job = this.collectMetrics(id, r)
    this.metricsPending.set(id, job)
    try {
      const result = await job
      this.metricsCache.set(id, result)
      return result
    } finally {
      this.metricsPending.delete(id)
    }
  }

  private async collectMetrics(id: string, r: RunningServer): Promise<McServerMetrics> {
    const pid = r.handle.pid ?? 0

    let cpuPercent = this.metricsCache.get(id)?.cpuPercent ?? 0
    let memoryMb = this.metricsCache.get(id)?.memoryMb ?? 0
    let cpuTicks: number | null = null

    try {
      const sample = await this.processMetricsReader?.(pid)
      if (!sample || !Number.isFinite(sample.cpuMilliseconds) || sample.cpuMilliseconds < 0 ||
          !Number.isFinite(sample.workingSetBytes) || sample.workingSetBytes < 0) {
        this.cpuSamples.delete(id)
        return { cpuPercent: 0, memoryMb: 0, uptimeSeconds: Math.floor((Date.now() - r.startTime) / 1000) }
      }
      memoryMb = Math.round(sample.workingSetBytes / 1024 / 1024)
      cpuTicks = sample.cpuMilliseconds
    } catch {
      this.cpuSamples.delete(id)
      return { cpuPercent: 0, memoryMb: 0, uptimeSeconds: Math.floor((Date.now() - r.startTime) / 1000) }
    }

    // CPU считаем по дельте между двумя замерами, а не от старта процесса:
    // деление накопленного CPU-времени на аптайм давало ложные 100% на старте
    // (аптайм крошечный, знаменатель почти ноль) и не отражало текущую нагрузку.
    if (cpuTicks !== null) {
      const now = Date.now()
      const prev = this.cpuSamples.get(id)
      this.cpuSamples.set(id, { ticks: cpuTicks, at: now })
      if (prev && now > prev.at) {
        const deltaCpuMs = cpuTicks - prev.ticks
        const deltaWallMs = now - prev.at
        const cores = Math.max(1, os.cpus().length)
        if (deltaCpuMs >= 0 && deltaWallMs > 0) {
          // Нормализуем на число логических процессоров: 100% — загрузка всей машины.
          const raw = (deltaCpuMs / deltaWallMs) * 100 / cores
          cpuPercent = Math.max(0, Math.min(100, Math.round(raw)))
        }
      } else {
        // Первый замер — данных для дельты ещё нет, honest-значение неизвестно.
        cpuPercent = 0
      }
    }

    return {
      cpuPercent,
      memoryMb,
      uptimeSeconds: Math.floor((Date.now() - r.startTime) / 1000),
    }
  }

  getLogBuffer(id: string): string[] {
    const install = this.installLogs.get(id) ?? []
    const live = this.running.get(id)?.logBuffer ?? []
    return install.length > 0 ? [...install, ...live] : live
  }

  /**
   * Дописать строку в консоль сервера вне его жизненного цикла. Нужно установке
   * ядра: Spigot и CraftBukkit компилируются BuildTools минутами, Forge и NeoForge
   * гоняют свой инсталлер — и без этого консоль всё это время пуста, хотя там
   * самый полезный вывод. У запущенного сервера строка идёт в его буфер.
   */
  appendConsoleLine(id: string, line: string): void {
    const target = this.running.get(id)?.logBuffer ?? this.installLogs.get(id) ?? []
    target.push(line)
    if (target.length > MAX_LOG_BUFFER) target.shift()
    if (!this.running.has(id)) this.installLogs.set(id, target)
  }

  /**
   * Забыть вывод установки ядра. Вызывается перед стартом процесса: в консоли
   * должна остаться только жизнь самого сервера, иначе при возврате на страницу
   * подтягивался бы ещё и лог BuildTools/инсталлера (`getLogBuffer` склеивает
   * историю установки с живым буфером).
   */
  clearInstallLogs(id: string): void {
    this.installLogs.delete(id)
  }

  async start(
    id: string,
    server: McServerInfo,
    javaPath: string,
    serverDir: string,
    onLog: (line: string) => void,
    onStateChange: (state: McServerState) => void,
    resolvedJarPath?: string,
  ): Promise<void> {
    if (this.running.has(id)) {
      throw new Error("Server is already running")
    }

    if (!fs.existsSync(serverDir)) {
      fs.mkdirSync(serverDir, { recursive: true })
    }

    const jarPath = resolvedJarPath || this.resolveServerJar(serverDir, server.modloader)
    const xmx = server.xmx
    const xms = server.xms

    const isArgsFile = jarPath.toLowerCase().endsWith(".txt")
    const extraJavaArgs = server.extraJavaArgs ? this.parseExtraArgs(server.extraJavaArgs) : []

    let args: string[]
    if (isArgsFile) {
      // NeoForge/Forge 1.17+ install via win_args.txt / unix_args.txt.
      // The file contains the full launch command (classpath + main class + fml args),
      // so we read it and pass its tokens to java instead of using `-jar path nogui`.
      const fullPath = path.isAbsolute(jarPath) ? jarPath : path.join(serverDir, jarPath)
      const content = fs.readFileSync(fullPath, "utf-8")
      const parsed = tokenizeArgs(content)
      args = [
        `-Dfile.encoding=UTF-8`,
        `-Dsun.jnu.encoding=UTF-8`,
        "-Dstdout.encoding=UTF-8", "-Dstderr.encoding=UTF-8",
        "-Dsun.stdout.encoding=UTF-8", "-Dsun.stderr.encoding=UTF-8",
        `-Xmx${xmx}m`,
        `-Xms${xms}m`,
        ...extraJavaArgs,
        ...parsed,
        "nogui",
      ]
    } else {
      args = [
        `-Dfile.encoding=UTF-8`,
        `-Dsun.jnu.encoding=UTF-8`,
        "-Dstdout.encoding=UTF-8", "-Dstderr.encoding=UTF-8",
        "-Dsun.stdout.encoding=UTF-8", "-Dsun.stderr.encoding=UTF-8",
        `-Xmx${xmx}m`,
        `-Xms${xms}m`,
        ...extraJavaArgs,
        `-jar`, jarPath,
        "nogui",
      ]
    }

    let handle: ServerProcessHandle
    try {
      handle = await getServerHost().spawnServer({
        id,
        javaPath,
        args,
        cwd: serverDir,
        heapMb: xmx,
        title: server.name,
        port: server.port,
        maxPlayers: server.maxPlayers,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const line = `[XNLC] Process error: ${message}`
      this.appendConsoleLine(id, line)
      onLog(line)
      onStateChange({ status: "stopped" })
      throw error
    }

    const logBuffer: string[] = []
    const pushLog = (line: string) => {
      logBuffer.push(line)
      if (logBuffer.length > MAX_LOG_BUFFER) logBuffer.shift()
      onLog(line)
    }
    let resolveExit!: () => void
    const exitPromise = new Promise<void>((resolve) => { resolveExit = resolve })
    const running: RunningServer = {
      handle,
      startTime: Date.now(),
      logBuffer,
      resolvedJarPath,
      phase: "starting",
      pushLine: pushLog,
      exited: false,
      exitPromise,
      resolveExit,
      stdoutCarry: "",
      stderrCarry: "",
    }
    this.running.set(id, running)

    // Метрики собираются в фоне, а не по запросу из renderer.
    this.startMetricsSampler()

    onStateChange({ status: "starting", startTime: running.startTime })

    let readyFallbackTimer: NodeJS.Timeout | undefined
    let readyLogged = false

    /**
     * Сервер реально поднялся. Вызывается по маркеру готовности из консоли
     * или, в крайнем случае, по таймауту.
     */
    const markStarted = (reason: string) => {
      if (running.phase !== "starting") return
      running.phase = "running"
      running.readyAt = Date.now()
      if (readyFallbackTimer) {
        clearTimeout(readyFallbackTimer)
        readyFallbackTimer = undefined
      }
      if (readyLogged) return
      readyLogged = true
      const seconds = ((running.readyAt - running.startTime) / 1000).toFixed(1)
      pushLog(`[XNLC] Server is up in ${seconds}s — ${reason}`)
      if (handle.pid) {
        onStateChange({ status: "running", startTime: running.startTime, pid: handle.pid })
      }
    }

    readyFallbackTimer = setTimeout(() => {
      readyFallbackTimer = undefined
      pushLog(`[XNLC] Startup marker not seen in ${Math.round(STARTUP_FALLBACK_MS / 1000)}s — marking the server as running`)
      markStarted("startup marker timeout")
    }, STARTUP_FALLBACK_MS)

    /**
     * Служебный шум от нашего SLP-опроса в уведомлении Android: сервер 1.4–1.6
     * пишет `lost connection` на каждый legacy-пинг с loopback. Игроки логируются
     * с ником, поэтому строка без имени — только пинг.
     */
    const isMonitorPingNoise = (line: string) => /\[INFO\] \/127\.0\.0\.1:\d+ lost connection\s*$/.test(line)

    /** Консоль → состояние сервера. */
    const trackState = (line: string) => {
      if (running.phase === "starting") {
        if (isStartupDoneLine(line)) {
          markStarted("startup marker matched")
        } else if (EULA_PROMPT_PATTERN.test(line)) {
          pushLog("[XNLC] Сервер требует согласия с EULA — примите его в лаунчере и запустите заново")
        }
      } else if (running.phase === "running" && isStoppingLine(line)) {
        running.phase = "stopping"
        onStateChange({ status: "stopping" })
      }
    }

    const emitLine = (kind: "stdout" | "stderr", line: string) => {
      const value = line.trimEnd()
      if (!value.trim()) return
      if (isMonitorPingNoise(value)) return
      // На Android JVM пишет консоль Minecraft в stderr, поэтому маркер
      // готовности и остановки ищем в обоих потоках.
      pushLog(kind === "stderr" ? `[STDERR] ${value}` : value)
      trackState(value)
    }

    // Строку может разорвать между чанками: держим неполный хвост до следующего куска.
    const feed = (kind: "stdout" | "stderr", chunk: string) => {
      if (kind === "stdout") {
        running.stdoutCarry += chunk
        const parts = running.stdoutCarry.split(/\r?\n/)
        running.stdoutCarry = parts.pop() ?? ""
        for (const part of parts) emitLine("stdout", part)
      } else {
        running.stderrCarry += chunk
        const parts = running.stderrCarry.split(/\r?\n/)
        running.stderrCarry = parts.pop() ?? ""
        for (const part of parts) emitLine("stderr", part)
      }
    }

    const flushCarry = () => {
      if (running.stdoutCarry) {
        const tail = running.stdoutCarry
        running.stdoutCarry = ""
        emitLine("stdout", tail)
      }
      if (running.stderrCarry) {
        const tail = running.stderrCarry
        running.stderrCarry = ""
        emitLine("stderr", tail)
      }
    }

    const finish = (code: number | null, signal: string | null, processError?: Error) => {
      if (running.exited) return
      running.exited = true
      flushCarry()
      if (processError) {
        pushLog(`[XNLC] Process error: ${processError.message}`)
      } else {
        // Убитый процесс отдаёт code = null, поэтому показываем сигнал.
        const how = signal ? `signal ${signal}` : `code ${code}`
        // Краш на старте — только если это не наша остановка.
        if (running.phase === "starting" && !running.killedByLauncher && code !== 0) {
          pushLog(`[XNLC] Server crashed during startup (${how}) — see the log above`)
        }
        if (running.killedByLauncher) {
          pushLog(`[XNLC] Server process stopped by the launcher${signal ? ` (${how})` : ""}`)
        } else {
          pushLog(`[XNLC] Server exited with ${how}`)
        }
      }
      if (readyFallbackTimer) {
        clearTimeout(readyFallbackTimer)
        readyFallbackTimer = undefined
      }
      if (this.running.get(id) === running) this.running.delete(id)
      this.cleanup(id)
      running.resolveExit()
      onStateChange({ status: "stopped" })
    }

    handle.onStdout((chunk) => feed("stdout", chunk))
    handle.onStderr((chunk) => feed("stderr", chunk))
    handle.onError((error) => finish(null, null, error))
    handle.onExit((code, signal) => finish(code, signal))
  }

  async stop(id: string): Promise<void> {
    const r = this.running.get(id)
    if (!r) return

    // Повторные stop() ждут текущую остановку, а не шлют команду снова.
    if (r.stopPromise) return r.stopPromise

    r.phase = "stopping"

    // Неготовому серверу stop слать нельзя: команда падает с NPE. Такой убиваем.
    const ready = r.readyAt !== undefined

    if (ready) {
      // Одна команда stop — graceful shutdown.
      try {
        void Promise.resolve(r.handle.write("stop\n")).catch(() => {})
      } catch {}
    } else {
      r.pushLine('[XNLC] Stop requested during startup — killing the process (no "stop" command sent)')
    }

    const stopPromise = new Promise<void>((resolve) => {
      let settled = false
      let graceTimer: NodeJS.Timeout | undefined
      let killTimer: NodeJS.Timeout | undefined

      // Запись убираем здесь, до resolve(): иначе следующий start() увидит её.
      const finish = () => {
        if (settled) return
        settled = true
        if (graceTimer) clearTimeout(graceTimer)
        if (killTimer) clearTimeout(killTimer)
        if (this.running.get(id) === r) this.running.delete(id)
        resolve()
      }

      if (!ready) {
        // Команду не слали, сохранять нечего — гасим сразу.
        r.killedByLauncher = true
        try { void Promise.resolve(r.handle.kill("SIGKILL")).catch(() => {}) } catch {}
        killTimer = setTimeout(finish, KILL_TIMEOUT_MS)
      } else {
        graceTimer = setTimeout(() => {
          r.killedByLauncher = true
          try { void Promise.resolve(r.handle.kill("SIGKILL")).catch(() => {}) } catch {}
          // Не дождались close — выходим по таймауту, чтобы не висеть.
          killTimer = setTimeout(finish, KILL_TIMEOUT_MS)
        }, GRACEFUL_TIMEOUT_MS)
      }

      void r.exitPromise.then(finish)
    })

    r.stopPromise = stopPromise
    return stopPromise
  }

  async kill(id: string): Promise<void> {
    const r = this.running.get(id)
    if (!r || r.exited) return
    r.phase = "stopping"
    r.killedByLauncher = true
    try { await Promise.resolve(r.handle.kill("SIGKILL")) } catch {}
  }

  async sendCommand(id: string, command: string): Promise<void> {
    const r = this.running.get(id)
    if (!r || r.exited) throw new Error("Server is not running")
    // Неготовому серверу команда не дойдёт: её выполнит первый тик консоли.
    if (r.phase !== "running") {
      r.pushLine(`[XNLC] Command "${command}" was not sent: the server is still starting`)
      throw new Error("Server is still starting — the command was not sent")
    }
    const line = command.endsWith("\n") ? command : `${command}\n`
    await r.handle.write(line)
  }

  /** Процесс сервера жив (в том числе пока он ещё грузится). */
  isRunning(id: string): boolean {
    const r = this.running.get(id)
    return !!r && !r.exited
  }

  /** Сервер подтвердил готовность — можно считать его запущенным. */
  isStarted(id: string): boolean {
    return this.running.get(id)?.phase === "running"
  }

  private cleanup(id: string): void {
    this.metricsCache.delete(id)
    this.metricsPending.delete(id)
    this.cpuSamples.delete(id)
    // Запущенных серверов не осталось — фоновый сбор больше не нужен.
    if (this.running.size === 0) this.stopMetricsSampler()
  }

  resolveServerJar(serverDir: string, modloader: string): string {
    if (!fs.existsSync(serverDir)) {
      return path.join(serverDir, "server.jar")
    }

    const files = fs.readdirSync(serverDir).filter(f => f.endsWith(".jar"))

    // Priority order depends on modloader
    const knownJars: string[] = []
    if (modloader === "fabric") {
      knownJars.push("fabric-server-launch.jar")
    } else if (modloader === "quilt") {
      knownJars.push("quilt-server-launch.jar")
    } else if (modloader === "forge") {
      // Forge 1.17+ uses args file, but check for shim/universal jars
      knownJars.push("forge-*-shim.jar", "forge-*-server.jar", "forge-*-universal.jar")
    } else if (modloader === "neoforge") {
      knownJars.push("neoforge-*-server.jar")
    }
    knownJars.push("server.jar")

    for (const name of knownJars) {
      if (name.includes("*")) {
        // Glob match: split on *, match prefix and suffix
        const [prefix, suffix] = name.split("*")
        const match = files.find(f => f.startsWith(prefix) && f.endsWith(suffix))
        if (match) return path.join(serverDir, match)
      } else {
        if (files.includes(name)) return path.join(serverDir, name)
      }
    }

    // Fallback: any jar file
    if (files.length > 0) {
      return path.join(serverDir, files[0])
    }

    return path.join(serverDir, "server.jar")
  }

  private parseExtraArgs(raw: string): string[] {
    const tokens: string[] = []
    const regex = /"([^"]*)"|(\S+)/g
    let match: RegExpExecArray | null
    while ((match = regex.exec(raw)) !== null) {
      if (match[1] !== undefined) {
        if (match[1].trim()) tokens.push(match[1].trim())
      } else if (match[2] !== undefined) {
        tokens.push(match[2])
      }
    }
    return tokens
  }

  stopAll(): void {
    for (const [id] of this.running) {
      this.kill(id).catch(() => {})
    }
    this.running.clear()
  }
}

// Singleton
export const serverManager = new ServerManager()

// Splits a command-line string into tokens, respecting double quotes. Used to
// parse win_args.txt / unix_args.txt contents. Semicolons inside a quoted
// classpath are preserved as a single token.
function tokenizeArgs(raw: string): string[] {
  const tokens: string[] = []
  let current = ""
  let inQuotes = false
  let started = false

  for (const ch of raw) {
    if (ch === '"') {
      inQuotes = !inQuotes
      started = true
      continue
    }
    if ((ch === " " || ch === "\t" || ch === "\r" || ch === "\n") && !inQuotes) {
      if (started) {
        tokens.push(current)
        current = ""
        started = false
      }
      continue
    }
    current += ch
    started = true
  }

  if (started) tokens.push(current)
  return tokens
}
