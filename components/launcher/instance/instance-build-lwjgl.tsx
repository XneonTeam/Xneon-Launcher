import { useCallback, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { IconAlertTriangle, IconFlask2, IconLoader2, IconRefresh } from "@tabler/icons-react"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { LwjglVersionInfo } from "@xnlc/types"
import type { Build } from "./types"

interface InstanceBuildLwjglProps {
  build: Build
  updateBuild: (id: string, fields: Partial<Build>) => void
}

/**
 * Экспериментальная подмена LWJGL 3 в сборке.
 *
 * Библиотеки группы `org.lwjgl:` берутся из компонента каталога метаданных `org.lwjgl3`,
 * а не из version.json Minecraft. Работает только там, где LWJGL 3 уже есть:
 * на LWJGL 2 (старые версии игры) подмена не применяется.
 */
export function InstanceBuildLwjgl({ build, updateBuild }: InstanceBuildLwjglProps) {
  const { t } = useTranslation()
  const enabled = Boolean(build.lwjglVersion?.trim())
  const [versions, setVersions] = useState<LwjglVersionInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)

  const loadVersions = useCallback(async (): Promise<LwjglVersionInfo[]> => {
    setLoading(true)
    setFailed(false)
    try {
      const list = await window.electrobunAPI?.getLwjgl3Versions(build.version)
      const items = list ?? []
      setVersions(items)
      if (items.length === 0) setFailed(true)
      return items
    } catch {
      setVersions([])
      setFailed(true)
      return []
    } finally {
      setLoading(false)
    }
  }, [build.version])

  // Список нужен только при включённой подмене: если сборка уже её использует,
  // подтягиваем версии при открытии панели.
  useEffect(() => {
    if (!enabled) return
    void loadVersions()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [build.id, build.version])

  const handleToggle = async () => {
    if (enabled) {
      updateBuild(build.id, { lwjglVersion: "" })
      return
    }
    let list = versions
    if (list.length === 0) list = await loadVersions()
    // Рекомендация для версии игры важнее порядка: у компонента есть специальные
    // сборки вроде `3.4.3-mojang`, их без явного выбора не подставляем.
    const recommended = list.find(item => item.recommended)?.version
    const plain = list.find(item => !item.version.includes("-"))?.version
    const fallback = recommended ?? plain ?? list[0]?.version ?? ""
    if (fallback) updateBuild(build.id, { lwjglVersion: fallback })
  }

  const selected = build.lwjglVersion?.trim() ?? ""
  // Если сохранённой версии нет в списке (офлайн, старая запись), показываем её
  // отдельным пунктом, чтобы Select не выглядел пустым.
  const options: LwjglVersionInfo[] = selected && !versions.some(item => item.version === selected)
    ? [{ version: selected, recommended: false }, ...[...versions].sort((a, b) => Number(b.recommended) - Number(a.recommended))]
    : [...versions].sort((a, b) => Number(b.recommended) - Number(a.recommended))

  return (
    <div data-component="instance-build-lwjgl" className="launcher-settings-panel">
      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="launcher-settings-heading flex items-center gap-2 font-semibold text-foreground">
            <IconFlask2 className="h-5 w-5 text-primary" strokeWidth={1.75} />
            {t("build.lwjgl.title")}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("build.lwjgl.desc")}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleToggle()}
          role="switch"
          aria-checked={enabled}
          aria-label={t("build.lwjgl.overrideOn")}
          title={enabled ? t("build.lwjgl.overrideOn") : t("build.lwjgl.useVanilla")}
          className="settings-switch"
        >
          <span className="settings-switch-thumb" />
        </button>
      </div>

      {enabled && (
        <div className="mt-4 grid gap-4">
          <div>
            <div className="mb-2 flex items-center justify-between gap-3">
              <span className="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">
                {t("build.lwjgl.version")}
              </span>
              <button
                type="button"
                onClick={() => void loadVersions()}
                disabled={loading}
                title={t("build.lwjgl.refresh")}
                aria-label={t("build.lwjgl.refresh")}
                className="flex h-8 items-center gap-1.5 rounded-lg bg-muted/50 px-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
              >
                {loading
                  ? <IconLoader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
                  : <IconRefresh className="h-3.5 w-3.5" strokeWidth={1.75} />}
                {t("build.lwjgl.refresh")}
              </button>
            </div>

            <Select
              value={selected || undefined}
              onValueChange={value => updateBuild(build.id, { lwjglVersion: value })}
              disabled={loading || options.length === 0}
            >
              <SelectTrigger className="h-11 w-full rounded-xl border-border bg-muted/40 text-foreground">
                <SelectValue placeholder={t("build.lwjgl.version")} />
              </SelectTrigger>
              <SelectContent>
                {options.map(item => (
                  <SelectItem key={item.version} value={item.version}>
                    {item.recommended
                      ? t("build.lwjgl.optionRecommended", { version: item.version })
                      : item.version}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {failed && (
              <p className="mt-2 text-xs text-muted-foreground">
                {t("build.lwjgl.loadFailed")}
              </p>
            )}
          </div>

          <div className="flex items-start gap-2 rounded-xl border border-warning/20 bg-warning/10 px-3 py-2.5 text-xs text-warning">
            <IconAlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>{t("build.lwjgl.warning")}</span>
          </div>
        </div>
      )}

      {!enabled && failed && (
        <p className="mt-3 text-xs text-muted-foreground">
          {t("build.lwjgl.loadFailed")}
        </p>
      )}
    </div>
  )
}
