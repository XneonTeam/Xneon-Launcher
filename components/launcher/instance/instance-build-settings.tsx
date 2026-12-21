import { isAndroidRenderer } from "@/lib/app-platform"
import { useTranslation } from "react-i18next"
import { ToggleRow } from "../settings/android-settings-sections"
import { AndroidSettings } from "./instance-android-settings"
import "../settings/instance-settings.css"
import { CONTENT_ENTER_DELAYED } from "../content-motion"
import { InstanceBuildJava } from "./instance-build-java"
import { InstanceBuildMemory } from "./instance-build-memory"
import { InstanceBuildWindow } from "./instance-build-window"
import { InstanceBuildServer } from "./instance-build-server"
import { InstanceBuildLaunch } from "./instance-build-launch"
import { InstanceBuildAccount } from "./instance-build-account"
import { InstanceBuildJar } from "./instance-build-jar"
import { InstanceBuildAgents } from "./instance-build-agents"
import { InstanceBuildLwjgl } from "./instance-build-lwjgl"
import type { Build } from "./types"

interface InstanceBuildSettingsProps {
  build: Build
  updateBuild: (id: string, fields: Partial<Build>) => void
}

export function InstanceBuildSettings({ build, updateBuild }: InstanceBuildSettingsProps) {
  const { t } = useTranslation()
  return (
    <div data-ui="instance-instance-build-settings-div-1" data-component="instance-build-settings" className={`flex-1 overflow-y-auto pr-4 ${CONTENT_ENTER_DELAYED}`}>
      <div data-ui="instance-instance-build-settings-div-2" className="instance-settings-content grid gap-4">
        {isAndroidRenderer() ? <>
          <AndroidSettings key={build.id} id={build.id} version={build.version} />
          <section className="launcher-settings-panel space-y-3 p-4">
            <ToggleRow label={t("share.launchSettings.javaOverride")} checked={!!build.javaOverride}
              onCheckedChange={javaOverride => updateBuild(build.id, { javaOverride })} />
            {build.javaOverride && <label className="grid gap-2 text-sm">{t("build.java.jvmArgs")}
              <textarea className="rounded-xl border border-border bg-background p-3 font-mono" value={build.javaArgs ?? ""}
                onChange={event => updateBuild(build.id, { javaArgs: event.target.value })} />
            </label>}
          </section>
          <InstanceBuildAccount build={build} updateBuild={updateBuild} />
          <InstanceBuildServer build={build} updateBuild={updateBuild} />
          <InstanceBuildLaunch build={build} updateBuild={updateBuild} />
          <InstanceBuildJar build={build} updateBuild={updateBuild} />
          <InstanceBuildAgents build={build} updateBuild={updateBuild} />
        </> : <>
        {/* Основные настройки — как в прежнем порядке: Java и память, окно,
            аккаунт, сервер, команды запуска. */}
        <InstanceBuildJava build={build} updateBuild={updateBuild} />
        <InstanceBuildMemory build={build} updateBuild={updateBuild} />
        <InstanceBuildWindow build={build} updateBuild={updateBuild} />
        <InstanceBuildAccount build={build} updateBuild={updateBuild} />
        <InstanceBuildServer build={build} updateBuild={updateBuild} />
        <InstanceBuildLaunch build={build} updateBuild={updateBuild} />
        {/* Нишевые JAR-патчи и технические опции — ниже: массовому пользователю
            они нужны редко. */}
        <InstanceBuildJar build={build} updateBuild={updateBuild} />
        <InstanceBuildAgents build={build} updateBuild={updateBuild} />
        <InstanceBuildLwjgl build={build} updateBuild={updateBuild} />
        </>}
      </div>
    </div>
  )
}
