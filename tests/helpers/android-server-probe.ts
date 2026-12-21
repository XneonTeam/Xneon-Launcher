import assert from "node:assert/strict"
import { appendFileSync, existsSync } from "node:fs"
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { mock } from "bun:test"

process.env.ELECTROBUN_HOST_BRIDGE = "1"

type InvokeCall = { command: string; args: any; options: any }
type ServerState = { stage: string; active: boolean; pid?: number; code?: number; error?: string }

let invocations: InvokeCall[] = []
let handler: (command: string, args: any, options: any) => any = () => { throw new Error("unexpected Android invoke") }

mock.module("electrobun/main", () => ({
  default: {
    Android: {
      invoke: async (_plugin: string, command: string, args: any, options: any) => {
        invocations.push({ command, args, options })
        return await handler(command, args, options)
      },
    },
  },
}))

const server = await import("../../electrobun/main/android-server.ts")

async function withRoot(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "xn-android-server-"))
  const previous = { files: process.env.ELECTROBUN_ANDROID_FILES_DIR, storage: process.env.ELECTROBUN_ANDROID_STORAGE }
  process.env.ELECTROBUN_ANDROID_FILES_DIR = root
  delete process.env.ELECTROBUN_ANDROID_STORAGE
  try {
    await run(root)
  } finally {
    if (previous.files === undefined) delete process.env.ELECTROBUN_ANDROID_FILES_DIR
    else process.env.ELECTROBUN_ANDROID_FILES_DIR = previous.files
    if (previous.storage === undefined) delete process.env.ELECTROBUN_ANDROID_STORAGE
    else process.env.ELECTROBUN_ANDROID_STORAGE = previous.storage
    await rm(root, { recursive: true, force: true })
  }
}

async function waitFor(check: () => boolean, timeout = 3000) {
  const deadline = Date.now() + timeout
  while (!check()) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for Android server event")
    await Bun.sleep(10)
  }
}

// 1. Пути, версии Java и метрики.
{
  process.env.ELECTROBUN_ANDROID_FILES_DIR = "/files"
  process.env.ELECTROBUN_ANDROID_STORAGE = "/storage"
  assert.equal(server.androidFilesDir(), "/files")
  delete process.env.ELECTROBUN_ANDROID_FILES_DIR
  assert.equal(server.androidFilesDir(), "/storage")
  delete process.env.ELECTROBUN_ANDROID_STORAGE
  assert.throws(() => server.androidFilesDir(), /Android files directory/)

  for (const major of [8, 17, 21, 25]) {
    assert.equal(server.androidJavaMajor(`/root/runtimes/jre-${major}`), major)
    assert.equal(server.androidJavaMajor(`C:\\root\\runtimes\\jre-${major}\\bin\\java`), major)
  }
  assert.throws(() => server.androidJavaMajor("/root/runtimes/jre-11"), /Unsupported/)
  assert.throws(() => server.androidJavaMajor("java"), /Unsupported/)

  invocations = []
  handler = () => ({ cpuMilliseconds: 120, workingSetBytes: 64 * 1024 * 1024 })
  assert.deepEqual(await server.readAndroidServerMetrics(1), { cpuMilliseconds: 120, workingSetBytes: 64 * 1024 * 1024 })
  for (const bad of [
    { cpuMilliseconds: "1", workingSetBytes: 10 },
    { cpuMilliseconds: 1, workingSetBytes: -1 },
    { cpuMilliseconds: Number.NaN, workingSetBytes: 1 },
    null,
  ]) {
    handler = () => bad
    assert.equal(await server.readAndroidServerMetrics(1), null)
  }
  handler = () => ({ cpuMilliseconds: 0, workingSetBytes: 0 })
  assert.deepEqual(await server.readAndroidServerMetrics(1), { cpuMilliseconds: 0, workingSetBytes: 0 })
  assert.deepEqual(invocations.map(call => call.command), ["server-metrics", "server-metrics", "server-metrics", "server-metrics", "server-metrics", "server-metrics"])
  assert.equal(invocations[0].options.capability, "minecraft")
  assert.equal(invocations[0].options.timeoutMs, 30000)
}

// 2. spawnAndroidServer: ранний вывод буферизуется, команды идут через server-command, watcher завершает handle.
await withRoot(async root => {
  const javaHome = join(root, "xneonlauncher", "minecraft", "android", "runtimes", "jre-21")
  const serverDir = join(root, "servers", "srv")
  await mkdir(javaHome, { recursive: true })
  await mkdir(serverDir, { recursive: true })
  invocations = []
  let state: ServerState = { stage: "idle", active: false }
  let plan: any
  const commands: string[] = []
  handler = (command, args) => {
    if (command === "server-start") {
      plan = args
      assert.equal(args.schema, 1)
      assert.equal(args.java, 21)
      assert.equal(args.javaHome, javaHome)
      assert.equal(args.serverDir, serverDir)
      assert.equal(args.title, "Fixture Server")
      assert.deepEqual(args.args, ["-Xmx1G", "-jar", "server.jar", "nogui"])
      assert.equal(existsSync(args.output.stdout), true)
      assert.equal(existsSync(args.output.stderr), true)
      appendFileSync(args.output.stdout, "early\n")
      appendFileSync(args.output.stderr, "early-err\n")
      state = { stage: "initializing", active: true, pid: 4343 }
      return true
    }
    if (command === "server-status") return { ...state, active: state.active }
    if (command === "server-command") { commands.push(args.command); return true }
    if (command === "server-kill") { state = { stage: "stopped", active: false, code: 143 }; return true }
    throw new Error(`unexpected ${command}`)
  }
  const events: string[] = []
  const handle = await server.spawnAndroidServer({
    javaPath: javaHome,
    args: ["-Xmx1G", "-jar", "server.jar", "nogui"],
    cwd: serverDir,
    heapMb: 1024,
    title: "Fixture Server",
  })
  assert.equal(handle.pid, 4343)
  handle.onStdout(text => events.push(`out:${text}`))
  handle.onStderr(text => events.push(`err:${text}`))
  handle.onExit((code, signal) => events.push(`exit:${code}:${signal}`))
  assert.deepEqual(events.sort(), ["err:early-err\n", "out:early\n"])
  events.length = 0

  await handle.write("say hello\r\n")
  assert.deepEqual(commands, ["say hello"])
  await handle.write("list")
  assert.deepEqual(commands, ["say hello", "list"])

  appendFileSync(plan.output.stdout, "later\n")
  appendFileSync(plan.output.stderr, "late-err\n")
  state = { stage: "exited", active: false, pid: 4343, code: 0 }
  await waitFor(() => events.some(event => event.startsWith("exit:")))
  assert.ok(events.includes("out:later\n"))
  assert.ok(events.includes("err:late-err\n"))
  assert.ok(events.includes("exit:0:null"))
  assert.equal(invocations.some(call => call.command === "server-kill"), false)
  assert.deepEqual((await readdir(root)).filter(name => name.startsWith("server-output-")), [])
})

// 3. spawnAndroidServer: ошибка запуска убивает сервис и убирает временный вывод.
await withRoot(async root => {
  const javaHome = join(root, "xneonlauncher", "minecraft", "android", "runtimes", "jre-17")
  const serverDir = join(root, "srv")
  await mkdir(javaHome, { recursive: true })
  await mkdir(serverDir, { recursive: true })
  invocations = []
  let killed = 0
  handler = (command, args) => {
    if (command === "server-start") {
      assert.equal(args.java, 17)
      return true
    }
    if (command === "server-status") return { stage: "failed", active: false, code: 31, error: "boom" }
    if (command === "server-kill") { killed++; return true }
    throw new Error(`unexpected ${command}`)
  }
  await assert.rejects(server.spawnAndroidServer({
    javaPath: javaHome,
    args: ["-jar", "server.jar"],
    cwd: serverDir,
    heapMb: 1024,
    title: "Broken",
  }), /boom/)
  assert.equal(killed, 1)
  assert.deepEqual((await readdir(root)).filter(name => name.startsWith("server-output-")), [])
})

// 4. runAndroidJava: план, построчные логи и успешное завершение.
await withRoot(async root => {
  const javaHome = join(root, "xneonlauncher", "minecraft", "android", "runtimes", "jre-21")
  const cwd = join(root, "servers", "srv")
  await mkdir(javaHome, { recursive: true })
  await mkdir(cwd, { recursive: true })
  invocations = []
  let state: ServerState = { stage: "idle", active: false }
  handler = (command, args) => {
    if (command === "server-start") {
      assert.deepEqual(args.args, [
        "-Xmx768m", "-Dfile.encoding=UTF-8", "-Dstdout.encoding=UTF-8", "-Dstderr.encoding=UTF-8",
        "-jar", "installer.jar", "--installServer",
      ])
      assert.equal(args.title, "Server installer")
      appendFileSync(args.output.stderr, "first\npartial")
      state = { stage: "starting", active: true }
      setTimeout(() => {
        appendFileSync(args.output.stderr, " line\nlast")
        state = { stage: "exited", active: false, code: 0 }
      }, 30)
      return true
    }
    if (command === "server-status") return { ...state, active: state.active }
    if (command === "server-kill") { state = { stage: "stopped", active: false, code: 143 }; return true }
    throw new Error(`unexpected ${command}`)
  }
  const lines: string[] = []
  await server.runAndroidJava({
    javaPath: javaHome,
    args: ["-jar", "installer.jar", "--installServer"],
    cwd,
    timeout: 5000,
    onLog: line => lines.push(line),
    heapMb: 768,
  })
  assert.deepEqual(lines, ["first", "partial line", "last"])
  assert.equal(invocations.some(call => call.command === "server-kill"), false)

  invocations = []
  let secondArgs: string[] = []
  state = { stage: "idle", active: false }
  handler = (command, args) => {
    if (command === "server-start") {
      secondArgs = args.args
      state = { stage: "exited", active: false, code: 0 }
      return true
    }
    if (command === "server-status") return { ...state, active: state.active }
    throw new Error(`unexpected ${command}`)
  }
  await server.runAndroidJava({ javaPath: javaHome, args: ["-Xmx2G", "-version"], cwd, timeout: 5000 })
  assert.equal(secondArgs.filter(arg => arg.startsWith("-Xmx")).length, 1)
  assert.ok(secondArgs.includes("-Xmx2G"))
  assert.equal(secondArgs.at(-1), "-version")
})

// 5. runAndroidJava: ошибка и таймаут.
await withRoot(async root => {
  const javaHome = join(root, "xneonlauncher", "minecraft", "android", "runtimes", "jre-17")
  const cwd = join(root, "srv")
  await mkdir(javaHome, { recursive: true })
  await mkdir(cwd, { recursive: true })
  invocations = []
  let state: ServerState = { stage: "idle", active: false }
  handler = (command, args) => {
    if (command === "server-start") {
      appendFileSync(args.output.stderr, "working\n")
      state = { stage: "starting", active: true }
      setTimeout(() => {
        state = { stage: "failed", active: false, code: 31, error: "boom line 1\nboom line 2" }
      }, 30)
      return true
    }
    if (command === "server-status") return { ...state, active: state.active }
    if (command === "server-kill") { state = { stage: "stopped", active: false, code: 143 }; return true }
    throw new Error(`unexpected ${command}`)
  }
  const lines: string[] = []
  await assert.rejects(server.runAndroidJava({
    javaPath: javaHome, args: ["-jar", "installer.jar"], cwd, timeout: 5000,
    onLog: line => lines.push(line),
  }), error => {
    const message = String(error)
    assert.match(message, /кодом 31/)
    assert.match(message, /working/)
    assert.match(message, /boom line 1/)
    assert.match(message, /boom line 2/)
    return true
  })
  assert.deepEqual(lines, ["working"])

  invocations = []
  let kills = 0
  state = { stage: "starting", active: true }
  handler = command => {
    if (command === "server-start") return true
    if (command === "server-status") return { ...state, active: state.active }
    if (command === "server-kill") {
      kills++
      state = { stage: "stopped", active: false, code: 143 }
      return true
    }
    throw new Error(`unexpected ${command}`)
  }
  await assert.rejects(server.runAndroidJava({ javaPath: javaHome, args: ["-jar", "hang.jar"], cwd, timeout: 100 }), /Установщик превысил лимит/)
  assert.ok(kills >= 1)
  assert.deepEqual((await readdir(root)).filter(name => name.startsWith("server-output-")), [])
})

// 6. ensureAndroidServerJava: выбор версии, unpack-java с таймаутом 300 с и прогресс без дублей.
await withRoot(async root => {
  invocations = []
  handler = (command, args) => {
    assert.equal(command, "unpack-java")
    assert.equal(args.root, join(root, "xneonlauncher", "minecraft", "android"))
    assert.equal(args.major, 21)
    assert.equal(args.revision, "a".repeat(40))
    assert.match(args.stage, /^jre-21\.stage-[a-f0-9-]{36}$/)
    return true
  }
  const progress: Array<[number, number]> = []
  class Downloader {}
  const fakeCore = {
    androidVersions(required: number, libraries: string[]) {
      assert.equal(required, 17)
      assert.deepEqual(libraries, [])
      return { java: 21, lwjgl: "3.3.3" }
    },
    async prepareAndroidServerJava(target: any, java: number, downloader: any, onProgress: (value: { percent?: number }) => void) {
      assert.equal(target.renderer, "")
      assert.equal(target.root, join(root, "xneonlauncher", "minecraft", "android"))
      assert.ok(downloader instanceof Downloader)
      await target.unpackJava(java, "a".repeat(40), `jre-${java}.stage-00000000-0000-0000-0000-000000000000`)
      onProgress({ percent: 50 })
      onProgress({ percent: 50 })
      onProgress({ percent: 100 })
    },
    Downloader,
  }
  const result = await server.ensureAndroidServerJava(fakeCore as never, 17, (percent, required) => progress.push([percent, required]))
  assert.deepEqual(result, {
    path: join(root, "xneonlauncher", "minecraft", "android", "runtimes", "jre-21"),
    version: 21,
  })
  assert.deepEqual(progress, [[0, 17], [50, 17], [100, 17]])
  assert.equal(invocations.length, 1)
  assert.equal(invocations[0].options.timeoutMs, 300000)
})

// 7. spawnAndroidServer: временные сбои server-status (таймаут после заморозки
// main-процесса) не считаются смертью сервера — watcher повторяет опрос и
// дожидается штатного завершения.
await withRoot(async root => {
  const javaHome = join(root, "xneonlauncher", "minecraft", "android", "runtimes", "jre-21")
  const serverDir = join(root, "servers", "srv")
  await mkdir(javaHome, { recursive: true })
  await mkdir(serverDir, { recursive: true })
  invocations = []
  let state: ServerState = { stage: "idle", active: false }
  let statusCalls = 0
  handler = (command, args) => {
    if (command === "server-start") {
      state = { stage: "initializing", active: true, pid: 5151 }
      return true
    }
    if (command === "server-status") {
      statusCalls++
      // Вызов 1 — из spawnAndroidServer при ожидании pid; вызовы 2–3 —
      // таймауты первого опроса watcher'а.
      if (statusCalls === 2 || statusCalls === 3) throw new Error("Android invoke timed out")
      if (statusCalls >= 5) state = { stage: "exited", active: false, code: 0 }
      return { ...state, active: state.active }
    }
    if (command === "server-kill") throw new Error("server-kill must not be called on status timeout")
    if (command === "server-command") return true
    throw new Error(`unexpected ${command}`)
  }
  const handle = await server.spawnAndroidServer({
    javaPath: javaHome,
    args: ["-Xmx1G", "-jar", "server.jar", "nogui"],
    cwd: serverDir,
    heapMb: 1024,
    title: "Flaky Status",
  })
  const events: string[] = []
  const errors: string[] = []
  handle.onError(error => errors.push(error.message))
  handle.onExit((code, signal) => events.push(`exit:${code}:${signal}`))
  await waitFor(() => events.length > 0, 5000)
  assert.deepEqual(errors, [])
  assert.ok(statusCalls >= 5)
  assert.ok(events.includes("exit:0:null"))
  assert.equal(invocations.some(call => call.command === "server-kill"), false)
  assert.deepEqual((await readdir(root)).filter(name => name.startsWith("server-output-")), [])
})

console.log("android-server-probe ok")
