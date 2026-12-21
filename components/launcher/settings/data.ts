import type { Theme } from "./types"
import { CORE_THEME } from "./core-theme"

// `applyTheme` живёт в модели (`theme-model.ts`), но исторически импортируется
// из `./data` — реэкспорт сохраняет совместимость со всеми вызовами.
export { applyTheme } from "./theme-model"

/** Все встроенные темы повторяют поверхности и оформление оранжевой Core. */
function withDeepPalette(theme: Theme): Theme {
  const primaryForeground = CORE_THEME.palette?.primaryForeground ?? "#090909"
  const accentForeground = CORE_THEME.palette?.accentForeground ?? "#090909"
  return {
    ...theme,
    ...CORE_THEME,
    font: { size: 15 },
    palette: {
      ...CORE_THEME.palette,
      primary: theme.primary,
      primaryForeground,
      accent: theme.accent,
      accentForeground,
      ring: theme.primary,
      sidebarPrimary: theme.primary,
      sidebarPrimaryForeground: primaryForeground,
      sidebarAccent: theme.accent,
      sidebarAccentForeground: accentForeground,
    },
    glow: { primary: { color: theme.primary, alpha: 0 }, accent: { color: theme.accent, alpha: 0 } },
    appearance: { ...CORE_THEME.appearance },
  }
}

export const presetThemes: Theme[] = [
  { id: "orange", name: "Core", primary: "#f64b00", accent: "#f64b00", primaryOklch: "0.65 0.22 40", accentOklch: "0.65 0.22 40" },
  { id: "neon", name: "Violet", primary: "#8611e8", accent: "#bc1eff", primaryOklch: "0.52 0.27 300", accentOklch: "0.62 0.3 310" },
  { id: "fire", name: "Blaze", primary: "#e60023", accent: "#fb7c00", primaryOklch: "0.58 0.24 25", accentOklch: "0.72 0.19 55" },
  { id: "minecraft", name: "Verdant", primary: "#11ad32", accent: "#7eba27", primaryOklch: "0.65 0.2 145", accentOklch: "0.72 0.18 130" },
  { id: "ocean", name: "Aqua", primary: "#008cea", accent: "#6fc8ff", primaryOklch: "0.62 0.18 245", accentOklch: "0.80 0.12 240" },
  { id: "gold", name: "Solar", primary: "#efb300", accent: "#efb300", primaryOklch: "0.80 0.17 85", accentOklch: "0.80 0.17 85" },
  { id: "rose", name: "Rose", primary: "#d90079", accent: "#fd00a6", primaryOklch: "0.55 0.27 355", accentOklch: "0.65 0.28 350" },
  { id: "arctic", name: "Arctic", primary: "#627f8e", accent: "#abbac2", primaryOklch: "0.58 0.04 230", accentOklch: "0.78 0.02 230" },
].map(withDeepPalette)

export const settingsTabs: { id: import("./types").SettingsTab; labelKey: string; icon: string }[] = [
  { id: "game", labelKey: "settings.tab.game", icon: "IconDeviceGamepad2" },
  { id: "android-renderer", labelKey: "settings.tab.renderer", icon: "IconAdjustments" },
  { id: "android-controls", labelKey: "settings.tab.controls", icon: "IconAdjustments" },
  { id: "android-layouts", labelKey: "settings.tab.layouts", icon: "IconLayoutGrid" },
  { id: "java", labelKey: "settings.tab.java", icon: "IconCoffee" },
  { id: "themes", labelKey: "settings.tab.themes", icon: "IconPalette" },
  { id: "language", labelKey: "settings.tab.language", icon: "IconLanguage" },
  { id: "ai", labelKey: "settings.tab.ai", icon: "IconRobotAi" },
  { id: "storage", labelKey: "settings.tab.storage", icon: "IconDatabase" },
  { id: "about", labelKey: "settings.tab.about", icon: "IconInfoCircle" },
]

/** На Android доступны общие и мобильные разделы, на ПК — только общие. */
export function visibleSettingsTabs(android: boolean) {
  return settingsTabs.filter(tab => android || !tab.id.startsWith("android-"))
}
