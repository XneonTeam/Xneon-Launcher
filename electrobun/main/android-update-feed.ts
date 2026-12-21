import assert from "node:assert/strict"
import { androidVersionCode } from "../../lib/android-version"
import { newestPrereleaseVersion } from "./canary-release-discovery"
import { expectedUpdateBaseUrl } from "./repository-identity"
import { updatePublicKeys } from "./update-public-keys"
import { updateFeedGet, updateFeedReadBounded } from "./verified-update-feed"
import {
  compareReleaseVersions, manifestFileName, verifySignedAndroidUpdateManifest,
  type AndroidUpdateManifest, type AndroidUpdateTarget,
} from "./update-manifest"

export type VerifiedAndroidUpdate = {
  manifest: AndroidUpdateManifest
  manifestBytes: Buffer
  signatureBytes: Buffer
  baseUrl: string
}
export type AndroidFeedRequest = (url: string, signal: AbortSignal, allowMissing?: boolean) => Promise<Response | null>

export function androidManifestUrls(target: AndroidUpdateTarget, version?: string) {
  const base = expectedUpdateBaseUrl(target.channel, version)
  const name = manifestFileName(target)
  return { base, manifestUrl: `${base}/${name}`, signatureUrl: `${base}/${name}.sig` }
}

export async function resolveVerifiedAndroidUpdate(
  local: { version: string; hash: string; channel: "stable" | "canary" },
  target: AndroidUpdateTarget,
  options: {
    request?: AndroidFeedRequest
    keys?: Readonly<Record<string, string>>
    allowChannelSwitch?: boolean
    signal?: AbortSignal
    discoverVersion?: (signal: AbortSignal) => Promise<string | null>
  } = {},
): Promise<VerifiedAndroidUpdate | null> {
  const switching = local.channel !== target.channel
  assert.ok(!switching || options.allowChannelSwitch === true, "Explicit channel switch is required")
  const keys = options.keys ?? updatePublicKeys
  assert.ok(Object.keys(keys).length, "Trusted update signing keys are not configured")
  const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(45_000)]) : AbortSignal.timeout(45_000)
  signal.throwIfAborted()
  const request = options.request ?? updateFeedGet
  const discovered = target.channel === "canary" ? await (options.discoverVersion ?? newestPrereleaseVersion)(signal) : undefined
  if (target.channel === "canary" && !discovered) return null
  const urls = androidManifestUrls(target, discovered ?? undefined)
  const response = await request(urls.manifestUrl, signal, true)
  if (!response) return null
  assert.ok(response.ok, "Update manifest request failed")
  const manifestBytes = await updateFeedReadBounded(response, 64 * 1024)
  const signature = await request(urls.signatureUrl, signal)
  assert.ok(signature?.ok, "Update signature is missing")
  const signatureBytes = await updateFeedReadBounded(signature, 1024)
  const manifest = verifySignedAndroidUpdateManifest(manifestBytes, signatureBytes, keys, target)
  signal.throwIfAborted()
  if (!switching && compareReleaseVersions(manifest.version, local.version) <= 0) return null
  assert.ok(manifest.versionCode > androidVersionCode(local.version), "Update version code is not newer")
  return { manifest, manifestBytes, signatureBytes, baseUrl: urls.base }
}

export function isTrustedAndroidUpdateBase(base: string, channel: "stable" | "canary", version: string) {
  try {
    const url = new URL(base)
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return false
    return base === expectedUpdateBaseUrl(channel, version)
  } catch { return false }
}
