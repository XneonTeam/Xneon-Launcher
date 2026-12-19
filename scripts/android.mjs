// ============================================================
// XNLC — Android build wrapper
//
// Android-таргет живёт в форке electrobun-android, а не в npm-пакете
// electrobun. Скрипт находит локальный checkout форка и зовёт его CLI:
//
//   bun scripts/android.mjs build --apk
//   bun scripts/android.mjs doctor
//   bun scripts/android.mjs dev --no-logs
//
// Checkout ищется в ELECTROBUN_ANDROID_REPO, затем в соседнем каталоге
// `../electrobun-android`. `bun run android:clone` кладёт его в
// `<temp>/opencode/electrobun-android` и печатает путь для ELECTROBUN_ANDROID_REPO.
// ============================================================

import { existsSync } from "node:fs"
import { spawnSync } from "node:child_process"
import os from "node:os"
import path from "node:path"

const root = path.resolve(import.meta.dir, "..")
const args = process.argv.slice(2)

function candidate(paths) {
  return paths.filter(Boolean).find(candidate => candidate && existsSync(path.join(candidate, "package", "src", "mobile", "cli.ts")))
}

function resolveRepo() {
  const fromEnv = process.env.ELECTROBUN_ANDROID_REPO
  return candidate([
    fromEnv,
    path.resolve(root, "..", "electrobun-android"),
    path.join(os.tmpdir(), "opencode", "electrobun-android"),
  ])
}

if (args[0] === "clone") {
  const target = process.env.ELECTROBUN_ANDROID_REPO || path.join(os.tmpdir(), "opencode", "electrobun-android")
  if (existsSync(target)) {
    console.log(target)
    process.exit(0)
  }
  const clone = spawnSync("git", ["clone", "--depth=1", "https://github.com/MAINER4IK/electrobun-android", target], { stdio: "inherit" })
  process.exit(clone.status ?? 1)
}

const repo = resolveRepo()
if (!repo) {
  console.error(
    [
      "electrobun-android checkout не найден.",
      "Укажите ELECTROBUN_ANDROID_REPO=/path/to/electrobun-android или выполните:",
      "  bun run android:clone",
    ].join("\n"),
  )
  process.exit(2)
}

const cli = path.join(repo, "package", "src", "mobile", "cli.ts")
const withSources = args.includes('--sources')
const rest = args.length ? args.filter(arg => arg !== '--sources') : ["diag"]
// Возвращает useWideViewPort/loadWithOverviewMode в ElectrobunActivity.kt
// (прежняя схема масштабирования десктопной сетки 1420px из index.html).
const preload = ["--preload", path.join(import.meta.dir, "android-webview-overlay.mjs")]

// Единственный проект и артефакт создаёт Gradle-бэкенд Electrobun.
const windows = process.platform === "win32"
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT ||
  (windows && process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Android", "Sdk") : undefined)
const env = { ...process.env }
if (sdk) env.ANDROID_HOME = sdk
if (env.JAVA_HOME_17_X64) env.JAVA_HOME = env.JAVA_HOME_17_X64
else if (windows) {
  const jbr = path.join(env.ProgramFiles || 'C:/Program Files', 'Android/Android Studio/jbr')
  if (existsSync(path.join(jbr, 'bin/java.exe'))) env.JAVA_HOME = jbr
}
if (rest.some(arg => arg.startsWith('--backend=') && arg !== '--backend=gradle')) throw new Error('Xneon Launcher requires Gradle for JNI')
if (!env.GRADLE_HOME && !Bun.which('gradle') && ['build','dev','doctor'].includes(rest[0])) {
  const wrapper = path.join(root, 'android/build')
  const dist = path.join(env.GRADLE_USER_HOME || path.join(os.homedir(), '.gradle'), 'wrapper/dists/gradle-8.14.3-bin')
  const findGradle = () => existsSync(dist) && Array.from(new Bun.Glob('*/gradle-8.14.3/bin/gradle').scanSync({ cwd: dist, absolute: true }))[0]
  if (!findGradle()) {
    const result = spawnSync(windows ? 'cmd.exe' : 'sh', [...(windows ? ['/d','/c','gradlew.bat'] : ['gradlew']), '--version'], {cwd: wrapper, env, stdio:'inherit'})
    if (result.status !== 0) process.exit(result.status ?? 1)
  }
  env.GRADLE_HOME = path.dirname(path.dirname(findGradle()))
}
const started = Date.now()
const result = spawnSync(process.execPath, [...preload, cli, 'android', ...rest, `--root=${root}`], {
  cwd: repo, stdio: 'inherit', env: { ...env, ELECTROBUN_ANDROID_REPO: repo, XNLC_ANDROID_TARGET: '1' },
})
if (withSources && result.status === 0) {
  const output = path.join(root, 'release-electrobun', env.XNEON_ARTIFACT_CHANNEL || 'stable', 'android')
  const archive = spawnSync(windows ? 'python' : 'python3', ['scripts/android-sources.py', repo, output, String(started)], {cwd: root, stdio: 'inherit'})
  if (archive.error) throw archive.error
  process.exit(archive.status ?? 1)
}
process.exit(result.status ?? 1)
