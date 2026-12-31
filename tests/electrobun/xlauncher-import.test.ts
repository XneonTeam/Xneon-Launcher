import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

const scenario = `
  import { mock } from "bun:test"
  import assert from "node:assert/strict"
  import fs from "node:fs/promises"
  import path from "node:path"

  const root = process.env.XMCL_IMPORT_TEST_ROOT
  const home = path.join(root, "home")
  const appData = process.platform === "win32"
    ? path.join(root, "appdata")
    : process.platform === "darwin"
      ? path.join(home, "Library", "Application Support")
      : path.join(root, "config")
  const dataRoot = path.join(root, "data-root")
  const linkedRoot = path.join(root, "linked")
  const legacyRoot = path.join(home, ".minecraftx")
  if (process.platform === "win32") process.env.APPDATA = appData
  else if (process.platform !== "darwin") process.env.XDG_CONFIG_HOME = appData
  mock.module("./electrobun/platform/desktop.ts", () => ({
    app: { getPath: () => home },
    rpcRegistry: { handle() {} },
    dialog: {},
    screen: {},
    shell: {},
  }))

  async function write(file, content) {
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, content)
  }
  async function writeJson(file, value) { await write(file, JSON.stringify(value)) }
  async function has(file) { return await fs.access(file).then(() => true).catch(() => false) }

  await fs.mkdir(path.join(appData, "xmcl"), { recursive: true })
  await write(path.join(appData, "xmcl", "root"), dataRoot)
  await writeJson(path.join(appData, "xmcl", "instances.json"), {
    instances: ["Modern", path.join(root, "external", "Ext")],
    groups: [{ instances: ["Grouped"] }],
    linkedDirectories: [{ path: linkedRoot, enabled: true }, { path: path.join(root, "disabled-linked"), enabled: false }],
  })

  const modernDir = path.join(dataRoot, "instances", "Modern")
  await writeJson(path.join(modernDir, "instance.json"), {
    name: "Modern",
    runtime: { minecraft: "1.21.1", fabricLoader: "0.16.0" },
  })
  await writeJson(path.join(dataRoot, "versions", "1.21.1-fabric-0.16.0", "1.21.1-fabric-0.16.0.json"), {
    id: "1.21.1-fabric-0.16.0",
    inheritsFrom: "1.21.1",
    mainClass: "net.fabricmc.loader.impl.launch.knot.KnotClient",
    libraries: [{ name: "net.fabricmc:fabric-loader:0.16.0" }],
  })
  await writeJson(path.join(dataRoot, "versions", "other-version", "other-version.json"), { id: "other-version" })
  await write(path.join(dataRoot, "libraries", "shared-library.jar"), "shared")
  await write(path.join(modernDir, "mods", "modern.jar"), "mod")
  await write(path.join(modernDir, "config", "modern.txt"), "config")
  await fs.symlink(path.join(dataRoot, "libraries"), path.join(modernDir, "libraries"), process.platform === "win32" ? "junction" : "dir")
  await fs.symlink(path.join(dataRoot, "versions"), path.join(modernDir, "versions"), process.platform === "win32" ? "junction" : "dir")

  const groupedDir = path.join(dataRoot, "instances", "Grouped")
  await writeJson(path.join(groupedDir, "instance.json"), { name: "Grouped", runtime: { minecraft: "1.20.1", forge: "47.2.0" } })

  const externalDir = path.join(root, "external", "Ext")
  await writeJson(path.join(externalDir, "instance.json"), { name: "Ext", runtime: { minecraft: "1.20.1" } })

  const linkedDir = path.join(linkedRoot, "Linked")
  await writeJson(path.join(linkedDir, "instance.json"), { name: "Linked", runtime: { minecraft: "1.19.4", quiltLoader: "0.21.0" } })

  await writeJson(path.join(root, "disabled-linked", "Hidden", "instance.json"), { name: "Hidden", runtime: { minecraft: "1.18.2" } })
  await writeJson(path.join(legacyRoot, "instances", "Legacy", "instance.json"), { name: "Legacy", runtime: { minecraft: "1.16.5", optifine: "G5" } })

  const { discoverXLauncherInstances } = await import("./electrobun/main/import/xlauncher.ts")
  const found = await discoverXLauncherInstances()
  assert.deepEqual(found.map(item => item.name).sort(), ["Ext", "Grouped", "Legacy", "Linked", "Modern"])
  const modern = found.find(item => item.name === "Modern")
  assert.equal(modern.modLoader, "fabric")
  assert.equal(modern.loaderVersion, "0.16.0")
  assert.equal(modern.versionId, "1.21.1-fabric-0.16.0")

  assert.ok((await discoverXLauncherInstances(path.join(appData, "xmcl"))).some(item => item.name === "Modern"), "appData path must resolve root/instances.json")
  assert.ok((await discoverXLauncherInstances(path.join(dataRoot, "instances"))).some(item => item.name === "Grouped"), "instances dir path must work")
  assert.deepEqual((await discoverXLauncherInstances(modernDir)).map(item => item.name), ["Modern"], "single instance folder must work")

  mock.module("./electrobun/main/builds/index.ts", () => ({
    ensureBuildIntentDir: async name => {
      const dir = path.join(root, "intents", name)
      await fs.mkdir(dir, { recursive: true })
      return dir
    },
    getBuildIntentPath: name => path.join(root, "intents", name),
    scanIntentDir: async () => ({ mods: [], resourcepacks: [], shaders: [], installedMods: {} }),
  }))
  mock.module("./electrobun/main/builds/content-icon-assets.ts", () => ({
    publicContentIcons: async value => value,
    publicContentIcon: async value => value,
    storedContentIcons: async value => value,
  }))
  mock.module("./electrobun/main/builds/helpers.ts", () => ({ sendImportProgress() {} }))
  mock.module("./electrobun/main/shared-game-cache.ts", () => ({ prepareInstanceStorageSync: value => value }))
  mock.module("./electrobun/db/index.ts", () => ({ dbHelpers: {} }))

  const { importLauncherInstance } = await import("./electrobun/main/import/index.ts")
  const imported = await importLauncherInstance(modern)
  assert.ok(imported && imported.name === "Modern")
  const output = path.join(root, "intents", "Modern")
  assert.ok(await has(path.join(output, "mods", "modern.jar")), "instance mods must be copied")
  assert.ok(await has(path.join(output, "config", "modern.txt")), "instance config must be copied")
  assert.ok(await has(path.join(output, "versions", "1.21.1-fabric-0.16.0", "1.21.1-fabric-0.16.0.json")), "selected version must be copied")
  assert.equal(await has(path.join(output, "libraries")), false, "shared libraries must not be copied")
  assert.equal(await has(path.join(output, "versions", "other-version")), false, "other shared versions must not be copied")
  assert.equal(await has(path.join(output, "instance.json")), false, "XMCL instance.json must not be copied into intent")
`

test("XMCL: находит сборки по современным путям, ссылкам и кастомной папке; импорт не копирует общие libraries/versions", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "xnlc-xmcl-import-"))
  try {
    const result = Bun.spawnSync([process.execPath, "--no-env-file", "-e", scenario], {
      env: { ...process.env, XMCL_IMPORT_TEST_ROOT: root },
      stdout: "pipe", stderr: "pipe",
    })
    expect(result.exitCode, result.stderr.toString() + result.stdout.toString()).toBe(0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
