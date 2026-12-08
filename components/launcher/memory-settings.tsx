import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"
import { RamAllocation } from "@/components/launcher/ram-allocation"

export type MemoryMode = "slider" | "manual"
export type MemoryField = "memoryMin" | "memoryMax" | "permGen"

interface MemorySettingsProps {
  mode: MemoryMode
  min: string
  max: string
  permGen: string
  onModeChange: (mode: MemoryMode) => void
  onChange: (field: MemoryField, value: string) => void
  /** Приводит значение к формату (512M/2G) при потере фокуса. */
  normalize: (field: MemoryField, value: string) => string
}

/**
 * Память в двух режимах: ползунок (как в общих настройках лаунчера) или ручные
 * Xms/Xmx/PermGen. Общий блок для настроек лаунчера и настроек сборки, чтобы
 * поведение и подписи не разъезжались. Выбор режима стоит справа на строке
 * описания памяти.
 */
export function MemorySettings({ mode, min, max, permGen, onModeChange, onChange, normalize }: MemorySettingsProps) {
  const { t } = useTranslation()
  const values: Record<MemoryField, string> = { memoryMin: min, memoryMax: max, permGen }
  const fields: Array<[MemoryField, string, string]> = [
    ["memoryMin", t("build.memory.xms"), "512M"],
    ["memoryMax", t("build.memory.xmx"), "4G"],
    ["permGen", t("build.memory.permgen"), "256M"],
  ]

  const toggle = (
    <div className="flex shrink-0 items-center gap-1 rounded-xl border border-border bg-muted/30 p-1">
      {(["slider", "manual"] as const).map(option => (
        <button
          key={option}
          type="button"
          onClick={() => onModeChange(option)}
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
  )

  if (mode === "slider") {
    return (
      <RamAllocation
        memoryMax={max || "4G"}
        onChange={value => onChange("memoryMax", value)}
        variant="settings-panel"
        withHeader={false}
        descriptionAccessory={toggle}
      />
    )
  }

  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {fields.map(([field, label, placeholder]) => (
        <label key={field} className="block">
          <span className="mb-1.5 block text-xs text-muted-foreground">{label}</span>
          <input
            value={values[field]}
            onChange={e => onChange(field, e.target.value)}
            onBlur={e => onChange(field, normalize(field, e.target.value))}
            placeholder={placeholder}
            spellCheck={false}
            inputMode="text"
            className="h-10 w-full rounded-xl border border-border bg-muted/40 px-3 text-sm text-foreground placeholder:text-muted-foreground/50 focus:border-primary focus:outline-none"
          />
        </label>
      ))}
      <div className="flex items-center justify-between gap-3 sm:col-span-3">
        <p className="text-xs text-muted-foreground">{t("build.memory.manualDesc")}</p>
        {toggle}
      </div>
      <p className="text-xs text-muted-foreground sm:col-span-3">{t("build.memory.permgenHint")}</p>
    </div>
  )
}