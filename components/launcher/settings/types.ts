export type SettingsTab = "game" | "java" | "themes" | "language" | "ai" | "storage" | "about"
  | "android-renderer" | "android-controls" | "android-gamepad" | "android-layouts"

export type { Theme, ThemeColorKey, ThemeGlow, ThemeFont, ThemeBackground, ThemeAppearance } from "@xnlc/types"

export interface Language {
  id: string
  name: string
  nativeName: string
  flagSvg: React.ReactNode
}

export interface JavaInstallation {
  path: string
  version: string
  label: string
  fullVersion?: string
  vendor?: string
  arch?: string
}
