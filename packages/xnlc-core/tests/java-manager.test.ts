import { describe, expect, test } from "bun:test"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { JavaManager } from "../src/java/java-manager"

const manager = new JavaManager({} as any, tmpdir())
const missingJava = join(tmpdir(), `xnlc-no-such-java-${process.pid}`)

describe("JavaManager", () => {
  test("detectJavaVersion возвращает 0 для отсутствующего бинарника", () => {
    expect(manager.detectJavaVersion(missingJava)).toBe(0)
  })

  test("isJava8PerformancePack возвращает false без рабочей Java", () => {
    const originalWarn = console.warn
    console.warn = () => {}
    try {
      expect(manager.isJava8PerformancePack(missingJava)).toBe(false)
    } finally {
      console.warn = originalWarn
    }
  })
})
