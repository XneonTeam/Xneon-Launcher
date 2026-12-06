import { describe, expect, test } from "bun:test"
import { MetaClient } from "../src/meta/meta-client"
import type { VersionJson, VersionJsonLibrary } from "../src/types/index"

function lwjglLibrary(name: string): VersionJsonLibrary {
  return {
    name,
    downloads: { artifact: { url: `https://example.invalid/${name}`, path: "" } },
  }
}

function versionWith(libraries: VersionJsonLibrary[]): VersionJson {
  return {
    id: "1.20.1",
    type: "release",
    mainClass: "net.minecraft.client.main.Main",
    libraries,
  }
}

/** Клиент с подменённым loaderClient: сеть в тестах не нужна. */
function clientWithLibraries(result: VersionJsonLibrary[] | Error): { client: MetaClient; calls: string[] } {
  const client = new MetaClient()
  const calls: string[] = []
  ;(client as unknown as { loaderClient: unknown }).loaderClient = {
    fetchLwjgl3Libraries: async (version: string) => {
      calls.push(version)
      if (result instanceof Error) throw result
      return result
    },
  }
  return { client, calls }
}

describe("MetaClient.applyLwjglOverride", () => {
  test("заменяет все библиотеки org.lwjgl: на выбранную версию", async () => {
    const { client, calls } = clientWithLibraries([
      lwjglLibrary("org.lwjgl:lwjgl:3.4.3"),
      lwjglLibrary("org.lwjgl:lwjgl-glfw:3.4.3"),
    ])
    client.setLwjglVersionOverride("3.4.3")

    const resolved = await client.applyLwjglOverride(versionWith([
      lwjglLibrary("org.lwjgl:lwjgl:3.3.1"),
      { name: "com.example:mod:1.0" },
      lwjglLibrary("org.lwjgl:lwjgl-opengl:3.3.1"),
    ]))

    expect(calls).toEqual(["3.4.3"])
    expect(resolved.libraries?.map(library => library.name)).toEqual([
      "com.example:mod:1.0",
      "org.lwjgl:lwjgl:3.4.3",
      "org.lwjgl:lwjgl-glfw:3.4.3",
    ])
  })

  test("без override версия возвращается как есть", async () => {
    const { client, calls } = clientWithLibraries([])
    const original = versionWith([lwjglLibrary("org.lwjgl:lwjgl:3.3.1")])

    const resolved = await client.applyLwjglOverride(original)

    expect(resolved).toBe(original)
    expect(calls).toEqual([])
  })

  test("LWJGL 2 не подменяется", async () => {
    const { client, calls } = clientWithLibraries([])
    client.setLwjglVersionOverride("3.4.3")
    const original = versionWith([lwjglLibrary("org.lwjgl.lwjgl:lwjgl:2.9.4-nightly-20150209")])

    const resolved = await client.applyLwjglOverride(original)

    expect(resolved).toBe(original)
    expect(calls).toEqual([])
  })

  test("ошибка загрузки оставляет штатную версию", async () => {
    const { client } = clientWithLibraries(new Error("network down"))
    client.setLwjglVersionOverride("3.4.3")
    const original = versionWith([lwjglLibrary("org.lwjgl:lwjgl:3.3.1")])

    const resolved = await client.applyLwjglOverride(original)

    expect(resolved).toBe(original)
  })

  test("пустой ответ компонента не ломает запуск", async () => {
    const { client } = clientWithLibraries([])
    client.setLwjglVersionOverride("3.4.3")
    const original = versionWith([lwjglLibrary("org.lwjgl:lwjgl:3.3.1")])

    const resolved = await client.applyLwjglOverride(original)

    expect(resolved).toBe(original)
  })
})
