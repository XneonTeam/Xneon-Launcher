import { expect, test } from "bun:test"
import { controlPalette } from "../../lib/android-control-theme"
import { androidInstanceProfile } from "../../lib/android-game-settings"

test("Палитра игры передаёт знаковые ARGB и контрастную надпись", () => {
  const snapshot = (primary: string) => JSON.stringify({ mode: "dark", colors: {
    "--background": "#0b1220", "--foreground": "#f3f6fa", "--primary": primary,
  } })
  expect(controlPalette(snapshot("#d7ad55"))).toEqual({
    surface: 0xff0b1220 | 0, foreground: 0xfff3f6fa | 0, primary: 0xffd7ad55 | 0, onPrimary: -16777216,
  })
  expect(controlPalette(snapshot("#111111"))?.onPrimary).toBe(-1)
  expect(controlPalette(null)).toBeUndefined()
})

test("Игровой профиль наследует отключение темы и допускает 4 ГиБ", () => {
  const profile = androidInstanceProfile('{"memory":4096}', '{"useLauncherTheme":false}')
  expect(profile.useLauncherTheme).toBe(false)
  expect(profile.memory).toBe(4096)
  expect(androidInstanceProfile(null, null).useLauncherTheme).toBe(true)
})
