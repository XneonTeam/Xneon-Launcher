import { expect, test } from "bun:test"
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises"
import { createHash } from "node:crypto"
import path from "node:path"
import os from "node:os"
import { downloadAndroidUpdateFile } from "../../electrobun/main/android-update-download"
import { expectedUpdateBaseUrl, updateBaseUrls } from "../../electrobun/main/repository-identity"

const payload = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("android apk fixture bytes")])
const artifact = {
  file: "xneon-launcher-1.0.9-android-arm64.apk",
  downloadSize: payload.length,
  downloadSha256: createHash("sha256").update(payload).digest("hex"),
}
const base = updateBaseUrls.stable

async function fixture(run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "xneon-android-download-test-"))
  try { await run(directory) } finally { await rm(directory, { recursive: true, force: true }) }
}

test("скачивание APK проверяет bytes перед публикацией готового файла", () => fixture(async directory => {
  const progress: number[] = []
  const result = await downloadAndroidUpdateFile(base, artifact, directory, {
    channel: "stable", version: "1.0.9", request: async url => {
      expect(url).toBe(`${base}/${artifact.file}`)
      return new Response(payload)
    }, onProgress: value => progress.push(value.percent),
  })
  expect(await readFile(result.path)).toEqual(payload)
  expect(progress.at(-1)).toBe(100)
  expect(await readdir(result.directory)).toEqual([artifact.file])
}))

test("canary качает только из release-тега найденной версии", () => fixture(async directory => {
  const canaryVersion = "1.0.9-pre1"
  const canaryBase = expectedUpdateBaseUrl("canary", canaryVersion)
  const canaryArtifact = { ...artifact, file: `xneon-launcher-${canaryVersion}-android-arm64.apk` }
  const result = await downloadAndroidUpdateFile(canaryBase, canaryArtifact, directory, {
    channel: "canary", version: canaryVersion, request: async url => {
      expect(url).toBe(`${canaryBase}/${canaryArtifact.file}`)
      return new Response(payload)
    },
  })
  expect(await readFile(result.path)).toEqual(payload)
  await rm(result.directory, { recursive: true, force: true })
  await expect(downloadAndroidUpdateFile(base, canaryArtifact, directory, {
    channel: "canary", version: canaryVersion, request: async () => { throw new Error("Must reject before network") },
  })).rejects.toThrow(/origin/)
  await expect(downloadAndroidUpdateFile(canaryBase, artifact, directory, {
    channel: "stable", version: "1.0.9", request: async () => { throw new Error("Must reject before network") },
  })).rejects.toThrow(/origin/)
}))

test("неудачная загрузка очищает только свой staging, а повторная попытка не использует неполный файл", async () => {
  for (const kind of ["hash", "short", "long", "interrupted", "cancelled", "disk-full", "permissions"] as const) {
    await fixture(async directory => {
      const controller = new AbortController()
      const request = async () => {
        if (kind === "cancelled") controller.abort()
        if (kind === "disk-full" || kind === "permissions") throw Object.assign(new Error(kind), { code: kind === "disk-full" ? "ENOSPC" : "EACCES" })
        if (kind === "interrupted") return new Response(new ReadableStream({ start(stream) { stream.enqueue(payload.subarray(0, 2)); stream.error(new Error("Connection interrupted")) } }))
        return new Response(kind === "hash" ? Buffer.alloc(payload.length) : kind === "short" ? payload.subarray(0, 3) : kind === "long" ? Buffer.concat([payload, payload]) : payload)
      }
      await expect(downloadAndroidUpdateFile(base, artifact, directory, { channel: "stable", version: "1.0.9", request, signal: controller.signal }), kind).rejects.toThrow()
      expect(await readdir(directory)).toEqual([])
      const result = await downloadAndroidUpdateFile(base, artifact, directory, { channel: "stable", version: "1.0.9", request: async () => new Response(payload) })
      expect(await readFile(result.path)).toEqual(payload)
    })
  }
})

test("небезопасное имя, hash и размер отклоняются до сети и записи", () => fixture(async directory => {
  let requests = 0
  const options = { channel: "stable" as const, version: "1.0.9", request: async () => { requests++; return new Response(payload) } }
  for (const name of ["../escape", "/absolute", "a\\b", "a:b", "..", "bad\u0000"]) {
    await expect(downloadAndroidUpdateFile(base, { ...artifact, file: name }, directory, options)).rejects.toThrow()
  }
  await expect(downloadAndroidUpdateFile(base, { ...artifact, downloadSha256: "bad" }, directory, options)).rejects.toThrow()
  await expect(downloadAndroidUpdateFile(base, { ...artifact, downloadSize: 0 }, directory, options)).rejects.toThrow()
  expect(requests).toBe(0)
  expect(await readdir(directory)).toEqual([])
}))
