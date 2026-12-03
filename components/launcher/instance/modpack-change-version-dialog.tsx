import { IconX as LauncherCancelIcon } from "@tabler/icons-react"
import { mergeImportProgress } from "./import-progress-model"
import { InstanceImportOverlay } from "./instance-import-overlay"
import { useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import {
  IconX,
  IconCheck,
  IconLoader2,
  IconArrowsExchange,
  IconAlertTriangle,
  IconDownload,
  IconSearch,
} from "@tabler/icons-react"
import { cn } from "@/lib/utils"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { GameVersionChips, LoaderBadges } from "./version-chips"
import type { ImportProgress } from "@xnlc/types"
import type { Build, ModVersion } from "./types"

interface ModpackChangeVersionDialogProps {
  open: boolean
  onClose: () => void
  build: Build
  onVersionChanged: (newVersionInfo: {
    modpackVersion: string
    modpackVersionId?: string
    version: string
    modLoader: string
    loaderVersion?: string
    mods?: Build["mods"]
    resourcepacks?: Build["resourcepacks"]
    shaders?: Build["shaders"]
  }) => void
}

export function ModpackChangeVersionDialog({
  open,
  onClose,
  build,
  onVersionChanged,
}: ModpackChangeVersionDialogProps) {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [versions, setVersions] = useState<ModVersion[]>([])
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [finished, setFinished] = useState(false)
  const [applyError, setApplyError] = useState<string | null>(null)
  const [applyProgress, setApplyProgress] = useState<string | null>(null)
  const [importProgress, setImportProgress] = useState<ImportProgress | null>(null)
  const [search, setSearch] = useState("")

  // Загружаем список версий модпака
  useEffect(() => {
    if (!open) return
    let active = true
    setLoading(true)
    setError(null)
    setVersions([])
    setSelectedVersionId(null)
    // Окно прогресса — отдельный шаг: при следующем открытии его быть не должно.
    setCancelling(false)
    setFinished(false)
    setApplyError(null)
    setImportProgress(null)

    const fetchVersions = async () => {
      try {
        let list: ModVersion[] = []
        if (build.source === "modrinth" && build.projectSlug) {
          list = (await window.electrobunAPI?.modsModrinthVersions(build.projectSlug)) ?? []
        } else if (build.source === "curseforge" && build.modId) {
          const details = await window.electrobunAPI?.modsCurseforgeDetails(build.modId)
          list = details?.versions ?? []
        }
        if (!active) return
        setVersions(list)
      } catch (err: any) {
        if (!active) return
        setError(err?.message || t("modpackVersion.loadFailed"))
      } finally {
        if (active) setLoading(false)
      }
    }

    fetchVersions()
    return () => {
      active = false
    }
  }, [open, build.source, build.projectSlug, build.modId])

  // Слушаем прогресс скачивания/обновления модпака (тот же канал, что и при установке сборки)
  useEffect(() => {
    if (!open) {
      setImportProgress(null)
      return
    }
    const off = window.electrobunAPI?.onImportProgress?.((progress) => {
      setImportProgress(previous => mergeImportProgress(previous, progress))
    })
    return () => {
      off?.()
    }
  }, [open])

  // Фильтрация версий
  const filteredVersions = useMemo(() => {
    if (!search.trim()) return versions
    const q = search.trim().toLowerCase()
    return versions.filter((v) => {
      const name = (v.name || "").toLowerCase()
      const verNum = (v.versionNumber || "").toLowerCase()
      const mc = (v.gameVersion || "").toLowerCase()
      const loaders = (v.loaders || []).join(" ").toLowerCase()
      return name.includes(q) || verNum.includes(q) || mc.includes(q) || loaders.includes(q)
    })
  }, [versions, search])

  const selectedVersion = useMemo(() => {
    return versions.find((v) => v.id === selectedVersionId)
  }, [versions, selectedVersionId])

  // Окно прогресса закрывается вместе с отменой: импорт в main не должен
  // продолжать писать файлы, если окно уже закрыли.
  const closeProgress = () => {
    setCancelling(false)
    setFinished(false)
    setApplyError(null)
    setImportProgress(null)
    onClose()
  }

  // Применение смены версии модпака
  const handleApply = async () => {
    if (!selectedVersion) return
    setApplying(true)
    setCancelling(false)
    setFinished(false)
    setApplyError(null)
    setApplyProgress(t("modpackVersion.preparing"))
    setImportProgress(null)

    try {
      if (build.source === "modrinth" && build.projectSlug) {
        const res = await window.electrobunAPI?.importModrinthModpack(
          build.name,
          build.projectSlug,
          selectedVersion.id,
          build.id
        )
        if (res?.cancelled) {
          closeProgress()
          return
        }
        if (!res?.success) {
          throw new Error(res?.error || t("modpackVersion.applyError"))
        }
        onVersionChanged({
          modpackVersion: selectedVersion.name || selectedVersion.versionNumber || selectedVersion.id,
          modpackVersionId: selectedVersion.id,
          version: res.version || build.version,
          modLoader: res.modLoader || build.modLoader,
          loaderVersion: res.loaderVersion || build.loaderVersion,
          mods: res.mods,
          resourcepacks: res.resourcepacks,
          shaders: res.shaders,
        })
      } else if (build.source === "curseforge" && build.modId) {
        const fileId = Number(selectedVersion.id)
        const res = await window.electrobunAPI?.importCurseforgeModpack(
          build.name,
          build.modId,
          fileId,
          build.id
        )
        if (res?.cancelled) {
          closeProgress()
          return
        }
        if (!res?.success) {
          throw new Error(res?.error || t("modpackVersion.applyError"))
        }
        onVersionChanged({
          modpackVersion: selectedVersion.name || selectedVersion.versionNumber || selectedVersion.id,
          version: res.version || build.version,
          modLoader: res.modLoader || build.modLoader,
          loaderVersion: res.loaderVersion || build.loaderVersion,
          mods: res.mods,
          resourcepacks: res.resourcepacks,
          shaders: res.shaders,
        })
      }
      // Окно выбора версии закрывается, дальше идёт отдельное окно загрузки.
      setFinished(true)
    } catch (err: any) {
      setApplyError(err?.message || t("modpackVersion.changeFailed"))
    } finally {
      setApplying(false)
      setApplyProgress(null)
    }
  }

  const currentModpackVersion = build.modpackVersion || build.version

  /**
   * Отмена/закрытие окна загрузки. Пока идёт импорт, сначала прерываем его в
   * main — иначе файлы продолжают писаться в инстанс без окна прогресса.
   * Результат смены версии не применяется: импорт вернёт `cancelled`.
   */
  const cancelApply = async () => {
    if (!applying) {
      closeProgress()
      return
    }
    if (cancelling) return
    setCancelling(true)
    try {
      await window.electrobunAPI?.cancelImportModpack()
    } catch {
      // Импорт уже завершился сам — итог придёт из handleApply.
    } finally {
      setCancelling(false)
    }
  }

  const progressTotal = importProgress?.total ?? 0
  const progressCurrent = importProgress?.current ?? 0
  const progressPercent = progressTotal > 0
    ? Math.max(0, Math.min(100, Math.round((progressCurrent / progressTotal) * 100)))
    : 0
  const applyingVersionLabel = selectedVersion?.name || selectedVersion?.versionNumber || selectedVersion?.id || ""

  // Прогресс смены версии живёт в собственном модальном окне: выбор версии и
  // загрузка не делят одно окно.
  const showProgress = applying || finished || applyError !== null
  const progressState: ImportProgress = {
    ...(importProgress ?? { current: 0, total: 100 }),
    operation: "update",
    phase: finished || applyError ? "complete" : importProgress?.phase ?? "preparing",
    message: cancelling
      ? t("import.cancelling")
      : applyError ?? importProgress?.message ?? applyProgress ?? t("modpackVersion.updating"),
    // Заголовок окна — имя сборки. Версия идёт отдельной строкой ниже, а не
    // в заголовке: там она упиралась в кнопку закрытия и обрезалась.
    title: build.name,
    itemName: importProgress?.itemName ?? (applyingVersionLabel || undefined),
  }

  return (
    <>
    <Dialog open={open && !showProgress} onOpenChange={(v) => !applying && !v && onClose()}>
      <DialogContent data-window="instance-modpack-change-version-dialog-window-1" className="max-w-xl max-h-[85vh] flex flex-col p-0 overflow-hidden bg-card border-border shadow-2xl">
        <DialogHeader className="p-5 border-b border-border flex-shrink-0">
          <div data-ui="instance-modpack-change-version-dialog-div-1" data-component="modpack-change-version-dialog" className="flex items-center gap-2.5">
            <div data-ui="instance-modpack-change-version-dialog-div-2" className="p-2 rounded-xl bg-primary/10 text-primary">
              <IconArrowsExchange className="w-5 h-5" strokeWidth={2} />
            </div>
            <div data-ui="instance-modpack-change-version-dialog-div-3">
              <DialogTitle className="text-lg font-bold text-foreground">
                {t("modpackVersion.title")}
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                {t("modpackVersion.desc", { name: build.name })}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div data-ui="instance-modpack-change-version-dialog-div-4" data-component="modpack-change-version-dialog" className="p-4 border-b border-border/70 bg-muted/20 flex items-center gap-2">
          <div data-ui="instance-modpack-change-version-dialog-div-5" className="relative flex-1">
            <IconSearch className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <input data-ui="instance-modpack-change-version-dialog-input-1"
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("modpackVersion.searchPlaceholder")}
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-muted/50 border border-border text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>
        </div>

        <div data-ui="instance-modpack-change-version-dialog-div-6" data-component="modpack-change-version-dialog" className="flex-1 overflow-y-auto p-4 space-y-2 min-h-[260px]">
          {loading && (
            <div data-ui="instance-modpack-change-version-dialog-div-7" className="flex min-h-full flex-col items-center justify-center gap-3 text-muted-foreground">
              <IconLoader2 className="w-7 h-7 animate-spin text-primary" />
              <span data-ui="instance-modpack-change-version-dialog-span-1" className="text-sm">{t("modpackVersion.loadingVersions")}</span>
            </div>
          )}

          {error && !loading && (
            <div data-ui="instance-modpack-change-version-dialog-div-8" className="flex items-center gap-2.5 p-3.5 rounded-xl border border-destructive/20 bg-destructive/10 text-destructive text-sm">
              <IconAlertTriangle className="w-5 h-5 shrink-0" />
              <span data-ui="instance-modpack-change-version-dialog-span-2">{error}</span>
            </div>
          )}

          {!loading && !error && filteredVersions.length === 0 && (
            <div data-ui="instance-modpack-change-version-dialog-div-9" className="text-center py-16 text-muted-foreground text-sm">
              {t("modpackVersion.noVersions")}
            </div>
          )}

          {!loading &&
            !error &&
            filteredVersions.map((v) => {
              const isCurrent =
                v.name === currentModpackVersion ||
                v.versionNumber === currentModpackVersion ||
                v.id === currentModpackVersion
              const isSelected = v.id === selectedVersionId

              return (
                <button data-ui="instance-modpack-change-version-dialog-button-1"
                  key={v.id}
                  type="button"
                  onClick={() => setSelectedVersionId(v.id)}
                  disabled={applying}
                  className={cn(
                    "w-full text-left p-3.5 rounded-xl border transition-all flex items-center justify-between gap-3",
                    isSelected
                      ? "border-primary bg-primary/10 shadow-sm"
                      : "border-border/60 bg-muted/30 hover:bg-muted/60 hover:border-border"
                  )}
                >
                  <div data-ui="instance-modpack-change-version-dialog-div-10" className="min-w-0 flex-1">
                    <div data-ui="instance-modpack-change-version-dialog-div-11" className="flex items-center gap-2 flex-wrap">
                      <span data-ui="instance-modpack-change-version-dialog-span-3" className="font-semibold text-sm text-foreground truncate">
                        {v.name || v.versionNumber || v.id}
                      </span>
                      {v.versionType && (
                        <span data-ui="instance-modpack-change-version-dialog-span-4"
                          className={cn(
                            "px-1.5 py-0.5 rounded text-[10px] font-medium uppercase",
                            v.versionType === "release"
                              ? "bg-success/15 text-success"
                              : v.versionType === "beta"
                                ? "bg-warning/15 text-warning"
                                : "bg-destructive/15 text-destructive"
                          )}
                        >
                          {v.versionType}
                        </span>
                      )}
                      {isCurrent && (
                        <span data-ui="instance-modpack-change-version-dialog-span-5" className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-success/15 text-success flex items-center gap-1">
                          <IconCheck className="w-3 h-3" />
                          {t("modpackVersion.installed")}
                        </span>
                      )}
                    </div>
                    <div data-ui="instance-modpack-change-version-dialog-div-12" className="flex items-center gap-2 text-xs text-muted-foreground mt-1 flex-wrap">
                      <GameVersionChips gameVersion={v.gameVersion} />
                      <LoaderBadges loaders={v.loaders} />
                      {v.datePublished && (
                        <span data-ui="instance-modpack-change-version-dialog-span-6">{new Date(v.datePublished).toLocaleDateString()}</span>
                      )}
                    </div>
                  </div>

                  <div data-ui="instance-modpack-change-version-dialog-div-13">
                    <div data-ui="instance-modpack-change-version-dialog-div-14"
                      className={cn(
                        "w-5 h-5 rounded-full border flex items-center justify-center transition-colors",
                        isSelected
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-muted-foreground/40"
                      )}
                    >
                      {isSelected && <IconCheck className="w-3 h-3" strokeWidth={3} />}
                    </div>
                  </div>
                </button>
              )
            })}
        </div>

        <div data-ui="instance-modpack-change-version-dialog-div-21" data-component="modpack-change-version-dialog" className="p-4 border-t border-border flex items-center justify-between bg-card shrink-0">
          <button data-ui="instance-modpack-change-version-dialog-button-2"
            type="button"
            onClick={onClose}
            disabled={applying}
            className="px-4 py-2 rounded-xl border border-border bg-muted text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-muted/80 transition-colors"
          >
            {<span className="inline-flex items-center justify-center gap-2"><LauncherCancelIcon className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />{t("common.cancel")}</span>}
          </button>

          <button data-ui="instance-modpack-change-version-dialog-button-3"
            type="button"
            onClick={handleApply}
            disabled={!selectedVersion || applying || selectedVersion.name === currentModpackVersion}
            className={cn(
              "flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold transition-all shadow-sm",
              !selectedVersion || selectedVersion.name === currentModpackVersion
                ? "bg-muted text-muted-foreground cursor-not-allowed opacity-60"
                : "bg-primary text-primary-foreground hover:bg-primary/90 hover:scale-[1.01]"
            )}
          >
            {applying ? (
              <>
                <IconLoader2 className="w-4 h-4 animate-spin" />
                <span data-ui="instance-modpack-change-version-dialog-span-8">{progressTotal > 0 ? t("modpackVersion.updatingPercent", { percent: progressPercent }) : t("modpackVersion.updating")}</span>
              </>
            ) : (
              <>
                <IconDownload className="w-4 h-4" />
                <span data-ui="instance-modpack-change-version-dialog-span-9">{t("modpackVersion.apply")}</span>
              </>
            )}
          </button>
        </div>
      </DialogContent>
    </Dialog>

    {open && showProgress && (
      <InstanceImportOverlay
        importProgress={progressState}
        importError={applyError}
        isCancelling={cancelling}
        canCancel={applying}
        onRetry={applying ? undefined : () => void handleApply()}
        onCancel={() => void cancelApply()}
        onClose={() => void cancelApply()}
      />
    )}
    </>
  )
}
