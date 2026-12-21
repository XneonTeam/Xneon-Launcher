import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { IconBrandDiscord } from "@tabler/icons-react"
import { Panel } from "./android-settings-sections"

export function SettingsAndroidDiscord() {
  const {t} = useTranslation()
  const [token, setToken] = useState("")
  const [configured, setConfigured] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => {
    void window.electrobunAPI?.androidDiscordStatus().then(status => setConfigured(status.configured)).catch(() => {})
  }, [])
  async function save(value: string) {
    setBusy(true); setError("")
    try {
      await window.electrobunAPI!.androidDiscordConfigure(value)
      setConfigured(!!value.trim()); setToken("")
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  return <Panel title={t("settings.androidDiscord.title")} icon={<IconBrandDiscord />} tone="violet"
    description={t("settings.androidDiscord.warning")}>
    <input type="password" autoComplete="off" value={token} onChange={event => setToken(event.target.value)}
      placeholder={configured ? t("settings.androidDiscord.saved") : t("settings.androidDiscord.placeholder")}
      aria-label={t("settings.androidDiscord.placeholder")} className="w-full rounded-xl border border-border bg-input px-3 py-2 text-sm" />
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy || !token.trim()} onClick={() => void save(token)}
        className="rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50">{t("common.save")}</button>
      {configured && <button type="button" disabled={busy} onClick={() => void save("")}
        className="rounded-lg border border-border bg-input px-3 py-2 text-sm disabled:opacity-50">{t("settings.androidDiscord.disconnect")}</button>}
    </div>
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
  </Panel>
}
