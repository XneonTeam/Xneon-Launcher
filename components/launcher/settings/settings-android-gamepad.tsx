import { androidProfileKey } from "@/lib/android-game-settings"
import { AndroidGamepadSection, useAndroidProfile, useGraphicsCapabilities } from "./android-settings-sections"

export function SettingsAndroidGamepad() {
  const { profile, update, error } = useAndroidProfile(androidProfileKey("default"))
  const device = useGraphicsCapabilities()
  if (!profile) return error ? <p role="alert" className="text-destructive">{error}</p> : null
  return <div className="grid min-w-0 grid-cols-1 gap-4">
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <AndroidGamepadSection profile={profile} update={update} device={device} />
  </div>
}
