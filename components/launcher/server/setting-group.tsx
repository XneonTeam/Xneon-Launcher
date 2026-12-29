import type { ReactNode } from "react"

export const serverActionClass = "flex items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-muted/20 px-4 py-2.5 text-sm text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"

export function SettingGroup({ label, action, children, card = false, externalLabel = false }: { label: ReactNode; action?: ReactNode; children: ReactNode; card?: boolean; externalLabel?: boolean }) {
  return (
    <div data-ui="server-settings-tab-div-34" data-component="setting-group" className={card && !externalLabel ? "space-y-4 rounded-2xl border border-border/70 bg-card/40 p-5" : "space-y-2"}>
      <div data-ui="server-settings-tab-div-35" className="flex items-center gap-2">
        <label data-ui="server-settings-tab-label-3" className="text-sm font-medium text-foreground">{label}</label>
        {action}
      </div>
      {card && externalLabel ? <div className="rounded-2xl border border-border/70 bg-card/40 p-5">{children}</div> : children}
    </div>
  )
}
