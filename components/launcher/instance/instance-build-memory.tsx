import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"
import { IconCpu } from "@tabler/icons-react"
import { RamAllocation } from "@/components/launcher/ram-allocation"
import { normalizeMemorySize } from "@/lib/memory"
import type { Build, BuildMemoryMode } from "./types"

interface InstanceBuildMemoryProps {
  build: Build
  updateBuild: (id: string, fields: Partial<Build>) => void
}

/**
 * Память сборки в двух режимах: ползунок (как в общих настройках лаунчера) или
 * ручные Xms/Xmx. MaxPermSize — отдельное поле: он существует только до Java 9,
 * поэтому не входит в общий «размер памяти».
 */
export function InstanceBuildMemory({ build, updateBuild }: InstanceBuildMemoryProps) {
  const { t } = useTranslation()
  const mode: BuildMemoryMode = build.memoryMode === "manual" ? "manual" : "slider"

  const setMode = (next: BuildMemoryMode) => {
    if (next === mode) return
    if (next === "manual") {
      updateBuild(build.id, {
        memoryMode: "manual",
        memoryMin: normalizeMemorySize(build.memoryMin) ?? "512M",
        memoryMax: normalizeMemorySize(build.memoryMax) ?? "4G",
      })
      return
    }
    updateBuild(build.id, { memoryMode: "slider" })
  }

  const commitMemory = (field: "memoryMin" | "memoryMax" | "permGen") => (raw: string) => {
    const normalized = normalizeMemorySize(raw)
    updateBuild(build.id, { [field]: normalized ?? raw.trim() } as Partial<Build>)
  }

  return (
    <div data-component="instance-build-memory" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">
          <IconCpu className="h-4 w-4 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />
          {t("build.java.memory")}
        </label>
        <div className="flex items-center gap-1 rounded-xl border border-border bg-muted/30 p-1">
          {(["slider", "manual"] as const).map(option => (
            <button
              key={option}
              type="button"
              onClick={() => setMode(option)}
              aria-pressed={mode === option}
              className={cn(
                "rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                mode === option ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t(option === "slider" ? "build.memory.slider" : "build.memory.manual")}
            </button>
          ))}
        </div>
      </div>

      {mode === "slider" ? (
        <RamAllocation
          memoryMax={build.memoryMax ?? "4G"}
          onChange={memoryMax => updateBuild(build.id, { memoryMax })}
          variant="settings-panel"
          withHeader={false}
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          {([
            ["memoryMin", t("build.memory.xms"), "512M"],
            ["memoryMax", t("build.memory.xmx"), "4G"],
            ["permGen", t("build.memory.permgen"), "256M"],
          ] as const).map(([field, label, placeholder]) => (
            <label key={field} className="block">
              <span className="mb-1.5 block text-xs text-muted-foreground">{label}</span>
              <input
                value={build[field] ?? ""}
                onChange={e => updateBuild(build.id, { [field]: e.target.value } as Partial<Build>)}
                onBlur={e => commitMemory(field)(e.target.value)}
                placeholder={placeholder}
                inputMode="text"
                spellCheck={false}
                className="h-10 w-full rounded-xl border border-border bg-muted/40 px-3 text-sm text-foreground placeholder:text-muted-foreground/50 focus:border-primary focus:outline-none"
              />
            </label>
          ))}
          <p className="text-xs text-muted-foreground sm:col-span-3">
            {t("build.memory.manualDesc")}
          </p>
          <p className="text-xs text-muted-foreground sm:col-span-3">
            {t("build.memory.permgenHint")}
          </p>
        </div>
      )}
    </div>
  )
}
