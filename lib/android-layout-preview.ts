import { templateButtonStyle, type AndroidControlButton, type AndroidControlLayout } from "./android-game-settings"

export type ControlPreviewScenario = "game" | "menu"

const templateInGameLayers = new Set(["control", "move", "in_game"])

/** Кнопка принадлежит слою, который в игре скрывается при открытом GUI/курсоре. */
export function controlButtonInGame(button: AndroidControlButton) {
  const style = button.template ? templateButtonStyle(button.id) : undefined
  return style ? style.inGame : templateInGameLayers.has(button.layer || "")
}

/** Имя слоя так же, как его назначает `gameControls` при запуске игры. */
export function controlLayerName(button: AndroidControlButton) {
  return button.layer || (button.action === "gui" ? "gui" : "custom")
}

/** Видимость кнопки в обычном редакторе и в интерактивном предпросмотре. */
export function previewButtonVisible(button: AndroidControlButton, options: {
  testing: boolean
  scenario: ControlPreviewScenario
  guiHidden: boolean
}) {
  if (!button.visible) return false
  if (!options.testing) return true
  if (options.guiHidden && controlLayerName(button) !== "gui") return false
  return options.scenario === "game" || !controlButtonInGame(button)
}

/** Джойстик доступен только в игре (в захваченном курсоре), не в меню и не при открытом GUI. */
export function previewJoystickVisible(layout: AndroidControlLayout, options: {
  testing: boolean
  scenario: ControlPreviewScenario
  guiHidden: boolean
}) {
  if (!layout.joystick.visible) return false
  if (!options.testing) return true
  return options.scenario === "game" && !options.guiHidden
}
