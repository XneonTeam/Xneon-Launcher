import { mkdtemp, open, rm, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'

export type ServerOutputKind = 'stdout' | 'stderr'

// :server переводит stdout/stderr в файлы после dup2 и сразу удаляет имена:
// Bun продолжает читать по своему дескриптору даже при аварийном выходе JVM.
export async function openServerOutput(
  files: string,
  send: (kind: ServerOutputKind, text: string) => void,
) {
  const dir = await mkdtemp(join(files, 'server-output-'))
  const paths = { stdout: join(dir, 'stdout'), stderr: join(dir, 'stderr') }
  const handles: FileHandle[] = []
  async function cleanup() {
    await Promise.allSettled(handles.map(file => file.close()))
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
  try {
    const buffer = Buffer.allocUnsafe(64 * 1024)
    const create = async (name: ServerOutputKind) => {
      const file = await open(paths[name], 'wx+', 0o600)
      handles.push(file)
      const decoder = new StringDecoder('utf8')
      let offset = 0
      return async (final: boolean) => {
        for (;;) {
          const { bytesRead } = await file.read(buffer, 0, buffer.length, offset)
          if (!bytesRead) {
            if (final) {
              const tail = decoder.end()
              if (tail) send(name, tail)
            }
            return
          }
          offset += bytesRead
          const text = decoder.write(buffer.subarray(0, bytesRead))
          if (text) send(name, text)
          // При закрытии дочитываем всё до конца; в обычном опросе останавливаемся
          // на первом коротком чтении, чтобы не крутиться при активной записи.
          if (!final && bytesRead < buffer.length) return
        }
      }
    }
    const stdout = await create('stdout')
    const stderr = await create('stderr')
    async function read() {
      await stdout(false)
      await stderr(false)
    }
    let closing: Promise<void> | undefined
    function close() {
      if (!closing) closing = (async () => {
        try {
          try { await stdout(true) } finally { await stderr(true) }
        } finally { await cleanup() }
      })()
      return closing
    }
    return { paths, read, close }
  } catch (error) {
    await cleanup()
    throw error
  }
}
