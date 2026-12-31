import { zipSync } from "fflate"
import { test, expect } from "bun:test"
import { mkdtemp, mkdir, writeFile, readdir, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { copyBuildMods } from "../../electrobun/main/mc-server-build-mods"
import { detectModSide } from "@xnlc/archives"
import { selectRelayNodes } from "../../electrobun/main/xn-connect/nodes"

test("автовыбор исключает отключённые ноды, ручной выбор не подменяется", () => {
  const first = { id: "a", name: "A", host: "localhost", location: "", flag: "", public_host: "", status: "online", port: 5000 }
  const second = { ...first, id: "b" }
  const nodes = [first, second, { ...first, id: "c", status: "offline" }]
  expect(selectRelayNodes(nodes)).toEqual([first, second])
  expect(selectRelayNodes(nodes, "b")).toEqual([second])
  expect(() => selectRelayNodes(nodes, "c")).toThrow("offline")
  expect(() => selectRelayNodes([], "missing")).toThrow("offline")
})

test("повреждённый архив и JAR без мода различаются", async () => {
  expect((await detectModSide(Buffer.from("invalid"))).verdict).toBe("ERROR")
  expect((await detectModSide(zipSync({ "note.txt": Buffer.from("ok") }))).verdict).toBe("NOT_MOD")
})

test("JAR-обёртка с вложенными Fabric-модулями классифицируется по ним и попадает на сервер", async () => {
  const nestedJar = (environment: string) => zipSync({
    "fabric.mod.json": Buffer.from(JSON.stringify({ id: "nested", environment })),
  })
  const wrapperJar = (modules: Array<[string, string]>) => {
    const entry: Record<string, Uint8Array> = {
      "fabric.mod.json": Buffer.from(JSON.stringify({
        schemaVersion: 1,
        id: "wrapper",
        environment: "*",
        jars: modules.map(([name]) => ({ file: `META-INF/jars/${name}.jar` })),
      })),
    }
    for (const [name, environment] of modules) entry[`META-INF/jars/${name}.jar`] = nestedJar(environment)
    return zipSync(entry)
  }

  const serverCapable = wrapperJar([["server-mod", "*"], ["client-mod", "client"]])
  expect((await detectModSide(serverCapable)).verdict).toBe("BOTH")
  const clientOnly = wrapperJar([["client-mod", "client"]])
  expect((await detectModSide(clientOnly)).verdict).toBe("CLIENT_ONLY")

  const root = await mkdtemp(join(tmpdir(), "xnlc-wrapper-"))
  try {
    await mkdir(join(root, "mods"))
    await writeFile(join(root, "mods", "wrapper.jar"), serverCapable)
    const stage = join(root, "stage")
    await copyBuildMods(root, stage, false)
    expect(await readdir(join(stage, "mods"))).toEqual(["wrapper.jar"])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("сервер получает обязательные или все активные JAR без отключённых файлов", async () => {
  const root = await mkdtemp(join(tmpdir(), "xnlc-copy-"))
  try {
    await mkdir(join(root, "mods"))
    for (const [file, environment] of [["a.jar", "server"], ["b.jar", "client"], ["c.jar.disabled", "server"]]) {
      await writeFile(join(root, "mods", file), zipSync({
        "fabric.mod.json": Buffer.from(JSON.stringify({ id: "example", environment })),
      }))
    }
    for (const all of [false, true]) {
      const stage = join(root, String(all))
      await copyBuildMods(root, stage, all)
      const files = await readdir(join(stage, "mods"))
      expect(files.sort()).toEqual(all ? ["a.jar", "b.jar"] : ["a.jar"])
      expect(files).not.toContain("c.jar.disabled")
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
