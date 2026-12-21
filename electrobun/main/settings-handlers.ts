import { rpcRegistry } from "../platform/ipc"
import { detectAppPlatform } from "../platform/android"
import { dbHelpers } from "../db"
import { writeStartupTheme } from "./startup-theme"
import { sendToRenderer } from "./runtime"
import { selectLiveopsTheme } from "./liveops"
import { EVENT_THEME_SETTING, SELECTED_THEME_SETTING, LIVEOPS_AUTO_APPLY_SETTING, refFromThemeId } from "../../lib/liveops-theme-refs"
import { refreshJumpList } from "./jumplist"
import { exportLayoutDocument, importLayoutDocument } from "./layout-documents"
import { setSettings } from "../db/settings"
import { resetSettingsValues } from "../../lib/settings-reset"

const privateAiSettings = new Set(["aiApiKey", "aiEndpoint", "aiModel", "aiProtocol", "aiModels", "accounts.legacyImported", "discord.android.token"])

export function registerSettingsHandlers(): void {
  rpcRegistry.handle("android:discord-status", async () => (await import("./discord-android")).androidDiscordStatus())
  rpcRegistry.handle("android:discord-configure", async (_event, token) => (await import("./discord-android")).configureAndroidDiscord(token))
  rpcRegistry.handle("settings:reset", async () => {
    const profile = await dbHelpers.getSetting("android.game.default")
    // Ручной выбор проходит через LiveOps, чтобы его внутреннее состояние
    // и отложенные изменения события не вернули прежнюю тему.
    await selectLiveopsTheme({ kind: "preset", id: "orange" })
    const values = resetSettingsValues(profile)
    setSettings(values)
    for (const [key, value] of Object.entries(values)) sendToRenderer("settings:updated", { key, value })
    if (detectAppPlatform() === "android") (await import("./android-game")).controlsChanged()
    void refreshJumpList()
    return true
  })
  rpcRegistry.handle("layouts:import", async () => {
    return importLayoutDocument()
  })
  rpcRegistry.handle("layouts:export", async (_event, layout: string) => {
    return exportLayoutDocument(layout)
  })
  rpcRegistry.handle("settings:get", async (_event, key: string) => {
    if (typeof key !== "string" || privateAiSettings.has(key)) return undefined
    if ((key === 'android.graphics.capabilities' || key === 'android.graphics.controllers') && detectAppPlatform() === 'android') {
      return (await import('./android-game')).androidDevice(key.endsWith('.controllers'))
    }
    return dbHelpers.getSetting(key)
  })
  rpcRegistry.handle("settings:get-many", async (_event, keys: string[]) => {
    if (!Array.isArray(keys) || keys.length > 128) throw new Error("Invalid settings keys")
    const allowed = [...new Set(keys)].filter(key => typeof key === "string" && !privateAiSettings.has(key))
    return Object.fromEntries(await Promise.all(allowed.map(async key => [key, await dbHelpers.getSetting(key)])))
  })
  rpcRegistry.handle("settings:set", async (_event, key: string, value: string) => {
    if (typeof key !== "string" || privateAiSettings.has(key)) throw new Error("Use the AI settings API")
    if (typeof value !== "string") throw new Error("Invalid setting value")
    if (key === LIVEOPS_AUTO_APPLY_SETTING && !["true", "false"].includes(value)) throw new Error("Expected true or false")
    if (key === "_startupThemeSnapshot") {
      writeStartupTheme(value)
      if (detectAppPlatform() === 'android') (await import('./android-game')).controlsChanged()
      return
    }
    if (key === EVENT_THEME_SETTING) throw new Error("Event theme is managed by LiveOps")
    if (key === SELECTED_THEME_SETTING) {
      const ref = refFromThemeId(value)
      if (!ref) throw new Error("Invalid theme reference")
      await selectLiveopsTheme(ref)
      return
    }
    await dbHelpers.setSetting(key, value)
    if ((key.startsWith('android.control.') || key.startsWith('android.game.')) && detectAppPlatform() === 'android') {
      (await import('./android-game')).controlsChanged()
    }
    sendToRenderer("settings:updated", { key, value })
    // Подпись «Запустить: ...» и язык задач живут в Windows Jump List.
    if (key === "lastLaunched" || key === "language") void refreshJumpList()
  })
}
