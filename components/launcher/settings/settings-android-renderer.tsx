// RendererSettingsScreen и MobileGluesRenderer, a82ffd63, GPL-3.0.
import { useState } from "react"
import { useTranslation } from "react-i18next"
import {
  IconAlertTriangle,
  IconArrowDown,
  IconArrowUp,
  IconBrush,
  IconChevronDown,
  IconChevronRight,
  IconRestore,
  IconSettings,
  IconSparkles,
  IconVolcano,
} from "@tabler/icons-react"
import { ModalTitleIcon } from "@/components/ui/modal-title-icon"
import { androidProfileKey, rendererMatchesGpu, mobileGluesConfig, type MobileValues } from "@/lib/android-game-settings"
import spec from "@/lib/android-mobileglues.json"
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  Panel,
  ToggleRow,
  AndroidRendererSection,
  AndroidMemorySection,
  AndroidDisplaySection,
  AndroidPerformanceSection,
  useAndroidProfile,
  useGraphicsCapabilities,
} from "./android-settings-sections"
import { SettingsWindowRow } from "./settings-window"
import { SettingsSwitch } from "./settings-switch"

function MobileGlues({ values, save }: { values: MobileValues, save: (next: MobileValues) => void }) {
  const { t } = useTranslation()
  const change = (key: string, value: string | number | boolean) => save({ ...values, [key]: value })
  return <div className="grid gap-2.5">
    {spec.map(({ id, title, desc, options, kind, native }) => {
      const value = values[id]
      const order = String(value).split(",")
      const enabled = !native || Boolean(values[id + "Enabled"])
      return <div key={id} className="rounded-xl border border-border bg-background/50 p-3">
        <SettingsWindowRow title={t(title)} description={t(desc)}>
          {kind === "switch" && <SettingsSwitch label={t(title)} checked={Boolean(value)} onCheckedChange={v => change(id, v)} />}
          {kind === "choice" && <Select value={String(value)} onValueChange={v => change(id, Number(v))}>
            <SelectTrigger className="max-w-[45%] rounded-lg border-border bg-input text-foreground"><SelectValue /></SelectTrigger>
            <SelectContent>{options.map(([key, label]) => <SelectItem key={key} value={key}>{t(label)}</SelectItem>)}</SelectContent>
          </Select>}
          {kind === "number" && <input type="number" aria-label={t(title)} min={0} value={value === -1 ? "" : String(value)}
            className="w-24 rounded-lg border border-border bg-input px-3 py-1.5 text-right text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            onChange={e => change(id, e.target.value ? Number(e.target.value) : -1)} />}
          {native && <SettingsSwitch label={t(title)} checked={enabled} onCheckedChange={v => change(id + "Enabled", v)} />}
          {!native && kind === "orderedChoice" && <span className="rounded-md bg-muted/70 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">MultiDraw</span>}
        </SettingsWindowRow>
        {kind === "orderedChoice" && enabled && <ol className="mt-2 grid gap-1.5">
          {order.map((item, i) => <li key={item} className="flex items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-1.5">
            <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-primary/15 text-[10px] font-semibold text-primary">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate text-xs text-foreground">{t(options.find(([key]) => key === item)?.[1] ?? item)}</span>
            {[-1, 1].map(delta => <button key={delta} type="button"
              aria-label={t(delta < 0 ? "build.jar.moveUp" : "build.jar.moveDown")}
              disabled={!order[i + delta]}
              className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/40 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:opacity-30"
              onClick={() => {
                const next = [...order]
                next.splice(i + delta, 0, ...next.splice(i, 1))
                change(id, next.join(","))
              }}>{delta < 0 ? <IconArrowUp className="size-3.5" /> : <IconArrowDown className="size-3.5" />}</button>)}
          </li>)}
        </ol>}
      </div>
    })}
  </div>
}

export function SettingsAndroidRenderer() {
  const { t } = useTranslation()
  const { profile: p, update, error } = useAndroidProfile(androidProfileKey("default"))
  const device = useGraphicsCapabilities()
  const [config, setConfig] = useState(false)
  const [warning, setWarning] = useState<"reset" | "system" | "plugin">()
  const [plugin, setPlugin] = useState("")
  if (!p) return error ? <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">{error}</p> : null
  const drivers = device?.drivers ?? []
  const system = p.zinkPreferSystemDriver
  const selected = drivers.find(d => d.id === p.vulkanDriver)
  const mobile = p.renderer === "opengles3_mobileglues"
  const zink = p.renderer === "opengles3_desktopgl_zink_kopper"
  const shaderDump = p.renderer === "opengles2"
  const toggle = (name: string, key: "vsyncInZink" | "shaders") => {
    const base = "settings_renderer_" + name
    return <ToggleRow label={t(base + "_title")} description={t(base + "_summary")} checked={p[key]} onCheckedChange={v => update({ [key]: v })} />
  }
  return <div className="grid min-w-0 grid-cols-1 gap-4 text-sm">
    {error && <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">{error}</p>}
    <AndroidRendererSection profile={p} device={device} update={update} />
    {mobile && <Panel title="MobileGlues" icon={<IconSparkles />} tone="violet" description={t("settings.androidRenderer.renderers.opengles3_mobileglues")}>
      <button type="button" onClick={() => setConfig(true)}
        className="flex w-full items-center gap-3 rounded-xl border border-primary/40 bg-primary/10 p-3 text-left text-foreground transition-colors hover:border-primary hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
        <span aria-hidden="true" className="flex shrink-0 items-center text-primary"><IconSettings className="size-4" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{t("settings_renderer_config_title")}</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">MobileGlues</span>
        </span>
        <IconChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </button>
    </Panel>}
    <Panel title={t("settings_renderer_global_vulkan_driver_title")} icon={<IconVolcano />} tone="cyan" description={t("settings.androidRenderer.driverHelp")}>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-background/50 p-3">
        <div className="min-w-0">
          <div className="text-sm font-medium text-foreground">Kopper Zink</div>
          <p className="mt-0.5 text-xs text-muted-foreground">Vulkan</p>
        </div>
        <Select disabled={!device?.vulkan} value={system ? "system" : p.vulkanDriver} onValueChange={value => {
          if (value === "system") {
            if (device?.soc && rendererMatchesGpu(device, "gallium_freedreno")) setWarning("system")
            else update({ zinkPreferSystemDriver: true })
          } else if (value === "default turnip") update({ vulkanDriver: value, zinkPreferSystemDriver: false })
          else { setPlugin(value); setWarning("plugin") }
        }}>
          <SelectTrigger className="w-full rounded-lg border-border bg-input text-foreground sm:w-56"><SelectValue placeholder={t("settings.androidRenderer.unsupported")} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="system">Android · Vulkan</SelectItem>
            {drivers.map(d => <SelectItem key={d.id} value={d.id}
              disabled={!!device && d.gpu !== "any" && !rendererMatchesGpu(device, d.gpu === "mali" ? "gallium_panfrost" : "gallium_freedreno")}>
              {d.name} · {d.gpu}
            </SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      {device && (!device.vulkan || (!p.zinkPreferSystemDriver && !selected && p.vulkanDriver !== "default turnip")) &&
        <p role="alert" className="flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-500">
          <IconAlertTriangle aria-hidden="true" className="size-4 shrink-0" />{t("settings.androidRenderer.unsupported")}
        </p>}
      {zink && toggle("vsync_in_zink", "vsyncInZink")}
    </Panel>
    {shaderDump && <details className="settings-color-panel launcher-settings-panel group text-sm">
      <summary className="flex cursor-pointer list-none items-center gap-2 font-semibold text-foreground [&::-webkit-details-marker]:hidden">
        <IconBrush className="size-4 shrink-0 text-primary" aria-hidden="true" />
        <span className="min-w-0 flex-1">{t("settings.androidRenderer.advanced")}</span>
        <IconChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="mt-3 grid gap-3">{toggle("shader_dump", "shaders")}</div>
    </details>}
    <Dialog open={config} onOpenChange={setConfig}>
      <DialogContent className="max-h-[85dvh] overflow-auto sm:max-w-2xl">
        <DialogTitle className="flex items-center gap-2.5">
          <ModalTitleIcon><IconSparkles className="size-4" strokeWidth={1.75} /></ModalTitleIcon>
          MobileGlues · {t("settings_renderer_config_title")}
        </DialogTitle>
        <DialogDescription>{t("settings.androidRenderer.renderers.opengles3_mobileglues")}</DialogDescription>
        <MobileGlues values={p.mobileGlues} save={mobileGlues => update({ mobileGlues })} />
        <DialogFooter className="sm:justify-start">
          <button type="button" onClick={() => setWarning("reset")}
            className="inline-flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive transition-colors hover:bg-destructive/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive/50">
            <IconRestore aria-hidden="true" className="size-4" />{t("settings.androidRenderer.reset")}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog open={!!warning} onOpenChange={open => { if (!open) setWarning(undefined) }}>
      <DialogContent>
        <DialogTitle className="flex items-center gap-2.5">
          <ModalTitleIcon><IconAlertTriangle className="size-4" strokeWidth={1.75} /></ModalTitleIcon>
          {t("settings.tab.renderer")}
        </DialogTitle>
        <DialogDescription className="leading-relaxed">
          {warning === "reset" ? t("settings_renderer_config_reset_message").replace("%s", "MobileGlues")
            : warning === "plugin" ? t("settings.androidRenderer.pluginWarning") + " " + plugin
            : t("settings_renderer_zink_driver_adreno")}
        </DialogDescription>
        <DialogFooter>
          <button type="button" onClick={() => setWarning(undefined)}
            className="rounded-lg border border-border bg-muted/40 px-4 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
            {t("common.cancel")}
          </button>
          <button type="button" onClick={() => {
            if (warning === "reset") update({ mobileGlues: mobileGluesConfig(null) })
            if (warning === "system") update({ zinkPreferSystemDriver: true })
            if (warning === "plugin") update({ vulkanDriver: plugin, zinkPreferSystemDriver: false })
            setWarning(undefined)
          }} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
            {t("common.apply")}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
}

export function SettingsAndroidGame() {
  const device = useGraphicsCapabilities()
  const { t } = useTranslation()
  const { profile, update, error } = useAndroidProfile(androidProfileKey("default"))
  if (!profile) return error ? <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">{error}</p> : null
  return <>
    {error && <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">{error}</p>}
    <AndroidMemorySection profile={profile} update={update} />
    <AndroidDisplaySection profile={profile} update={update} device={device} />
    <AndroidPerformanceSection profile={profile} update={update} />
  </>
}
