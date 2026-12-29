import type { ReactNode } from "react"
import type { XnConnectUsage } from "@xnlc/types"
import { useTranslation } from "react-i18next"
import { IconGauge } from "@tabler/icons-react"
import { cn } from "@/lib/utils"
import { SettingsSwitch } from "../settings/settings-switch"
import { SettingGroup } from "./setting-group"
import { XnConnectLogo } from "./xn-connect-logo"

export function XnConnectGroup({ usage, relayEnabled, disabled, onChange, children }: {
  usage: XnConnectUsage | null
  relayEnabled: boolean
  disabled?: boolean
  onChange: (enabled: boolean) => void
  children: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <SettingGroup
      card
      label={(
        <span data-ui="server-settings-tab-span-8" className="flex items-center gap-2">
          <XnConnectLogo className="w-5 h-5 text-primary" />
          XN Connect
        </span>
      )}
      action={<>
      {usage && (
        <div data-ui="server-settings-tab-div-7"
          className={cn(
            "flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border",
            usage.used >= usage.max
              ? "border-destructive/30 bg-destructive/10 text-destructive"
              : "border-border bg-muted/50 text-muted-foreground"
          )}
          title={t("servers.settings.xnconnect.usageHint")}
        >
          <IconGauge className="w-3.5 h-3.5" strokeWidth={1.75} />
          <span data-ui="server-settings-tab-span-9" className="font-mono">{usage.used}/{usage.max}</span>
          <span data-ui="server-settings-tab-span-10">·</span>
          <span data-ui="server-settings-tab-span-11" className="capitalize">{usage.plan}</span>
        </div>
      )}
      <div data-ui="server-settings-tab-div-8" className="ml-auto flex h-6 shrink-0 items-center gap-2">
        <SettingsSwitch label="XN Connect" checked={relayEnabled} disabled={disabled} onCheckedChange={onChange} />
      </div>
      </>}
    >
      <p data-ui="server-settings-tab-p-1" className="text-sm text-muted-foreground">{t("servers.settings.xnconnect.desc")}</p>
      {children}
    </SettingGroup>
  )
}
