import { expect, test } from "bun:test"
import { loadReactModule } from "../helpers/react-module.mjs"
import {
  RESET_LOCAL_STORAGE_KEYS,
  RESET_SETTINGS_DEFAULTS,
  resetAndroidProfile,
  resetSettingsValues,
} from "../../lib/settings-reset"

test("Сброс возвращает только глобальные настройки и не трогает данные пользователя", () => {
  expect(RESET_SETTINGS_DEFAULTS.language).toBe("ru")
  expect(RESET_SETTINGS_DEFAULTS.memoryMax).toBe("4G")
  expect(RESET_SETTINGS_DEFAULTS.autoApplyLiveOps).toBe("true")
  for (const key of ["theme", "eventTheme", "customThemes", "accounts", "javaPathOverride", "android.control.layouts"]) {
    expect(RESET_SETTINGS_DEFAULTS).not.toHaveProperty(key)
  }
  expect(RESET_LOCAL_STORAGE_KEYS).toEqual([
    "xneon-launcher:buildsLayout",
    "xneon-launcher:serversLayout",
  ])
})

test("Профиль Android сбрасывается, но пресеты и раскладки геймпада сохраняются", () => {
  const presets = { custom: { game: { jump: "1" }, menu: { up: "2" } } }
  const profiles = { pad: { name: "My pad" } }
  const hardware = { vendor: "test" }
  const reset = JSON.parse(resetAndroidProfile(JSON.stringify({
    renderer: "gles", scale: 50, memory: 1536,
    gamepadPresets: presets, gamepadProfiles: profiles, gamepadHardware: hardware,
  })))
  expect(reset.scale).not.toBe(50)
  expect(reset.memory).not.toBe(1536)
  expect(reset.gamepadPresets).toEqual(presets)
  expect(reset.gamepadProfiles).toEqual(profiles)
  expect(reset.gamepadHardware).toEqual(hardware)
  // Битый или чужой формат заменяется стандартным профилем.
  expect(JSON.parse(resetAndroidProfile("{"))).toEqual(JSON.parse(resetAndroidProfile()))
  expect(JSON.parse(resetAndroidProfile("[]"))).toEqual(JSON.parse(resetAndroidProfile()))
})

test("Значения сброса содержат глобальный профиль Android и стандартную раскладку", () => {
  const values = resetSettingsValues(JSON.stringify({ scale: 50, gamepadPresets: { keep: {} } }))
  expect(values["android.control.default"]).toBe("xneon-default")
  expect(JSON.parse(values["android.game.default"]).gamepadPresets).toEqual({ keep: {} })
  expect(values).not.toHaveProperty("android.control.layouts")
  expect(values).not.toHaveProperty("android.control.assignments")
})

test("settings:reset сбрасывает тему через LiveOps, пишет значения и уведомляет renderer", async () => {
  const handlers = new Map()
  const values = new Map()
  const writes = []
  const notifications = []
  const selections = []
  values.set("android.game.default", JSON.stringify({
    scale: 50,
    gamepadPresets: { keep: { game: {}, menu: {} } },
  }))

  const { registerSettingsHandlers } = loadReactModule(
    new URL("../../electrobun/main/settings-handlers.ts", import.meta.url),
    {
      "../platform/ipc": { rpcRegistry: { handle: (key, handler) => handlers.set(key, handler) } },
      "../db": { dbHelpers: { getSetting: async key => values.get(key), setSetting: async (key, value) => values.set(key, value) } },
      "../db/settings": { setSettings: next => writes.push(next) },
      "./startup-theme": { writeStartupTheme() {} },
      "./runtime": { sendToRenderer: (channel, payload) => notifications.push([channel, payload]) },
      "./liveops": { selectLiveopsTheme: async ref => selections.push(ref) },
      "./jumplist": { refreshJumpList: async () => {} },
      "../platform/android": { detectAppPlatform: () => "windows" },
      "./layout-documents": { importLayoutDocument: async () => null, exportLayoutDocument: async () => false },
      "../../lib/liveops-theme-refs": {
        EVENT_THEME_SETTING: "eventTheme",
        SELECTED_THEME_SETTING: "theme",
        LIVEOPS_AUTO_APPLY_SETTING: "autoApplyLiveOps",
        refFromThemeId: () => null,
      },
    },
  )
  registerSettingsHandlers()

  const ok = await handlers.get("settings:reset")({})
  expect(ok).toBe(true)
  expect(selections).toEqual([{ kind: "preset", id: "orange" }])
  expect(writes.length).toBe(1)

  const written = writes[0]
  expect(written.language).toBe("ru")
  expect(written.memoryMax).toBe("4G")
  expect(written.autoApplyLiveOps).toBe("true")
  expect(written["android.control.default"]).toBe("xneon-default")
  expect(JSON.parse(written["android.game.default"]).gamepadPresets).toEqual({ keep: { game: {}, menu: {} } })
  expect(written).not.toHaveProperty("theme")
  expect(written).not.toHaveProperty("eventTheme")
  expect(written).not.toHaveProperty("customThemes")
  expect(written).not.toHaveProperty("accounts")

  expect(notifications.every(([channel]) => channel === "settings:updated")).toBe(true)
  expect(notifications).toHaveLength(Object.keys(written).length)
  expect(notifications.map(([, payload]) => payload.key)).toContain("language")
})
