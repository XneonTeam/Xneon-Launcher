import { mkdir, mkdtemp, open, rm, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import type { OutputRelay } from '@xnlc/core'

type Channel = 'minecraft:data' | 'minecraft:debug'

export function androidCloseInfo(state: { stage: string; code?: number }) {
  const code = state.code ?? 1
  const stoppedByLauncher = state.stage === 'stopped'
  return { code, crashed: code !== 0 && !stoppedByLauncher, stoppedByLauncher }
}

// Дескрипторы остаются у Bun после завершения :game, даже при аварийном выходе JVM.
export async function openGameOutput(files: string, gameDir: string, Relay: typeof OutputRelay,
  send: (channel: Channel, text: string) => void) {
  const logs = join(gameDir, 'logs')
  await mkdir(logs, { recursive: true })
  const dir = await mkdtemp(join(files, 'game-output-'))
  const paths = { stdout: join(dir, 'stdout'), stderr: join(dir, 'stderr') }
  const handles: FileHandle[] = []
  async function cleanup() {
    await Promise.allSettled(handles.map(file => file.close()))
    await rm(dir, { recursive: true, force: true })
  }
  async function acquire(path: string, flags: string) {
    const file = await open(path, flags, 0o600)
    handles.push(file)
    return file
  }
  try {
    const log = await acquire(join(logs, 'xnlc-launch.log'), 'w')
    let needsNewline = false
    let logFailed = false
    async function write(text: string) {
      if (!text || logFailed) return
      try {
        await log.writeFile((needsNewline ? '\n' : '') + text)
        needsNewline = !text.endsWith('\n')
      } catch (error) {
        logFailed = true
        send('minecraft:debug', `[Android] xnlc-launch.log: ${String(error)}\n`)
      }
    }
    const buffer = Buffer.alloc(64 * 1024)
    async function stream(name: keyof typeof paths) {
      const file = await acquire(paths[name], 'wx+')
      const decoder = new StringDecoder('utf8')
      const relay = new Relay(name, ({type, data}) => send(type === 'stdout' ? 'minecraft:data' : 'minecraft:debug', String(data)))
      let pending = ''
      let offset = 0
      return async (final: boolean) => {
        do {
          const {bytesRead} = await file.read(buffer, 0, buffer.length, offset)
          offset += bytesRead
          pending += decoder.write(buffer.subarray(0, bytesRead))
          if (!bytesRead && final) pending += decoder.end()
          const end = !bytesRead && final ? pending.length : pending.lastIndexOf('\n') + 1
          if (end) {
            // Фильтруем только после сборки строки из всех фрагментов.
            const text = pending.slice(0,end).replace(/^.*Session ID is.*(?:\r?\n|$)/gm, '')
            pending = pending.slice(end)
            relay.push(text)
            await write(text)
          }
          if (!bytesRead) break
        } while (final)
        if (final) relay.flush()
      }
    }
    const stdout = await stream('stdout')
    const stderr = await stream('stderr')
    async function read() {
      await stdout(false)
      await stderr(false)
    }
    return { paths, read, async close(error?: string) {
      try {
        try { await stdout(true) } finally { await stderr(true) }
        if (error) {
          const text = error.trimEnd() + '\n'
          send('minecraft:debug', text)
          await write(text)
        }
      } finally { await cleanup() }
    } }
  } catch (error) {
    await cleanup()
    throw error
  }
}
