import { useConfirmDialog } from "@/lib/use-confirm-dialog"
import { IconX as CancelDownloadIcon } from "@tabler/icons-react"
import { Checkbox } from "@/components/ui/checkbox"
import { useTranslation } from "react-i18next"
import { IconInfoCircle, IconCheck, IconPlus, IconLoader2, IconExternalLink } from "@tabler/icons-react"
import { cn } from "@/lib/utils"
import "./addon-row.css"
import { CategoryBadge } from "./instance/category-badge"
import { SourceMark } from "@/components/launcher/source-mark"
import { formatDownloads } from "./instance/utils"
import { openProjectPage, projectPageUrl, type ProjectKind } from "@/lib/project-links"
import type { ModSearchResult } from "@xnlc/types"

export interface AddonRowProps {
  project: ModSearchResult
  installed: boolean
  /** Установка идёт (карточка показывает прогресс). */
  installing: boolean
  /** Процент загрузки, если известен. */
  percent?: number | null
  /**
   * На каком этапе установка. До скачивания идёт сетевой этап (поиск версии,
   * резолв зависимостей) — он занимает секунды, и о нём нужно сказать словами,
   * иначе полоска просто «висит», а потом резко прыгает на 100%.
   */
  phase?: "resolving" | "confirm" | "downloading" | "deps" | null
  /** Показывать ли бейджи категорий (в сборках — только для вкладки «Моды»). */
  showCategories?: boolean
  /** Блокирует кнопку установки, если уже что-то ставится. */
  installDisabled?: boolean
  /** Текст кнопки установки. */
  installLabel: string
  /** Тип проекта — от него зависит путь на сайте площадки. */
  projectKind?: ProjectKind
  /** Если задано и установка запрещена — спросить подтверждение перед установкой. */
  confirmMessage?: string
  selected?: boolean
  onSelectionChange?: (selected: boolean) => void
  selectionDisabled?: boolean
  onDetails: () => void
  onCancelDownload?: () => void
  onInstall: () => void
}

/**
 * Карточка контента в результатах поиска. Единая для сборок и серверов.
 */
export function AddonRow({
  project,
  installed,
  installing,
  percent = null,
  phase = null,
  showCategories = true,
  installDisabled = false,
  installLabel,
  projectKind = "mod",
  confirmMessage,
  selected = false,
  onSelectionChange,
  selectionDisabled = false,
  onDetails,
  onInstall,
  onCancelDownload,
}: AddonRowProps) {
  const { t } = useTranslation()
  const { ask, dialog: confirmationDialog } = useConfirmDialog()
  const siteUrl = projectPageUrl(project, projectKind)

  // Словами о текущем этапе: сетевые шаги не показывают байты, но время занимают.
  const phaseLabel = phase === "resolving"
    ? t("mods.install.phaseResolving")
    : phase === "confirm"
      ? t("mods.install.phaseConfirm")
      : phase === "deps"
        ? t("mods.install.phaseDeps")
        : t("common.installing")

  return (
    <div data-ui="addon-row-div-1" data-component="addon-row"
      className={cn(
        "addon-row-container group min-w-0 rounded-xl border border-border bg-card px-3.5 py-2.5 transition-colors hover:border-primary/50",
        (installing || selected) && "border-primary/50 bg-primary/5",
      )}
    >
      {confirmationDialog}
      <div data-ui="addon-row-div-2" className="flex min-w-0 items-center gap-3.5 max-sm:flex-wrap">
        {onSelectionChange && <Checkbox checked={selected} disabled={installed || selectionDisabled} onCheckedChange={value => onSelectionChange(value === true)} aria-label={t("addon.batch.select", { name: project.name })} />}
        <div data-ui="addon-row-div-3" className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-lg bg-muted flex-shrink-0">
          {project.iconUrl ? (
            <img data-ui="addon-row-img-1" src={project.iconUrl} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
          ) : (
            <span data-ui="addon-row-span-1" className="text-sm font-bold text-muted-foreground">{project.name[0]}</span>
          )}
        </div>
        <div data-ui="addon-row-div-4" className="min-w-0 flex-1 max-sm:basis-1/2">
          <div data-ui="addon-row-div-5" className="flex min-w-0 items-center gap-1.5">
            <p data-ui="addon-row-p-1" className="min-w-0 truncate text-sm font-medium text-foreground transition-colors group-hover:text-primary">{project.name}</p>
            <SourceMark source={project.source} />
          </div>
          <div data-ui="addon-row-div-6" className="flex min-w-0 items-center gap-1.5 overflow-hidden">
            <span data-ui="addon-row-span-2" className="shrink-0 text-xs text-muted-foreground">{formatDownloads(project.downloadCount)}</span>
            {showCategories && project.categories?.slice(0, 3).map(cat => (
              <CategoryBadge key={cat} name={cat} source={project.source} responsive className="addon-row-category-badge min-w-0 px-1.5 text-[11px]" />
            ))}
          </div>
        </div>
        <div data-ui="addon-row-div-7" className="flex items-center gap-1.5 shrink-0">
          {/* Страница проекта на сайте площадки: из каталога раньше её открыть было нельзя. */}
          {siteUrl && (
            <button data-ui="addon-row-button-1"
              type="button"
              onClick={() => openProjectPage(project, projectKind)}
              title={t("common.openOnSite")}
              aria-label={t("common.openOnSite")}
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted text-muted-foreground hover:bg-muted/80 hover:text-foreground"
            >
              <IconExternalLink className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          )}
          <button data-ui="addon-row-button-2"
            type="button"
            onClick={onDetails}
            className="flex items-center gap-1.5 rounded-lg bg-muted px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted/80"
          >
            <IconInfoCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
            {t("builds.details")}
          </button>
          {installed && !installing ? (
            <span data-ui="addon-row-span-3" className="flex items-center justify-center gap-1.5 rounded-lg bg-primary/10 px-3.5 py-1.5 text-xs font-medium text-primary">
              <IconCheck className="h-3.5 w-3.5" strokeWidth={1.75} />
              {t("builds.installed")}
            </span>
          ) : (
            <button data-ui="addon-row-button-3"
              type="button"
              disabled={installing ? !onCancelDownload : installDisabled}
              onClick={async () => {
                if (installing) { onCancelDownload?.(); return }
                if (confirmMessage && !await ask(confirmMessage)) return
                onInstall()
              }}
              className="flex items-center justify-center gap-1.5 min-w-0 lg:min-w-[90px] rounded-lg bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {installing ? (
                <>
                  <CancelDownloadIcon className="h-3.5 w-3.5 shrink-0 text-primary-foreground" strokeWidth={1.75} />
                  <span>{t("common.cancel")}</span>
                </>
              ) : (
                <>
                  <IconPlus className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  <span data-ui="addon-row-span-5">{installLabel}</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {installing && (
        <div data-ui="addon-row-div-8" className="mt-2.5 pt-2 border-t border-border/50">
          <div data-ui="addon-row-div-9" className="mb-1 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span data-ui="addon-row-span-6" className="flex items-center gap-1.5 min-w-0">
              <IconLoader2 className="h-3 w-3 shrink-0 animate-spin text-primary" strokeWidth={2} />
              <span data-ui="addon-row-span-7" className="truncate">{phaseLabel}</span>
            </span>
            <div className="flex shrink-0 items-center gap-3">
              <span data-ui="addon-row-span-8" className="font-mono tabular-nums">{percent !== null ? `${percent}%` : ""}</span>
            </div>
          </div>
          <div data-ui="addon-row-div-10" className={cn("h-1.5 w-full rounded-full bg-muted", percent === null && "progress-indeterminate")}>
            {/* Пока байтов нет (поиск версии, окно зависимостей) полоса бежит,
                как только пошёл прогресс — заполняется процентами. */}
            {percent !== null && (
              <div data-ui="addon-row-div-11"
                className="h-full rounded-full bg-primary transition-[width] duration-200 ease-out"
                style={{ width: `${Math.max(2, percent)}%` }}
              />
            )}
          </div>
        </div>
      )}
    </div>
  )
}
