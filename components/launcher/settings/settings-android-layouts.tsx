import { useState } from "react"
import { useTranslation } from "react-i18next"
import { IconCheck, IconCopy, IconDownload, IconFolder, IconLayoutGrid, IconPalette, IconPencil, IconPlus, IconSparkles, IconTrash, IconUpload } from "@tabler/icons-react"
import { cn } from "@/lib/utils"
import { ActionConfirmDialog } from "@/components/launcher/instance/action-confirm-dialog"
import { androidProfileKey, defaultControlLayout, type AndroidControlLayout } from "@/lib/android-game-settings"
import { Panel, ToggleRow, useAndroidProfile } from "./android-settings-sections"
import { LayoutEditor } from "./layout-editor"
import { LayoutPreview } from "./layout-preview"
import { useLayoutRegistry } from "./layout-store"
import { SETTINGS_CONTENT_ENTER_DELAYED } from "./settings-motion"

const action = "inline-flex items-center justify-center gap-1.5 rounded-xl border border-border bg-muted/40 px-3 py-2 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:opacity-50 [&_svg]:size-4"

export function SettingsAndroidLayouts() {
  const { t } = useTranslation()
  const label = (key: string) => t("settings.androidLayouts." + key)
  const { profile, update, error: profileError } = useAndroidProfile(androidProfileKey("default"))
  const themed = profile?.useLauncherTheme ?? true
  const { layouts, defaultId, error, busy, run, commit, select, clearError } = useLayoutRegistry()
  const [draft, setDraft] = useState<AndroidControlLayout | null>(null)
  const [pending, setPending] = useState<AndroidControlLayout | null>(null)

  function copy(source: AndroidControlLayout, name = source.name) {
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

  function card(layout: AndroidControlLayout) {
    const selected = layout.id === defaultId
    return <article key={layout.id} data-selected={selected}
      className={cn(
        "flex min-w-0 flex-col rounded-2xl border p-3.5 transition-colors",
        selected ? "border-primary/60 bg-primary/5" : "border-border bg-background/50 hover:border-primary/40",
      )}>
      <button type="button" aria-pressed={selected} disabled={busy} onClick={() => run(() => select(layout.id))}
        className="w-full rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
        <LayoutPreview layout={layout}/>
        <span className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="truncate text-sm font-medium text-foreground">{layout.name}</span>
            {layout.builtin && <span className="inline-flex items-center gap-1 rounded-md bg-muted/70 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              <IconFolder aria-hidden="true" className="size-3"/>{label("builtin")}
            </span>}
          </span>
          {selected && <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <IconCheck className="size-3.5" strokeWidth={2.5}/>
          </span>}
        </span>
        <span className="mt-1.5 block text-xs text-muted-foreground">
          {selected ? label("defaultLayout") : label("activate")}
        </span>
      </button>
      <div className="mt-3 flex flex-wrap gap-1.5 border-t border-border/60 pt-2.5">
        <button type="button" disabled={busy} className={action} onClick={() => edit(layout.builtin ? copy(layout) : layout)}>
          <IconPencil aria-hidden="true"/>{layout.builtin ? label("editCopy") : t("settings.themes.edit")}
        </button>
        <button type="button" disabled={busy} className={action} onClick={() => run(() => commit(copy(layout)))}>
          <IconCopy aria-hidden="true"/>{label("duplicate")}
        </button>
        <button type="button" disabled={busy} className={action} onClick={() => run(() => window.electrobunAPI!.exportLayout(JSON.stringify(layout)), "exportError")}>
          <IconDownload aria-hidden="true"/>{label("export")}
        </button>
        {!layout.builtin && <button type="button" disabled={busy} className={cn(action, "hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive")} onClick={() => setPending(layout)}>
          <IconTrash aria-hidden="true"/>{label("remove")}
        </button>}
      </div>
    </article>
  }

  const grid = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,290px),1fr))] gap-3"
  const builtins = layouts.filter(item => item.builtin)
  const custom = layouts.filter(item => !item.builtin)
  return <div className="grid min-w-0 grid-cols-1 gap-4 text-sm" aria-busy={busy}>
    {(error || profileError) && !draft && <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">{error ? label(error) : profileError}</p>}

    <Panel title={label("title")} icon={<IconLayoutGrid />} tone="violet" description={label("desc")}>
      <ToggleRow label={label("useTheme")} description={label("useThemeDesc")} disabled={!profile} checked={themed}
        onCheckedChange={useLauncherTheme => update({ useLauncherTheme })} />
    </Panel>

    <Panel title={label("presets")} icon={<IconFolder />} tone="blue"
      action={<span className="rounded-md bg-primary/15 px-2 py-0.5 text-[11px] font-semibold text-primary">{builtins.length}</span>}>
      <div className={grid}>{builtins.map(card)}</div>
    </Panel>

    <Panel title={label("mine")} icon={<IconSparkles />} tone="amber" className={SETTINGS_CONTENT_ENTER_DELAYED}
      action={<div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || !layouts.length} className={action}
          onClick={() => run(async () => {
            const imported = await window.electrobunAPI!.importLayout()
            if (imported) edit(copy(JSON.parse(imported)))
          }, "importError")}>
          <IconUpload aria-hidden="true"/>{label("import")} .xnkeys
        </button>
        <button type="button" disabled={busy || !layouts.length} onClick={create}
          className="flex items-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:opacity-50">
          <IconPlus aria-hidden="true" className="size-4"/>{label("newName")}
        </button>
      </div>}>
      {custom.length === 0 && <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border bg-card/40 px-4 py-8 text-center">
        <IconPalette aria-hidden="true" className="size-7 shrink-0 text-muted-foreground/60" strokeWidth={1.5}/>
        <p className="max-w-md text-xs leading-relaxed text-muted-foreground">{label("empty")}</p>
      </div>}
      <div className={grid}>{custom.map(card)}</div>
    </Panel>

    {draft && <LayoutEditor initial={draft} themed={themed} saving={busy} error={error ? label(error) : ""}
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
