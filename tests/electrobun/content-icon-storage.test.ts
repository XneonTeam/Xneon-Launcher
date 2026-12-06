import { expect, test } from "bun:test"

test("иконки: mark-and-sweep удаляет только старые файлы без ссылок", () => {
  const code = `
    import { mock } from "bun:test"
    import assert from "node:assert/strict"
    import fs from "node:fs/promises"
    import path from "node:path"
    import { tmpdir } from "node:os"
    const root = await fs.mkdtemp(path.join(tmpdir(), "xnl-icon-sweep-"))
    try {
      mock.module("./electrobun/main/profile-path.ts", () => ({ getDefaultLauncherDataRoot: () => root }))
      const dir = path.join(root, "cache", "content-icons")
      await fs.mkdir(dir, { recursive: true })
      const name = char => char.repeat(64) + ".png"
      const keep = name("a"), stale = name("b"), fresh = name("c")
      for (const file of [keep, stale, fresh]) await fs.writeFile(path.join(dir, file), "x")
      const old = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000)
      await fs.utimes(path.join(dir, keep), old, old)
      await fs.utimes(path.join(dir, stale), old, old)
      const { sweepContentIcons } = await import("./electrobun/main/builds/content-icon-assets.ts")
      const removed = await sweepContentIcons([keep])
      const exists = file => fs.stat(path.join(dir, file)).then(() => true).catch(() => false)
      assert.equal(removed, 1)
      assert.equal(await exists(keep), true, "ссылка из БД защищает файл")
      assert.equal(await exists(stale), false, "старый файл без ссылки удалён")
      assert.equal(await exists(fresh), true, "свежий файл защищён grace-периодом")
    } finally { await fs.rm(root, { recursive: true, force: true }) }
  `
  const result = Bun.spawnSync([process.execPath, "--no-env-file", "-e", code], { stdout: "pipe", stderr: "pipe" })
  expect(result.exitCode, result.stderr.toString()).toBe(0)
}, 30000)

test("иконки: миграция resources идемпотентна и не трогает внешние URL", () => {
  const code = `
    import { mock } from "bun:test"
    import assert from "node:assert/strict"
    import fs from "node:fs/promises"
    import path from "node:path"
    import { tmpdir } from "node:os"
    const root = await fs.mkdtemp(path.join(tmpdir(), "xnl-icon-migration-"))
    try {
      mock.module("./electrobun/main/profile-path.ts", () => ({ getDefaultLauncherDataRoot: () => root }))
      const settings = new Map()
      const resources = [
        { sha1: "a", icon: "data:image/png;base64,AAAA" },
        { sha1: "b", icon: "data:image/png;base64,AAAA" },
        { sha1: "c", icon: "https://example.org/icon.png" },
      ]
      let updateCalls = 0
      mock.module("./electrobun/db/core.ts", () => ({ isDbAvailable: () => true, vacuumDatabase: () => {} }))
      mock.module("./electrobun/db/builds.ts", () => ({ listBuildsWithLegacyIcons: () => [], listContentIconMigrations: () => [], markContentIconMigration: () => {}, updateBuildContentColumns: () => {} }))
      mock.module("./electrobun/db/resources.ts", () => ({
        listResourcesWithLegacyIcons: limit => resources.filter(row => row.icon.startsWith("data:image/")).slice(0, limit),
        updateResourceIcons: async rows => {
          updateCalls++
          for (const row of rows) {
            const target = resources.find(item => item.sha1 === row.sha1)
            if (target && target.icon === row.previous) target.icon = row.icon
          }
        },
      }))
      mock.module("./electrobun/db/content-icons.ts", () => ({ listReferencedContentIconFiles: () => [] }))
      mock.module("./electrobun/db/settings.ts", () => ({ getSetting: async key => settings.get(key), setSetting: async (key, value) => { settings.set(key, value) } }))
      mock.module("./electrobun/main/runtime.ts", () => ({ logRuntime: () => {} }))
      const { migrateLegacyContentIcons } = await import("./electrobun/main/builds/content-icon-migration.ts")
      const first = await migrateLegacyContentIcons()
      assert.equal(first.icons, 2)
      assert.match(resources[0].icon, /^xnl-icon:[a-f0-9]{64}\\.png$/)
      assert.match(resources[1].icon, /^xnl-icon:[a-f0-9]{64}\\.png$/)
      assert.equal(resources[2].icon, "https://example.org/icon.png")
      const files = await fs.readdir(path.join(root, "cache", "content-icons"))
      assert.equal(files.length, 1, "одинаковые байты не дублируются")
      const second = await migrateLegacyContentIcons()
      assert.equal(second.icons, 0)
      assert.equal(updateCalls, 1, "повторный запуск ничего не переписывает")
    } finally { await fs.rm(root, { recursive: true, force: true }) }
  `
  const result = Bun.spawnSync([process.execPath, "--no-env-file", "-e", code], { stdout: "pipe", stderr: "pipe" })
  expect(result.exitCode, result.stderr.toString()).toBe(0)
}, 30000)

test("иконки: переносимый экспорт получает data URL, запись принимает session URL", () => {
  const code = `
    import { mock } from "bun:test"
    import assert from "node:assert/strict"
    import fs from "node:fs/promises"
    import path from "node:path"
    import { tmpdir } from "node:os"
    import { PNG } from "pngjs"
    const root = await fs.mkdtemp(path.join(tmpdir(), "xnl-icon-portable-"))
    try {
      mock.module("./electrobun/main/profile-path.ts", () => ({ getDefaultLauncherDataRoot: () => root }))
      const { publicContentIcons, storedContentIcons, embeddedContentIcon, storeContentIcon, isStoredContentIcon } = await import("./electrobun/main/builds/content-icon-assets.ts")
      const image = new PNG({ width: 256, height: 256 }); image.data.fill(200)
      const original = "data:image/png;base64," + PNG.sync.write(image).toString("base64")
      const build = { id: "b", name: "B", icon: original, coverImage: "", mods: [], resourcepacks: [], shaders: [] }

      // UI получает session URL, а не base64.
      const wire = await publicContentIcons(build)
      assert.ok(wire.icon.startsWith("http://127.0.0.1:"), "wire icon is a session URL")

      // Экспорт/Share/облако получают переносимую data URL, локальное имя не утекает.
      const portable = await embeddedContentIcon(wire.icon)
      assert.ok(portable.startsWith("data:image/png;base64,"), "portable icon is a data URL")
      assert.equal(PNG.sync.read(Buffer.from(portable.split(",")[1], "base64")).width, 128)
      assert.ok(!portable.includes("xnl-icon:"))

      // Возврат session URL в main (saveBuilds) обязан дать компактный маркер.
      const stored = await storedContentIcons(wire)
      assert.ok(isStoredContentIcon(stored.icon), "session URL is compacted before SQLite")
      assert.equal(stored.coverImage, "")
      assert.ok(!JSON.stringify(stored).includes("base64"))
      assert.ok(!JSON.stringify(stored).includes("127.0.0.1"))
      assert.deepEqual(await storedContentIcons(stored), stored, "повторная запись идемпотентна")

      // Та же картинка из переносимого формата дедуплицируется в тот же файл.
      assert.equal(await storeContentIcon(portable), stored.icon)
      assert.equal((await fs.readdir(path.join(root, "cache", "content-icons"))).length, 1)

      // Пропавший файл не превращается в битую строку и не ломает экспорт.
      assert.equal(await embeddedContentIcon("xnl-icon:" + "0".repeat(64) + ".png"), "")
      // Внешние ссылки остаются как есть в обе стороны.
      assert.equal(await embeddedContentIcon("https://example.org/icon.png"), "https://example.org/icon.png")
      assert.equal((await storedContentIcons({ mods: [{ slug: "r", icon_url: "https://example.org/icon.png" }] })).mods[0].icon_url, "https://example.org/icon.png")
    } finally { await fs.rm(root, { recursive: true, force: true }) }
    process.exit(0)
  `
  const result = Bun.spawnSync([process.execPath, "--no-env-file", "-e", code], { stdout: "pipe", stderr: "pipe" })
  expect(result.exitCode, result.stderr.toString()).toBe(0)
}, 30000)
