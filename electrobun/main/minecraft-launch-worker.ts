import { createServer } from "node:http"
import { SERVICE_URLS } from "@xnlc/urls"
import { once } from "node:events"
import { toErrorMessage } from "./errors"
import fs from "fs"
import path from "path"
import { spawnSync } from "child_process"
import type { ChildProcess } from "child_process"
import type { LoaderType } from "@xnlc/core" with { "resolution-mode": "import" }
import type { WorkerLaunchPayload, WorkerMessage } from "@xnlc/types" with { "resolution-mode": "import" }
import { prepareInstanceStorageSync, resolveMinecraftResourcePath } from "./shared-game-cache"

let minecraftProcess: ChildProcess | null = null
let launchStarted = false

function normalizeJavaPath(javaPath?: string): string | undefined {
  if (!javaPath) return javaPath
  return javaPath.replace(/(^|[\\/])javaw\.exe$/i, "$1java.exe")
}

/**
 * Splits a raw JVM args string (e.g. "-Xmx4G -XX:+UseG1GC \"-Dfoo=bar baz\"")
 * into individual tokens, respecting double quotes.
 */
function parseExtraJvmArgs(rawArgs?: string): string[] {
  if (!rawArgs) return []
  const tokens: string[] = []
  const regex = /"([^"]*)"|(\S+)/g
  let match: RegExpExecArray | null
  while ((match = regex.exec(rawArgs)) !== null) {
    if (match[1] !== undefined) {
      if (match[1].trim()) tokens.push(match[1].trim())
    } else if (match[2] !== undefined) {
      tokens.push(match[2])
    }
  }
  return tokens
}

function getJavaBinaryCandidates(rootDir: string): string[] {
  const isWindows = process.platform === "win32"
  return [
    path.join(rootDir, "bin", isWindows ? "java.exe" : "java"),
    path.join(rootDir, "bin", "java"),
    path.join(rootDir, "bin", "java.exe"),
  ]
}

function resolveJavaBinaryPath(rootDir: string): string | null {
  for (const candidate of getJavaBinaryCandidates(rootDir)) {
    if (fs.existsSync(candidate)) return candidate
  }
  return null
}

type LaunchVarContext = {
  instName: string
  instId?: string
  gameDir: string
  javaPath: string
  mcVersion: string
  loaderType: string
  loaderVersion?: string
  javaArgs?: string
  accountName: string
  accountUuid?: string
  accountAccessToken?: string
}

/**
 * Substitutes environment-style placeholders ($VAR / ${VAR}) in
 * pre/post-launch commands, wrapper command and env values.
 * Matches the substitution semantics of the reference launcher:
 * a placeholder is replaced only when the variable has a non-empty value.
 */
function substituteLaunchVars(command: string, ctx: LaunchVarContext): string {
  const vars: Record<string, string> = {
    INST_NAME: ctx.instName,
    INST_ID: ctx.instId ?? ctx.instName,
    INST_DIR: ctx.gameDir,
    INST_MC_DIR: ctx.gameDir,
    INST_JAVA: ctx.javaPath,
    INST_JAVA_ARGS: ctx.javaArgs ?? "",
    NO_COLOR: "1",
    MINECRAFT_VERSION: ctx.mcVersion,
    MC_VERSION: ctx.mcVersion,
    LOADER_TYPE: ctx.loaderType,
    LOADER_VERSION: ctx.loaderVersion ?? "",
    AUTH_PLAYER_NAME: ctx.accountName,
    AUTH_UUID: ctx.accountUuid ?? "",
    AUTH_ACCESS_TOKEN: ctx.accountAccessToken ?? "",
  }
  return command.replace(/\$\{([A-Za-z0-9_]+)\}|\$([A-Za-z0-9_]+)/g, (match, braceKey, bareKey) => {
    const key = braceKey ?? bareKey
    const value = vars[key]
    return value ? value : match
  })
}

/**
 * Splits a command string into program + arguments, mirroring the
 * Commandline::splitArgs behavior of the reference launcher: whitespace
 * separates tokens, single/double quotes group tokens, backslash escapes
 * the next character inside quotes.
 */
/**
 * Разбор строки команды на аргументы.
 *
 * Обратный слэш — обычный символ пути, а не escape-последовательность: иначе
 * `"C:\path\to\file"` терял разделители и превращался в `C:pathtofile`. Кавычку
 * экранирует только нечётное число слэшей перед ней — как в правилах разбора
 * командной строки Windows.
 */
function splitCommandLine(input: string): string[] {
  const argv: string[] = []
  let current = ""
  let inQuotes: string | null = null
  let i = 0

  while (i < input.length) {
    const c = input[i]

    if (c === "\\") {
      let slashes = 0
      while (i < input.length && input[i] === "\\") {
        slashes += 1
        i += 1
      }
      const next = input[i]
      if (next === '"' || next === "'") {
        current += "\\".repeat(Math.floor(slashes / 2))
        if (slashes % 2 === 1) {
          current += next
          i += 1
        }
      } else {
        current += "\\".repeat(slashes)
      }
      continue
    }

    if (c === '"' || c === "'") {
      if (inQuotes === c) inQuotes = null
      else if (!inQuotes) inQuotes = c
      else current += c
      i += 1
      continue
    }

    if (!inQuotes && (c === " " || c === "\t")) {
      if (current.length > 0) {
        argv.push(current)
        current = ""
      }
      i += 1
      continue
    }

    current += c
    i += 1
  }

  if (current.length > 0) argv.push(current)
  return argv
}

function isBatchFile(program: string): boolean {
  return process.platform === "win32" && /\.(bat|cmd)$/i.test(program)
}

/**
 * Runs a command (pre/post-launch / wrapper) with placeholders substituted.
 * Like the reference launcher, the command is executed directly without a
 * shell; .bat/.cmd files on Windows are routed through cmd.exe.
 * Returns exit code and captured stderr.
 */
function runLaunchCommand(
  rawCommand: string,
  ctx: LaunchVarContext,
  env: Record<string, string>,
  cwd: string,
): { code: number; error?: string } {
  const command = substituteLaunchVars(rawCommand.trim(), ctx)
  if (!command) return { code: 0 }

  const argv = splitCommandLine(command)
  const program = argv.shift()
  if (!program) return { code: 0 }

  debug(`[Command] ${command}`)

  // Команду выполняем через шелл: иначе не работают перенаправления и пайпы, а
  // кавычки в путях ломались — cmd получал токены по отдельности, переэкранировал
  // их и падал с «syntax is incorrect» (при этом код считался успешным).
  try {
    const result = process.platform === "win32"
      ? spawnSync(command, {
          cwd,
          env,
          encoding: "utf-8",
          shell: true,
          timeout: 10 * 60 * 1000,
          stdio: ["inherit", "pipe", "pipe"],
        })
      : spawnSync("/bin/sh", ["-c", command], {
          cwd,
          env,
          encoding: "utf-8",
          shell: false,
          timeout: 10 * 60 * 1000,
          stdio: ["inherit", "pipe", "pipe"],
        })
    if (result.status !== 0) {
      const stderr = (result.stderr ?? "").trim()
      if (stderr) debug(`[Command] stderr: ${stderr}`)
      debug(`[Command] exited with code ${result.status}`)
      return { code: result.status ?? 1, error: stderr || `Command exited with code ${result.status}` }
    }
    return { code: 0 }
  } catch (error) {
    return { code: 1, error: toErrorMessage(error) }
  }
}

function prependToPathEnv(dirPath: string): boolean {
  const normalized = path.normalize(dirPath)
  const currentPath = process.env.PATH ?? process.env.Path ?? ""
  const entries = currentPath
    .split(path.delimiter)
    .map((entry) => entry.trim())
    .filter(Boolean)
  const compare = (value: string) => process.platform === "win32"
    ? path.normalize(value).toLowerCase()
    : path.normalize(value)

  if (entries.some((entry) => compare(entry) === compare(normalized))) {
    return false
  }

  const nextPath = [normalized, ...entries].join(path.delimiter)
  process.env.PATH = nextPath
  process.env.Path = nextPath
  return true
}

function attachJavaToProcessEnv(javaPath?: string): boolean {
  const normalizedJavaPath = normalizeJavaPath(javaPath)
  if (!normalizedJavaPath || normalizedJavaPath === "java" || !fs.existsSync(normalizedJavaPath)) {
    return false
  }

  const javaBinDir = path.dirname(normalizedJavaPath)
  const javaHome = path.dirname(javaBinDir)
  const addedToPath = prependToPathEnv(javaBinDir)
  process.env.JAVA_HOME = javaHome
  return addedToPath
}

function seedKnownJavaRuntimes(gameDir: string, requestedJavaPath?: string): string[] {
  const addedSources: string[] = []

  if (attachJavaToProcessEnv(requestedJavaPath)) {
    addedSources.push("requested-java")
  }

  const runtimesDir = path.join(gameDir, "runtime")
  if (!fs.existsSync(runtimesDir)) {
    return addedSources
  }

  for (const entry of fs.readdirSync(runtimesDir)) {
    const javaBinary = resolveJavaBinaryPath(path.join(runtimesDir, entry))
    if (!javaBinary) continue
    if (attachJavaToProcessEnv(javaBinary)) {
      addedSources.push(`runtime:${entry}`)
    }
  }

  return addedSources
}

function killMinecraftProcess(): void {
  if (!minecraftProcess || minecraftProcess.killed) return

  if (process.platform === "win32" && minecraftProcess.pid) {
    try {
      spawnSync("taskkill", ["/F", "/T", "/PID", String(minecraftProcess.pid)])
      return
    } catch {
      // fall through to .kill()
    }
  }

  try {
    minecraftProcess.kill("SIGTERM")
  } catch {
    // ignore
  }
}

function send(message: WorkerMessage): void {
  try {
    process.send?.(message)
  } catch {
    // ignore
  }
}

function debug(message: string): void {
  send({ type: "worker-debug", message })
}

function formatUnknownError(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? error.message
  }
  return String(error)
}

function resolveRetroAuthServer(accountType?: string): string {
  if (accountType === "elyby") {
    return "ely.by"
  }

  return SERVICE_URLS.xnSkins
}

async function resolveRequiredJavaVersionForPayload(xnlc: unknown, payload: WorkerLaunchPayload): Promise<number | null> {
  if (payload.options.loaderType === "custom") {
    return null
  }

  try {
    const w = xnlc as any
    const baseVersionJson = await w.versionResolver.resolveVersion(payload.options.mcVersion, w.osInfo)
    return w.getRequiredJavaVersion(baseVersionJson, {
      mcVersion: payload.options.mcVersion,
      loaderType: payload.options.loaderType,
      loaderVersion: payload.options.loaderVersion,
    })
  } catch (error) {
    debug(`Failed to resolve required Java version early: ${formatUnknownError(error)}`)
    return null
  }
}

async function prepareJavaEnvironmentForInstallers(xnlc: unknown, payload: WorkerLaunchPayload, javaPath?: string): Promise<void> {
  const seeded = seedKnownJavaRuntimes(payload.gameDir, javaPath)
  if (seeded.length > 0) {
    debug(`Seeded Java PATH entries from ${seeded.join(", ")}`)
  }

  if (payload.options.loaderType === "custom") {
    return
  }

  try {
    const w = xnlc as any
    const baseVersionJson = await w.versionResolver.resolveVersion(payload.options.mcVersion, w.osInfo)
    const requiredJavaVersion = w.getRequiredJavaVersion(baseVersionJson, {
      mcVersion: payload.options.mcVersion,
      loaderType: payload.options.loaderType,
      loaderVersion: payload.options.loaderVersion,
    })
    debug(`Preparing installer Java runtime version=${requiredJavaVersion}`)

    const javaRuntime = await w.javaManager.findOrDownloadJava(
      requiredJavaVersion,
      javaPath,
      (percent: number) => send({
        type: "java-progress",
        progress: {
          type: "download",
          percent,
          message: `Preparing Java ${requiredJavaVersion}...`,
        },
      }),
    )

    if (attachJavaToProcessEnv(javaRuntime.path)) {
      debug(`Added resolved Java runtime to PATH: ${javaRuntime.path}`)
    } else {
      debug(`Resolved Java runtime ready: ${javaRuntime.path}`)
    }
  } catch (error) {
    debug(`Failed to pre-resolve Java runtime: ${formatUnknownError(error)}`)
  }
}

process.on("uncaughtException", (error) => {
  debug(`uncaughtException: ${formatUnknownError(error)}`)
})

process.on("unhandledRejection", (reason) => {
  debug(`unhandledRejection: ${formatUnknownError(reason)}`)
})

process.on("warning", (warning) => {
  debug(`process warning: ${formatUnknownError(warning)}`)
})

type XnlcLaunchProgress = {
  type?: string
  installationPhase?: string
  fileName?: string
  file?: string
  downloaded?: number
  downloadedBytes?: number
  total?: number
  percent?: number
  currentFile?: string | number
  totalFiles?: number
}

async function launchMinecraft(payload: WorkerLaunchPayload): Promise<void> {
  debug(`Worker launch request: ${payload.options.loaderType} ${payload.options.mcVersion}${payload.options.loaderVersion ? ` (${payload.options.loaderVersion})` : ""}`)
  debug(`Worker environment: platform=${process.platform} arch=${process.arch} pid=${process.pid} cwd=${process.cwd()} node=${process.versions.node}`)
  debug(`Worker gameDir: ${payload.gameDir}`)
  debug(`Worker options: ${JSON.stringify({
    memoryMin: payload.options.memoryMin,
    memoryMax: payload.options.memoryMax,
    width: payload.options.width,
    height: payload.options.height,
    javaPath: payload.options.javaPath ?? "",
    retroauthEnabled: payload.options.retroauthEnabled ?? false,
    useBmclapi: payload.options.useBmclapi ?? false,
  })}`)

  const { Xnlc, createLaunchAuth, OutputRelay, applyBmclapiEnv, cleanEnvForGame } = await import("@xnlc/core")

  if (payload.options.useBmclapi) {
    debug("BMCLAPI enabled: overriding download URLs")
    applyBmclapiEnv()
  }
  const resourceDir = prepareInstanceStorageSync(payload.gameDir)
  const javaPath = normalizeJavaPath(resolveMinecraftResourcePath(payload.options.javaPath, payload.gameDir, resourceDir))
  const defaultJvmArgs: string[] = []

  // Инстанс читает игру, библиотеки, ресурсы и Java из собственного каталога.

  const xnlc = new Xnlc({
    gameDir: payload.gameDir,
    resourceDir,
    javaRoot: payload.gameDir,
    customVersionsDir: path.join(resourceDir, "versions"),
    defaultJvmArgs,
    javaPath,
  })
  xnlc.javaRunner.setPipeOutputToConsole(true)
  debug("XNLC instance created and java runner configured to pipe output")
  if (payload.options.lwjglVersion) {
    xnlc.setLwjglVersionOverride(payload.options.lwjglVersion)
    debug(`LWJGL override: ${payload.options.lwjglVersion}`)
  }
  const requiredJavaVersion = await resolveRequiredJavaVersionForPayload(xnlc, payload)
  if (requiredJavaVersion !== null) {
    debug(`Early required Java version resolved: ${requiredJavaVersion}`)
  }

  if (payload.options.retroauthEnabled) {
    try {
      const { ensureRetroAuthInjector } = await import("@xnlc/core")
      const retroauthPath = await ensureRetroAuthInjector(payload.gameDir)
      const palette = payload.options.retroauthTheme
      if (palette && /^v1(:[a-f0-9]{6}){7}$/i.test(palette)) defaultJvmArgs.push("-Dretroauth.theme=" + palette)
      const retroauthServer = resolveRetroAuthServer(payload.account?.type)
      if ((requiredJavaVersion ?? 8) >= 9) {
        defaultJvmArgs.push(
          "--add-opens=java.base/sun.net.www.protocol.https=ALL-UNNAMED",
          "--add-opens=java.base/sun.net.www.protocol.http=ALL-UNNAMED",
          "--add-opens=java.base/java.lang=ALL-UNNAMED",
          "--add-opens=java.base/java.util=ALL-UNNAMED",
        )
      }
      defaultJvmArgs.push(`-javaagent:${retroauthPath}=${retroauthServer}`)
      debug(`RetroAuth javaagent: ${retroauthPath}=${retroauthServer}`)
      if ((requiredJavaVersion ?? 8) < 9) {
        debug("Skipping RetroAuth --add-opens flags for legacy Java runtime")
      }
    } catch (error) {
      debug(`Failed to ensure RetroAuth: ${toErrorMessage(error)}`)
    }
  }

  if (payload.options.authlibInjector) {
    try {
      const { injectorPath, serverUrl, prefetchedMetadata } = payload.options.authlibInjector
      defaultJvmArgs.push(`-javaagent:${injectorPath}=${serverUrl}`)
      defaultJvmArgs.push("-Dauthlibinjector.side=client")
      if (prefetchedMetadata) {
        defaultJvmArgs.push(`-Dauthlibinjector.yggdrasil.prefetched=${prefetchedMetadata}`)
      }
      debug(`Authlib-Injector javaagent configured: ${injectorPath}=${serverUrl}`)
    } catch (error) {
      debug(`Failed to configure Authlib-Injector: ${toErrorMessage(error)}`)
    }
  }

  await prepareJavaEnvironmentForInstallers(xnlc, payload, javaPath)

  // Offline username override: allow launching with a custom nickname regardless
  // of the stored offline account name.
  const launchAccount = (payload.options.offlineUsername && payload.account.type === "offline")
    ? { ...payload.account, username: payload.options.offlineUsername }
    : payload.account

  const auth = createLaunchAuth(launchAccount)
  debug(`Auth prepared for ${launchAccount.type}:${launchAccount.username}`)
  if (payload.options.javaPath && javaPath !== payload.options.javaPath) {
    debug(`Normalized Java runtime from ${payload.options.javaPath} to ${javaPath}`)
  }
  launchStarted = true

  const extraJvmArgs = parseExtraJvmArgs((payload.options as { javaArgs?: string }).javaArgs)
  debug(`Extra JVM args (${extraJvmArgs.length}): ${extraJvmArgs.join(" ")}`)
  if (launchAccount.type === "offline" && auth.mode === "offline" && payload.options.mcVersion === "1.16.5"
    && !payload.options.customVersionPath && !payload.options.authlibInjector && !payload.options.retroauthEnabled) {
    extraJvmArgs.push(...await startOffline1165Privileges())
  }

  const launchVarContext: LaunchVarContext = {
    instName: payload.options.buildName ?? payload.options.mcVersion,
    instId: payload.options.buildId,
    gameDir: payload.gameDir,
    javaPath: javaPath || "java",
    mcVersion: payload.options.mcVersion,
    loaderType: payload.options.loaderType,
    loaderVersion: payload.options.loaderVersion,
    javaArgs: extraJvmArgs.join(" "),
    accountName: launchAccount.username,
    accountUuid: launchAccount.uuid,
    accountAccessToken: launchAccount.accessToken,
  }

  // Game process environment: system env (with JAVA_*/LAUNCHER_* stripped, as the
  // reference launcher does in CleanEnviroment()) + custom env + INST_* variables.
  const instEnv: Record<string, string> = {}
  for (const [key, value] of Object.entries({
    INST_NAME: launchVarContext.instName,
    INST_ID: launchVarContext.instId ?? launchVarContext.instName,
    INST_DIR: launchVarContext.gameDir,
    INST_MC_DIR: launchVarContext.gameDir,
    INST_JAVA: launchVarContext.javaPath,
    INST_JAVA_ARGS: launchVarContext.javaArgs ?? "",
    NO_COLOR: "1",
  })) {
    if (value) instEnv[key] = value
  }
  const gameEnv = {
    ...cleanEnvForGame(process.env as Record<string, string>),
    ...payload.options.customEnv,
    ...instEnv,
  }

  // Pre-launch command: runs before the game process starts. Aborts launch on non-zero exit.
  const preLaunchCommand = (payload.options.preLaunchCommand ?? "").trim()
  if (preLaunchCommand) {
    debug(`[PreLaunch] Running pre-launch command`)
    const preResult = runLaunchCommand(preLaunchCommand, launchVarContext, gameEnv, payload.gameDir)
    if (preResult.code !== 0) {
      const errorMessage = `Pre-launch command failed (code ${preResult.code})${preResult.error ? `: ${preResult.error}` : ""}`
      debug(`[PreLaunch] ${errorMessage}`)
      send({ type: "error", error: errorMessage })
      process.exit(1)
      return
    }
    debug(`[PreLaunch] Pre-launch command completed successfully`)
  }

  // Quick Play поддерживается только начиная с 23w14a / 1.20.
  const extraGameArgs: string[] = []
  const quickPlayLogDir = path.join(payload.gameDir, "logs", "quick_play")
  const { getQuickPlayArguments } = await import("@xnlc/core/game-features")
  const quickPlayArgs = getQuickPlayArguments(payload.options.mcVersion, {
    path: quickPlayLogDir,
    singleplayer: payload.options.quickPlaySingleplayer,
    multiplayer: payload.options.quickPlayMultiplayer,
  })
  extraGameArgs.push(...quickPlayArgs)
  if (quickPlayArgs.length) debug(`Quick Play: ${quickPlayArgs.join(" ")}`)

  // Аргументы разрешения формирует LaunchBuilder из стандартных полей.
  const windowWidth = payload.options.width
  const windowHeight = payload.options.height
  if (typeof windowWidth === "number" && windowWidth > 0 && typeof windowHeight === "number" && windowHeight > 0) {
    debug(`Window size: ${Math.round(windowWidth)}x${Math.round(windowHeight)}`)
  }

  debug("Calling XNLC launch pipeline")
  const launchResult = await xnlc.launch(
    {
      mcVersion: payload.options.mcVersion,
      loaderType: payload.options.loaderType as LoaderType,
      loaderVersion: payload.options.loaderVersion,
      customVersionPath: resolveMinecraftResourcePath(payload.options.customVersionPath, payload.gameDir, resourceDir),
    },
    auth,
    {
      javaPath,
      jvmArgs: extraJvmArgs,
      memoryMin: payload.options.memoryMin,
      memoryMax: payload.options.memoryMax,
      width: payload.options.width,
      height: payload.options.height,
      gameArgs: extraGameArgs,
      env: gameEnv,
      wrapperCommand: substituteLaunchVars((payload.options.wrapperCommand ?? "").trim(), launchVarContext) || undefined,
      customJar: payload.options.customJar,
      jarMods: payload.options.jarMods,
    },
    (progress: XnlcLaunchProgress) => {
      send({
        type: "progress",
        progress: {
          type: progress.type,
          installationPhase: progress.installationPhase,
          fileName: progress.fileName ?? progress.file ?? "",
          downloaded: progress.downloaded ?? progress.downloadedBytes ?? 0,
          total: progress.total ?? 0,
          percent: progress.percent === undefined ? undefined : Number(progress.percent),
          downloadedBytes: progress.downloadedBytes,
          currentFile: typeof progress.currentFile === "number" ? progress.currentFile : undefined,
          totalFiles: progress.totalFiles,
        },
      })
    },
  )

  debug("XNLC launch pipeline resolved")
  minecraftProcess = launchResult?.process ?? null
  if (!minecraftProcess) {
    send({ type: "error", error: "Minecraft process was not created" })
    return
  }

  send({ type: "started", pid: minecraftProcess.pid })
  debug(`Minecraft process started with pid ${minecraftProcess.pid ?? "unknown"}`)

  const stdoutRelay = new OutputRelay("stdout", send)
  const stderrRelay = new OutputRelay("stderr", send)

  minecraftProcess.stdout?.on("data", (chunk: Buffer | string) => {
    stdoutRelay.push(chunk)
  })

  minecraftProcess.stderr?.on("data", (chunk: Buffer | string) => {
    stderrRelay.push(chunk)
  })

  minecraftProcess.once("close", (code) => {
    stdoutRelay.flush()
    stderrRelay.flush()
    debug(`Minecraft process closed with code ${typeof code === "number" ? code : 0}`)
    void (async () => {
      // Post-launch command: runs after the game exits (placeholders supported).
      const postLaunchCommand = (payload.options.postLaunchCommand ?? "").trim()
      if (postLaunchCommand) {
        debug(`[PostLaunch] Running post-launch command`)
        const postResult = runLaunchCommand(postLaunchCommand, launchVarContext, gameEnv, payload.gameDir)
        if (postResult.code !== 0) {
          debug(`[PostLaunch] Post-launch command exited with code ${postResult.code}${postResult.error ? `: ${postResult.error}` : ""}`)
        }
      }
      send({ type: "close", code: typeof code === "number" ? code : 0 })
      // Give IPC time to deliver before exiting
      setTimeout(() => process.exit(0), 100)
    })()
  })

  minecraftProcess.once("error", (error) => {
    const errorMessage = toErrorMessage(error)
    debug(`Minecraft process error: ${errorMessage}`)
    send({ type: "error", error: errorMessage })
  })
}

/** Authlib 2.1.28 запрашивает /privileges даже с офлайн-сессией. */
async function startOffline1165Privileges() {
  const server = createServer((request, response) => {
    if (request.method !== "GET" || request.url !== "/privileges" || request.headers.authorization !== "Bearer 0") {
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
      privileges: {
        onlineChat: { enabled: true },
        multiplayerServer: { enabled: true },
        multiplayerRealms: { enabled: false },
      },
    }))
  })
  const ready = once(server, "listening")
  server.listen(0, "127.0.0.1")
  await ready
  server.unref()
  const address = server.address()
  if (!address || typeof address === "string") {
    server.close()
    throw new Error("Offline privileges server has no TCP address")
  }
  return [
    "-Dminecraft.api.auth.host=https://authserver.mojang.com",
    "-Dminecraft.api.account.host=https://api.mojang.com",
    "-Dminecraft.api.session.host=https://sessionserver.mojang.com",
    `-Dminecraft.api.services.host=http://127.0.0.1:${address.port}`,
  ]
}

process.on("message", async (msg: unknown) => {
  const message = msg as { type: string; payload?: WorkerLaunchPayload } | null
  if (!message) return

  if (message.type === "stop") {
    killMinecraftProcess()

    if (minecraftProcess && !minecraftProcess.killed) {
      // Don't exit immediately — wait for the close event to fire naturally,
      // which sends { type: "close" } to the main process so the UI updates.
      setTimeout(() => process.exit(0), 5000)
      return
    }

    // No Minecraft process to wait for — main process needs a close event.
    // Send it ourselves so the UI resets properly.
    send({ type: "close", code: -1 })
    setTimeout(() => process.exit(0), 100)
  }

  if (message.type !== "launch") {
    return
  }

  if (!message.payload) return

  try {
    await launchMinecraft(message.payload)
  } catch (error) {
    const errorMessage = toErrorMessage(error)
    debug(`Worker launch failed: ${errorMessage}`)
    send({ type: "error", error: errorMessage })
    process.exit(1)
  }
})

process.on("disconnect", () => {
  debug(`Worker disconnect received launchStarted=${String(launchStarted)} hasMinecraftProcess=${String(!!minecraftProcess)}`)
  if (!launchStarted || !minecraftProcess) {
    process.exit(0)
  }
})
