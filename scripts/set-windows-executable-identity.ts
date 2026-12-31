import { existsSync } from "node:fs"
import path from "node:path"
import packageJson from "../package.json"
import { setWindowsExecutableVersion } from "./windows-version-resource"

async function setWindowsExecutableIdentity() {
  if (process.platform !== "win32") return
  const build = process.env.ELECTROBUN_BUILD_DIR
  const channel = process.env.ELECTROBUN_BUILD_ENV
  if (!build || (channel !== "stable" && channel !== "canary" && channel !== "dev")) throw new Error("Electrobun build identity is missing")
  const wrapper = path.join(build, channel === "stable" ? "XneonLauncher" : "XneonLauncher-" + channel)
  const relative = path.relative(path.resolve(import.meta.dir, ".."), path.resolve(wrapper))
  if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
    throw new Error("Electrobun wrapper is outside the project")
  }
  if (!await Bun.file(path.join(wrapper, "bin", "bun.exe")).exists()) throw new Error("Packaged Bun executable is missing")
  const mode = process.env.XNEON_BUN_MODE
  if (mode && mode !== "runtime") {
    const devkit = process.env.HUTCH_ELECTROBUN_DEVKIT_ROOT
    if (!devkit || !path.isAbsolute(devkit)) throw new Error("Expected absolute local Electrobun devkit root")
    const candidates = [
      process.env.XNEON_COMPILE_WINDOWS_BUN,
      path.resolve(devkit, "../scripts/compile-windows-bun.ts"),
      path.resolve(import.meta.dir, "../.local-research/electrobun-android/package/scripts/compile-windows-bun.ts"),
      path.resolve(import.meta.dir, "../.local-research/electrobun-windows/package/scripts/compile-windows-bun.ts"),
    ].filter((value): value is string => Boolean(value))
    const compiler = candidates.find(candidate => existsSync(candidate))
    if (!compiler) throw new Error("Electrobun Windows compiler is missing; set XNEON_COMPILE_WINDOWS_BUN")
    const result = Bun.spawnSync([process.env.XNEON_BUILD_BUN || process.execPath, compiler, path.resolve(wrapper), mode, "minecraft-launch-worker.js"], { stdout: "inherit", stderr: "inherit" })
    if (result.exitCode !== 0) throw new Error("Failed to compile Electrobun bootstrap: " + mode)
    console.log("Compiled Electrobun bootstrap:", mode)
    const metadata = await Bun.file(path.join(wrapper, "Resources", "build.json")).json() as { mainProcess?: string; bunCompilation?: string }
    const expectedMainProcess = mode === "aot-file" ? "bun_aot_file" : "bun_executable"
    if (metadata.mainProcess !== expectedMainProcess || metadata.bunCompilation !== mode) {
      throw new Error(`Unexpected Electrobun build metadata after ${mode}: mainProcess=${metadata.mainProcess}, bunCompilation=${metadata.bunCompilation}`)
    }
  }
  for (const file of ["bun.exe", "launcher.exe"]) {
    await setWindowsExecutableVersion(path.resolve(wrapper, "bin", file), packageJson.version)
  }
  console.log("Set Xneon Launcher executable identity")
}

await setWindowsExecutableIdentity()
