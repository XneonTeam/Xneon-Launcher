import { describe, expect, test } from "bun:test"
import {
  DEFAULT_GAME_RESOLUTION,
  GAME_RESOLUTION_MAX,
  isGameResolutionDimension,
  parseGameResolutionDimension,
  resolveGameFullscreen,
  resolveGameResolution,
  toGameResolution,
} from "../src/launch/game-resolution"

describe("game resolution", () => {
  test("размер по умолчанию — как у клиента без выбранного размера", () => {
    expect(DEFAULT_GAME_RESOLUTION).toEqual({ width: 854, height: 480 })
    expect(resolveGameResolution()).toEqual(DEFAULT_GAME_RESOLUTION)
    expect(resolveGameResolution(null, null)).toEqual(DEFAULT_GAME_RESOLUTION)
  })

  test("своя пара важнее общей, общая — важнее умолчания", () => {
    expect(resolveGameResolution({ width: 1920, height: 1080 }, { width: 1280, height: 720 }))
      .toEqual({ width: 1920, height: 1080 })
    expect(resolveGameResolution(null, { width: 1280, height: 720 }))
      .toEqual({ width: 1280, height: 720 })
    expect(resolveGameResolution({ width: 0, height: 0 }, { width: 1280, height: 720 }))
      .toEqual({ width: 1280, height: 720 })
  })

  test("половинчатая пара не считается выбором", () => {
    expect(resolveGameResolution({ width: 1920 }, { width: 1280, height: 720 }))
      .toEqual({ width: 1280, height: 720 })
    expect(resolveGameResolution({ height: 1080 }, { width: 1280, height: 720 }))
      .toEqual({ width: 1280, height: 720 })
    expect(toGameResolution(1920, undefined)).toBeUndefined()
  })

  test("сторона — целое в пределах u16, строки из настроек тоже принимаются", () => {
    expect(isGameResolutionDimension(1)).toBe(true)
    expect(isGameResolutionDimension(GAME_RESOLUTION_MAX)).toBe(true)
    expect(isGameResolutionDimension(GAME_RESOLUTION_MAX + 1)).toBe(false)
    expect(isGameResolutionDimension(0)).toBe(false)
    expect(isGameResolutionDimension(1280.5)).toBe(false)
    expect(isGameResolutionDimension("1280")).toBe(false)
    expect(isGameResolutionDimension(Number.NaN)).toBe(false)

    expect(parseGameResolutionDimension(" 1280 ")).toBe(1280)
    expect(parseGameResolutionDimension("1280x720")).toBeUndefined()
    expect(parseGameResolutionDimension("")).toBeUndefined()
    expect(parseGameResolutionDimension(null)).toBeUndefined()
  })
})

describe("game fullscreen", () => {
  test("своя настройка перекрывает общую в обе стороны", () => {
    expect(resolveGameFullscreen(true, false)).toBe(true)
    expect(resolveGameFullscreen(false, true)).toBe(false)
    expect(resolveGameFullscreen(null, true)).toBe(true)
  })

  test("без выбора файл игры не трогают", () => {
    expect(resolveGameFullscreen(undefined, false)).toBeUndefined()
    expect(resolveGameFullscreen(null, undefined)).toBeUndefined()
    expect(resolveGameFullscreen()).toBeUndefined()
  })
})
