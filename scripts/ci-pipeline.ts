import assert from "node:assert/strict"
import { appendFile, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import packageJson from "../package.json"
import { inspectElectrobunRelease, nativeArtifactNames } from "./electrobun-artifacts"
import { verifySignedUpdateFeed } from "./verify-signed-update-feed"
import {
  UPDATE_MAX_BYTES, androidArtifactName, compatibilityManifestFileName, manifestFileName, updateInstallerName,
  type UpdateTarget,
} from "../electrobun/main/update-manifest"
import { linuxPackageNames } from "./package-linux"
import { checksumText, verifyChecksums } from "./artifact-checksums"
import { releaseTargets, type ReleaseTarget } from "./release-targets"
import { normalizeRepositoryIdentity } from "../lib/repository-identity"
import { repositoryFromEnvironment, resolveRepositoryIdentity } from "./repository-identity"
export { checksumText, verifyChecksums }

const versionPattern = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-(?:pre|beta)[1-9]\d{0,8})?$/

/**
 * Идентичность текущего запуска: сначала окружение (GitHub Actions или явный
 * `XNLC_REPOSITORY`), затем git remote. В форке это его `owner/repo`, в
 * официальном репозитории — официальный; хардкода нет.
 */
function currentRepository(): string {
  return repositoryFromEnvironment(process.env) ?? resolveRepositoryIdentity()
}
// Опубликованная матрица. Тот же список обязан повторяться в обоих workflow.
const targets = releaseTargets
type DesktopReleaseTarget = ReleaseTarget & { platform: "win" | "linux" | "macos" }
const desktopTargets = targets.filter((target): target is DesktopReleaseTarget => target.platform !== "android")
const hasLinux = desktopTargets.some(target => target.platform === "linux")
const hasAndroid = targets.some(target => target.platform === "android")
const androidReleaseDirectory = "android-release"
const androidSourcesName = (version: string) => `xneon-launcher-${version}-android-arm64-sources.zip`
const androidTarget = (version: string): UpdateTarget => ({ channel: releaseChannel(version), platform: "android", arch: "arm64" })

export type ReleaseChannel = "stable" | "canary"

/** Канал определяется самим релизом: -preN/-betaN — canary, обычная версия — stable. */
export function releaseChannel(version: string): ReleaseChannel {
  assert.match(version, versionPattern, "Use a stable version, <version>-preN or <version>-betaN")
  return version.includes("-") ? "canary" : "stable"
}

/** Отдельный скрипт канала не должен собирать чужой релиз. */
export function assertReleaseChannel(version: string, expected: ReleaseChannel) {
  assert.equal(releaseChannel(version), expected,
    `The ${expected} pipeline cannot build ${version}; bump the version or run the ${releaseChannel(version)} pipeline`)
}

/**
 * Репозиторий релиза — тот, из которого собрана эта копия. `GITHUB_REPOSITORY`
 * в Actions и git remote локально дают `owner/repo`; официальный репозиторий и
 * форк проходят одинаково, а чужой (подменённый) идентификатор — нет.
 */
export function releaseIdentity(ref: string, version: string, repo: string) {
  const expected = currentRepository()
  assert.equal(normalizeRepositoryIdentity(repo), expected,
    `This build belongs to ${expected}, not ${repo}; run the release from its own repository`)
  assert.match(version, versionPattern, "Use a stable version, <version>-preN or <version>-betaN")
  assert.equal(ref, "refs/tags/v" + version, "Tag must match the actual package version")
  return { tag: "v" + version, version, prerelease: version.includes("-") }
}

async function api(resource: string) {
  const repository = currentRepository()
  const response = await fetch(`https://api.github.com/repos/${repository}/${resource}`, {
    headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${process.env.GH_TOKEN}`, "X-GitHub-Api-Version": "2022-11-28" },
  })
  assert.ok(response.ok, `GitHub API failed: ${response.status} ${resource}`)
  return response.json() as Promise<any>
}

async function tagCommit(tag: string) {
  assert.ok(tag.startsWith("v") && versionPattern.test(tag.slice(1)), "Invalid version tag")
  let object = (await api("git/ref/tags/" + encodeURIComponent(tag))).object
  for (let depth = 0; object.type === "tag" && depth < 8; depth++) object = (await api("git/tags/" + object.sha)).object
  assert.equal(object.type, "commit", "Tag must resolve to a commit")
  assert.match(object.sha, /^[a-f0-9]{40}$/)
  // Поддерживаются lightweight и annotated tags; commit обязан принадлежать main.
  const comparison = await api(`compare/${object.sha}...main`)
  assert.ok(["ahead", "identical"].includes(comparison.status), "Release commit must be reachable from main")
  return object.sha as string
}

async function outputs(values: Record<string, unknown>) {
  const text = Object.entries(values).map(([key, value]) => key + "=" + (typeof value === "object" ? JSON.stringify(value) : String(value))).join("\n") + "\n"
  assert.ok(process.env.GITHUB_OUTPUT, "GITHUB_OUTPUT is required")
  await appendFile(process.env.GITHUB_OUTPUT, text)
}

export async function guardReleaseTag() {
  const repository = currentRepository()
  const release = releaseIdentity(process.env.GITHUB_REF!, packageJson.version, process.env.GITHUB_REPOSITORY ?? repository)
  assert.equal(await tagCommit(release.tag), process.env.GITHUB_SHA, "Release tag moved after validation")
  const existing = await fetch(`https://api.github.com/repos/${repository}/releases/tags/${encodeURIComponent(release.tag)}`, {
    headers: { Authorization: `Bearer ${process.env.GH_TOKEN}`, Accept: "application/vnd.github+json" },
  })
  // Не удаляем чужие assets и не оставляем старые непроверенные вложения в релизе.
  assert.equal(existing.status, 404, "Release already exists or cannot be inspected; refusing to overwrite its assets")
}

const nativeSets = (version: string) => {
  const channel = releaseChannel(version)
  return desktopTargets.map(target => ({
    platform: target.platform,
    arch: target.arch,
    channel,
    version,
    // NSIS собирается для обоих Windows-каналов: это единственный способ сменить канал.
    nsis: target.platform === "win",
  }))
}
const portableName = (version: string) => `xneon-launcher-${version}-win-x64-portable.zip`
/** Portable — независимый профиль, доступный в обоих каналах. */
const hasPortable = (version: string) => { releaseChannel(version); return true }
const linuxPackagesDirectory = "native-linux-x64-packages"
/** Системные Linux-пакеты собираются в обоих каналах: stable и canary. */

const packageMagic: Record<string, (head: Buffer) => void> = {
  deb: head => assert.equal(head.subarray(0, 21).toString(), "!<arch>\ndebian-binary", "Expected a deb archive"),
  rpm: head => assert.deepEqual([...head.subarray(0, 4)], [0xed, 0xab, 0xee, 0xdb], "Expected an rpm archive"),
  pacman: head => assert.deepEqual([...head.subarray(0, 4)], [0x28, 0xb5, 0x2f, 0xfd], "Expected a zstd pacman archive"),
  AppImage: head => {
    assert.equal(head.subarray(1, 4).toString(), "ELF", "Expected an AppImage runtime")
    assert.deepEqual([...head.subarray(8, 11)], [0x41, 0x49, 0x02], "Expected an AppImage type-2 header")
  },
  xz: head => assert.deepEqual([...head.subarray(0, 6)], [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00], "Expected an xz tarball"),
}

/** Перепроверка Linux-пакетов: allowlist, checksums и формат каждого файла. */
export async function verifyLinuxPackages(directory: string, version: string) {
  const names = linuxPackageNames(version)
  await verifyChecksums(directory, names)
  for (const name of names) {
    const file = Bun.file(path.join(directory, name))
    assert.ok(file.size > 1024 ** 2, "Linux package is too small: " + name)
    packageMagic[name.split(".").pop()!]?.(Buffer.from(await file.slice(0, 21).arrayBuffer()))
  }
}

/** Перепроверка Android release: APK, исходники и checksums. */
export async function checkAndroidRelease(directory: string, version: string) {
  const apk = androidArtifactName(version), sources = androidSourcesName(version), names = [apk, sources]
  const present = (await readdir(directory)).sort()
  const checksums = present.includes("SHA256SUMS.txt")
  assert.deepEqual(present, [...names, ...(checksums ? ["SHA256SUMS.txt"] : [])].sort(), "Unexpected Android release files")
  if (checksums) await verifyChecksums(directory, names)
  const packageInfo = await lstat(path.join(directory, apk))
  assert.ok(packageInfo.isFile() && !packageInfo.isSymbolicLink() && packageInfo.size > 1024 ** 2 && packageInfo.size <= UPDATE_MAX_BYTES,
    "Invalid Android APK size")
  const sourcesInfo = await lstat(path.join(directory, sources))
  assert.ok(sourcesInfo.isFile() && !sourcesInfo.isSymbolicLink() && sourcesInfo.size > 0 && sourcesInfo.size <= UPDATE_MAX_BYTES,
    "Invalid Android sources size")
  for (const name of names) {
    const head = Buffer.from(await Bun.file(path.join(directory, name)).slice(0, 4).arrayBuffer())
    assert.ok(head.length === 4 && head.readUInt32BE(0) === 0x504b0304, "Expected an APK/ZIP archive: " + name)
  }
  return names
}

/** Перепроверка скачанных artifacts перед передачей в signing step. */
export async function checkCandidates(input: string, version: string) {
  const sets = nativeSets(version)
  const directories = sets.map(options => `native-${options.platform}-${options.arch}-${options.channel}`)
  assert.deepEqual((await readdir(input)).sort(), [...directories,
    ...(hasPortable(version) ? ["native-win-x64-portable"] : []),
    ...(hasLinux ? [linuxPackagesDirectory] : []),
    ...(hasAndroid ? [androidReleaseDirectory] : [])].sort(), "Unexpected artifact containers")
  for (const [index, options] of sets.entries()) {
    await inspectElectrobunRelease(path.join(input, directories[index]), { ...options, requireChecksums: true })
  }
  if (hasPortable(version)) await verifyChecksums(path.join(input, "native-win-x64-portable"), [portableName(version)])
  if (hasLinux) await verifyLinuxPackages(path.join(input, linuxPackagesDirectory), version)
  if (hasAndroid) await checkAndroidRelease(path.join(input, androidReleaseDirectory), version)
}

export function publishedArtifactName(file: string, version: string): string {
  for (const options of nativeSets(version)) {
    if (file !== nativeArtifactNames(options)[3]) continue
    const platform = options.platform === "macos" ? "mac" : options.platform
    const extension = options.platform === "macos" ? ".dmg" : options.platform === "win" ? "-setup.zip" : "-setup.tar.gz"
    return `xneon-launcher-${version}-${platform}-${options.arch}${extension}`
  }
  return file
}

export function publicationNames(version: string, patches: string[] = []) {
  const channel = releaseChannel(version)
  for (const name of patches) assert.match(name, new RegExp(`^${channel}-(?:${desktopTargets.map(target => `${target.platform}-${target.arch}`).join("|")})-[a-z0-9]+\\.patch$`))
  const android = androidTarget(version)
  return [...nativeSets(version).flatMap(options => nativeArtifactNames(options).map(file => publishedArtifactName(file, version))),
    ...(hasPortable(version) ? [portableName(version)] : []),
    ...(hasLinux ? linuxPackageNames(version) : []),
    ...nativeSets(version).flatMap(options => {
      const target: UpdateTarget = { channel: options.channel, platform: options.platform, arch: options.arch }
      return [manifestFileName(target) + ".sig", compatibilityManifestFileName(target) + ".sig"]
    }),
    ...(hasAndroid ? [
      androidArtifactName(version), androidSourcesName(version),
      manifestFileName(android), manifestFileName(android) + ".sig",
      compatibilityManifestFileName(android), compatibilityManifestFileName(android) + ".sig",
    ] : []),
    ...patches].sort()
}

/** Повторно проверяет плоский release allowlist, trusted signatures и исходный SDK payload. */
export async function verifyPublication(directory: string, version: string) {
  const files = await readdir(directory)
  const names = publicationNames(version, files.filter(file => file.endsWith(".patch")))
  await verifyChecksums(directory, names)
  await mkdir(".tmp", { recursive: true })
  const scratch = await mkdtemp(path.resolve(".tmp/ci-publication-"))
  try {
    for (const [index, options] of nativeSets(version).entries()) {
      const subset = path.join(scratch, String(index))
      await mkdir(subset)
      const prefix = `${options.channel}-${options.platform}-${options.arch}-`
      for (const name of [...nativeArtifactNames(options), ...names.filter(file => file.startsWith(prefix) && file.endsWith(".patch"))]) await copyFile(path.join(directory, publishedArtifactName(name, version)), path.join(subset, name))
      await inspectElectrobunRelease(subset, options)
    }
    const signed = path.join(scratch, "signed")
    await mkdir(signed)
    const sets = nativeSets(version)
    const targets: UpdateTarget[] = sets.map(options => ({ channel: options.channel, platform: options.platform, arch: options.arch }))
    for (const options of sets) {
      const target: UpdateTarget = { channel: options.channel, platform: options.platform, arch: options.arch }
      const names = [
        manifestFileName(target), manifestFileName(target) + ".sig",
        compatibilityManifestFileName(target), compatibilityManifestFileName(target) + ".sig",
        nativeArtifactNames(options)[2],
      ]
      // Подписанный установщик есть только у Windows; Unix ставится своим helper-ом.
      if (options.platform === "win") names.push(updateInstallerName(version))
      // Linux-манифест подписывает все пять системных пакетов, значит они входят
      // в набор, который проверяет `verifySignedUpdateFeed`.
      if (options.platform === "linux") names.push(...linuxPackageNames(version))
      for (const name of names) await copyFile(path.join(directory, name), path.join(signed, name))
    }
    if (hasAndroid) {
      const target = androidTarget(version)
      targets.push(target)
      for (const name of [manifestFileName(target), manifestFileName(target) + ".sig",
        compatibilityManifestFileName(target), compatibilityManifestFileName(target) + ".sig",
        androidArtifactName(version)]) {
        await copyFile(path.join(directory, name), path.join(signed, name))
      }
    }
    await verifySignedUpdateFeed(signed, version, targets)
  } finally { await rm(scratch, { recursive: true, force: true }) }
  return names
}

/** Сборка release-каталога не допускает произвольного glob и подмены исходного payload при signing. */
export async function assemblePublication(input: string, output: string, version: string) {
  const sets = nativeSets(version)
  const directories = sets.map(options => `native-${options.platform}-${options.arch}-${options.channel}`)
  assert.deepEqual((await readdir(input)).sort(), [...directories,
    ...(hasPortable(version) ? ["native-win-x64-portable"] : []),
    ...(hasLinux ? [linuxPackagesDirectory] : []),
    ...(hasAndroid ? [androidReleaseDirectory] : []), "update-verified"].sort(), "Unexpected artifact containers")
  await mkdir(output)
  for (const [index, options] of sets.entries()) {
    const source = path.join(input, directories[index])
    const inspected = await inspectElectrobunRelease(source, { ...options, requireChecksums: true })
    for (const file of inspected.files) await copyFile(path.join(source, file), path.join(output, publishedArtifactName(file, version)))
  }
  if (hasPortable(version)) {
    const portable = path.join(input, "native-win-x64-portable")
    await verifyChecksums(portable, [portableName(version)])
    await copyFile(path.join(portable, portableName(version)), path.join(output, portableName(version)))
  }
  if (hasLinux) {
    const packages = path.join(input, linuxPackagesDirectory)
    await verifyLinuxPackages(packages, version)
    for (const name of linuxPackageNames(version)) await copyFile(path.join(packages, name), path.join(output, name))
  }
  if (hasAndroid) {
    const android = path.join(input, androidReleaseDirectory)
    for (const name of await checkAndroidRelease(android, version)) await copyFile(path.join(android, name), path.join(output, name))
  }
  const signed = path.join(input, "update-verified")
  assert.ok((await readdir(signed)).includes("SHA256SUMS.txt"), "Missing signed transport checksums")
  const targets: UpdateTarget[] = sets.map(options => ({ channel: options.channel, platform: options.platform, arch: options.arch }))
  if (hasAndroid) targets.push(androidTarget(version))
  const originals = new Map<string, Record<string, unknown>>()
  for (const target of targets.filter(target => target.platform !== "android")) {
    const current = JSON.parse(await readFile(path.join(output, compatibilityManifestFileName(target)), "utf8"))
    originals.set(manifestFileName(target), current)
    originals.set(compatibilityManifestFileName(target), current)
  }
  const androidManifests = new Set(hasAndroid
    ? [manifestFileName(androidTarget(version)), compatibilityManifestFileName(androidTarget(version))]
    : [])
  const signedFiles = await verifySignedUpdateFeed(signed, version, targets)
  for (const file of signedFiles) {
    if (/-(?:update|update-v2)\.json$/.test(file)) {
      const original = originals.get(file)
      if (original) {
        const current = JSON.parse(await readFile(path.join(signed, file), "utf8"))
        const { downloadSize, downloadSha256, ...artifact } = current.artifact
        const comparable = { ...current, artifact }
        // Подписанный v1 расширяет native-документ только transport-полями; всё, что
        // native объявил сам, обязано совпасть байт-в-байт после снятия подписи.
        for (const key of Object.keys(original)) assert.deepEqual(comparable[key], original[key], "Signing changed native manifest field: " + key)
      } else assert.ok(androidManifests.has(file), "Signed manifest has no native counterpart: " + file)
    } else if (!file.endsWith(".sig")) {
      assert.equal(await checksumText(output, [file]), await checksumText(signed, [file]), "Signing changed publication bytes")
    }
    await copyFile(path.join(signed, file), path.join(output, file))
  }
  const files = await readdir(output)
  await writeFile(path.join(output, "SHA256SUMS.txt"), await checksumText(output, files), { flag: "wx" })
  await verifyPublication(output, version)
}

/**
 * Общий CLI для двух отдельных входных скриптов: release (stable) и pre-release (canary).
 * Канал фиксирован скриптом, а версия пакета обязана ему соответствовать.
 */
export async function releaseCli(expected: ReleaseChannel) {
  const version = packageJson.version
  assertReleaseChannel(version, expected)
  const [action, input, output] = Bun.argv.slice(2)
  if (action === "channel") console.log(expected)
  else if (action === "identity") {
    await outputs(releaseIdentity(process.env.GITHUB_REF!, version, process.env.GITHUB_REPOSITORY ?? currentRepository()))
  }
  else if (action === "guard-tag") await guardReleaseTag()
  else if (action === "check") await checkCandidates(input, version)
  else if (action === "assemble") await assemblePublication(input, output, version)
  else if (action === "verify") await verifyPublication(input, version)
  else throw new Error(`Usage: ci-${expected === "stable" ? "release" : "pre-release"} <channel|identity|guard-tag|check input|assemble input output|verify input>`)
}
