import { flushSync } from "react-dom"
import { useTranslation } from "react-i18next"
import { IconLoader2, IconPlugConnectedX, IconRefresh, IconUserPlus } from "@tabler/icons-react"
import { ShareButton } from "./share-ui"
import type { ShareController } from "./use-share"
import { cn } from "@/lib/utils"

export function ShareAccessNotice({ controller, onClose }: { controller: ShareController; onClose(): void }) {
  const { t } = useTranslation()
  const { data, busy, error } = controller
  const needsAccount = data.eligible === false
  const wrongAccount = !!data.wrongAccount
  const loading = busy && !needsAccount && !wrongAccount
  const title = needsAccount
    ? t("accounts.title")
    : wrongAccount
      ? t("share.flow.wrongAccount")
      : t("share.launcher.title")
  const description = needsAccount
    ? t("share.launcher.accountRequired")
    : wrongAccount
      ? t("share.launcher.noAccess")
      : loading
        ? t("share.launcher.connecting")
        : t("share.flow.serviceUnavailable")
  const NoticeIcon = loading ? IconLoader2 : needsAccount ? IconUserPlus : IconPlugConnectedX

  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-border bg-muted/10 p-4">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-primary/20 bg-background text-primary">
            <NoticeIcon
              className={cn("h-5 w-5", loading && "animate-spin")}
              strokeWidth={1.75}
              aria-hidden="true"
            />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="text-sm font-medium text-foreground">{title}</div>
            <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>
          </div>
        </div>
        {needsAccount ? (
          <ShareButton
            className="mt-4 min-h-11 w-full rounded-xl px-4 py-2.5 text-sm"
            onClick={() => {
              // Закрываем окно до перехода: страница сборок скрывается через
              // Activity, и отложенное обновление состояния оставило бы портал
              // диалога открытым поверх раздела «Аккаунты».
              flushSync(() => onClose())
              window.dispatchEvent(new CustomEvent("launcher:open-section", { detail: { section: "accounts" } }))
            }}
          >
            <IconUserPlus className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            {t("share.launcher.openAccounts")}
          </ShareButton>
        ) : !loading ? (
          <ShareButton
            secondary
            className="mt-4 min-h-11 w-full rounded-xl px-4 py-2.5 text-sm"
            onClick={() => void controller.refresh()}
          >
            <IconRefresh className="h-4 w-4 text-primary" strokeWidth={1.75} aria-hidden="true" />
            {t("share.launcher.retry")}
          </ShareButton>
        ) : null}
      </div>
      {error && (
        <p role="alert" className="rounded-xl border border-destructive/20 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
