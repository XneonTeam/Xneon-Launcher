import { EntityIcon } from "./entity-icon"
import { IconLoader2, IconPackageExport } from "@tabler/icons-react"
import { useTranslation } from "react-i18next"
import { ModalTitleIcon } from "@/components/ui/modal-title-icon"

interface InstanceExportModalProps {
  buildName: string
  buildIcon?: string
  current: number | null
  total: number | null
}

/** Прогресс экспорта сборки: та же карточка, что у окна выбора формата. */
export function InstanceExportModal({ buildName, buildIcon, current, total }: InstanceExportModalProps) {
  const { t } = useTranslation()
  const percent = current !== null && total !== null && total > 0
    ? Math.min(100, Math.round((current / total) * 100))
    : null

  return (
    <div data-ui="instance-instance-export-modal-div-1" data-component="instance-export-modal" className="launcher-modal-overlay fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
      <div data-ui="instance-instance-export-modal-div-2" className="w-full max-w-[460px] rounded-2xl border border-border bg-card p-5 shadow-2xl">
        <div className="flex min-w-0 items-center gap-2.5">
          {buildIcon ? (
              <div className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-xl bg-primary/10 text-primary">
                <EntityIcon src={buildIcon} className="size-full p-1" imgClassName="size-full object-cover" />
              </div>
            ) : <ModalTitleIcon><IconPackageExport className="h-4 w-4" strokeWidth={1.75} /></ModalTitleIcon>}
          <div className="min-w-0">
            <p className="text-base font-semibold text-foreground">{t("instanceList.exportZip")}</p>
            <p data-ui="instance-instance-export-modal-h3-1" className="mt-0.5 truncate text-xs text-muted-foreground" title={buildName}>{buildName}</p>
          </div>
        </div>

        <div data-ui="instance-instance-export-modal-div-4" className="mt-4 rounded-xl border border-border/70 bg-muted/30 px-3.5 py-3">
          <div className="flex items-center gap-2 text-xs" aria-live="polite">
            <IconLoader2 data-ui="instance-instance-export-modal-div-6" className="size-3.5 shrink-0 text-primary motion-safe:animate-spin" strokeWidth={1.75} />
            <span data-ui="instance-instance-export-modal-p-2" className="min-w-0 flex-1 truncate text-muted-foreground">
              {t("instanceList.exportingHint")}
            </span>
            {percent !== null && <span data-ui="instance-instance-export-modal-span-1" className="shrink-0 font-medium tabular-nums text-foreground">{percent}%</span>}
          </div>

          <div
            data-ui="instance-instance-export-modal-div-7"
            role="progressbar"
            aria-label={t("instanceList.exportZip")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent ?? undefined}
            className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-muted"
          >
            {percent === null ? (
              <div data-ui="instance-instance-export-modal-div-8" className="progress-indeterminate h-full w-full rounded-full bg-primary" />
            ) : (
              <div data-ui="instance-instance-export-modal-div-9"
                className="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none"
                style={{ width: `${percent}%` }}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
