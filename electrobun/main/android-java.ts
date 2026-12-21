import Electrobun from 'electrobun/main'
import { readdir, readFile, lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { rpcRegistry } from '../platform/ipc'
import { isAndroidPlatform } from '../platform/android'
import { androidFilesDir } from './android-server'
import { documents, grant } from './layout-documents'

const root = () => join(androidFilesDir(), 'xneonlauncher', 'minecraft', 'android')
async function directorySize(dir: string): Promise<number> {
  let total = 0
  for (const entry of await readdir(dir, {withFileTypes:true})) {
    const file = join(dir, entry.name)
    if (entry.isDirectory()) total += await directorySize(file)
    else if (entry.isFile()) total += (await lstat(file)).size
  }
  return total
}
function invoke<T>(command: string, args: object) {
  if (!isAndroidPlatform) throw new Error('Android host required')
  return (Electrobun as unknown as {Android:{invoke<T>(plugin:string, command:string, args:object, options:object):Promise<T>}})
    .Android.invoke<T>('game-runtime', command, args, {capability:'minecraft', timeoutMs:300000})
}

export async function listAndroidJava() {
  if (!isAndroidPlatform) return []
  const dir = join(root(), 'runtimes')
  const entries = await readdir(dir, {withFileTypes:true}).catch(error => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const result: {name:string; version:string; major:number; managed:boolean; size:number}[] = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^(?:jre-(?:8|17|21|25)|custom-[a-f0-9-]{36})$/.test(entry.name)) continue
    const text = await readFile(join(dir, entry.name, 'release'), 'utf8').catch(() => '')
    const version = /^JAVA_VERSION="([^"]+)"/m.exec(text)?.[1]
    const major = Number(/^(?:1\.)?(\d+)/.exec(version ?? '')?.[1])
    if (!version || ![8,17,21,25].includes(major) || !/^OS_ARCH="aarch64"/m.test(text)) continue
    const size = await directorySize(join(dir, entry.name)).catch(() => 0)
    result.push({name:entry.name, version, major, size, managed:entry.name.startsWith('jre-')})
  }
  return result.sort((a,b) => a.major - b.major || a.name.localeCompare(b.name))
}

export function deleteAndroidJava(name: string) {
  if (!/^(?:jre-(?:8|17|21|25)|custom-[a-f0-9-]{36})$/.test(name)) throw new Error('Invalid Android Java runtime')
  return invoke<boolean>('delete-java', {root:root(), name})
}

export function registerAndroidJavaHandlers() {
  rpcRegistry.handle('android:java-list', () => listAndroidJava())
  rpcRegistry.handle('android:java-import', async () => {
    if (!isAndroidPlatform) throw new Error('Android host required')
    const uri = (await documents().pick({mode:'open'}, grant))?.[0]?.uri
    if (!uri) return null
    return invoke<string>('import-java', {root:root(), uri})
  })
  rpcRegistry.handle('android:java-delete', (_event, name) => deleteAndroidJava(name))
}
