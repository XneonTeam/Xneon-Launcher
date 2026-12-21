import { expect, test } from "bun:test"
import { visibleSettingsTabs } from "../../components/launcher/settings/data"

test("Настройки AI доступны на Android и desktop", () => {
  for (const android of [true, false]) {
    const ids = visibleSettingsTabs(android).map(tab => tab.id)
    expect(ids).toContain("ai")
    if (!android) expect(ids.indexOf("java")).toBe(ids.indexOf("game") + 1)
  }
  expect(visibleSettingsTabs(true).map(tab => tab.id)).toContain("storage")
  const desktop = visibleSettingsTabs(false).map(tab => tab.id)
  const mobile = visibleSettingsTabs(true).map(tab => tab.id)
  expect(mobile.slice(0, 4)).toEqual(["game", "android-renderer", "android-controls", "android-layouts"])
  expect(mobile).not.toContain("android-gamepad")
  expect(mobile.filter(id => !id.startsWith("android-"))).toEqual(desktop)
  expect(mobile.at(-1)).toBe("about")
})
