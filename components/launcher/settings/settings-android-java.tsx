import { useCallback, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { SettingsJava } from "./settings-java"
import { useAndroidProfile } from "./android-settings-sections"
import { androidProfileKey } from "@/lib/android-game-settings"
import type { JavaInstallation } from "./types"

const versions = [8, 17, 21, 25].map(version => ({ version: String(version), label: `Java ${version}` }))

export function SettingsAndroidJava({ javaArgs, setJavaArgs }: { javaArgs: string; setJavaArgs: (value: string) => void }) {
  const { t } = useTranslation()
  const { profile, update, error: profileError } = useAndroidProfile(androidProfileKey("default"))
  const [items, setItems] = useState<JavaInstallation[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [modal, setModal] = useState(false)
  const [editing, setEditing] = useState("")
  const refresh = useCallback(async () => {
    const list = await window.electrobunAPI!.androidJavaList()
    setItems(list.map(item => ({
      path: item.managed ? String(item.major) : item.name,
      version: String(item.major), fullVersion: item.version,
      label: `Java ${item.version}`, arch: "64",
    })))
  }, [])
  useEffect(() => { void refresh().catch(e => setError(String(e))) }, [refresh])
  async function importJava() {
    setBusy(true); setError("")
    try {
      const name = await window.electrobunAPI!.androidJavaImport()
      if (name) {
        await refresh()
        update({ java: name })
        setModal(false)
        setEditing("")
      }
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  if (!profile) return profileError ? <p role="alert" className="text-destructive">{profileError}</p> : null
  return <>
    <SettingsJava selectedJavaPath={profile.java} setSelectedJavaPath={java => update({java})}
      javaArgs={javaArgs} setJavaArgs={setJavaArgs} showJavaModal={modal} setShowJavaModal={setModal}
      editingJavaVersion={editing} setEditingJavaVersion={setEditing}
      detectedJavaInstallations={items.filter(item => !editing || item.version === editing)}
      loadingJavaInstallations={busy} onPickJavaFile={importJava} onRefreshJava={() => void refresh().catch(e => setError(String(e)))}
      versions={versions} onSelectJava={java => update({java})} importLabel={t("settings.androidJava.import")} />
    {(error || profileError) && <p role="alert" className="mt-3 break-words text-xs text-destructive">{error || profileError}</p>}
  </>
}
