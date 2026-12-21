import { useState } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"
import { ModalLayer } from "@/components/ui/modal-layer"
import { ModalTitleIcon } from "@/components/ui/modal-title-icon"
import { IconCheck, IconCoffee, IconFolderPlus, IconPencil, IconPlus, IconTrash, IconX } from "@tabler/icons-react"
import type { Build, BuildJavaAgent } from "./types"

interface InstanceBuildAgentsProps {
  build: Build
  updateBuild: (id: string, fields: Partial<Build>) => void
}

type AgentDraft = {
  id: string
  name: string
  path: string
  args: string
  enabled: boolean
}

const EMPTY_DRAFT: AgentDraft = { id: "", name: "", path: "", args: "", enabled: true }

function createAgentId(): string {
  return `agent-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function fileNameOf(value: string): string {
  return value.split(/[\\/]/).pop() || value
}

/**
 * Java-агенты сборки. Каждый агент — это `-javaagent:<jar>[=<args>]`; список
 * хранится в сборке и подмешивается в JVM-аргументы при запуске. Агент
 * принадлежит инстансу, а не глобальным настройкам Java.
 */
export function InstanceBuildAgents({ build, updateBuild }: InstanceBuildAgentsProps) {
  const { t } = useTranslation()
  const agents = build.javaAgents ?? []
  const [draft, setDraft] = useState<AgentDraft | null>(null)
  const [picking, setPicking] = useState(false)

  const patchDraft = (fields: Partial<AgentDraft>) => setDraft(current => current ? { ...current, ...fields } : current)

  const saveDraft = () => {
    if (!draft) return
    const path = draft.path.trim()
    if (!path) return
    const agent: BuildJavaAgent = {
      id: draft.id || createAgentId(),
      name: draft.name.trim() || undefined,
      path,
      args: draft.args.trim() || undefined,
      enabled: draft.enabled,
    }
    const next = draft.id
      ? agents.map(item => item.id === draft.id ? agent : item)
      : [...agents, agent]
    updateBuild(build.id, { javaAgents: next })
    setDraft(null)
  }

  const toggleAgent = (agent: BuildJavaAgent) => {
    updateBuild(build.id, {
      javaAgents: agents.map(item => item.id === agent.id ? { ...item, enabled: agent.enabled === false } : item),
    })
  }

  const removeAgent = (agent: BuildJavaAgent) => {
    updateBuild(build.id, { javaAgents: agents.filter(item => item.id !== agent.id) })
  }

  const pickJar = async () => {
    setPicking(true)
    try {
      const picked = await window.electrobunAPI?.pickAgentJar()
      if (picked) patchDraft({ path: picked })
    } finally {
      setPicking(false)
    }
  }

  const preview = draft
    ? `-javaagent:${draft.path.trim() || "agent.jar"}${draft.args.trim() ? `=${draft.args.trim()}` : ""}`
    : ""

  return (
    <div data-component="instance-build-agents" className="launcher-settings-panel">
      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="launcher-settings-heading flex items-center gap-2 font-semibold text-foreground">
            <IconCoffee className="h-5 w-5 text-primary" strokeWidth={1.75} />
            {t("build.agents.title")}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("build.agents.desc")}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setDraft({ ...EMPTY_DRAFT })}
          className="flex shrink-0 items-center gap-1.5 rounded-xl border border-primary/40 bg-primary/10 px-3 py-2 text-sm font-medium text-primary transition-colors hover:bg-primary/15"
        >
          <IconPlus className="h-4 w-4" strokeWidth={2} />
          {t("build.agents.add")}
        </button>
      </div>

      <div className="mt-4 space-y-2">
        {agents.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border bg-muted/20 px-4 py-3 text-sm text-muted-foreground">
            {t("build.agents.empty")}
          </p>
        ) : agents.map(agent => (
          <div key={agent.id} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-muted/30 p-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                <span className="truncate">{agent.name || fileNameOf(agent.path)}</span>
                {agent.enabled === false && (
                  <span className="shrink-0 rounded-md bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                    {t("build.agents.disabled")}
                  </span>
                )}
              </div>
              <div className="mt-0.5 truncate text-xs text-muted-foreground">{agent.path}</div>
              {agent.args && <div className="truncate text-xs text-muted-foreground">={agent.args}</div>}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => toggleAgent(agent)}
                role="switch"
                aria-checked={agent.enabled !== false}
                aria-label={t("build.agents.enabled")}
                title={agent.enabled !== false ? t("build.agents.disable") : t("build.agents.enable")}
                className="settings-switch"
              >
                <span className="settings-switch-thumb" />
              </button>
              <button
                type="button"
                onClick={() => setDraft({
                  id: agent.id,
                  name: agent.name ?? "",
                  path: agent.path,
                  args: agent.args ?? "",
                  enabled: agent.enabled !== false,
                })}
                title={t("build.agents.edit")}
                aria-label={t("build.agents.edit")}
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted/50 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <IconPencil className="h-4 w-4" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={() => removeAgent(agent)}
                title={t("build.agents.remove")}
                aria-label={t("build.agents.remove")}
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted/50 text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive"
              >
                <IconTrash className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
          </div>
        ))}
      </div>

      {draft && createPortal(
        <ModalLayer windowId="instance-build-agents-window-1" onClose={() => setDraft(null)} className="animate-in fade-in-0">
          <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-6 shadow-2xl animate-in zoom-in-95 slide-in-from-bottom-4">
            <div className="mb-5 flex items-center justify-between">
              <h3 className="launcher-settings-heading flex items-center gap-2 font-semibold text-foreground">
                <ModalTitleIcon><IconCoffee className="h-4 w-4" strokeWidth={1.75} /></ModalTitleIcon>
                {draft.id ? t("build.agents.edit") : t("build.agents.add")}
              </h3>
              <button
                data-modal-close
                type="button"
                onClick={() => setDraft(null)}
                aria-label={t("common.close")}
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted/50 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <IconX className="h-5 w-5" strokeWidth={1.5} />
              </button>
            </div>

            <div className="space-y-3">
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">{t("build.agents.name")}</span>
                <input
                  value={draft.name}
                  onChange={e => patchDraft({ name: e.target.value })}
                  placeholder={t("build.agents.namePlaceholder")}
                  className="h-11 w-full rounded-xl border border-border bg-muted/40 px-4 text-sm text-foreground placeholder:text-muted-foreground/50 focus:border-primary focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="mb-1.5 block text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">{t("build.agents.path")}</span>
                <div className="flex items-center gap-2">
                  <input
                    value={draft.path}
                    onChange={e => patchDraft({ path: e.target.value })}
                    placeholder={t("build.agents.pathPlaceholder")}
                    spellCheck={false}
                    className="h-11 min-w-0 flex-1 rounded-xl border border-border bg-muted/40 px-4 text-sm text-foreground placeholder:text-muted-foreground/50 focus:border-primary focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void pickJar()}
                    disabled={picking}
                    className="flex h-11 shrink-0 items-center gap-2 rounded-xl border border-dashed border-border bg-muted/20 px-3 text-sm text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground disabled:opacity-50"
                  >
                    <IconFolderPlus className="h-4 w-4" strokeWidth={1.75} />
                    {t("build.agents.pick")}
                  </button>
                </div>
              </label>

              <label className="block">
                <span className="mb-1.5 block text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">{t("build.agents.args")}</span>
                <input
                  value={draft.args}
                  onChange={e => patchDraft({ args: e.target.value })}
                  placeholder={t("build.agents.argsPlaceholder")}
                  spellCheck={false}
                  className="h-11 w-full rounded-xl border border-border bg-muted/40 px-4 text-sm text-foreground placeholder:text-muted-foreground/50 focus:border-primary focus:outline-none"
                />
              </label>

              <div className={cn(
                "rounded-xl border px-3 py-2 font-mono text-xs break-all",
                draft.path.trim() ? "border-border bg-muted/30 text-muted-foreground" : "border-border/60 bg-muted/20 text-muted-foreground/60",
              )}>
                {preview}
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="rounded-xl border border-border bg-muted/30 px-4 py-2.5 text-sm text-foreground transition-colors hover:bg-muted/50"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                onClick={saveDraft}
                disabled={!draft.path.trim()}
                className="rounded-xl bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span className="inline-flex items-center justify-center gap-2"><IconCheck className="h-4 w-4 shrink-0" aria-hidden="true" />{t("build.agents.save")}</span>
              </button>
            </div>
          </div>
        </ModalLayer>,
        document.body,
      )}
    </div>
  )
}
