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

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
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
  const clone = spawnSync("git", ["clone", "--depth=1", "--branch", "main", "https://github.com/Pocketboardsh-Technologies-inc/electrobun-extended.git", target], { stdio: "inherit" })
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

// Electrobun sidecar_spawn.c uses posix_spawn, которого нет в bionic до API 28,
// и glibc-расширения addchdir_np/addclosefrom_np. Для Android-сборки
// подменяем spawn на fork/exec с тем же контрактом (три pipe + errno при
// ошибке exec). Патч идемпотентен и применяется к pinned checkout.
function patchAndroidSidecarSpawn(repoRoot) {
  const file = path.join(repoRoot, "package", "src", "core", "sidecar_spawn.c")
  if (!existsSync(file)) return
  const source = readFileSync(file, "utf8")
  if (source.includes("ELECTROBUN_ANDROID_SIDECAR_SPAWN")) return
  const include = "#include <unistd.h>"
  if (!source.includes(include)) throw new Error("Unexpected sidecar_spawn.c layout")
  const android = `
#if defined(__ANDROID__)
// ELECTROBUN_ANDROID_SIDECAR_SPAWN: bionic API 26 has no posix_spawn and no
// glibc *_np file actions, so implement the same contract with fork/exec.
#include <stdlib.h>
#include <sys/resource.h>
#include <sys/types.h>
#include <sys/wait.h>

static int make_pipe(int pair[2]) {
    if (pipe2(pair, O_CLOEXEC) < 0) return errno;
    for (int i = 0; i < 2; ++i) {
        if (pair[i] < 3) {
            int moved = fcntl(pair[i], F_DUPFD_CLOEXEC, 3);
            if (moved < 0) return errno;
            close(pair[i]);
            pair[i] = moved;
        }
    }
    return 0;
}

__attribute__((visibility("hidden")))
int electrobun_sidecar_spawn(char *const argv[], char *const envp[], const char *cwd,
                             pid_t *pid, int parent[3]) {
    int pipes[3][2] = {{-1, -1}, {-1, -1}, {-1, -1}};
    int errpipe[2] = {-1, -1};
    int result = make_pipe(errpipe);
    if (result) return result;
    const int child_end[3] = {0, 1, 1};
    for (int i = 0; i < 3; ++i) {
        result = make_pipe(pipes[i]);
        if (result) goto cleanup;
    }

    int max_fd = 65536;
    struct rlimit limit;
    if (getrlimit(RLIMIT_NOFILE, &limit) == 0 && limit.rlim_cur != RLIM_INFINITY && limit.rlim_cur > 0) {
        if (limit.rlim_cur < (rlim_t)max_fd) max_fd = (int)limit.rlim_cur;
    }

    pid_t child = fork();
    if (child < 0) {
        result = errno;
        goto cleanup;
    }
    if (child == 0) {
        int err = 0;
        if (setpgid(0, 0) < 0) err = errno;
        if (!err && chdir(cwd) != 0) err = errno;
        for (int i = 0; !err && i < 3; ++i) {
            if (dup2(pipes[i][child_end[i]], i) < 0) err = errno;
        }
        if (err) {
            (void)!write(errpipe[1], &err, sizeof err);
            _exit(127);
        }
        for (int fd = 3; fd < max_fd; ++fd) {
            if (fd != errpipe[1]) close(fd);
        }
        execve(argv[0], argv, envp);
        err = errno;
        (void)!write(errpipe[1], &err, sizeof err);
        _exit(127);
    }

    close(errpipe[1]);
    errpipe[1] = -1;
    int child_errno = 0;
    ssize_t read_bytes;
    do {
        read_bytes = read(errpipe[0], &child_errno, sizeof child_errno);
    } while (read_bytes < 0 && errno == EINTR);
    if (read_bytes == (ssize_t)sizeof child_errno) {
        int status;
        while (waitpid(child, &status, 0) < 0 && errno == EINTR) {}
        result = child_errno;
        goto cleanup;
    }

    result = 0;
    *pid = child;
    for (int i = 0; i < 3; ++i) {
        int end = 1 - child_end[i];
        parent[i] = pipes[i][end];
        pipes[i][end] = -1;
    }

cleanup:
    if (errpipe[0] >= 0) close(errpipe[0]);
    if (errpipe[1] >= 0) close(errpipe[1]);
    for (int i = 0; i < 3; ++i)
        for (int j = 0; j < 2; ++j)
            if (pipes[i][j] >= 0) close(pipes[i][j]);
    return result;
}
#else
`
  const patched = source.replace(include, include + android) + "\n#endif\n"
  writeFileSync(file, patched)
}

patchAndroidSidecarSpawn(repo)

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
// Канал берётся из того же `XNEON_ARTIFACT_CHANNEL`, что и у desktop-лаунчера:
// `dev` -> debug APK (канал `dev`, обновления недоступны), `stable`/`canary` ->
// release APK через `assembleRelease`. Без явного env release-канал
// определяется версией (`-preN`/`-betaN` -> canary, обычная -> stable).
const command = rest[0]
const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version
const versionChannel = version.includes('-') ? 'canary' : 'stable'
const envChannel = process.env.XNEON_ARTIFACT_CHANNEL
if (envChannel !== undefined && !['dev', 'stable', 'canary'].includes(envChannel)) {
  throw new Error(`Invalid XNEON_ARTIFACT_CHANNEL: ${envChannel}`)
}
const modeIndex = rest.findIndex(arg => arg === '--mode' || arg.startsWith('--mode='))
const requestedMode = modeIndex < 0 ? undefined
  : rest[modeIndex] === '--mode' ? rest[modeIndex + 1] : rest[modeIndex].slice('--mode='.length)
const channel = command === 'dev' ? 'dev'
  : command === 'build' ? (envChannel ?? (requestedMode === 'release' ? versionChannel : 'dev'))
  : envChannel
let forkArgs = rest
if (command === 'build' || command === 'dev') {
  if (channel && channel !== 'dev' && channel !== versionChannel) {
    throw new Error(`XNEON_ARTIFACT_CHANNEL=${channel} does not match version ${version}: use ${versionChannel} or dev`)
  }
  const mode = channel === 'dev' ? 'debug' : 'release'
  if (requestedMode && requestedMode !== mode) throw new Error(`Channel ${channel} requires --mode=${mode}`)
  const withoutMode = rest.filter((_, index) => index !== modeIndex && !(rest[modeIndex] === '--mode' && index === modeIndex + 1))
  forkArgs = [...withoutMode, `--mode=${mode}`]
}
const env = { ...process.env }
if (channel) env.XNEON_ARTIFACT_CHANNEL = channel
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
// Форк копирует renderer в уже существующий проект без очистки, а Gradle
// оставляет в APK осиротевшие записи прошлых сборок. Для чистого APK удаляем
// сгенерированный проект и web-пейлоад (runtime и debug.keystore сохраняются).
function removeTree(target) {
  for (let attempt = 0; ; attempt++) {
    try {
      rmSync(target, { recursive: true, force: true })
      return
    } catch (error) {
      // Одноразовый Gradle-демон может отпускать lock-файлы ещё несколько секунд.
      if (!['EBUSY', 'EPERM'].includes(error?.code) || attempt >= 40) throw error
      Bun.sleepSync(250)
    }
  }
}
if (rest[0] === 'build') {
  const mobile = path.join(root, 'build-electrobun', 'mobile')
  for (const stale of [
    path.join(mobile, 'web'),
    path.join(mobile, 'android'),
  ]) {
    removeTree(stale)
  }
}
const started = Date.now()
const result = spawnSync(process.execPath, [...preload, cli, 'android', ...forkArgs, `--root=${root}`], {
  cwd: repo, stdio: 'inherit', env: { ...env, ELECTROBUN_ANDROID_REPO: repo, XNLC_ANDROID_TARGET: '1' },
})
if (withSources && result.status === 0) {
  const output = path.join(root, 'release-electrobun', `android-${env.XNEON_ARTIFACT_CHANNEL ?? 'stable'}`, 'android')
  const archive = spawnSync(windows ? 'python' : 'python3', ['scripts/android-sources.py', repo, output, String(started)], {cwd: root, stdio: 'inherit'})
  if (archive.error) throw archive.error
  process.exit(archive.status ?? 1)
}
process.exit(result.status ?? 1)
