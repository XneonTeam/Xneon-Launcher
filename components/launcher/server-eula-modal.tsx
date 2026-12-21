import { useTranslation } from "react-i18next"
import { IconCheck, IconContract, IconExternalLink } from "@tabler/icons-react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"

interface ServerEulaModalProps {
  open: boolean
  onAccept: () => void
  onDecline: () => void
}

export function ServerEulaModal({ open, onAccept, onDecline }: ServerEulaModalProps) {
  const { t } = useTranslation()

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onDecline() }}>
      <DialogContent data-window="server-eula-modal-window-1" className="max-w-md">
        <DialogHeader>
          <div data-ui="server-eula-modal-div-1" data-component="server-eula-modal" className="mx-auto w-12 h-12 rounded-2xl bg-primary/10 flex items-center justify-center mb-2">
            <IconContract className="w-6 h-6 text-primary" />
          </div>
          <DialogTitle className="text-center">{t("servers.eula.title")}</DialogTitle>
          <DialogDescription className="text-center">
            {t("servers.eula.description")}
          </DialogDescription>
        </DialogHeader>

        <div data-ui="server-eula-modal-div-2" data-component="server-eula-modal" className="rounded-xl bg-muted/50 border border-border p-4 text-sm text-muted-foreground leading-relaxed max-h-48 overflow-y-auto">
          <p data-ui="server-eula-modal-p-1" className="mb-2">{t("servers.eula.terms1")}</p>
          <p data-ui="server-eula-modal-p-2" className="mb-2">{t("servers.eula.terms2")}</p>
          <p data-ui="server-eula-modal-p-3">{t("servers.eula.terms3")}</p>
        </div>

        <a data-ui="server-eula-modal-a-1" data-component="server-eula-modal"
          href="https://aka.ms/MinecraftEULA"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-xs text-primary hover:underline mx-auto"
        >
          {t("servers.eula.viewFull")}
          <IconExternalLink className="w-3 h-3" />
        </a>

        <div data-ui="server-eula-modal-div-3" data-component="server-eula-modal" className="flex gap-2 pt-2">
          <button data-ui="server-eula-modal-button-1"
            onClick={onDecline}
            className="flex-1 px-4 py-2.5 rounded-xl text-sm font-medium bg-muted hover:bg-muted/80 text-muted-foreground transition-colors"
          >
            {t("servers.eula.decline")}
          </button>
          <button data-ui="server-eula-modal-button-2"
            onClick={onAccept}
            className="flex-1 px-4 py-2.5 rounded-xl text-sm font-bold bg-primary hover:bg-primary/90 text-primary-foreground shadow-[0_0_15px_var(--glow-primary)] transition-all active:scale-[0.98]"
          >
            <span className="inline-flex items-center justify-center gap-2"><IconCheck className="h-4 w-4 shrink-0" aria-hidden="true" />{t("servers.eula.accept")}</span>
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
