import assert from "node:assert/strict"
import { downloadUnixUpdateFile } from "./unix-update-download"
import { isTrustedAndroidUpdateBase, type AndroidFeedRequest } from "./android-update-feed"
import type { UpdateFile } from "./update-manifest"

/** Скачивание APK идёт тем же проверяемым потоком, что и Unix payload. */
export async function downloadAndroidUpdateFile(base: string, artifact: UpdateFile, root: string, options: {
  channel: "stable" | "canary"; version: string
  request?: AndroidFeedRequest; signal?: AbortSignal
  onProgress?: (value: { percent: number; transferred: number; total: number }) => void
}) {
  assert.ok(isTrustedAndroidUpdateBase(base, options.channel, options.version), "Untrusted update download origin")
  return downloadUnixUpdateFile(base, artifact, root, options)
}
