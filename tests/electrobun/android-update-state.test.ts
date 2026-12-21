// Android update state: выбранный канал, pending-APK в filesDir, defer/consume
// и повторная проверка подписи, versionCode, размера, ZIP-сигнатуры и SHA-256.
import { expect, test } from "bun:test"
import { createHash, generateKeyPairSync, sign } from "node:crypto"
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { AndroidUpdateStateStore } from "../../electrobun/main/android-update-state"
import { appIdentifier } from "../../electrobun/main/app-identity"
import { expectedUpdateBaseUrl } from "../../electrobun/main/repository-identity"
import { androidVersionCode } from "../../lib/android-version"

const { publicKey, privateKey } = generateKeyPairSync("ed25519")
const keys = { fixture: publicKey.export({ type: "spki", format: "pem" }).toString() }
const payload = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("android apk payload fixture")])
const sha = createHash("sha256").update(payload).digest("hex")
const local = { channel: "stable" as const, version: "1.0.8", hash: "old123" }
const manifest = {
  schemaVersion: 1, identifier: appIdentifier, channel: "stable", platform: "android", arch: "arm64",
  version: "1.0.9", hash: "new123", versionCode: androidVersionCode("1.0.9"),
  artifact: { file: "xneon-launcher-1.0.9-android-arm64.apk", downloadSize: payload.length, downloadSha256: sha },
}
const manifestBytes = Buffer.from(JSON.stringify(manifest))
const signatureBytes = Buffer.from(JSON.stringify({ keyId: "fixture", signature: sign(null, manifestBytes, privateKey).toString("base64") }))
const update = { manifest, manifestBytes, signatureBytes, baseUrl: expectedUpdateBaseUrl("stable", "1.0.9") }

async function fixture(action: (directory: string, files: string, source: string) => Promise<void>) {
  const root = await mkdtemp(path.join(os.tmpdir(), "xneon-android-state-"))
  const directory = path.join(root, "state"), files = path.join(root, "files"), source = path.join(root, "source.apk")
  await mkdir(files, { recursive: true, mode: 0o700 })
  await writeFile(source, payload)
  try { await action(directory, files, source) } finally { await rm(root, { recursive: true, force: true }) }
}

test("канал и pending переживают restart, defer/consume, payload лежит в filesDir", () => fixture(async (directory, files, source) => {
  const store = new AndroidUpdateStateStore(directory, files, keys)
  await store.selectChannel("canary")
  expect(await new AndroidUpdateStateStore(directory, files, keys).getChannel("stable")).toBe("canary")
  await store.selectChannel("stable")
  expect(await store.peek(local)).toBeNull()
  await expect(store.defer(local)).rejects.toThrow(/No downloaded update/)
  await expect(store.consumeDeferred(local)).rejects.toThrow(/No downloaded update/)

  await store.stage(local, update, source)
  const pending = await store.peek(local)
  expect(pending?.deferred).toBe(false)
  expect(pending?.update.manifest.channel).toBe("stable")
  expect(path.dirname(pending!.path)).toBe(files)
  expect(path.basename(pending!.path)).toMatch(/^payload-[a-f0-9]{32}\.apk$/)
  expect(await readFile(pending!.path)).toEqual(payload)
  await store.defer(local)

  const restarted = new AndroidUpdateStateStore(directory, files, keys)
  const deferred = await restarted.peek(local)
  expect(deferred?.deferred).toBe(true)
  expect(await readFile(deferred!.path)).toEqual(payload)
  await restarted.consumeDeferred(local)
  const consumed = await new AndroidUpdateStateStore(directory, files, keys).peek(local)
  expect(consumed?.deferred).toBe(false)
  expect(await readFile(consumed!.path)).toEqual(payload)

  // Смена канала убирает pending и его payload.
  await restarted.selectChannel("stable")
  expect(await restarted.peek(local)).toBeNull()
  expect(await readdir(files)).toEqual([])
}))

test("pending проверяет SHA-256, размер, ZIP-сигнатуру, сборку и подпись при каждом обращении", () => fixture(async (directory, files, source) => {
  const store = new AndroidUpdateStateStore(directory, files, keys)
  await store.stage(local, update, source)
  const pending = (await store.peek(local))!

  await writeFile(pending.path, Buffer.alloc(payload.length))
  await expect(store.peek(local)).rejects.toThrow(/not an APK archive/)
  const corrupted = Buffer.from(payload)
  corrupted[corrupted.length - 1] ^= 0xff
  await writeFile(pending.path, corrupted)
  await expect(store.peek(local)).rejects.toThrow(/SHA-256/)
  await writeFile(pending.path, payload.subarray(0, 4))
  await expect(store.peek(local)).rejects.toThrow(/size/)
  await writeFile(pending.path, payload)

  // hash установленной сборки с манифестом не сравнивается, но from.channel/version обязателен.
  await expect(store.peek({ ...local, hash: "other123" })).resolves.toMatchObject({ path: pending.path })
  await expect(store.peek({ ...local, version: "1.0.7" })).rejects.toThrow(/installed build/)
  // Установленная версия догнала манифест — pending устарел.
  await expect(store.peek({ ...local, version: "1.0.9" })).resolves.toBeNull()

  const stateFile = path.join(directory, "state.json"), state = JSON.parse(await readFile(stateFile, "utf8"))
  state.pending.manifest = Buffer.from(JSON.stringify({ ...manifest, hash: "evil123" })).toString("base64")
  await writeFile(stateFile, JSON.stringify(state))
  await expect(store.peek(local)).rejects.toThrow(/signature/)
}))

test("непроверенный APK не становится pending, а сбой cleanup прежнего payload не теряет новый", () => fixture(async (directory, files, source) => {
  const store = new AndroidUpdateStateStore(directory, files, keys)
  const bad = path.join(path.dirname(source), "bad.apk")
  await writeFile(bad, "bad")
  await expect(store.stage(local, update, bad)).rejects.toThrow(/size/)
  expect(await store.peek(local)).toBeNull()
  const wrongHash = Buffer.from(payload)
  wrongHash[wrongHash.length - 1] ^= 0xff
  await writeFile(bad, wrongHash)
  await expect(store.stage(local, update, bad)).rejects.toThrow(/SHA-256/)
  expect(await store.peek(local)).toBeNull()
  expect(await readdir(files)).toEqual([])

  // Старая/равная версия в том же канале и меньший versionCode при смене канала отклоняются.
  await expect(store.stage({ ...local, version: "1.0.9" }, update, source)).rejects.toThrow(/newer/)
  await expect(store.stage({ channel: "canary", version: "1.0.10", hash: "old123" }, update, source)).rejects.toThrow(/version code/)
  expect(await store.peek(local)).toBeNull()

  await store.stage(local, update, source)
  const previous = (await store.peek(local))!
  await rm(previous.path)
  await mkdir(previous.path)
  await expect(store.stage(local, update, source)).rejects.toThrow()
  const pending = (await store.peek(local))!
  expect(await readFile(pending.path)).toEqual(payload)
}))
