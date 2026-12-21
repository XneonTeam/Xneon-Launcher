import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  BufferedServerHandle,
  configureServerHost,
  getServerHost,
  type JavaRunSpec,
  type ServerProcessHandle,
  type ServerProcessSpec,
} from "../../packages/xnlc-servers/src/runtime.ts"
import { ServerManager } from "../../packages/xnlc-servers/src/server-manager.ts"
import { runStreaming } from "../../packages/xnlc-servers/src/download.ts"

afterEach(() => { configureServerHost(null) })

test("BufferedServerHandle буферизует события до появления слушателей и соблюдает отписку", () => {
  const calls: string[] = []
  const handle = new BufferedServerHandle({ write() {}, kill() {} }, 42)
  const failure = new Error("boom")
  handle.pushStdout("early-out")
  handle.pushStderr("early-err")
  handle.pushError(failure)
  handle.pushExit(3, null)
  expect(handle.pid).toBe(42)

  const stdout = (data: string) => calls.push(`out1:${data}`)
  const offFirst = handle.onStdout(stdout)
  expect(calls).toEqual(["out1:early-out"])
  handle.onStdout(() => { throw new Error("listener failed") })
  handle.onStdout(data => calls.push(`out2:${data}`))
  expect(calls).toEqual(["out1:early-out"])

  handle.onStderr(data => calls.push(`err:${data}`))
  handle.onError(error => calls.push(`error:${error.message}`))
  handle.onExit((code, signal) => calls.push(`exit:${code}:${signal}`))
  expect(calls).toEqual([
    "out1:early-out", "err:early-err", "error:boom", "exit:3:null",
  ])

  offFirst()
  handle.pushStdout("late")
  expect(calls.at(-1)).toBe("out2:late")
  expect(calls.filter(value => value.startsWith("out1:"))).toHaveLength(1)
  handle.pushStdout("")
  expect(calls.at(-1)).toBe("out2:late")
})

test("ServerManager запускает, льёт логи с carry, шлёт команды и штатно останавливает handle", async () => {
  const dir = await mkdtemp(join(tmpdir(), "xn-server-manager-"))
  try {
    const writes: string[] = []
    const kills: string[] = []
    const handle = new BufferedServerHandle({
      write(data) { writes.push(data) },
      kill(signal) { kills.push(signal ?? "") },
    }, 777)
    let spec: ServerProcessSpec | undefined
    configureServerHost({
      spawnServer: async value => { spec = value; return handle },
      runJava: async () => {},
    })
    const manager = new ServerManager()
    const logs: string[] = []
    const states: unknown[] = []
    const server = {
      id: "srv", name: "Test Server", xmx: 2048, xms: 1024, modloader: "vanilla",
      extraJavaArgs: "-Dfoo=1", gameVersion: "1.21.1",
    } as never

    await manager.start(
      "srv", server, "/opt/jre-21", dir,
      line => logs.push(line),
      state => states.push(state),
      "server.jar",
    )
    expect(spec).toMatchObject({ javaPath: "/opt/jre-21", cwd: dir, heapMb: 2048, title: "Test Server" })
    expect(spec?.args).toContain("-Xmx2048m")
    expect(spec?.args).toContain("-Xms1024m")
    expect(spec?.args).toContain("-Dfoo=1")
    expect(states[0]).toMatchObject({ status: "starting" })
    expect(manager.isRunning("srv")).toBe(true)
    expect(manager.getState("srv").status).toBe("starting")

    handle.pushStdout("Starting server\nDone (1.234s)! For help, type \"help\"\n")
    expect(manager.getState("srv")).toMatchObject({ status: "running", pid: 777 })
    expect(logs.some(line => line.includes("Done (1.234s)"))).toBe(true)
    expect(logs.some(line => line.startsWith("[XNLC] Server is up in"))).toBe(true)
    expect(states.at(-1)).toMatchObject({ status: "running", pid: 777 })

    handle.pushStdout("Welcome ")
    handle.pushStdout("player\n")
    expect(logs.at(-1)).toBe("Welcome player")
    handle.pushStderr("line without newline")
    handle.pushStderr("\n")
    expect(logs.at(-1)).toBe("[STDERR] line without newline")

    await manager.sendCommand("srv", "say hi")
    expect(writes).toEqual(["say hi\n"])

    const stopPromise = manager.stop("srv")
    expect(writes.at(-1)).toBe("stop\n")
    handle.pushStdout("Stopping server\n")
    handle.pushStdout("tail without newline")
    handle.pushExit(0, null)
    await stopPromise
    expect(kills).toEqual([])
    expect(manager.isRunning("srv")).toBe(false)
    expect(manager.getState("srv")).toEqual({ status: "stopped" })
    expect(logs).toContain("tail without newline")
    expect(logs.some(line => line.includes("Server exited with code 0"))).toBe(true)
    expect(states.at(-1)).toEqual({ status: "stopped" })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("ServerManager: ошибка spawn логируется и не оставляет сервер запущенным", async () => {
  configureServerHost({
    spawnServer: async () => { throw new Error("java missing") },
    runJava: async () => {},
  })
  const manager = new ServerManager()
  const logs: string[] = []
  const states: unknown[] = []
  await expect(manager.start(
    "broken", { id: "broken", name: "Broken", xmx: 512, xms: 512, modloader: "vanilla" } as never,
    "/jre", tmpdir(), line => logs.push(line), state => states.push(state), "server.jar",
  )).rejects.toThrow("java missing")
  expect(logs).toContain("[XNLC] Process error: java missing")
  expect(states.at(-1)).toEqual({ status: "stopped" })
  expect(manager.isRunning("broken")).toBe(false)
})

test("ServerManager: остановка во время старта сразу убивает процесс без команды stop", async () => {
  const kills: string[] = []
  const writes: string[] = []
  const handle = new BufferedServerHandle({
    write(data) { writes.push(data) },
    kill(signal) { kills.push(signal ?? "") },
  }, 999) as ServerProcessHandle
  configureServerHost({ spawnServer: async () => handle, runJava: async () => {} })
  const manager = new ServerManager()
  const logs: string[] = []
  await manager.start(
    "starting", { id: "starting", name: "Starting", xmx: 512, xms: 512, modloader: "vanilla" } as never,
    "/jre", tmpdir(), line => logs.push(line), () => {}, "server.jar",
  )
  const stopPromise = manager.stop("starting")
  expect(kills).toEqual(["SIGKILL"])
  expect(writes).toEqual([])
  expect(logs.some(line => line.includes("Stop requested during startup"))).toBe(true)
  handle.pushExit(null, "SIGKILL")
  await stopPromise
  expect(manager.isRunning("starting")).toBe(false)
  expect(logs.some(line => line.includes("stopped by the launcher"))).toBe(true)
})

test("runStreaming делегирует запуск Java активному ServerRuntimeHost", async () => {
  const seen: JavaRunSpec[] = []
  configureServerHost({
    spawnServer: async () => { throw new Error("unused") },
    runJava: async spec => { seen.push(spec) },
  })
  const lines: string[] = []
  await runStreaming("/jre/bin/java", ["-jar", "installer.jar", "--installServer"], { cwd: "/srv", timeout: 1234 }, line => lines.push(line))
  expect(seen).toHaveLength(1)
  expect(seen[0]).toMatchObject({
    javaPath: "/jre/bin/java",
    args: ["-jar", "installer.jar", "--installServer"],
    cwd: "/srv",
    timeout: 1234,
  })
  expect(lines).toEqual([])
  expect(typeof getServerHost().spawnServer).toBe("function")

  configureServerHost({ spawnServer: async () => { throw new Error("unused") }, runJava: async () => { throw new Error("installer failed") } })
  await expect(runStreaming("/jre/bin/java", ["-version"], { cwd: "/srv", timeout: 10 })).rejects.toThrow("installer failed")
})
