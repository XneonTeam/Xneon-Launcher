import { describe, expect, test } from "bun:test"
import { withGameOption } from "../../electrobun/main/mc-options.ts"

describe("withGameOption", () => {
  test("дописывает значение в пустой файл", () => {
    expect(withGameOption("", "fullscreen", "true")).toBe("fullscreen:true\n")
  })

  test("дописывает значение, сохраняя перевод строки файла", () => {
    expect(withGameOption("fov:0.5\r\n", "fullscreen", "true")).toBe("fov:0.5\r\nfullscreen:true\r\n")
    expect(withGameOption("fov:0.5\n", "fullscreen", "true")).toBe("fov:0.5\nfullscreen:true\n")
  })

  test("заменяет только свою строку", () => {
    const content = "fullscreen:false\nfov:0.5\nfullscreen_extras:1\n"
    expect(withGameOption(content, "fullscreen", "true")).toBe("fullscreen:true\nfov:0.5\nfullscreen_extras:1\n")
  })

  test("повторный вызов ничего не меняет", () => {
    const once = withGameOption("", "fullscreen", "false")
    expect(withGameOption(once, "fullscreen", "false")).toBe(once)
  })
})
