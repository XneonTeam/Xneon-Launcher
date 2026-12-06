import { describe, expect, test } from "bun:test"
import { VersionResolver } from "../src/meta/version-resolver"
import type { OSInfo, VersionJson } from "../src/types/index"

const windows: OSInfo = { os: "windows", arch: "x64", version: "10.0.19045" }
const linux: OSInfo = { os: "linux", arch: "x64", version: "6.1.0" }

function version(partial: Partial<VersionJson> & { id: string }): VersionJson {
  return {
    type: "release",
    mainClass: "net.minecraft.client.main.Main",
    libraries: [],
    ...partial,
  }
}

function resolverFor(versions: VersionJson[]): VersionResolver {
  const byId = new Map(versions.map((item) => [item.id, item]))
  const metaClient = {
    fetchVersionJson: async (id: string) => {
      const found = byId.get(id)
      if (!found) throw new Error(`unknown version ${id}`)
      return found
    },
    // Подмена LWJGL по умолчанию выключена — резолвер возвращает версию как есть.
    applyLwjglOverride: async (resolved: VersionJson) => resolved,
  }
  return new VersionResolver(metaClient as any)
}

describe("VersionResolver", () => {
  test("версия без inheritsFrom возвращается как есть", async () => {
    const base = version({ id: "1.20.1" })
    const resolved = await resolverFor([base]).resolveVersionFromJson(base, windows)
    expect(resolved.id).toBe("1.20.1")
    expect(resolved.libraries).toEqual([])
  })

  test("наследование объединяет библиотеки и аргументы", async () => {
    const parent = version({
      id: "1.20.1",
      libraries: [{ name: "g:a:1" }],
      arguments: { jvm: ["-Dparent"], game: ["--parent"] },
    })
    const child = version({
      id: "fabric-1.20.1",
      inheritsFrom: "1.20.1",
      libraries: [{ name: "g:b:2" }],
      arguments: { jvm: ["-Dchild"], game: ["--child"] },
    })

    const resolved = await resolverFor([parent, child]).resolveVersionFromJson(child, windows)
    expect(resolved.libraries.map((lib) => lib.name)).toEqual(["g:a:1", "g:b:2"])
    expect(resolved.arguments?.jvm).toEqual(["-Dparent", "-Dchild"])
    expect(resolved.arguments?.game).toEqual(["--parent", "--child"])
    expect(resolved.jar).toBe("1.20.1")
  })

  test("дочерняя библиотека вытесняет родительскую с тем же артефактом", async () => {
    const parent = version({ id: "1.20.1", libraries: [{ name: "g:a:1" }] })
    const child = version({
      id: "1.20.1-forge",
      inheritsFrom: "1.20.1",
      libraries: [{ name: "g:a:2" }],
    })

    const resolved = await resolverFor([parent, child]).resolveVersionFromJson(child, windows)
    expect(resolved.libraries.map((lib) => lib.name)).toEqual(["g:a:2"])
  })

  test("нативная и обычная библиотеки с одинаковыми координатами не вытесняют друг друга", async () => {
    const parent = version({ id: "1.20.1", libraries: [{ name: "org.lwjgl:lwjgl:3.3.1" }] })
    const child = version({
      id: "1.20.1-natives",
      inheritsFrom: "1.20.1",
      libraries: [{ name: "org.lwjgl:lwjgl:3.3.1", natives: { windows: "natives-windows" } }],
    })

    const resolved = await resolverFor([parent, child]).resolveVersionFromJson(child, windows)
    expect(resolved.libraries).toHaveLength(2)
  })

  test("при merge предпочитается библиотека, применимая к текущей ОС", async () => {
    const parent = version({
      id: "1.20.1",
      libraries: [{ name: "g:jna:1", rules: [{ action: "allow", os: { name: "linux" } }] }],
    })
    const child = version({
      id: "1.20.1-forge",
      inheritsFrom: "1.20.1",
      libraries: [{ name: "g:jna:2", rules: [{ action: "allow", os: { name: "windows" } }] }],
    })
    const resolver = resolverFor([parent, child])

    const onWindows = await resolver.resolveVersionFromJson(child, windows)
    expect(onWindows.libraries.map((lib) => lib.name)).toEqual(["g:jna:2"])

    const onLinux = await resolver.resolveVersionFromJson(child, linux)
    expect(onLinux.libraries.map((lib) => lib.name)).toEqual(["g:jna:1"])
  })

  test("filterLibrariesForOS отбрасывает библиотеки чужой ОС", () => {
    const resolver = resolverFor([])
    const libraries = [
      { name: "g:any:1" },
      { name: "g:win:1", rules: [{ action: "allow" as const, os: { name: "windows" } }] },
      { name: "g:linux:1", rules: [{ action: "allow" as const, os: { name: "linux" } }] },
    ]
    expect(resolver.filterLibrariesForOS(libraries, windows).map((lib) => lib.name))
      .toEqual(["g:any:1", "g:win:1"])
  })

  test("циклическое наследование приводит к ошибке", async () => {
    const first = version({ id: "a", inheritsFrom: "b" })
    const second = version({ id: "b", inheritsFrom: "a" })
    await expect(resolverFor([first, second]).resolveVersionFromJson(first, windows))
      .rejects.toThrow(/Circular version inheritance/)
  })

  test("fabric-версия получает семейство от базовой версии", async () => {
    const parent = version({ id: "1.20.1" })
    const child = version({ id: "fabric-1.20.1", inheritsFrom: "1.20.1" })
    const resolved = await resolverFor([parent, child]).resolveVersionFromJson(child, windows)
    expect(resolved.family).toBe("Fabric-1.20")
  })
})
