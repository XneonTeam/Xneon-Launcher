import { spawn } from "node:child_process"

export type LaunchVarContext = {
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

export function buildLaunchVars(input: LaunchVarContext): Record<string, string> {
  return {
    INST_NAME: input.instName,
    INST_ID: input.instId ?? input.instName,
    INST_DIR: input.gameDir,
    INST_MC_DIR: input.gameDir,
    INST_JAVA: input.javaPath,
    INST_JAVA_ARGS: input.javaArgs ?? "",
    NO_COLOR: "1",
    MINECRAFT_VERSION: input.mcVersion,
    MC_VERSION: input.mcVersion,
    LOADER_TYPE: input.loaderType,
    LOADER_VERSION: input.loaderVersion ?? "",
    AUTH_PLAYER_NAME: input.accountName,
    AUTH_UUID: input.accountUuid ?? "",
    AUTH_ACCESS_TOKEN: input.accountAccessToken ?? "",
  }
}

/** Подстановка $VAR / ${VAR}; пустые значения оставляют плейсхолдер как есть. */
export function substituteLaunchVars(command: string, ctx: LaunchVarContext): string {
  const vars = buildLaunchVars(ctx)
  return command.replace(/\$\{([A-Za-z0-9_]+)\}|\$([A-Za-z0-9_]+)/g, (match, braceKey, bareKey) => {
    const key = braceKey ?? bareKey
    const value = vars[key]
    return value ? value : match
  })
}

export async function runLaunchCommand(
  rawCommand: string,
  ctx: LaunchVarContext,
  env: Record<string, string>,
  cwd: string,
  signal?: AbortSignal,
): Promise<{ code: number; error?: string }> {
  const command = substituteLaunchVars(rawCommand.trim(), ctx)
  if (!command) return { code: 0 }
  if (signal?.aborted) return { code: 1, error: "Command cancelled" }
  return await new Promise(resolve => {
    let reason = ""
    let child: ReturnType<typeof spawn>
    try {
      const android = process.platform === "android" || process.env.ELECTROBUN_HOST_BRIDGE === "1"
      child = process.platform === "win32" && !android
        ? spawn(command, { cwd, env, shell: true, stdio: "ignore" })
        : spawn(android ? "/system/bin/sh" : "/bin/sh", ["-c", command], { cwd, env, stdio: "ignore" })
    } catch {
      resolve({ code: 1, error: "Could not start command" })
      return
    }
    const stop = (message: string) => { reason = message; child.kill() }
    const abort = () => stop("Command cancelled")
    const timer = setTimeout(() => stop("Command timed out"), 10 * 60 * 1000)
    signal?.addEventListener("abort", abort, { once: true })
    if (signal?.aborted) abort()
    const finish = (code: number | null) => {
      clearTimeout(timer)
      signal?.removeEventListener("abort", abort)
      resolve(reason ? { code: 1, error: reason } : { code: code ?? 1 })
    }
    child.once("error", () => { reason = "Could not start command"; finish(1) })
    child.once("close", finish)
  })
}

const reservedEnvKeys = new Set(["PATH", "LD_LIBRARY_PATH", "LD_PRELOAD", "JAVA_HOME", "TMPDIR", "HOME"])
const reservedEnvPrefixes = [
  "DALVIK_", "POJAV", "LIBGL_", "MESA_", "SDL_", "SFPEW_", "DRIVER_", "MG_",
  "TOUCH_CONTROLLER", "ANDROID_", "JNA_",
]

/** Пользовательское окружение Android-игры: безопасные KEY=VALUE без служебных переменных рантайма. */
export function sanitizeAndroidEnv(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  const entries = Object.entries(value as Record<string, unknown>)
  const result: Record<string, string> = {}
  let count = 0
  for (const [key, raw] of entries) {
    if (count >= 128) break
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(key) || reservedEnvKeys.has(key) ||
        reservedEnvPrefixes.some(prefix => key.startsWith(prefix))) continue
    if (typeof raw !== "string" || raw.length > 4096 || raw.includes("\0")) continue
    result[key] = raw
    count++
  }
  return result
}
