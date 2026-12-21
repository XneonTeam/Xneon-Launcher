import type { ElectrobunConfig } from "electrobun"
import packageJson from "./package.json"
import { appIdentifier, portableAppIdentifier } from "./electrobun/main/app-identity"
import { APP_NAME } from "./lib/app-meta"
import { androidVersionCode } from "./lib/android-version"
import { updateBaseUrls } from "./electrobun/main/repository-identity"

const portable = process.env.XNEON_BUILD_PORTABLE === "1"
const identifier = portable ? portableAppIdentifier : appIdentifier
const artifactChannel = process.env.XNEON_ARTIFACT_CHANNEL ?? "stable"
if (!["stable", "canary", "dev"].includes(artifactChannel)) throw new Error("Invalid artifact channel")

if (portable && (process.platform !== "win32" || process.arch !== "x64" || artifactChannel !== "dev")) {
  throw new Error("Portable requires Windows x64 and the Electrobun dev channel")
}

/**
 * Android-таргет собирается форком `electrobun-android`. Его тип `build.android`
 * в текущем devkit (upstream) отсутствует, поэтому форма описана здесь и должна
 * совпадать с `package/src/mobile/types.ts` форка (`AndroidBuildConfig`).
 * Десктопные сборки это поле игнорируют.
 */
type AndroidBuildConfig = {
  packageId?: string
  minSdk?: number
  targetSdk?: number
  versionCode?: number
  abis?: Array<"arm64-v8a" | "armeabi-v7a" | "x86_64" | "x86">
  icon?: string
  splash?: string
  permissions?: string[]
  startView?: string
  orientation?: "any" | "portrait" | "landscape"
  backend?: "auto" | "toolchain" | "gradle"
  format?: "apk" | "aab"
  bun?: { entrypoint?: string; binary?: string; alias?: Record<string, string> }
  plugins?: Record<string, { className: string; sources: string[] }>
  capabilities?: Record<string, { allow: string[], authorities?: string[] }>
}

const android = {
  backend: 'gradle',
  packageId: identifier,
  ...(artifactChannel !== "dev" ? { versionCode: androidVersionCode(packageJson.version) } : {}),
  minSdk: 26,
  // Bun-рантайм и native core форка собираются под arm64 (x86_64 — отдельной сборкой).
  abis: ["arm64-v8a"],
  icon: "build/icon.png",
  // `dist/index.html` копируется в `views/launcher/index.html`.
  startView: "launcher",
  permissions: ["android.permission.REQUEST_INSTALL_PACKAGES"],
  // UI — десктопная сетка 1280px, пропорционально вписанная в экран;
  // в портрете она была бы нечитаемо мелкой, поэтому лаунчер альбомный.
  orientation: "landscape",
  plugins: {
    "game-runtime": { className: "org.xneon.launcher.GameRuntimePlugin", sources: ["android/platform/GameRuntimePlugin.kt"] },
  },
  capabilities: {
    layouts: { allow: ["saf:pick", "saf:open", "saf:read", "saf:write", "saf:close"], authorities: ["*"] },
    minecraft: { allow: ["game-runtime:news-reader", "game-runtime:auth-browser", "game-runtime:open-folder", "game-runtime:stage-documents", "game-runtime:clipboard-files", "game-runtime:launch", "game-runtime:controls", "game-runtime:device", "game-runtime:running", "game-runtime:status", "game-runtime:stop", "game-runtime:unpack-java", "game-runtime:import-java", "game-runtime:delete-java", "game-runtime:create-shortcut", "game-runtime:pending-shortcut", "game-runtime:server-start", "game-runtime:server-status", "game-runtime:server-command", "game-runtime:server-kill", "game-runtime:server-metrics", "game-runtime:server-notify", "game-runtime:relay-service-start", "game-runtime:relay-service-stop"] },
    updater: { allow: ["updater:status", "updater:install", "updater:openInstallSettings"] },
  },
  format: "apk",
} satisfies AndroidBuildConfig

/**
 * Мобильный сборщик требует хотя бы одно `build.views`. Десктопу это поле не
 * нужно (вид приходит из `dist` через `build.copy`), поэтому представление
 * добавляется только при сборке Android — иначе hutch собрал бы лишний бандл.
 */
const androidViews = process.env.XNLC_ANDROID_TARGET === "1"
  ? { views: { launcher: { entrypoint: "lib/android-view-entry.ts" } } }
  : {}
/** Мобильному сборщику нужен явный HTML в карте copy, а не только каталог `dist`. */
const androidHtmlCopy = process.env.XNLC_ANDROID_TARGET === "1"
  ? { "dist/index.html": "views/launcher/index.html" }
  : {}

const build = {
  mainProcess: "bun",
  bun: { entrypoint: "electrobun/main/bootstrap.ts", external: ["bun:sqlite", "bun:ffi"], define: { XNEON_PORTABLE_BUILD: JSON.stringify(portable), XNEON_DEV_HMR: JSON.stringify(artifactChannel === "dev" && !portable && process.env.XNEON_DEV_HMR === "1"), XNLC_APPLICATION_USER_AGENT: JSON.stringify(`Xneon-Launcher/${packageJson.version}`) } },
  buildFolder: portable ? "build-electrobun/portable" : "build-electrobun",
  // Hutch заменяет весь каталог Desktop-артефактов; открытый в эмуляторе APK не должен лежать внутри.
  artifactFolder: "release-electrobun/" + (process.env.XNLC_ANDROID_TARGET === "1" ? `android-${artifactChannel}` : artifactChannel),
  ...androidViews,
  copy: {
    dist: "views/launcher",
    ...androidHtmlCopy,
    "dist-workers": "bun/workers",
    ...(process.env.XNLC_ANDROID_TARGET === "1" ? {} : { "assets/native/nfd": "native/nfd" }),
    "assets/steve-skin.png": "views/launcher/assets/steve-skin.png",
    "assets/steve-skin.b64": "views/launcher/assets/steve-skin.b64",
  },
  win: { defaultRenderer: "native", bundleCEF: false, icon: "build/icon.ico" },
  mac: { defaultRenderer: "native", bundleCEF: false, createDmg: true, codesign: false, notarize: false },
  linux: { defaultRenderer: "cef", bundleCEF: true },
  android,
} as NonNullable<ElectrobunConfig["build"]> & { android: AndroidBuildConfig }

export default {
  app: {
    name: APP_NAME,
    identifier,
    version: packageJson.version,
    description: packageJson.description,
  },
  build,
  scripts: { postBuild: "scripts/set-windows-executable-identity.ts" },
  release: {
    baseUrl: process.platform === "win32" && (artifactChannel === "stable" || artifactChannel === "canary")
      ? updateBaseUrls[artifactChannel]
      : "",
  },
  runtime: { exitOnLastWindowClosed: false, appUserModelId: identifier },
} satisfies ElectrobunConfig
