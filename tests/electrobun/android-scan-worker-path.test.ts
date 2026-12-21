import { expect, test } from "bun:test"
import path from "node:path"
import { bundledWorker } from "../../electrobun/platform/resources"

test("Android использует извлечённый worker, остальные платформы — desktop-ресурсы", () => {
  const bridge = process.env.ELECTROBUN_HOST_BRIDGE
  const files = process.env.ELECTROBUN_ANDROID_FILES_DIR
  try {
    process.env.ELECTROBUN_HOST_BRIDGE = "1"
    process.env.ELECTROBUN_ANDROID_FILES_DIR = "/private/files"
    expect(bundledWorker("scan-worker")).toBe(path.join("/private/files", "electrobun", "workers", "scan-worker.js"))
    delete process.env.ELECTROBUN_HOST_BRIDGE
    expect(bundledWorker("scan-worker")).not.toBe(path.join("/private/files", "electrobun", "workers", "scan-worker.js"))
  } finally {
    if (bridge === undefined) delete process.env.ELECTROBUN_HOST_BRIDGE
    else process.env.ELECTROBUN_HOST_BRIDGE = bridge
    if (files === undefined) delete process.env.ELECTROBUN_ANDROID_FILES_DIR
    else process.env.ELECTROBUN_ANDROID_FILES_DIR = files
  }
})
