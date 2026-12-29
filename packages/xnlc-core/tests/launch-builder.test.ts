import { afterEach, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { LaunchBuilder } from "../src/launch/launch-builder"
import { LEGACY_MAIN_CLASS } from "../src/launch/legacy-bootstrap"
import type { LaunchAuth, OSInfo, ResolvedLibrary, VersionJson } from "../src/types/index"

const windows: OSInfo = { os: "windows", arch: "x64", version: "10.0.19045" }
const linux: OSInfo = { os: "linux", arch: "x64", version: "6.1.0" }

const auth: LaunchAuth = {
  username: "Steve",
  uuid: "00000000-0000-0000-0000-000000000000",
  accessToken: "token",
  mode: "offline",
}

const tempDirs: string[] = []

function gameDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "xnlc-core-launch-"))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function baseVersion(partial: Partial<VersionJson> = {}): VersionJson {
  return {
    id: "1.20.1",
    type: "release",
    mainClass: "net.minecraft.client.main.Main",
    libraries: [],
    ...partial,
  }
}

describe("LaunchBuilder", () => {
  test("запускает смешанный профиль Forge без повторов базовых параметров", () => {
    const dir = gameDir()
    const version = baseVersion({
      minecraftArguments: "--username ${auth_player_name} --gameDir ${game_directory} --launchTarget forgeclient",
      arguments: { jvm: [], game: [
        "--username", "${auth_player_name}", "--gameDir", "${game_directory}",
        "--clientId", "client", "--tweakClass", "A", "--tweakClass", "B",
      ] },
    })
    const command = new LaunchBuilder(dir, windows, "testlauncher", "1").build(
      version, [], auth, { javaPath: "java", javaMajorVersion: 17, memoryMin: "512M", memoryMax: "2G" },
    )
    expect(command.slice(command.indexOf(version.mainClass) + 1)).toEqual([
      "--username", "Steve", "--gameDir", dir, "--launchTarget", "forgeclient",
      "--clientId", "client", "--tweakClass", "A", "--tweakClass", "B",
    ])
  })

  test("подставляет выбранный размер окна в аргументы версии", () => {
    const version = baseVersion({
      arguments: {
        jvm: ["-Dfoo=${launcher_name}", "-Xmx4G", "-Dnatives=${natives_directory}"],
        game: [
          "--username",
          "${auth_player_name}",
          {
            rules: [{ action: "allow", features: { has_custom_resolution: true } }],
            value: ["--width", "${resolution_width}", "--height", "${resolution_height}"],
          },
        ],
      },
    })

    const command = new LaunchBuilder(gameDir(), windows, "testlauncher", "9.9.9").build(
      version,
      [],
      auth,
      { javaPath: "java", javaMajorVersion: 17, memoryMin: "512M", memoryMax: "2G", width: 1280, height: 720 },
    )

    expect(command[0]).toBe("java")
    expect(command).toContain("-Xms512M")
    expect(command).toContain("-Xmx2G")
    expect(command).not.toContain("-Xmx4G")
    expect(command).toContain("-Dfoo=testlauncher")
    expect(command).toContain(version.mainClass)
    expect(command).toContain("-Dfile.encoding=UTF-8")
    expect(command).toContain("-XX:-UseBASE64Intrinsics")

    expect(command).toContain("--username")
    expect(command[command.indexOf("--username") + 1]).toBe("Steve")

    expect(command.filter((arg) => arg === "--width")).toHaveLength(1)
    expect(command[command.indexOf("--width") + 1]).toBe("1280")
    expect(command[command.indexOf("--height") + 1]).toBe("720")
    expect(command).not.toContain("${resolution_width}")
    expect(command).not.toContain("${resolution_height}")
  })

  test("в полноэкранном режиме размер окна не передаётся", () => {
    const version = baseVersion({
      arguments: {
        game: [
          "--username",
          "${auth_player_name}",
          {
            rules: [{ action: "allow", features: { has_custom_resolution: true } }],
            value: ["--width", "${resolution_width}", "--height", "${resolution_height}"],
          },
        ],
      },
    })

    const command = new LaunchBuilder(gameDir(), windows).build(version, [], auth, {
      javaPath: "java",
      width: 0,
      height: 0,
    })

    expect(command).not.toContain("--width")
    expect(command).not.toContain("--height")
    expect(command).not.toContain("854")
  })

  test("не переписывает размер окна, заданный версией или игроком", () => {
    const version = baseVersion({
      arguments: { game: ["--username", "${auth_player_name}", "--width", "800", "--height", "600"] },
    })

    const command = new LaunchBuilder(gameDir(), windows).build(version, [], auth, {
      javaPath: "java",
      width: 1280,
      height: 720,
      extraGameArgs: ["--width=640", "--height=480"],
    })

    expect(command.filter((arg) => arg === "--width")).toHaveLength(1)
    expect(command[command.indexOf("--width") + 1]).toBe("800")
    expect(command[command.indexOf("--height") + 1]).toBe("600")
    expect(command).toContain("--width=640")
    expect(command).toContain("--height=480")
    expect(command).not.toContain("1280")
    expect(command).not.toContain("720")
  })

  test("classpath включает только обычные библиотеки и использует разделитель ОС", () => {
    const libraries: ResolvedLibrary[] = [
      { name: "g:a:1", path: "/libs/a.jar", isNative: false },
      { name: "g:b:1", path: "/libs/b.jar", isNative: false },
      { name: "g:n:1", path: "/libs/n.jar", isNative: true },
      { name: "g:skip:1", path: "/libs/skip.jar", isNative: false, downloadOnly: true },
    ]

    const command = new LaunchBuilder(gameDir(), linux).build(baseVersion(), libraries, auth, { javaPath: "java" })

    expect(command[command.indexOf("-cp") + 1]).toBe("/libs/a.jar:/libs/b.jar")
  })

  test("для ForgeWrapper убирает старые абсолютные пути и ставит актуальные", () => {
    const version = baseVersion({
      jar: "1.20.1",
      mainClass: "io.github.zekerzhayard.forgewrapper.installer.Main",
    })
    const dir = gameDir()

    const command = new LaunchBuilder(dir, windows).build(version, [], auth, {
      javaPath: "java",
      extraJvmArgs: ["-Dforgewrapper.minecraft=/old/minecraft.jar", "-Dkeep=1"],
    })

    const forgewrapper = command.filter((arg) => arg.startsWith("-Dforgewrapper.minecraft="))
    expect(forgewrapper).toHaveLength(1)
    expect(forgewrapper[0]).toBe(`-Dforgewrapper.minecraft=${join(dir, "versions", "1.20.1", "1.20.1.jar")}`)
    expect(command).toContain("-Dkeep=1")
    expect(command).not.toContain("-Dforgewrapper.minecraft=/old/minecraft.jar")
  })

  test("legacy-профиль запускается через собственный бутстрап", () => {
    const version = baseVersion({
      id: "b1.7.3",
      type: "old_beta",
      mainClass: "net.minecraft.client.Minecraft",
      appletClass: "net.minecraft.client.MinecraftApplet",
      traits: ["legacyLaunch"],
    })

    const command = new LaunchBuilder(gameDir(), windows).build(version, [], auth, { javaPath: "java" })

    expect(command).toContain(LEGACY_MAIN_CLASS)
    expect(command).toContain("net.minecraft.client.Minecraft")
    expect(command.indexOf(LEGACY_MAIN_CLASS)).toBeLessThan(command.indexOf("net.minecraft.client.Minecraft"))
  })
})
