import { describe, expect, test } from "bun:test"
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { packArchiveSync, readArchiveEntry, listArchiveEntries } from "@xnlc/archives"
import { LegacyPreparation } from "../src/launch/legacy-preparation"
import type { VersionJson } from "../src/types/index"

async function makeVersion(over: Partial<VersionJson> = {}): Promise<VersionJson> {
  return { id: "1.5.2", type: "release", mainClass: "net.minecraft.client.Minecraft", ...over }
}

describe("LegacyPreparation: свой client.jar и jar-моды", () => {
  test("свой client.jar без jar-модов возвращается напрямую", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "xnlc-jar-"))
    try {
      const gameDir = path.join(root, "game")
      const resourceDir = path.join(root, "res")
      await mkdir(gameDir, { recursive: true })
      const customJar = path.join(gameDir, "jarmods", "custom.jar")
      await mkdir(path.dirname(customJar), { recursive: true })
      await writeFile(customJar, packArchiveSync({ "a.class": Buffer.from("custom") }))

      const prep = new LegacyPreparation(gameDir, undefined, resourceDir)
      const result = await prep.prepare(await makeVersion(), undefined, { customJarPath: customJar })
      expect(result).toBe(customJar)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("jar-моды применяются поверх client.jar в порядке списка, последний побеждает", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "xnlc-jar-"))
    try {
      const gameDir = path.join(root, "game")
      const resourceDir = path.join(root, "res")
      const versionDir = path.join(resourceDir, "versions", "1.5.2")
      await mkdir(versionDir, { recursive: true })
      await writeFile(
        path.join(versionDir, "1.5.2.jar"),
        packArchiveSync({
          "a.class": Buffer.from("vanilla"),
          "b.class": Buffer.from("vanilla"),
          "META-INF/MANIFEST.MF": Buffer.from("manifest"),
        }),
      )
      const jarmodsDir = path.join(gameDir, "jarmods")
      await mkdir(jarmodsDir, { recursive: true })
      const customJar = path.join(jarmodsDir, "custom.jar")
      await writeFile(customJar, packArchiveSync({ "a.class": Buffer.from("custom") }))
      const mod1 = path.join(jarmodsDir, "m1.jar")
      await writeFile(mod1, packArchiveSync({ "b.class": Buffer.from("m1"), "c.class": Buffer.from("m1") }))
      const mod2 = path.join(jarmodsDir, "m2.jar")
      await writeFile(mod2, packArchiveSync({ "b.class": Buffer.from("m2") }))

      const prep = new LegacyPreparation(gameDir, undefined, resourceDir)
      const version = await makeVersion()
      const patched = await prep.prepare(version, undefined, { customJarPath: customJar, jarMods: [mod1, mod2] })
      expect(patched).toBeDefined()
      expect(patched).not.toBe(customJar)

      const entries = (await listArchiveEntries(patched!)).map(e => e.name).sort()
      expect(entries).not.toContain("META-INF/MANIFEST.MF")
      expect((await readArchiveEntry(patched!, "a.class"))?.toString()).toBe("custom")
      expect((await readArchiveEntry(patched!, "b.class"))?.toString()).toBe("m2")
      expect((await readArchiveEntry(patched!, "c.class"))?.toString()).toBe("m1")

      // Тот же вход — тот же кэш-файл (пересборки нет).
      const again = await prep.prepare(version, undefined, { customJarPath: customJar, jarMods: [mod1, mod2] })
      expect(again).toBe(patched)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("jar-моды без client.jar у no_vjar-версии — ошибка", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "xnlc-jar-"))
    try {
      const gameDir = path.join(root, "game")
      const resourceDir = path.join(root, "res")
      await mkdir(gameDir, { recursive: true })
      const mod = path.join(gameDir, "jarmods", "m.jar")
      await mkdir(path.dirname(mod), { recursive: true })
      await writeFile(mod, packArchiveSync({ "a.class": Buffer.from("m") }))

      const prep = new LegacyPreparation(gameDir, undefined, resourceDir)
      const version = await makeVersion({ traits: ["no_vjar"] })
      await expect(prep.prepare(version, undefined, { jarMods: [mod] })).rejects.toThrow("Jar mods require a Minecraft client jar")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
