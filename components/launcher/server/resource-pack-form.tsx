import { useState } from "react"
import { Trans, useTranslation } from "react-i18next"
import { SettingsSwitch } from "../settings/settings-switch"

const field = "mt-1.5 w-full rounded-lg border border-border bg-muted/50 px-3 py-2 font-mono text-xs outline-none focus:border-primary aria-invalid:border-destructive"

export function ResourcePackForm({ properties, onChange }: {
  properties: Record<string, string>
  onChange: (patch: Record<string, string>) => void
}) {
  const { t } = useTranslation()
  const initialUrl = properties["resource-pack"] ?? ""
  const initialHash = properties["resource-pack-sha1"] ?? ""
  const initialRequired = properties["require-resource-pack"] === "true"
  const [draft, setDraft] = useState<{ url: string; hash: string; required: boolean } | null>(null)
  const { url, hash, required } = draft ?? { url: initialUrl, hash: initialHash, required: initialRequired }
  const error = validate(url, hash, required)
  function update(link: string, digest: string, mandatory: boolean) {
    if (validate(link, digest, mandatory)) {
      setDraft({ url: link, hash: digest, required: mandatory })
      return
    }
    setDraft(null)
    onChange({ "resource-pack": link, "resource-pack-sha1": digest.toLowerCase(), "require-resource-pack": String(mandatory) })
  }

  return (
    <div className="space-y-4 p-4 text-sm">
      <ol className="list-decimal space-y-2 pl-5 text-xs leading-relaxed text-muted-foreground marker:font-semibold marker:text-primary">
        <li>{t("pack.prepare")}</li>
        <li>
          <Trans i18nKey="pack.upload" components={{
            site: <a href="https://mc-packs.net/" className="font-medium text-primary underline-offset-2 hover:underline focus-visible:underline"
              onClick={event => {
                event.preventDefault()
                void window.electrobunAPI?.openExternal("https://mc-packs.net/")
              }} />,
          }} />
        </li>
        <li>{t("pack.copy")}</li>
        <li>{t("pack.finish")}</li>
      </ol>
      <label className="block font-medium">{t("pack.link")}
        <input type="url" className={field} value={url} placeholder="https://download.mc-packs.net/…" aria-invalid={error === "pack.invalidUrl"}
          onChange={event => {
            const next = event.target.value.trim().replace(/^resource-pack=/, "").replace(/^https?\\:/, s => s.replace("\\", ""))
            const match = next.match(/^https:\/\/download\.mc-packs\.net\/([0-9a-f]{40})(?:\.zip)?$/i)
            update(next, next === url ? hash : match?.[1] ?? (!url ? hash : ""), !!next && required)
          }} />
      </label>
      <label className="block font-medium">SHA-1
        <input className={field} value={hash} placeholder={t("pack.hash")} aria-invalid={error === "pack.invalidHash"}
          onChange={e => update(url, e.target.value.trim().replace(/^resource-pack-sha1=/, ""), required)} />
      </label>
      <div className="flex items-center justify-between gap-4">
        <div><code>require-resource-pack</code><p className="text-xs text-muted-foreground">{t("pack.decline")}</p></div>
        <SettingsSwitch label="require-resource-pack" checked={required} onCheckedChange={v => update(url, hash, v)} />
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{t(error)}</p>}
    </div>
  )
}

function validate(link: string, digest: string, required: boolean) {
  if (link && !validPackUrl(link)) return "pack.invalidUrl"
  if (digest && !/^[a-f0-9]{40}$/i.test(digest)) return "pack.invalidHash"
  if (!link && (required || digest)) return "pack.missingUrl"
  return null
}

function validPackUrl(link: string) {
  try {
    const url = new URL(link)
    return /^https?:\/\//i.test(link) && !/[\s\\]/.test(link) && !url.username && !url.password
      && !["mc-packs.net", "www.mc-packs.net"].includes(url.hostname)
  } catch {
    return false
  }
}
