import { IconCheck, IconLoader2 } from "@tabler/icons-react"
import { cn } from "@/lib/utils"
import { defaultControlLayoutId, type AndroidControlLayout } from "@/lib/android-game-settings"
import { useLayoutRegistry } from "../settings/layout-store"
import { LayoutPreview } from "../settings/layout-preview"
import type { OnboardingCopy } from "./translations"

export function StepLayout({ copy }: { copy: OnboardingCopy }) {
  const { layouts, defaultId, error, busy, run, select } = useLayoutRegistry()
  const layoutName = (layout: AndroidControlLayout) => layout.id === defaultControlLayoutId
    ? copy.layoutStandard
    : layout.id === "xneon-left-handed" ? copy.layoutLeftHanded : layout.name
  const layoutDescription = (layout: AndroidControlLayout) => layout.id === defaultControlLayoutId
    ? copy.layoutStandardDescription
    : layout.id === "xneon-left-handed" ? copy.layoutLeftHandedDescription : ""

  if (!layouts.length && !error) {
    return (
      <div data-ui="onboarding-step-layout-div-1" data-component="step-layout" className="flex items-center justify-center gap-2 rounded-2xl border border-dashed border-border bg-card p-8 text-sm text-muted-foreground">
        <IconLoader2 className="h-4 w-4 animate-spin" strokeWidth={2} aria-hidden="true" />
        {copy.layoutLoading}
      </div>
    )
  }

  return (
    <div data-ui="onboarding-step-layout-div-2" data-component="step-layout" className="space-y-5">
      <div data-ui="onboarding-step-layout-div-3" className="grid grid-cols-2 gap-3">
        {layouts.map((layout) => {
          const selected = layout.id === defaultId
          const description = layoutDescription(layout)
          return (
            <button data-ui="onboarding-step-layout-button-1"
              key={layout.id}
              type="button"
              aria-pressed={selected}
              disabled={busy}
              onClick={() => { if (!selected) void run(() => select(layout.id)) }}
              className={cn(
                "block rounded-2xl border p-3 text-left transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:cursor-not-allowed disabled:opacity-60",
                selected
                  ? "border-primary/60 bg-primary/5 shadow-[0_0_18px_var(--glow-primary)]"
                  : "border-border bg-card/60 hover:border-primary/40 hover:bg-muted/30"
              )}
            >
              <span data-ui="onboarding-step-layout-span-1" className="flex items-center gap-3">
                <span data-ui="onboarding-step-layout-span-2" className="w-44 shrink-0 sm:w-52">
                  <LayoutPreview layout={layout} className="w-full" />
                </span>
                <span data-ui="onboarding-step-layout-span-3" className="flex min-w-0 flex-1 items-center justify-between gap-2">
                  <span data-ui="onboarding-step-layout-span-4" className="min-w-0">
                    <span data-ui="onboarding-step-layout-span-5" className="block truncate text-sm font-medium text-foreground">{layoutName(layout)}</span>
                    {description && (
                      <span data-ui="onboarding-step-layout-span-6" className="mt-1 block text-xs leading-relaxed text-muted-foreground">{description}</span>
                    )}
                  </span>
                  {selected && (
                    <span data-ui="onboarding-step-layout-span-7" className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                      <IconCheck className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
                    </span>
                  )}
                </span>
              </span>
            </button>
          )
        })}
      </div>
      {error && (
        <p role="alert" className="rounded-xl border border-destructive/20 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {copy.errors.settingsFailed}
        </p>
      )}
    </div>
  )
}
