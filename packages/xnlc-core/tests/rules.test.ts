import { describe, expect, test } from "bun:test"
import {
  checkRules,
  flattenVersionJsonArguments,
  getArchRule,
  tokenizeCommandLine,
  type RuleCheck,
} from "../src/utils/index"
import type { OSInfo } from "../src/types/index"

const windows: OSInfo = { os: "windows", arch: "x64", version: "10.0.19045" }
const linux: OSInfo = { os: "linux", arch: "x64", version: "6.1.0" }

describe("checkRules", () => {
  test("пустой список правил разрешает всё", () => {
    expect(checkRules([], windows)).toBe(true)
  })

  test("allow для текущей ОС разрешает, для чужой — нет", () => {
    const rules: RuleCheck[] = [{ action: "allow", os: { name: "windows" } }]
    expect(checkRules(rules, windows)).toBe(true)
    expect(checkRules(rules, linux)).toBe(false)
  })

  test("disallow для текущей ОС запрещает", () => {
    const rules: RuleCheck[] = [{ action: "disallow", os: { name: "windows" } }]
    expect(checkRules(rules, windows)).toBe(false)
  })

  test("последнее совпавшее правило выигрывает", () => {
    expect(checkRules([
      { action: "allow" },
      { action: "disallow", os: { name: "windows" } },
    ], windows)).toBe(false)
    expect(checkRules([
      { action: "disallow" },
      { action: "allow", os: { name: "windows" } },
    ], windows)).toBe(true)
  })

  test("features учитываются только при точном совпадении", () => {
    const rules: RuleCheck[] = [{ action: "allow", features: { has_custom_resolution: true } }]
    expect(checkRules(rules, windows, { has_custom_resolution: true })).toBe(true)
    expect(checkRules(rules, windows, {})).toBe(false)
  })

  test("arch правила используют маппинг лаунчера", () => {
    expect(getArchRule({ os: "windows", arch: "x64" })).toBe("x86_64")
    expect(getArchRule({ os: "linux", arch: "arm64" })).toBe("aarch64")
    expect(getArchRule({ os: "windows", arch: "x86" })).toBe("x86")

    expect(checkRules([{ action: "allow", os: { arch: "x86_64" } }], windows)).toBe(true)
    expect(checkRules([{ action: "allow", os: { arch: "aarch64" } }], windows)).toBe(false)
  })
})

describe("flattenVersionJsonArguments", () => {
  const defs = [
    "-Dfoo",
    { rules: [{ action: "allow", os: { name: "windows" } }], value: ["--win", "1"] },
    { rules: [{ action: "allow", os: { name: "linux" } }], value: "--linux" },
  ]

  test("отбрасывает аргументы чужой ОС", () => {
    expect(flattenVersionJsonArguments(defs, undefined, windows)).toEqual(["-Dfoo", "--win", "1"])
    expect(flattenVersionJsonArguments(defs, undefined, linux)).toEqual(["-Dfoo", "--linux"])
  })

  test("без osInfo возвращает все значения", () => {
    expect(flattenVersionJsonArguments([{ value: ["a", "b"] }])).toEqual(["a", "b"])
  })
})

describe("tokenizeCommandLine", () => {
  test("разбирает кавычки и пробелы", () => {
    expect(tokenizeCommandLine('--username "Steve Smith" --x 1'))
      .toEqual(["--username", "Steve Smith", "--x", "1"])
  })

  test("поддерживает экранирование внутри кавычек", () => {
    expect(tokenizeCommandLine('--name "a \\"b\\" c"'))
      .toEqual(["--name", 'a "b" c'])
  })
})
