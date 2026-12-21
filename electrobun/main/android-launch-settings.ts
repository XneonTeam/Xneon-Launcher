import { readFile, writeFile, rename, rm, mkdir } from 'node:fs/promises'
import { join, posix } from 'node:path'
import { memoryToMb, normalizeMemorySize } from '../../lib/memory'
import { graphicsOptions, type AndroidProfile } from '../../lib/android-game-settings'
import { optionsFamily } from './options-compatibility'
import { withGameOption } from './mc-options'

function splitJvm(raw: string) {
  const args: string[] = []
  let value = '', quoted = false, started = false
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]
    if (!quoted && /\s/.test(c)) {
      if (started) args.push(value)
      started = false
      value = ''
      continue
    }
    started = true
    if (c === '"') quoted = !quoted
    else if (c === '\\' && raw[i+1] === '"') value += raw[++i]
    else value += c
  }
  if (quoted || raw.includes('\0')) throw new Error('Invalid JVM argument string')
  if (started) args.push(value)
  return args
}

// RetroAuth читает --assetsDir для локального MinecraftResources. Распакованные
// файлы остаются в gameDir/resources, но агенту нужны indexes и objects.
export function retroAssetArgs(args: string[], gameDir: string, resourceDir: string) {
  const i = args.indexOf('--assetsDir')
  if (i < 0 || args[i + 1] !== posix.join(gameDir, 'resources')) return args
  const result = args.slice()
  result[i + 1] = posix.join(resourceDir, 'assets')
  if (!args.includes('--assetIndex')) result.push('--assetIndex', 'pre-1.6')
  return result
}

export function androidAgentArgs(java: number, retro?: {path:string;server:string}, auth?: import('@xnlc/types').WorkerAuthlibInjectorPayload) {
  const args: string[] = []
  if (retro) {
    if (java >= 9) for (const pkg of ['sun.net.www.protocol.https','sun.net.www.protocol.http','java.lang','java.util']) {
      args.push(`--add-opens=java.base/${pkg}=ALL-UNNAMED`)
    }
    args.push(`-javaagent:${retro.path}=${retro.server}`)
  }
  if (auth) {
    args.push(`-javaagent:${auth.injectorPath}=${auth.serverUrl}`, '-Dauthlibinjector.side=client')
    if (auth.prefetchedMetadata) args.push(`-Dauthlibinjector.yggdrasil.prefetched=${auth.prefetchedMetadata}`)
  }
  return args
}

export function androidJvm(p: AndroidProfile, raw = '') {
  const memoryMin = normalizeMemorySize(p.memoryMin)
  const memoryMax = normalizeMemorySize(p.memoryMode === 'slider' ? `${p.memory}M` : p.memoryMax)
  if (!memoryMin || !memoryMax || memoryToMb(memoryMin) > memoryToMb(memoryMax) ||
      memoryToMb(memoryMax) < 512 || memoryToMb(memoryMax) > 65536) throw new Error('Invalid Android memory range')
  const jvmArgs = splitJvm(raw)
  if (jvmArgs.some(arg => /^(-Xms|-Xmx|-XX:ActiveProcessorCount=|-cp$|-classpath$|--class-path(?:=|$)|-jar$)/.test(arg))) {
    throw new Error('Use the Android profile for heap and CPU; only JVM flags are allowed')
  }
  jvmArgs.push(`-XX:ActiveProcessorCount=${p.cores}`)
  if (p.serial) jvmArgs.push('-XX:+UseSerialGC')
  return { memoryMin, memoryMax, jvmArgs }
}

export function androidOptions(text: string, version: string, api?: AndroidProfile['graphicsApi'], mipmap?: number) {
  const family = optionsFamily(version)
  if (!family) return text
  if (family !== 'classic' && family !== 'split' && mipmap !== undefined) text = withGameOption(text, 'mipmapLevels', String(mipmap))
  if (!api) return text
  const { preferredGraphicsBackend } = graphicsOptions(api, text.split(/\r?\n/))
  return preferredGraphicsBackend === undefined ? text : withGameOption(text, 'preferredGraphicsBackend', preferredGraphicsBackend)
}

export async function applyAndroidOptions(dir: string, version: string, api?: AndroidProfile['graphicsApi'], mipmap?: number) {
  const file = join(dir,'options.txt')
  const before = await readFile(file,'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error })
  const after = androidOptions(before,version,api,mipmap)
  if (before === after) return
  const temp = `${file}.${crypto.randomUUID()}.tmp`
  try {
    await writeFile(temp,after,{flag:'wx'})
    await rename(temp,file)
  } finally { await rm(temp,{force:true}) }
}

// Для Minecraft 26.2+ FancyModLoader (NeoForge/FML 13)
// создаёт окно ранней загрузки через отдельный EGL-контекст, который на Android
// с Mesa/Zink падает с "Could not initialize EGL". Отключаем это окно в fml.toml,
// если только пользователь явно не выбрал OpenGL.
export function disableFmlEarlyWindow(version: string, api?: AndroidProfile['graphicsApi']) {
  const match = /^26\.(\d+)(?:\.|$)/.exec(version)
  return !!match && Number(match[1]) >= 2 && api !== 'OPENGL'
}

export function fmlConfigWithEarlyWindowDisabled(text: string) {
  const lines = text.split(/\r?\n/)
  const index = lines.findIndex(line => /^\s*earlyWindowControl\s*=/.test(line))
  if (index >= 0) {
    const line = lines[index]
    const replaced = line.replace(/^(\s*earlyWindowControl\s*=\s*)(true|false)(?=\s|$)/i, '$1false')
    lines[index] = replaced === line ? `${line.slice(0, line.indexOf('=') + 1)} false` : replaced
    return lines.join('\n')
  }
  return text ? `earlyWindowControl = false\n${text}` : 'earlyWindowControl = false\n'
}

export async function applyAndroidFmlConfig(dir: string, version: string, api?: AndroidProfile['graphicsApi']) {
  if (!disableFmlEarlyWindow(version, api)) return
  const configDir = join(dir,'config')
  await mkdir(configDir,{recursive:true})
  const file = join(configDir,'fml.toml')
  const before = await readFile(file,'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error })
  const after = fmlConfigWithEarlyWindowDisabled(before)
  if (before === after) return
  const temp = `${file}.${crypto.randomUUID()}.tmp`
  try {
    await writeFile(temp,after,{flag:'wx'})
    await rename(temp,file)
  } finally { await rm(temp,{force:true}) }
}
