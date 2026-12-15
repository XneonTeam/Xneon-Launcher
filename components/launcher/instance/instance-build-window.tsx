import { SettingsWindow } from "@/components/launcher/settings/settings-window"
import { useEffect, useState } from "react"
import { IconDeviceDesktop, IconRestore } from "@tabler/icons-react"
import { isGameResolutionDimension, type GameResolution } from "@xnlc/core/game-resolution"
import { readGameFullscreen, readGameResolution } from "@/src/hooks/use-build-launch"
import type { Build } from "./types"
import { useTranslation } from "react-i18next"

interface InstanceBuildWindowProps {
  build: Build
  updateBuild: (id: string, fields: Partial<Build>) => void
}

/** Сторона окна, которую можно сохранить в сборку: целое в пределах клиента. */
function savedDimension(value: string): number | undefined {
  const parsed = Number(value.trim())
  return isGameResolutionDimension(parsed) ? parsed : undefined
}

export function InstanceBuildWindow({ build, updateBuild }: InstanceBuildWindowProps) {
  const { t } = useTranslation()
  const [width, setWidth] = useState(build.windowWidth ? String(build.windowWidth) : "")
  const [height, setHeight] = useState(build.windowHeight ? String(build.windowHeight) : "")
  const [inherited, setInherited] = useState<GameResolution | null>(null)
  const [sharedFullscreen, setSharedFullscreen] = useState(false)

  const fullscreenOverride = build.fullscreenOverride === true
  const fullscreen = fullscreenOverride ? build.forceFullscreen === true : sharedFullscreen
  const customized = build.windowOverride === true || fullscreenOverride

  // Общие настройки — значения полей, пока сборка не задала свои.
  useEffect(() => {
    let cancelled = false
    Promise.all([readGameResolution(), readGameFullscreen()])
      .then(([resolution, isFullscreen]) => {
        if (cancelled) return
        setInherited(resolution)
        setSharedFullscreen(isFullscreen)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])

  // Сборка могла измениться снаружи (агент, синхронизация) — поля идут за ней.
  useEffect(() => {
    setWidth(build.windowWidth ? String(build.windowWidth) : "")
    setHeight(build.windowHeight ? String(build.windowHeight) : "")
  }, [build.id, build.windowWidth, build.windowHeight])

  const shownWidth = width || (inherited ? String(inherited.width) : "")
  const shownHeight = height || (inherited ? String(inherited.height) : "")

  /** Первая правка поля делает размер своим; вторая сторона берётся из общего. */
  const changeWidth = (value: string) => {
    setWidth(value)
    const next = savedDimension(value)
    const otherSide = savedDimension(height) ?? inherited?.height
    if (next === undefined || otherSide === undefined) return
    updateBuild(build.id, { windowOverride: true, windowWidth: next, windowHeight: otherSide })
  }

  const changeHeight = (value: string) => {
    setHeight(value)
    const next = savedDimension(value)
    const otherSide = savedDimension(width) ?? inherited?.width
    if (next === undefined || otherSide === undefined) return
    updateBuild(build.id, { windowOverride: true, windowWidth: otherSide, windowHeight: next })
  }

  /** Тумблер сразу становится своей настройкой сборки. */
  const toggleFullscreen = (next: boolean) => {
    updateBuild(build.id, { fullscreenOverride: true, forceFullscreen: next })
  }

  /** Возвращает размер и полноэкранный режим к общим настройкам. */
  const resetToShared = () => {
    setWidth("")
    setHeight("")
    updateBuild(build.id, { windowOverride: false, fullscreenOverride: false })
  }

  return (
    <div data-ui="instance-instance-build-window-div-1" data-component="instance-build-window" className="launcher-settings-panel">
      <div data-ui="instance-instance-build-window-div-2" className="flex items-center justify-between gap-4">
        <div data-ui="instance-instance-build-window-div-4" className="launcher-settings-heading flex min-w-0 items-center gap-2 font-semibold text-foreground">
          <IconDeviceDesktop className="h-5 w-5 text-primary" strokeWidth={1.75} />
          {t("build.window.title")}
        </div>
        {customized && (
          <button data-ui="instance-instance-build-window-button-2"
            type="button"
            onClick={resetToShared}
            aria-label={t("build.window.resetHint")}
            title={t("build.window.resetHint")}
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:border-primary/60 hover:bg-muted"
          >
            <IconRestore className="h-4 w-4 text-primary" strokeWidth={1.75} />
            {t("build.window.reset")}
          </button>
        )}
      </div>

      <div data-ui="instance-instance-build-window-div-5" className="mt-4">
        <SettingsWindow
          fullscreen={fullscreen}
          setFullscreen={toggleFullscreen}
          width={shownWidth}
          height={shownHeight}
          setWidth={changeWidth}
          setHeight={changeHeight}
          widthPlaceholder={inherited ? String(inherited.width) : undefined}
          heightPlaceholder={inherited ? String(inherited.height) : undefined}
        />
      </div>
    </div>
  )
}
