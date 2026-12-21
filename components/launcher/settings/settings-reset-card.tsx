import { useState } from "react"
import { useTranslation } from "react-i18next"
import { IconLoader2, IconRefresh } from "@tabler/icons-react"
import { ActionConfirmDialog } from "@/components/launcher/instance/action-confirm-dialog"
import { cn } from "@/lib/utils"

/**
 * Сброс только глобальных настроек: аккаунты, сборки, миры, свои темы и
 * подключения остаются на месте. Подтверждение перечисляет, что изменится.
 */
export function SettingsResetCard({ onReset }: { onReset: () => Promise<void> }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const handleConfirm = async () => {
    if (busy) return
    setOpen(false)
    setBusy(true)
    setError("")
    try {
      await onReset()
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : t("settings.reset.error"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section data-component="settings-reset">
      <div data-settings-tone="amber" className="settings-color-panel flex flex-col gap-4 rounded-xl border border-border bg-muted/30 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2 font-medium text-foreground">
            <IconRefresh className="h-4 w-4 shrink-0 text-primary" strokeWidth={1.7} aria-hidden="true" />
            {t("settings.reset.title")}
          </div>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{t("settings.reset.description")}</p>
          {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
        </div>
        <button data-ui="settings-reset-button" type="button" disabled={busy} onClick={() => setOpen(true)}
          className={cn(
            "flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-primary px-4 py-2.5 font-medium text-primary-foreground shadow-[0_0_15px_var(--glow-primary)] transition-all hover:bg-primary/90 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:ring-offset-2 focus-visible:ring-offset-card",
            busy && "cursor-wait opacity-60",
          )}>
          {busy
            ? <IconLoader2 className="h-4 w-4 animate-spin" strokeWidth={2} aria-hidden="true" />
            : <IconRefresh className="h-4 w-4" strokeWidth={2} aria-hidden="true" />}
          {busy ? t("settings.reset.resetting") : t("settings.reset.button")}
        </button>
      </div>

      <ActionConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        onConfirm={() => void handleConfirm()}
        title={t("settings.reset.dialogTitle")}
        description={t("settings.reset.dialogDescription")}
        confirmText={t("settings.reset.confirm")}
        cancelText={t("common.cancel")}
        variant="danger"
        icon="warning"
      />
    </section>
  )
}
