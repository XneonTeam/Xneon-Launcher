import Electrobun from 'electrobun/main'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { readArchiveEntryText, inspectArchive } from '@xnlc/archives'
import { androidOptions } from './android-launch-settings'
import { isAndroidPlatform } from '../platform/android'
import { getBuildIntentPath } from './builds/helpers'
import { prepareInstanceStorageSync, resolveMinecraftResourcePath } from './shared-game-cache'
import { getGameDir, loadXnlcModule, type runLaunchWorker } from './minecraft-core'
import { logRuntimeDebug, sendToRenderer } from './runtime'
import { androidCloseInfo, openGameOutput } from './android-game-output'
import { readStartupTheme } from './startup-theme'
import { androidAgentArgs, androidJvm, applyAndroidOptions, retroAssetArgs } from './android-launch-settings'
import { SERVICE_URLS } from '@xnlc/urls'
import { getQuickPlayArguments } from '@xnlc/core/game-features'

type State = { active: boolean; stage: string; code?: number; error?: string }
type AndroidHost = { Android: { invoke<T>(plugin: string, command: string, args: object, options: { capability: string; timeoutMs?: number }): Promise<T> } }
function invoke<T>(command: string, args = {}) {
  if (!isAndroidPlatform) throw new Error('Android host required')
  return (Electrobun as unknown as AndroidHost).Android.invoke<T>('game-runtime', command, args, { capability: 'minecraft', timeoutMs:command === 'unpack-java' ? 300000 : 30000 })
}

let session: AbortController | undefined
export function openAndroidReader(article: object) {
  return invoke<boolean>('news-reader', article)
}

export function openAndroidFolder(id = 'root') {
  return invoke<boolean>('open-folder', { id })
}

export function stageAndroidDocuments(uris: string[], directory: boolean) {
  return (Electrobun as unknown as AndroidHost).Android.invoke<string[]>('game-runtime','stage-documents',
    {uris,directory}, {capability:'minecraft',timeoutMs:900000})
}

export async function androidDevice(controllersOnly: boolean) {
  return JSON.stringify(await deviceCapabilities(controllersOnly))
}

async function deviceCapabilities(controllersOnly: boolean) {
  const device = await invoke<import('../../lib/android-game-settings').GraphicsCapabilities>('device', { controllersOnly })
  if (!controllersOnly) {
    const { androidRendererIds, androidRenderers } = await import('../../lib/android-game-settings')
    const { rendererComponentOf } = await import('../../lib/android-components')
    device.components = androidRendererIds.flatMap(key => {
      const id = rendererComponentOf(key)
      return id ? [{id, installed:androidRenderers[key].requires.every(file => device.libraries.includes(file))}] : []
    })
    device.downloadable = ['opengles2']
    device.drivers = [{id:'default turnip', name:'Turnip', gpu:'adreno'}]
  }
  return device
}

export async function androidRunning() {
  return !!session || await invoke<boolean>('running')
}
export async function stopAndroidGame() {
  session?.abort()
  await invoke('stop')
}

let controlRevision = 0
export function controlsChanged() { controlRevision++ }

async function observe(controller: AbortController, output: Awaited<ReturnType<typeof openGameOutput>>, revision:number, readControls:() => Promise<object>) {
  let state: State = { active: true, stage: 'starting' }
  try {
    try {
      while (session === controller) {
        state = await invoke<State>('status')
        if (!state.active) break
        if (revision !== controlRevision && !controller.signal.aborted) {
          const next = controlRevision
          try {
            const controls = await readControls()
            if (session === controller && await invoke<boolean>('controls', {controls})) revision = next
          } catch (error) { sendToRenderer('minecraft:debug', String(error)) }
        }
        for (let i = 0; i < 5; i++) {
          await output.read()
          await Bun.sleep(100)
        }
      }
    } finally {
      await output.close(state.error)
    }
    sendToRenderer('minecraft:close', androidCloseInfo(state))
  } catch (error) {
    sendToRenderer('minecraft:data', String(error))
    sendToRenderer('minecraft:close', { code: 1, crashed: true })
  } finally {
    if (session === controller) session = undefined
  }
}

export async function launchAndroidGame(account: Parameters<typeof runLaunchWorker>[0], request: Parameters<typeof runLaunchWorker>[1]) {
  if (session) throw new Error('Game already active')
  const controller = session = new AbortController()
  try {
    if (await invoke<boolean>('running')) throw new Error('Game already running')
    const { Xnlc, createLaunchAuth, OutputRelay, ensureRetroAuthInjector } = await loadXnlcModule()
    const gameDir = request.gameDir || (request.buildName ? getBuildIntentPath(request.buildName) : await getGameDir())
    const resourceDir = prepareInstanceStorageSync(gameDir)
    const { androidProfileKey, androidInstanceProfile, validateGraphics, androidRendererIds } = await import('../../lib/android-game-settings')
    const { dbHelpers } = await import('../db/index.js')
    const buildId = request.buildId || (request.buildName ? (await dbHelpers.findBuildByName(request.buildName))?.id : undefined)
    const readProfile = async () => Promise.all([
      buildId ? dbHelpers.getSetting(androidProfileKey(buildId)) : null,
      await dbHelpers.getSetting(androidProfileKey('default')),
    ] as const)
    const stored = await readProfile()
    const profile = androidInstanceProfile(...stored)
    for (const raw of stored) {
      if (!raw) continue
      const saved = JSON.parse(raw)?.renderer
      if (saved === undefined) continue
      if (!androidRendererIds.includes(saved)) throw new Error(`Unknown Android renderer: ${saved}`)
      break
    }
    const fields = new Set(stored.flatMap(raw => {
      try { return Object.keys(JSON.parse(raw || '{}')) } catch { return [] }
    }))
    const api = fields.has('graphicsApi') ? profile.graphicsApi : undefined
    const mipmap = fields.has('mipmap') ? profile.mipmap : undefined
    const options = request as {javaArgs?:string;quickPlaySingleplayer?:string;quickPlayMultiplayer?:string}
    const jvm = androidJvm(profile, options.javaArgs)
    const gameArgs = getQuickPlayArguments(request.mcVersion, {path:`${gameDir}/logs/quick_play`,
      singleplayer:options.quickPlaySingleplayer, multiplayer:options.quickPlayMultiplayer})
    let retro, auth
    if ((account.type === 'elyby' || account.type === 'xnskins') && await dbHelpers.getSetting('retroauthInjectorEnabled') === 'true') {
      retro = { path:await ensureRetroAuthInjector(gameDir, controller.signal), server:account.type === 'elyby' ? 'ely.by' : SERVICE_URLS.xnSkins }
    } else if (account.type === 'authlib-injector') {
      const { ensureSession, buildWorkerAuthlibPayload } = await import('./authlib/index.js')
      const outcome = await ensureSession(account.id, controller.signal)
      if (outcome.status === 'expired') throw new Error(outcome.message ?? 'Authorization expired')
      if (outcome.status === 'refreshed') {
        const fresh = (await dbHelpers.loadAccounts()).find(item => item.id === account.id)
        if (!fresh) throw new Error('Account not found')
        account = fresh
      }
      const server = (account.serverId && dbHelpers.getAuthServer(account.serverId)) || (account.serverUrl && {
        id:account.serverId ?? 'custom', url:account.serverUrl, name:account.serverName ?? 'Custom Auth Server', nonEmailLogin:false, links:{},
      })
      if (!server) throw new Error('Authorization server for this account not found')
      auth = await buildWorkerAuthlibPayload(gameDir, server, undefined, controller.signal)
    }
    if (profile.resolutionMode === 'custom' && (profile.resolutionWidth < 320 || profile.resolutionHeight < 240)) throw new Error('Invalid Android resolution')
    const files = process.env.ELECTROBUN_ANDROID_FILES_DIR
    if (!files) throw new Error('Missing Android files directory')
    const root = `${files}/xneonlauncher/minecraft/android`
    const { selectedControls } = await import('../../lib/android-controls')
    const readControls = async () => selectedControls(async key => dbHelpers.getSetting(key), buildId, androidInstanceProfile(...await readProfile()), readStartupTheme())
    const { resolutionMode, resolutionWidth, resolutionHeight, scale, orientation, fullscreen, refreshRate, requestMaxRefreshRate, sustained } = profile
    const display = { resolutionMode, resolutionWidth, resolutionHeight, scale, orientation, fullscreen, refreshRate, requestMaxRefreshRate, sustained }
    const { renderer, mobileGlues, sfpewRelaxedContext, vsyncInZink, zinkPreferSystemDriver, vulkanDriver, shaders } = profile
    const graphics = { mobileGlues, sfpewRelaxedContext, vsyncInZink, zinkPreferSystemDriver, vulkanDriver, shaders,
      version:request.mcVersion, directVulkan:false, probeVulkan:false, fpeMod:false }
    const turnip = !zinkPreferSystemDriver && vulkanDriver === 'default turnip'
    const core = new Xnlc({ gameDir, resourceDir, os: { os: 'linux', arch: 'arm64' }, android: {
      root, renderer, turnip,
      async checkGraphics(clientJar) {
        const device = await deviceCapabilities(false)
        const metadata = await readArchiveEntryText(clientJar, 'version.json')
        const hasVulkan = !!metadata && JSON.parse(metadata).world_version >= 4883
        const options = await readFile(join(gameDir,'options.txt'),'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error })
        const backend = /^preferredGraphicsBackend:"?([a-z]+)"?\s*$/m.exec(androidOptions(options,request.mcVersion,api))?.[1]
        graphics.directVulkan = hasVulkan && backend === 'vulkan'
        graphics.probeVulkan = (hasVulkan && backend !== 'opengl') || renderer === 'opengles3_desktopgl_zink_kopper' || renderer === 'gallium_freedreno'
        if (renderer === 'opengles3_mobileglues' && request.loaderType && request.loaderType !== 'vanilla') {
          const mods = join(gameDir,'mods')
          for (const entry of await readdir(mods,{withFileTypes:true}).catch(error => { if (error.code === 'ENOENT') return []; throw error })) {
            if (!entry.isFile() || !/\.jar$/i.test(entry.name)) continue
            const info = await inspectArchive(join(mods,entry.name), {dependencies:true, nested:false}).catch(() => null)
            if (['angelica','actinium'].includes(info?.dependencies?.modId ?? '')) { graphics.fpeMod = true; break }
          }
        }
        validateGraphics(device,profile,request.mcVersion,graphics.directVulkan,graphics.fpeMod)
        if (graphics.probeVulkan && !zinkPreferSystemDriver && (!turnip || !device.libraries.includes('libvulkan_freedreno.so'))) {
          graphics.zinkPreferSystemDriver = true
          sendToRenderer('minecraft:data', `[Vulkan] ${vulkanDriver} unavailable; using Android system driver`)
        }
      },
      unpackJava:(major, revision, stage) => invoke<void>('unpack-java', {root, major, revision, stage}),
      // HotSpot запускается один раз на процесс. Дожидаемся выхода :game до запуска Minecraft.
      async runInstaller(installer) {
        controller.signal.throwIfAborted()
        const controls = await readControls()
        const output = await openGameOutput(files, gameDir, OutputRelay, (channel, text) => sendToRenderer(channel, text))
        let started = false
        try {
          controller.signal.throwIfAborted()
          await invoke('launch', {...installer, gameDir, output:output.paths, renderer, controls, display, graphics})
          started = true
          const deadline = Date.now() + 300000
          for (;;) {
            const state = await invoke<State>('status')
            if (!state.active) {
              started = false
              if (state.stage !== 'exited' || state.code !== 0) throw new Error(state.error || `${installer.mainClass}: ${state.stage} (${state.code})`)
              break
            }
            controller.signal.throwIfAborted()
            if (Date.now() >= deadline) throw new Error(`${installer.mainClass} timed out`)
            await output.read()
            await Bun.sleep(250)
          }
        } finally {
          if (started) await invoke('stop').catch(() => {})
          await output.close()
        }
      },
    } })
    const plan = await core.prepareAndroid({
      mcVersion: request.mcVersion, loaderType: request.loaderType, loaderVersion: request.loaderVersion,
      customVersionPath: resolveMinecraftResourcePath(request.customVersionPath, gameDir, resourceDir),
    }, createLaunchAuth(account), { ...request, ...jvm, gameArgs }, progress => {
      controller.signal.throwIfAborted()
      sendToRenderer('minecraft:download-progress', progress)
    })
    controller.signal.throwIfAborted()
    // Версия встроенной JVM известна только после разрешения зависимостей XNLC.
    plan.jvmArgs.unshift(...androidAgentArgs(plan.java, retro, auth))
    if (retro) plan.gameArgs = retroAssetArgs(plan.gameArgs, gameDir, resourceDir)
    const revision = controlRevision
    const controls = await readControls()
    controller.signal.throwIfAborted()
    const output = await openGameOutput(files, gameDir, OutputRelay, (channel, text) => {
      if (channel === 'minecraft:debug') logRuntimeDebug(`[MinecraftDebug] ${text}`)
      sendToRenderer(channel, text)
    })
    try {
      controller.signal.throwIfAborted()
      if (api !== undefined || mipmap !== undefined) await applyAndroidOptions(gameDir, request.mcVersion, api, mipmap)
      controller.signal.throwIfAborted()
      await invoke('launch', { ...plan, output: output.paths, renderer, controls, display, graphics })
    } catch (error) {
      await output.close()
      throw error
    }
    sendToRenderer('minecraft:data', '[Launcher] Minecraft process started')
    void observe(controller, output, revision, readControls)
    return { success: true }
  } catch (error) {
    session = undefined
    throw error
  }
}
