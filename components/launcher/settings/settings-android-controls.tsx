import { androidProfileKey } from "@/lib/android-game-settings"
import { AndroidControlsSection, useAndroidProfile } from "./android-settings-sections"

export function SettingsAndroidControls() {
  const { profile, update, error } = useAndroidProfile(androidProfileKey("default"))
  if (!profile) return error ? <p role="alert" className="text-destructive">{error}</p> : null
  return <div className="grid min-w-0 grid-cols-1 gap-4">
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <AndroidControlsSection profile={profile} update={update} />
  </div>
}
