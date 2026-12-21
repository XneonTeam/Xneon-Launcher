import assert from "node:assert/strict"
import { createHash, randomBytes } from "node:crypto"
import { constants } from "node:fs"
import { copyFile, lstat, mkdir, open, readFile, rename, rm } from "node:fs/promises"
import path from "node:path"
import { androidVersionCode } from "../../lib/android-version"
import { expectedUpdateBaseUrl } from "./repository-identity"
import { updatePublicKeys } from "./update-public-keys"
import {
  compareReleaseVersions, verifySignedAndroidUpdateManifest,
  type AndroidUpdateTarget, type UpdateFile,
} from "./update-manifest"
import type { VerifiedAndroidUpdate } from "./android-update-feed"
import { syncUnixUpdateDirectory } from "./unix-update-transaction"

export type AndroidInstalledBuild = { channel: "stable" | "canary"; version: string; hash: string }
type Pending = { from: AndroidInstalledBuild; manifest: string; signature: string; payload: string; deferred: boolean }
type State = { schemaVersion: 1; channel?: "stable" | "canary"; pending?: Pending }
export type PendingAndroidUpdate = { update: VerifiedAndroidUpdate; path: string; deferred: boolean }

export async function verifyAndroidUpdateFile(file: string, artifact: UpdateFile) {
  const info = await lstat(file)
  assert.ok(info.isFile() && !info.isSymbolicLink() && info.size === artifact.downloadSize, "Update file size differs from signed manifest")
  const head = Buffer.from(await Bun.file(file).slice(0, 4).arrayBuffer())
  assert.ok(head.length === 4 && head.readUInt32BE(0) === 0x504b0304, "Update file is not an APK archive")
  const hash = createHash("sha256")
  for await (const chunk of Bun.file(file).stream()) hash.update(chunk)
  assert.equal(hash.digest("hex"), artifact.downloadSha256, "Update file SHA-256 differs from signed manifest")
}

/** Android pending хранит подписанный манифест и APK; установка отдаётся системному установщику. */
export class AndroidUpdateStateStore {
  private queue: Promise<void> = Promise.resolve()
  constructor(private readonly directory: string, private readonly filesDir: string,
    private readonly keys: Readonly<Record<string, string>> = updatePublicKeys) {}

  private async privateDirectory(create = false) {
    if (create) await mkdir(this.directory, { recursive: true, mode: 0o700 })
    const info = await lstat(this.directory)
    assert.ok(info.isDirectory(), "Unsafe Android update state directory")
    if (typeof process.getuid === "function") {
      assert.ok(info.uid === process.getuid() && !(info.mode & 0o077), "Android update state directory is not private")
    }
  }
  private mutate<T>(operation: () => Promise<T>) {
    const result = this.queue.then(operation)
    this.queue = result.then(() => {}, () => {})
    return result
  }
  private async read(): Promise<State> {
    try {
      await this.privateDirectory()
      const file = path.join(this.directory, "state.json"), info = await lstat(file)
      assert.ok(info.isFile() && !info.isSymbolicLink() && info.size <= 128 * 1024, "Invalid Android update state file")
      const state = JSON.parse(await readFile(file, "utf8")) as State
      assert.ok(state?.schemaVersion === 1 && (state.channel === undefined || state.channel === "stable" || state.channel === "canary"), "Invalid Android update state")
      return state
    } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return { schemaVersion: 1 }; throw error }
  }
  private async write(state: State) {
    await this.privateDirectory(true)
    const temporary = path.join(this.directory, `state-${randomBytes(16).toString("hex")}.tmp`)
    try {
      const handle = await open(temporary, "wx", 0o600)
      try { await handle.writeFile(JSON.stringify(state)); await handle.sync() } finally { await handle.close() }
      await rename(temporary, path.join(this.directory, "state.json"))
      await syncUnixUpdateDirectory(this.directory); await syncUnixUpdateDirectory(path.dirname(this.directory))
    } finally { await rm(temporary, { force: true }) }
  }
  private payloadPath(file: unknown) {
    assert.ok(typeof file === "string" && /^payload-[a-f0-9]{32}\.apk$/.test(file), "Invalid pending update file")
    return path.join(this.filesDir, file)
  }
  private async removePayload(pending?: Pending) { if (pending) await rm(this.payloadPath(pending.payload), { force: true }) }
  private async payloadDirectory() {
    await mkdir(this.filesDir, { recursive: true, mode: 0o700 })
    assert.ok((await lstat(this.filesDir)).isDirectory(), "Unsafe Android update payload directory")
  }
  async getChannel(fallback: AndroidInstalledBuild["channel"]) { await this.queue; return (await this.read()).channel ?? fallback }
  selectChannel(channel: AndroidInstalledBuild["channel"]) {
    return this.mutate(async () => {
      assert.ok(channel === "stable" || channel === "canary", "Invalid update channel")
      const old = await this.read()
      await this.write({ schemaVersion: 1, channel }); await this.removePayload(old.pending)
    })
  }
  clearPending() {
    return this.mutate(async () => {
      const state = await this.read()
      await this.write({ schemaVersion: 1, channel: state.channel }); await this.removePayload(state.pending)
    })
  }
  stage(local: AndroidInstalledBuild, update: VerifiedAndroidUpdate, source: string) {
    return this.mutate(async () => {
      const channel = update.manifest.channel
      const manifest = verifySignedAndroidUpdateManifest(update.manifestBytes, update.signatureBytes, this.keys,
        { channel, platform: "android", arch: "arm64" } satisfies AndroidUpdateTarget)
      assert.equal(manifest.hash, update.manifest.hash, "Pending update hash differs from verified manifest")
      assert.deepEqual(manifest.artifact, update.manifest.artifact, "Pending update artifact differs from verified manifest")
      if (channel === local.channel) assert.ok(compareReleaseVersions(manifest.version, local.version) > 0, "Pending update must be newer")
      assert.ok(manifest.versionCode > androidVersionCode(local.version), "Pending update version code must be newer")
      await verifyAndroidUpdateFile(source, manifest.artifact)
      await this.privateDirectory(true)
      await this.payloadDirectory()
      const payload = `payload-${randomBytes(16).toString("hex")}.apk`, file = this.payloadPath(payload)
      let published = false
      try {
        await copyFile(source, file, constants.COPYFILE_EXCL)
        await verifyAndroidUpdateFile(file, manifest.artifact)
        const handle = await open(file, "r+")
        try { await handle.sync() } finally { await handle.close() }
        const old = await this.read()
        await this.write({ schemaVersion: 1, channel, pending: {
          from: { channel: local.channel, version: local.version, hash: local.hash },
          manifest: update.manifestBytes.toString("base64"),
          signature: update.signatureBytes.toString("base64"), payload, deferred: false,
        } })
        published = true
        await this.removePayload(old.pending)
      } catch (error) { if (!published) await rm(file, { force: true }); throw error }
    })
  }
  private async inspect(local: AndroidInstalledBuild): Promise<PendingAndroidUpdate | null> {
    const state = await this.read(), saved = state.pending
    if (!saved) return null
    assert.ok(state.channel && saved.from && typeof saved.manifest === "string" && saved.manifest.length <= 90_000 &&
      typeof saved.signature === "string" && saved.signature.length <= 2048, "Invalid pending update metadata")
    const manifestBytes = Buffer.from(saved.manifest, "base64"), signatureBytes = Buffer.from(saved.signature, "base64")
    const manifest = verifySignedAndroidUpdateManifest(manifestBytes, signatureBytes, this.keys,
      { channel: state.channel, platform: "android", arch: "arm64" } satisfies AndroidUpdateTarget)
    if (local.channel === manifest.channel && compareReleaseVersions(manifest.version, local.version) <= 0) return null
    assert.ok(saved.from.channel === local.channel && saved.from.version === local.version, "Pending update belongs to a different installed build")
    if (local.channel === manifest.channel) assert.ok(compareReleaseVersions(manifest.version, local.version) > 0, "Pending update must be newer")
    assert.ok(manifest.versionCode > androidVersionCode(local.version), "Pending update version code must be newer")
    const file = this.payloadPath(saved.payload)
    await verifyAndroidUpdateFile(file, manifest.artifact)
    return {
      update: { manifest, manifestBytes, signatureBytes, baseUrl: expectedUpdateBaseUrl(manifest.channel, manifest.version) },
      path: file, deferred: saved.deferred === true,
    }
  }
  async peek(local: AndroidInstalledBuild) { await this.queue; return this.inspect(local) }
  defer(local: AndroidInstalledBuild) {
    return this.mutate(async () => {
      assert.ok(await this.inspect(local), "No downloaded update to defer")
      const state = await this.read(); state.pending!.deferred = true; await this.write(state)
    })
  }
  consumeDeferred(local: AndroidInstalledBuild) {
    return this.mutate(async () => {
      assert.ok(await this.inspect(local), "No downloaded update to resume")
      const state = await this.read(); state.pending!.deferred = false; await this.write(state)
    })
  }
}
