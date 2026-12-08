import { useTranslation } from "react-i18next"
import { IconCpu } from "@tabler/icons-react"
import { MemorySettings, type MemoryField, type MemoryMode } from "@/components/launcher/memory-settings"
import { SettingsSwitch } from "@/components/launcher/settings/settings-switch"
import { normalizeMemorySize } from "@/lib/memory"
import type { Build, BuildMemoryMode } from "./types"

interface InstanceBuildMemoryProps {
  build: Build
  updateBuild: (id: string, fields: Partial<Build>) => void
}

/**
 * Память сборки отдельной панелью: свой тумблер, независимый от «своей Java».
 * Два режима — ползунок (как в общих настройках) или ручные Xms/Xmx/PermGen.
 */
export function InstanceBuildMemory({ build, updateBuild }: InstanceBuildMemoryProps) {
  const { t } = useTranslation()
  const mode: BuildMemoryMode = build.memoryMode === "manual" ? "manual" : "slider"
  const override = build.memoryOverride === true

  const patch = (fields: Partial<Build>) => updateBuild(build.id, fields)

  const setMode = (next: MemoryMode) => {
    if (next === mode) return
    if (next === "manual") {
      patch({
        memoryMode: "manual",
        memoryMin: normalizeMemorySize(build.memoryMin) ?? "512M",
        memoryMax: normalizeMemorySize(build.memoryMax) ?? "4G",
      })
      return
    }
    patch({ memoryMode: "slider" })
  }

  const onChange = (field: MemoryField, value: string) => patch({ [field]: value } as Partial<Build>)
  const normalize = (field: MemoryField, raw: string) => normalizeMemorySize(raw) ?? raw.trim()

  return (
    <div data-component="instance-build-memory" className="launcher-settings-panel">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="launcher-settings-heading flex items-center gap-2 font-semibold text-foreground">
            <IconCpu className="h-5 w-5 text-primary" strokeWidth={1.75} />
            {t("build.memory.title")}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{t("build.memory.desc")}</p>
        </div>
        <SettingsSwitch
          checked={override}
          onCheckedChange={next => patch({ memoryOverride: next })}
          label={t("build.memory.overrideOn")}
        />
      </div>

      {override && (
        <div className="mt-4">
          <MemorySettings
            mode={mode}
            min={build.memoryMin ?? ""}
            max={build.memoryMax ?? ""}
            permGen={build.permGen ?? ""}
            onModeChange={setMode}
            onChange={onChange}
            normalize={normalize}
          />
        </div>
      )}
    </div>
  )
}
