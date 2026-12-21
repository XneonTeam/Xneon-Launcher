import Electrobun from 'electrobun/main'
import { join } from 'node:path'
import {
  BufferedServerHandle,
  configureServerHost,
  type JavaRunSpec,
  type ServerProcessHandle,
  type ServerProcessSpec,
} from '@xnlc/servers'
import { isAndroidPlatform } from '../platform/android'
import { openServerOutput, type ServerOutputKind } from './android-server-output'

type AndroidHost = {
  Android: {
    invoke<T>(plugin: string, command: string, args: object, options: { capability: string; timeoutMs?: number }): Promise<T>
  }
}

type ServerState = {
  active?: boolean
  stage: string
  code?: number
  error?: string
  pid?: number
}

type ServerOutput = Awaited<ReturnType<typeof openServerOutput>>

const POLL_MS = 120
const RETRY_MS = 500
const START_TIMEOUT_MS = 15_000
const LOST_RECHECK_MS = 350
const STOP_WAIT_MS = 2500
const TERMINAL_STAGES = new Set(['exited', 'signal', 'stopped', 'failed', 'lost'])
const JAVA_MAJORS = new Set([8, 17, 21, 25])

function invoke<T>(command: string, args: object = {}) {
  if (!isAndroidPlatform) throw new Error('Android host required')
  return (Electrobun as unknown as AndroidHost).Android.invoke<T>('game-runtime', command, args, {
    capability: 'minecraft',
    timeoutMs: command === 'unpack-java' ? 300000 : 30000,
  })
}

export function androidFilesDir(): string {
  const files = process.env.ELECTROBUN_ANDROID_FILES_DIR || process.env.ELECTROBUN_ANDROID_STORAGE
  if (!files) throw new Error('Missing Android files directory')
  return files
}

/** Путь, который отдаёт ensureAndroidServerJava: `<root>/runtimes/jre-<major>`. */
export function androidJavaMajor(javaPath: string): number {
  const match = /(?:^|[\\/])jre-(\d+)(?:[\\/]|$)/.exec(javaPath)
  const major = match ? Number(match[1]) : NaN
  if (!JAVA_MAJORS.has(major)) throw new Error(`Unsupported Android server Java: ${javaPath}`)
  return major
}

export async function readAndroidServerMetrics(_pid: number) {
  const raw = await invoke<Record<string, unknown>>('server-metrics')
  const cpu = raw?.cpuMilliseconds
  const memory = raw?.workingSetBytes
  if (typeof cpu !== 'number' || !Number.isFinite(cpu) || cpu < 0 ||
      typeof memory !== 'number' || !Number.isFinite(memory) || memory < 0) return null
  return { cpuMilliseconds: cpu, workingSetBytes: memory }
}

/** Серверный JVM и инсталлеры ядер исполняет foreground-сервис :server. */
export function configureAndroidServer(): void {
  configureServerHost({
    spawnServer: spawnAndroidServer,
    runJava: runAndroidJava,
  })
}

export async function spawnAndroidServer(spec: ServerProcessSpec): Promise<ServerProcessHandle> {
  const major = androidJavaMajor(spec.javaPath)
  const files = androidFilesDir()
  let live: BufferedServerHandle | undefined
  const early: Array<{ kind: ServerOutputKind; text: string }> = []
  const output = await openServerOutput(files, (kind, text) => {
    if (!live) { early.push({ kind, text }); return }
    if (kind === 'stdout') live.pushStdout(text)
    else live.pushStderr(text)
  })
  const plan = {
    schema: 1,
    id: spec.id,
    title: spec.title,
    port: spec.port,
    maxPlayers: spec.maxPlayers,
    java: major,
    javaHome: spec.javaPath,
    serverDir: spec.cwd,
    args: spec.args,
    output: output.paths,
  }
  let state: ServerState = { stage: 'starting', active: true }
  let started = false
  try {
    await invoke('server-start', plan)
    started = true
    const deadline = Date.now() + START_TIMEOUT_MS
    for (;;) {
      await output.read()
      state = await invoke<ServerState>('server-status')
      if ((state.pid ?? 0) > 0) break
      if (state.stage === 'failed' || state.stage === 'lost' || !state.active) {
        throw new Error(state.error || `Server ${state.stage}`)
      }
      if (Date.now() >= deadline) throw new Error('Server did not start in time')
      await Bun.sleep(POLL_MS)
    }
  } catch (error) {
    if (started) await invoke('server-kill').catch(() => {})
    await output.close().catch(() => {})
    throw error
  }
  const handle = live = new BufferedServerHandle({
    write(data) {
      return invoke<boolean>('server-command', { command: data.replace(/\r?\n$/, '') }).then(sent => {
        if (!sent) throw new Error('Server console is not available')
      })
    },
    async kill() {
      await invoke<boolean>('server-kill')
    },
  }, state.pid)
  for (const event of early.splice(0)) {
    if (event.kind === 'stdout') handle.pushStdout(event.text)
    else handle.pushStderr(event.text)
  }
  void watchAndroidServer(output, handle, state)
  return handle
}

async function watchAndroidServer(output: ServerOutput, handle: BufferedServerHandle, initial: ServerState) {
  let state = initial

  // pluginInvoke может упасть по таймауту после заморозки main-процесса
  // Android/ColorOS, хотя :server продолжает работать. Сбой опроса — не смерть
  // сервера: повторяем запрос, иначе состояние станет stopped, а XN-Connect
  // остановит рабочий relay.
  const readState = async (): Promise<ServerState | null> => {
    try {
      await output.read()
      return await invoke<ServerState>('server-status')
    } catch {
      return null
    }
  }
  const nextState = async (): Promise<ServerState> => {
    for (;;) {
      const next = await readState()
      if (next) return next
      await Bun.sleep(RETRY_MS)
    }
  }

  try {
    for (;;) {
      state = await nextState()
      if (state.stage === 'lost') {
        // Терминальный отчёт :server мог ещё не обработаться main-циклом плагина.
        await Bun.sleep(LOST_RECHECK_MS)
        state = await nextState()
      }
      if (state.stage === 'lost') {
        if (!state.active) break
        // Процесс ещё виден в runningAppProcesses: lost был кратковременным сбоем.
        await Bun.sleep(POLL_MS)
        continue
      }
      if (TERMINAL_STAGES.has(state.stage)) break
      if (!state.active) {
        await Bun.sleep(LOST_RECHECK_MS)
        state = await nextState()
        if (state.stage === 'lost' || TERMINAL_STAGES.has(state.stage)) break
      }
      await Bun.sleep(POLL_MS)
    }
    // Дожидаемся исчезновения :server из runningAppProcesses, иначе немедленный
    // повторный старт упрётся в «Server is already running».
    const gone = Date.now() + STOP_WAIT_MS
    while (state.active && Date.now() < gone) {
      await Bun.sleep(100)
      const next = await readState()
      if (!next) break
      state = next
    }
  } catch (error) {
    await output.close().catch(() => {})
    handle.pushError(error instanceof Error ? error : new Error(String(error)))
    return
  }
  await output.close().catch(() => {})
  if ((state.stage === 'failed' || state.stage === 'lost') && state.error) {
    handle.pushStderr(`${state.error.trimEnd()}\n`)
  }
  handle.pushExit(state.code ?? (state.stage === 'lost' ? 1 : 0), null)
}

export async function runAndroidJava(spec: JavaRunSpec): Promise<void> {
  const major = androidJavaMajor(spec.javaPath)
  const files = androidFilesDir()
  const tail: string[] = []
  let carry = ''
  const pushTail = (line: string) => {
    const value = line.trimEnd()
    if (!value) return
    tail.push(value)
    if (tail.length > 30) tail.shift()
  }
  const emitLine = (line: string) => {
    const value = line.trimEnd()
    if (!value) return
    pushTail(value)
    spec.onLog?.(value)
  }
  const consume = (text: string) => {
    carry += text
    const parts = carry.split(/\r?\n/)
    carry = parts.pop() ?? ''
    for (const part of parts) emitLine(part)
  }
  const output = await openServerOutput(files, (_kind, text) => consume(text))
  const heap = spec.args.some(arg => /^-Xmx/.test(arg)) ? [] : [`-Xmx${spec.heapMb ?? 1024}m`]
  const plan = {
    schema: 1,
    title: spec.title || 'Server installer',
    java: major,
    javaHome: spec.javaPath,
    serverDir: spec.cwd,
    args: [
      ...heap,
      '-Dfile.encoding=UTF-8',
      '-Dstdout.encoding=UTF-8',
      '-Dstderr.encoding=UTF-8',
      ...spec.args,
    ],
    output: output.paths,
  }
  let state: ServerState = { stage: 'starting', active: true }
  let started = false
  const deadline = Date.now() + spec.timeout
  try {
    await invoke('server-start', plan)
    started = true
    for (;;) {
      await output.read()
      state = await invoke<ServerState>('server-status')
      if (!state.active) break
      if (Date.now() >= deadline) {
        await invoke('server-kill').catch(() => {})
        const stopBy = Date.now() + STOP_WAIT_MS
        while (Date.now() < stopBy) {
          await Bun.sleep(POLL_MS)
          await output.read()
          const after = await invoke<ServerState>('server-status')
          if (!after.active) break
        }
        throw new Error(`Установщик превысил лимит ${Math.round(spec.timeout / 1000)} с`)
      }
      await Bun.sleep(POLL_MS)
    }
    if (state.stage === 'lost') {
      await Bun.sleep(LOST_RECHECK_MS)
      await output.read()
      state = await invoke<ServerState>('server-status')
    }
  } catch (error) {
    if (started) await invoke('server-kill').catch(() => {})
    await output.close().catch(() => {})
    throw error
  }
  await output.close().catch(() => {})
  if (carry.trim()) emitLine(carry)
  carry = ''
  const code = state.code ?? 1
  if (state.stage === 'exited' && code === 0) return
  if (state.stage === 'failed' && state.error) {
    for (const line of state.error.split(/\r?\n/)) pushTail(line)
  }
  throw new Error(`Процесс завершился с кодом ${code}${tail.length ? `\n${tail.join('\n')}` : ''}`)
}

export async function ensureAndroidServerJava(
  core: typeof import('@xnlc/core'),
  required: number,
  onProgress: (percent: number, requiredVersion: number) => void,
): Promise<{ path: string; version: number }> {
  const { java } = core.androidVersions(required, [])
  const root = join(androidFilesDir(), 'xneonlauncher', 'minecraft', 'android')
  let last = -1
  const report = (percent: number) => {
    const value = Math.max(0, Math.min(100, Math.round(percent)))
    if (value === last) return
    last = value
    onProgress(value, required)
  }
  report(0)
  await core.prepareAndroidServerJava({
    root,
    renderer: '',
    unpackJava: (javaVersion, revision, stage) => invoke<void>('unpack-java', { root, major: javaVersion, revision, stage }),
  }, java, new core.Downloader(), progress => report(progress.percent ?? 0))
  report(100)
  return { path: join(root, 'runtimes', `jre-${java}`), version: java }
}
