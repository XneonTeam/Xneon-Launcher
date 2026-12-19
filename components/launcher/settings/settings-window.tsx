import { useTranslation } from "react-i18next"
import { GAME_RESOLUTION_MAX, GAME_RESOLUTION_MIN } from "@xnlc/core/game-resolution"
import { SettingsSwitch } from "./settings-switch"

interface SettingsWindowProps {
  fullscreen: boolean
  setFullscreen: (value: boolean) => void
  width: string
  height: string
  setWidth: (value: string) => void
  setHeight: (value: string) => void
  widthPlaceholder?: string
  heightPlaceholder?: string
}

/** Строка настройки: заголовок и пояснение слева, элемент управления справа. */
export function SettingsWindowRow({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <div data-component="settings-window-row" className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
      <div data-component="settings-window-text" className="min-w-0">
        <div data-component="settings-window-title" className="text-sm font-medium text-foreground">{title}</div>
        <p data-component="settings-window-desc" className="mt-1 text-xs text-muted-foreground">{description}</p>
      </div>
      <div data-component="settings-window-control" className="shrink-0">{children}</div>
    </div>
  )
}

/** Окно игры: полноэкранный режим и размер окна. */
export function SettingsWindow({
  fullscreen,
  setFullscreen,
  width,
  height,
  setWidth,
  setHeight,
  widthPlaceholder,
  heightPlaceholder,
}: SettingsWindowProps) {
  const { t } = useTranslation()
  const fieldClassName = "w-28 rounded-lg border border-border bg-input px-3 py-2 text-right text-foreground outline-none placeholder:text-muted-foreground focus:border-primary focus:ring-1 focus:ring-primary"

  return (
    <div data-ui="settings-settings-window-div-1" data-component="settings-window" className="divide-y divide-border">
      <SettingsWindowRow title={t("settings.fullscreen")} description={t("settings.fullscreenDesc")}>
        <SettingsSwitch checked={fullscreen} onCheckedChange={setFullscreen} label={t("settings.fullscreen")} />
      </SettingsWindowRow>

      <SettingsWindowRow title={t("settings.width")} description={t("settings.widthDesc")}>
        <input data-ui="settings-settings-window-input-1"
          type="number"
          inputMode="numeric"
          min={GAME_RESOLUTION_MIN}
          max={GAME_RESOLUTION_MAX}
          step={1}
          value={width}
          onChange={(event) => setWidth(event.target.value)}
          placeholder={widthPlaceholder}
          aria-label={t("settings.width")}
          className={fieldClassName}
        />
      </SettingsWindowRow>

      <SettingsWindowRow title={t("settings.height")} description={t("settings.heightDesc")}>
        <input data-ui="settings-settings-window-input-2"
          type="number"
          inputMode="numeric"
          min={GAME_RESOLUTION_MIN}
          max={GAME_RESOLUTION_MAX}
          step={1}
          value={height}
          onChange={(event) => setHeight(event.target.value)}
          placeholder={heightPlaceholder}
          aria-label={t("settings.height")}
          className={fieldClassName}
        />
      </SettingsWindowRow>
    </div>
  )
}
