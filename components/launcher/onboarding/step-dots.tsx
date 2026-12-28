import { cn } from "@/lib/utils"
import { IconCheck } from "@tabler/icons-react"
import { IconLanguage, IconLayoutGrid, IconPalette, IconDownload, IconUser, IconCpu, IconShieldCheck, IconPlayerPlay } from "@tabler/icons-react"
import type { OnboardingCopy } from "./translations"

const STEP_ICONS = [IconLanguage, IconPalette, IconDownload, IconUser, IconCpu, IconShieldCheck]
const ANDROID_STEP_ICONS = [IconLanguage, IconPalette, IconLayoutGrid, IconUser, IconCpu, IconShieldCheck]

function getStepState(index: number, currentIndex: number) {
  if (index < currentIndex) return "done"
  if (index === currentIndex) return "current"
  return "upcoming"
}

type StepDotsProps = {
  steps: OnboardingCopy["steps"]
  stepIndex: number
  android?: boolean
  onSelectStep: (index: number) => void
}

export function StepDots({ steps, stepIndex, android, onSelectStep }: StepDotsProps) {
  const icons = android ? ANDROID_STEP_ICONS : STEP_ICONS
  return (
    <div data-ui="onboarding-step-dots-div-1" data-component="step-dots" className="flex gap-2">
      {steps.map((step, index) => {
        const StepIcon = icons[index] ?? IconPlayerPlay
        const state = getStepState(index, stepIndex)

        return (
          <button data-ui="onboarding-step-dots-button-1"
            key={step.title}
            type="button"
            onClick={() => onSelectStep(index)}
            className={cn(
              "flex flex-1 items-center gap-3 rounded-xl border px-3 py-3 text-left transition-all duration-200",
              state === "current"
                ? "border-primary bg-primary/10 shadow-[0_0_16px_var(--glow-primary)]"
                : state === "done"
                  ? "border-border bg-muted/30 hover:border-primary/35"
                  : "border-border bg-card hover:border-primary/35 hover:bg-muted/20"
            )}
          >
            <div data-ui="onboarding-step-dots-div-2"
              className={cn(
                "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border",
                state === "current"
                  ? "border-primary/30 bg-primary/15 text-primary"
                  : state === "done"
                    ? "border-success/20 bg-success/10 text-success"
                    : "border-border bg-background text-muted-foreground"
              )}
            >
              {state === "done" ? <IconCheck className="h-4 w-4" strokeWidth={2.2} /> : <StepIcon className="h-4 w-4" strokeWidth={1.9} />}
            </div>
            <div data-ui="onboarding-step-dots-div-3" className="min-w-0">
              <div data-ui="onboarding-step-dots-div-4" className="truncate text-sm font-medium text-foreground">{step.title}</div>
            </div>
          </button>
        )
      })}
    </div>
  )
}
