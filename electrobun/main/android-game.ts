import Electrobun from 'electrobun/main'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { readArchiveEntryText, inspectArchive } from '@xnlc/archives'
import { androidOptions } from './android-launch-settings'
import { isAndroidPlatform } from '../platform/android'
import { getBuildIntentPath } from './builds/helpers'
import { prepareInstanceStorageSync, resolveMinecraftResourcePath } from './shared-game-cache'
import { getGameDir, loadXnlcModule, setAndroidActiveGameDirectory, type runLaunchWorker } from './minecraft-core'
import { logRuntimeDebug, sendToRenderer } from './runtime'
import { androidCloseInfo, openGameOutput } from './android-game-output'
import { readStartupTheme } from './startup-theme'
import { androidAgentArgs, androidJvm, applyAndroidFmlConfig, applyAndroidOptions, retroAssetArgs } from './android-launch-settings'
import { SERVICE_URLS } from '@xnlc/urls'
import { getQuickPlayArguments } from '@xnlc/core/game-features'
import { startAndroidGameSession } from './android-game-session'
import { setActiveGameSession } from './session-tracker'
import { notifyStatsUpdated, recordGameSession } from './stats'
import { buildLaunchVars, runLaunchCommand, sanitizeAndroidEnv, type LaunchVarContext } from './launch-commands'

type State = { active: boolean; stage: string; code?: number; error?: string }
type AndroidHost = { Android: { invoke<T>(plugin: string, command: string, args: object, options: { capability: string; timeoutMs?: number }): Promise<T> } }
// Android.invoke отклоняет таймауты больше пяти минут до вызова плагина.
const ANDROID_PLUGIN_MAX_TIMEOUT_MS = 300_000

function invoke<T>(command: string, args = {}) {
  if (!isAndroidPlatform) throw new Error('Android host required')
  return (Electrobun as unknown as AndroidHost).Android.invoke<T>('game-runtime', command, args, { capability: 'minecraft', timeoutMs:command === 'unpack-java' ? ANDROID_PLUGIN_MAX_TIMEOUT_MS : 30_000 })
}

let session: AbortController | undefined
export function openAndroidReader(article: object) {
  return invoke<boolean>('news-reader', article)
}

/** Нативное окно OAuth: возвращает URL callback или пустую строку при отмене. */
export function openAndroidAuthBrowser(url: string, redirectUri: string) {
  const target = new URL(url)
  if (target.protocol !== 'https:' || target.username || target.password) throw new Error('OAuth URL must use HTTPS')
  const redirect = new URL(redirectUri)
  if (redirect.protocol !== 'https:' &&
    !(redirect.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(redirect.hostname))) {
    throw new Error('Invalid OAuth redirect URI')
  }
  return (Electrobun as unknown as AndroidHost).Android.invoke<string>(
    'game-runtime', 'auth-browser',
    { url: target.href, redirectUri: redirect.href },
    { capability: 'minecraft', timeoutMs: ANDROID_PLUGIN_MAX_TIMEOUT_MS },
  )
}

export function openAndroidFolder(id = 'root') {
  return invoke<boolean>('open-folder', { id })
}

/** Создаёт pinned-ярлык сборки на домашнем экране Android. */
export function createAndroidShortcut(name: string, icon?: { base64: string }) {
  return invoke<boolean>('create-shortcut', { name, iconBase64: icon?.base64 ?? '' })
}

/** Забирает имя сборки, запущенной ярлыком (холодный или тёплый старт). */
export function pendingAndroidShortcut() {
  return invoke<string | null>('pending-shortcut')
}

/** Подписка на событие ярлыка, пришедшее в уже запущенное приложение. */
export function onAndroidShortcut(listener: (name: string) => void) {
  const api = (Electrobun as unknown as { Android?: { on<T>(plugin: string, event: string, callback: (data: T) => void): () => void } }).Android
  return api?.on<string>('game-runtime', 'shortcut', listener) ?? (() => {})
}

export function stageAndroidDocuments(uris: string[], directory: boolean) {
  return (Electrobun as unknown as AndroidHost).Android.invoke<string[]>('game-runtime','stage-documents',
    {uris,directory}, {capability:'minecraft',timeoutMs:ANDROID_PLUGIN_MAX_TIMEOUT_MS})
}

/** Чтение буфера вызывается только при действии вставки в агенте. */
export function androidClipboardFiles() {
  return invoke<Array<{name:string; dataUrl:string}>>('clipboard-files')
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

async function observe(controller: AbortController, output: Awaited<ReturnType<typeof openGameOutput>>, revision:number, readControls:() => Promise<object>, finishSession: () => Promise<void>, runPostLaunch: () => Promise<void>) {
  let state: State = { active: true, stage: 'starting' }
  let finished = false
  const finish = async () => {
    if (finished) return
    finished = true
    await finishSession().catch(error => logRuntimeDebug(`[Stats] ${String(error)}`))
    await runPostLaunch().catch(error => logRuntimeDebug(`[PostLaunch] ${String(error)}`))
  }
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
    await finish()
    sendToRenderer('minecraft:close', androidCloseInfo(state))
  } catch (error) {
    await finish()
    sendToRenderer('minecraft:data', String(error))
    sendToRenderer('minecraft:close', { code: 1, crashed: true })
  } finally {
    if (session === controller) { session = undefined; setAndroidActiveGameDirectory() }
  }
}

/** Мод TouchController подключается к прокси только из файлов mods/*.jar без суффикса отключения. */
async function touchControllerInstalled(gameDir: string) {
  const mods = join(gameDir, 'mods')
  const entries = await readdir(mods, { withFileTypes: true }).catch(error => { if (error.code === 'ENOENT') return []; throw error })
  for (const entry of entries) {
    if (!entry.isFile() || !/\.jar$/i.test(entry.name)) continue
    const info = await inspectArchive(join(mods, entry.name), { dependencies: true, nested: false }).catch(() => null)
    if (info?.dependencies?.modId === 'touchcontroller') return true
  }
  return false
}

type AndroidLaunchRequest = Parameters<typeof runLaunchWorker>[1] & {
  preLaunchCommand?: string
  postLaunchCommand?: string
  wrapperCommand?: string
  customEnv?: Record<string, string>
}

export async function launchAndroidGame(account: Parameters<typeof runLaunchWorker>[0], request: AndroidLaunchRequest) {
  if (session) throw new Error('Game already active')
  const controller = session = new AbortController()
  try {
    if (await invoke<boolean>('running')) throw new Error('Game already running')
    const { Xnlc, createLaunchAuth, OutputRelay, ensureRetroAuthInjector, cleanEnvForGame } = await loadXnlcModule()
    const gameDir = request.gameDir || (request.buildName ? getBuildIntentPath(request.buildName) : await getGameDir())
    setAndroidActiveGameDirectory(gameDir)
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
    const customEnv = sanitizeAndroidEnv(request.customEnv)
    const jvm = androidJvm(profile, options.javaArgs ?? await dbHelpers.getSetting('javaArgs'))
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
    const { listAndroidJava } = await import('./android-java')
    const selectedJava = profile.java.startsWith('custom-')
      ? (await listAndroidJava()).find(item => item.name === profile.java) : undefined
    if (profile.java.startsWith('custom-') && !selectedJava) throw new Error(`Android Java runtime not found: ${profile.java}`)
    const { selectedControls } = await import('../../lib/android-controls')
    const touchControllerMod = await touchControllerInstalled(gameDir)
    const readControls = async () => {
      const current = androidInstanceProfile(...await readProfile())
      return selectedControls(async key => dbHelpers.getSetting(key), buildId, current, readStartupTheme(), current.touchController && touchControllerMod)
    }
    const { resolutionMode, resolutionWidth, resolutionHeight, scale, orientation, fullscreen, refreshRate, requestMaxRefreshRate, sustained } = profile
    const display = { resolutionMode, resolutionWidth, resolutionHeight, scale, orientation, fullscreen, refreshRate, requestMaxRefreshRate, sustained }
    const { renderer, mobileGlues, sfpewRelaxedContext, vsyncInZink, zinkPreferSystemDriver, vulkanDriver, shaders } = profile
    const graphics = { mobileGlues, sfpewRelaxedContext, vsyncInZink, zinkPreferSystemDriver, vulkanDriver, shaders,
      version:request.mcVersion, directVulkan:false, textureSurface:false, probeVulkan:false, fpeMod:false }
    const turnip = !zinkPreferSystemDriver && vulkanDriver === 'default turnip'
    const core = new Xnlc({ gameDir, resourceDir, os: { os: 'linux', arch: 'arm64' }, android: {
      root, renderer, turnip,
      java: profile.java === 'auto' || selectedJava ? undefined : Number(profile.java),
      javaRuntime: selectedJava ? {name:selectedJava.name, home:join(root, 'runtimes', selectedJava.name), major:selectedJava.major} : undefined,
      async checkGraphics(clientJar) {
        const device = await deviceCapabilities(false)
        const metadata = await readArchiveEntryText(clientJar, 'version.json')
        const hasVulkan = !!metadata && JSON.parse(metadata).world_version >= 4883
        const options = await readFile(join(gameDir,'options.txt'),'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error })
        const backend = /^preferredGraphicsBackend:"?([a-z]+)"?\s*$/m.exec(androidOptions(options,request.mcVersion,api))?.[1]
        graphics.directVulkan = hasVulkan && backend === 'vulkan'
        graphics.textureSurface = hasVulkan && backend !== 'opengl'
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
    const launchVars: LaunchVarContext = {
      instName: request.buildName ?? request.mcVersion,
      instId: request.buildId ?? buildId,
      gameDir,
      javaPath: join(plan.paths.javaHome, 'bin', 'java'),
      mcVersion: request.mcVersion,
      loaderType: request.loaderType,
      loaderVersion: request.loaderVersion,
      javaArgs: jvm.jvmArgs.join(' '),
      accountName: account.username,
      accountUuid: account.uuid,
      accountAccessToken: (account as {accessToken?:string}).accessToken,
    }
    const instEnv = buildLaunchVars(launchVars)
    const planEnv = sanitizeAndroidEnv({ ...customEnv, ...instEnv })
    if (Object.keys(planEnv).length) plan.env = planEnv
    const gameEnv = { ...cleanEnvForGame(process.env as Record<string,string>), ...customEnv, ...instEnv }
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
      await applyAndroidFmlConfig(gameDir, request.mcVersion, api)
      controller.signal.throwIfAborted()
      const preLaunch = (request.preLaunchCommand ?? '').trim()
      if (preLaunch) {
        const result = await runLaunchCommand(preLaunch, launchVars, gameEnv, gameDir, controller.signal)
        if (result.code !== 0) {
          throw new Error(`Pre-launch command failed (code ${result.code})${result.error ? `: ${result.error}` : ''}`)
        }
      }
      controller.signal.throwIfAborted()
      await invoke('launch', { ...plan, output: output.paths, renderer, controls, display, graphics })
    } catch (error) {
      await output.close()
      throw error
    }
    const finishSession = startAndroidGameSession({buildId, buildName:request.buildName, mcVersion:request.mcVersion}, {
      setActive:setActiveGameSession, updatePlaytime:dbHelpers.updateBuildPlaytime,
      record:recordGameSession, notify:notifyStatsUpdated,
    })
    const runPostLaunch = async () => {
      const postLaunch = (request.postLaunchCommand ?? '').trim()
      if (!postLaunch) return
      const result = await runLaunchCommand(postLaunch, launchVars, gameEnv, gameDir)
      if (result.code !== 0) logRuntimeDebug(`[PostLaunch] Command exited with code ${result.code}${result.error ? `: ${result.error}` : ''}`)
    }
    sendToRenderer('minecraft:data', '[Launcher] Minecraft process started')
    void observe(controller, output, revision, readControls, finishSession, runPostLaunch)
    return { success: true }
  } catch (error) {
    if (session === controller) { session = undefined; setAndroidActiveGameDirectory() }
    throw error
  }
}
