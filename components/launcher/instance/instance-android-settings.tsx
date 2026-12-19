import { useTranslation } from "react-i18next"
import { androidProfileKey } from "@/lib/android-game-settings"
import {
  AndroidControlsSection,
  AndroidDisplaySection,
  AndroidGamepadSection,
  AndroidLayoutAssignment,
  AndroidMemorySection,
  AndroidPerformanceSection,
  AndroidRendererSection,
  useGraphicsCapabilities, useAndroidProfile,
} from "@/components/launcher/settings/android-settings-sections"

export function AndroidSettings({ id, version }: { id: string; version: string }) {
  const { t } = useTranslation()
  const key = androidProfileKey(id)
  const device = useGraphicsCapabilities()
  const { profile, update, error } = useAndroidProfile(key)
  if (!profile) return error ? <p role="alert" className="text-destructive">{error}</p> : null
  return <>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <AndroidMemorySection profile={profile} update={update} />
    <AndroidRendererSection profile={profile} update={update} device={device} version={version} />
    <AndroidDisplaySection profile={profile} update={update} device={device} />
    <AndroidPerformanceSection profile={profile} update={update} />
    <AndroidControlsSection profile={profile} update={update} />
    <AndroidGamepadSection profile={profile} update={update} device={device} />
    <AndroidLayoutAssignment buildId={id} />
    <p className="text-xs text-muted-foreground">{t("settings.androidDisplay.note")}</p>
  </>
}
