import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { IconWorld, IconAntennaBars5, IconLoader2 } from "@tabler/icons-react"
import type { IpcInvokeMap } from "@xnlc/types"

function NodeFlag({ flag }: { flag: string }) {
  const style = "h-3.5 w-5 shrink-0 rounded-[3px] ring-1 ring-foreground/10"
  if (flag === "🇩🇪") return <svg aria-hidden className={style} viewBox="0 0 5 3" preserveAspectRatio="none">
    <path fill="#000" d="M0 0h5v1H0z" /><path fill="#d00" d="M0 1h5v1H0z" /><path fill="#ffce00" d="M0 2h5v1H0z" />
  </svg>
  if (flag === "🇫🇮") return <svg aria-hidden className={style} viewBox="0 0 18 11" preserveAspectRatio="none">
    <path fill="white" d="M0 0h18v11H0z" /><path fill="#002f6c" d="M0 4h18v3H0zM5 0h3v11H5z" />
  </svg>
  return flag ? <span aria-hidden className="text-base">{flag}</span> : <IconWorld className="size-4" />
}

export function RelayNodeSelect({ value, onChange, disabled, refreshKey, showHint }: {
  showHint?: boolean
  value?: string
  onChange: (id: string) => void
  disabled?: boolean
  refreshKey: string
}) {
  const { t, i18n } = useTranslation()
  const [nodes, setNodes] = useState<IpcInvokeMap["xn-connect:nodes"]["return"]>()
  const [pinging, setPinging] = useState<Set<string>>(new Set())
  async function refreshPing(id: string) {
    if (pinging.has(id)) return
    setPinging(prev => new Set(prev).add(id))
    try {
      const list = await window.electrobunAPI?.xnConnectNodes(id)
      if (list === null) return setNodes(null)
      const pingMs = list?.find(node => node.id === id)?.pingMs ?? null
      setNodes(prev => prev?.map(node => node.id === id ? { ...node, pingMs } : node) ?? prev)
    } catch {
      setNodes(prev => prev?.map(node => node.id === id ? { ...node, pingMs: null } : node) ?? prev)
    } finally {
      setPinging(prev => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }
  }
  useEffect(() => {
    let active = true
    let pending = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async () => {
      clearTimeout(timer)
      if (!active || document.hidden || pending) return
      pending = true
      try {
        const list = await window.electrobunAPI?.xnConnectNodes()
        if (active) setNodes(list)
      } catch {
        if (active) setNodes(previous => previous === undefined ? [] : previous)
      } finally {
        pending = false
        if (active && !document.hidden) timer = setTimeout(refresh, 30_000)
      }
    }
    void refresh()
    document.addEventListener("visibilitychange", refresh)
    return () => {
      active = false
      clearTimeout(timer)
      document.removeEventListener("visibilitychange", refresh)
    }
  }, [refreshKey])
  if (nodes === undefined) return null
  if (nodes === null) return <p className="text-xs text-muted-foreground">{t("servers.nodeAuth")}</p>
  if (!nodes.length) return <p className="text-xs text-warning">{t("servers.nodeUnavailable")}</p>
  const missing = value && nodes && !nodes.some(node => node.id === value)
  const regions = new Intl.DisplayNames([i18n.language || "ru"], { type: "region" })
  const options = [
    { id: "", name: t("settings.java.automatic"), location: "", flag: "", pingMs: null },
    ...(nodes ?? []),
  ]
  return <>
    <div role="radiogroup" aria-label={t("servers.node")} className="grid w-full grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-2">
        {options.map(node => {
          const active = (value || "") === node.id
          const [country, ...city] = node.location.split(",").map(s => s.trim())
          const flag = node.flag || ({ Germany: "🇩🇪", Finland: "🇫🇮" } as Record<string, string>)[country] || ""
          const code = flag === "🇩🇪" ? "DE" : flag === "🇫🇮" ? "FI" : ""
          const label = code ? regions.of(code) : country
          const detail = city.join(", ") || node.name
          const busy = pinging.has(node.id)
          return <div key={node.id}
            className={`relative flex min-h-16 min-w-0 flex-wrap items-center gap-2 rounded-xl border px-3 py-2 transition-colors focus-within:ring-2 focus-within:ring-ring ${disabled ? "opacity-60" : ""} ${active ? "border-primary bg-primary/10" : "border-border bg-background hover:border-primary/60"}`}>
            <label title={node.name} className="flex min-w-0 flex-1 items-center gap-3 after:absolute after:inset-0 after:cursor-pointer">
              <input type="radio" name="xn-relay-node" className="sr-only" checked={active} disabled={disabled} onChange={() => onChange(node.id)} />
              <NodeFlag flag={flag} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-foreground">{label || node.name}</span>
                {label && detail && <span className="block truncate text-xs text-foreground/75">{detail}</span>}
              </span>
            </label>
              {node.id && (
                <button type="button" disabled={busy} aria-busy={busy} title={t("common.refresh")}
                  aria-label={`${t("common.refresh")} · ${node.location || node.name} · ${node.pingMs ?? "—"} ms`}
                  onClick={() => void refreshPing(node.id)}
                  className={`relative z-10 inline-flex h-9 min-w-16 shrink-0 items-center justify-center gap-1 rounded-lg border border-current/25 bg-background/60 px-2 text-xs tabular-nums transition-colors hover:border-current hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-wait ${node.pingMs == null ? "text-muted-foreground" : node.pingMs < 80 ? "text-success" : node.pingMs < 150 ? "text-warning" : "text-destructive"}`}>
                  {busy ? <IconLoader2 className="size-4 animate-spin" aria-hidden /> : <IconAntennaBars5 className="size-4" aria-hidden />}
                  {node.pingMs == null ? "—" : new Intl.NumberFormat(i18n.language, { style: "unit", unit: "millisecond" }).format(node.pingMs)}
                </button>
              )}
          </div>
        })}
    </div>
    {missing ? <p className="text-xs text-warning">{t("servers.nodeUnavailable")}</p>
      : showHint && <p className="text-xs text-muted-foreground">{t("servers.nodeHint")}</p>}
  </>
}
