import { useState } from "react"
import { useTranslation } from "react-i18next"
import { IconCheck, IconCopy, IconDeviceGamepad2, IconDownload, IconLayoutGrid, IconPalette, IconPencil, IconPlus, IconSparkles, IconTrash, IconUpload } from "@tabler/icons-react"
import { cn } from "@/lib/utils"
import { ActionConfirmDialog } from "@/components/launcher/instance/action-confirm-dialog"
import { androidProfileKey, defaultControlLayout, type AndroidControlLayout } from "@/lib/android-game-settings"
import { Panel, useAndroidProfile } from "./android-settings-sections"
import { LayoutEditor } from "./layout-editor"
import { LayoutPreview } from "./layout-preview"
import { useLayoutRegistry } from "./layout-store"
import { SettingsSwitch } from "./settings-switch"
import { SETTINGS_CONTENT_ENTER_DELAYED } from "./settings-motion"

const action = "flex items-center justify-center gap-1.5 rounded-lg border border-border bg-muted/40 px-3 py-1.5 text-[13px] font-medium text-muted-foreground transition-all duration-200 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:opacity-50 [&_svg]:size-4"
const toolbarImport = "inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs text-card-foreground transition-colors hover:bg-muted/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:opacity-50"
const createButton = "flex items-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:opacity-50"

export function SettingsAndroidLayouts() {
  const { t } = useTranslation()
  const label = (key: string) => t("settings.androidLayouts." + key)
  const { profile, update, error: profileError } = useAndroidProfile(androidProfileKey("default"))
  const themed = profile?.useLauncherTheme ?? true
  const { layouts, defaultId, error, busy, run, commit, select, clearError } = useLayoutRegistry()
  const [draft, setDraft] = useState<AndroidControlLayout | null>(null)
  const [pending, setPending] = useState<AndroidControlLayout | null>(null)
  const layoutName = (layout: AndroidControlLayout) => layout.builtin && layout.id === 'xneon-left-handed' ? label('leftHanded')
    : layout.builtin && layout.id === 'xneon-compact' ? label('compact') : layout.name

  function copy(source: AndroidControlLayout, name = layoutName(source)) {
    let candidate = name.slice(0, 48)
    let i = 1
    while (layouts.some(item => item.name === candidate)) {
      const suffix = " " + label("copySuffix") + (i > 1 ? " " + i : "")
      candidate = name.slice(0, 48 - suffix.length) + suffix
      i++
    }
    const id = "custom-" + crypto.getRandomValues(new Uint32Array(4)).join("-")
    return { ...source, name: candidate, id, builtin: false }
  }

  function edit(layout: AndroidControlLayout) {
    clearError()
    setDraft(layout)
  }

  function create() {
    const base = defaultControlLayout()
    edit(copy({ ...base, buttons: [], template: false, joystick: { ...base.joystick, visible: false } }, label("newName")))
  }

  function duplicate(layout: AndroidControlLayout) {
    void run(async () => {
      const next = copy(layout)
      await commit(next)
      await select(next.id)
    })
  }

  function importLayout() {
    void run(async () => {
      const imported = await window.electrobunAPI!.importLayout()
      if (!imported) return
      const next = copy(JSON.parse(imported))
      await commit(next)
      await select(next.id)
    }, "importError")
  }

  function card(layout: AndroidControlLayout) {
    const selected = layout.id === defaultId
    const isCustom = !layout.builtin
    return <article key={layout.id} data-selected={selected}
      className={cn(
        "flex min-w-0 flex-col rounded-2xl border p-3.5 transition-colors",
        selected ? "border-primary/60 bg-primary/5" : "border-border bg-background/50 hover:border-primary/40",
      )}>
      <button type="button" aria-pressed={selected} disabled={busy} onClick={() => run(() => select(layout.id))}
        className="w-full rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
        <LayoutPreview layout={layout}/>
        <span className="flex items-center justify-between gap-2">
          <span className="min-w-0 truncate text-sm font-medium text-foreground">{layoutName(layout)}</span>
          {selected && <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <IconCheck className="size-3.5" strokeWidth={2.5}/>
          </span>}
        </span>
        <span className="mt-1.5 block text-xs text-muted-foreground">
          {selected ? label("defaultLayout") : label("activate")}
        </span>
      </button>
      {isCustom && (
        <div className="mt-3 border-t border-border/60 pt-2.5">
          <div className="flex w-fit flex-wrap gap-1.5">
            <button type="button" disabled={busy} className={action} onClick={() => edit(layout)}>
              <IconPencil aria-hidden="true" strokeWidth={1.75}/>{t("settings.themes.edit")}
            </button>
            <button type="button" disabled={busy} className={action} onClick={() => duplicate(layout)}>
              <IconCopy aria-hidden="true" strokeWidth={1.75}/>{t("settings.themes.duplicate")}
            </button>
            <button type="button" disabled={busy} className={action} onClick={() => setPending(layout)}>
              <IconTrash aria-hidden="true" strokeWidth={1.75}/>{t("settings.themes.delete")}
            </button>
            <button type="button" disabled={busy} className={action} onClick={() => run(() => window.electrobunAPI!.exportLayout(JSON.stringify(layout)), "exportError")}>
              <IconDownload aria-hidden="true" strokeWidth={1.75}/>{label("export")}
            </button>
          </div>
        </div>
      )}
    </article>
  }

  const grid = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,290px),1fr))] gap-3"
  const builtins = layouts.filter(item => item.builtin)
  const custom = layouts.filter(item => !item.builtin)
  return <div className="grid min-w-0 grid-cols-1 gap-4 text-sm" aria-busy={busy}>
    {(error || profileError) && !draft && <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">{error ? label(error) : profileError}</p>}

    <Panel title={label("presets")} icon={<IconLayoutGrid />} tone="blue" description={label("desc")}>
      <div className={grid}>{builtins.map(card)}</div>
    </Panel>

    <Panel title={label("mine")} icon={<IconSparkles />} tone="amber" className={SETTINGS_CONTENT_ENTER_DELAYED}
      action={<div className="flex flex-wrap items-center gap-2" aria-busy={busy}>
        <button type="button" disabled={busy} className={toolbarImport} onClick={importLayout}>
          <IconUpload className="size-4" strokeWidth={1.75} aria-hidden="true"/>{label("import")}
        </button>
        <button type="button" disabled={busy} onClick={create} className={createButton}>
          <IconPlus aria-hidden="true" className="size-4"/>{label("newName")}
        </button>
      </div>}>
      {custom.length === 0 && <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border bg-card/40 px-4 py-8 text-center">
        <IconDeviceGamepad2 aria-hidden="true" className="size-7 shrink-0 text-muted-foreground/60" strokeWidth={1.5}/>
        <p className="max-w-md text-xs leading-relaxed text-muted-foreground">{label("empty")}</p>
      </div>}
      <div className={grid}>{custom.map(card)}</div>
    </Panel>

    <section data-component="android-layouts-theme-preferences" className="flex items-center justify-between gap-4 rounded-2xl border border-border bg-card p-5">
      <div className="flex min-w-0 items-start gap-2.5">
        <IconPalette className="mt-0.5 h-5 w-5 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">{label("useTheme")}</p>
          <p className="mt-1 text-xs text-muted-foreground">{label("useThemeDesc")}</p>
        </div>
      </div>
      <SettingsSwitch checked={themed} disabled={!profile || busy} label={label("useTheme")}
        onCheckedChange={useLauncherTheme => update({ useLauncherTheme })} />
    </section>

    {draft && <LayoutEditor initial={draft} layouts={layouts} themed={themed} saving={busy} error={error ? label(error) : ""}
      closeEditor={() => { if (!busy) { clearError(); setDraft(null) } }}
      onSave={layout => run(async () => { await commit(layout); setDraft(null) })}/>}

    <ActionConfirmDialog open={!!pending} onClose={() => setPending(null)} variant="danger" icon="trash"
      title={label("remove") + " «" + pending?.name + "»?"} description={label("confirm")}
      confirmText={label("remove")} onConfirm={() => {
        if (pending) void run(() => commit(pending, true))
        setPending(null)
      }}/>
  </div>
}
