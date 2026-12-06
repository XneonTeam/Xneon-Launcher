import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { IconArrowDown, IconArrowUp, IconFileZip, IconPackage, IconPlus, IconTrash, IconUpload } from "@tabler/icons-react"
import type { Build, BuildCustomJar, BuildJarMod } from "./types"

interface InstanceBuildJarProps {
  build: Build
  updateBuild: (id: string, fields: Partial<Build>) => void
}

function createJarModId(): string {
  return `jarmod-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

/**
 * Свой client.jar и jar-моды сборки.
 *
 * Файлы копируются в `<каталог сборки>/jarmods/`, в БД лежат относительные пути.
 * Jar-моды применяются поверх базового client.jar в порядке списка: последний
 * перекрывает предыдущие и ванильный JAR.
 */
export function InstanceBuildJar({ build, updateBuild }: InstanceBuildJarProps) {
  const { t } = useTranslation()
  const jarMods = build.jarMods ?? []
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [icons, setIcons] = useState<Record<string, string>>({})

  const patch = (fields: Partial<Build>) => updateBuild(build.id, fields)

  // Иконки jar-модов читаем из самих архивов тем же способом, что и список
  // модов. Держим только в памяти панели — в БД ничего лишнего не пишем.
  useEffect(() => {
    const pending = jarMods.filter(mod => mod.file && !icons[mod.file])
    if (pending.length === 0) return
    let cancelled = false
    void (async () => {
      const api = window.electrobunAPI
      if (!api?.readLocalContentMetadata) return
      const base = (build.intentPath?.trim() || (await api.getBuildIntentPath?.(build.name)) || "").replace(/[\\/]+$/, "")
      if (!base) return
      const found: Record<string, string> = {}
      for (const mod of pending) {
        const meta = await api.readLocalContentMetadata(`${base}/${mod.file}`).catch(() => null)
        if (meta?.icon_url) found[mod.file] = meta.icon_url
      }
      if (!cancelled && Object.keys(found).length > 0) setIcons(prev => ({ ...prev, ...found }))
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [build.id, build.name, build.intentPath, jarMods, icons])

  const deleteFile = async (file: string | undefined) => {
    if (!file) return
    await window.electrobunAPI?.deleteBuildJarFile?.(build.id, file).catch(() => undefined)
  }

  const pickCustomJar = async () => {
    setBusy(true)
    setError(null)
    try {
      const result = await window.electrobunAPI?.pickBuildJar?.(build.id, "client")
      if (!result?.success) {
        if (result?.error) setError(result.error)
        return
      }
      const picked = result.files?.[0]
      if (!picked) return
      const previous = build.customJar?.file
      const customJar: BuildCustomJar = { file: picked.file, name: picked.name }
      patch({ customJar })
      if (previous && previous !== picked.file) await deleteFile(previous)
    } finally {
      setBusy(false)
    }
  }

  const clearCustomJar = async () => {
    setBusy(true)
    setError(null)
    try {
      await deleteFile(build.customJar?.file)
      patch({ customJar: undefined })
    } finally {
      setBusy(false)
    }
  }

  const addJarMods = async () => {
    setBusy(true)
    setError(null)
    try {
      const result = await window.electrobunAPI?.pickBuildJar?.(build.id, "mod")
      if (!result?.success) {
        if (result?.error) setError(result.error)
        return
      }
      const files = result.files ?? []
      if (files.length === 0) return
      const added: BuildJarMod[] = files.map(picked => ({
        id: createJarModId(),
        name: picked.name,
        file: picked.file,
        enabled: true,
      }))
      patch({ jarMods: [...jarMods, ...added] })
    } finally {
      setBusy(false)
    }
  }

  const toggleJarMod = (mod: BuildJarMod) => {
    patch({ jarMods: jarMods.map(item => item.id === mod.id ? { ...item, enabled: item.enabled === false } : item) })
  }

  const removeJarMod = async (mod: BuildJarMod) => {
    patch({ jarMods: jarMods.filter(item => item.id !== mod.id) })
    await deleteFile(mod.file)
  }

  const moveJarMod = (index: number, direction: -1 | 1) => {
    const target = index + direction
    if (target < 0 || target >= jarMods.length) return
    const next = [...jarMods]
    const [item] = next.splice(index, 1)
    next.splice(target, 0, item)
    patch({ jarMods: next })
  }

  return (
    <div data-component="instance-build-jar" className="launcher-settings-panel">
      <div>
        <div className="launcher-settings-heading flex items-center gap-2 font-semibold text-foreground">
          <IconPackage className="h-5 w-5 text-primary" strokeWidth={1.75} />
          {t("build.jar.title")}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">{t("build.jar.desc")}</p>
      </div>

      <div className="mt-4 space-y-4">
        <div className="rounded-xl border border-border bg-muted/30 p-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-medium text-foreground">{t("build.jar.customTitle")}</div>
              {build.customJar ? (
                <div className="mt-0.5 truncate text-xs text-muted-foreground">
                  {build.customJar.name}
                  <span className="ml-1 opacity-70">· {build.customJar.file}</span>
                </div>
              ) : (
                <div className="mt-0.5 text-xs text-muted-foreground">{t("build.jar.customEmpty")}</div>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => void pickCustomJar()}
                disabled={busy}
                className="flex h-8 items-center gap-1.5 rounded-lg bg-muted/50 px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
              >
                <IconUpload className="h-4 w-4" strokeWidth={1.75} />
                {build.customJar ? t("build.jar.replace") : t("build.jar.pick")}
              </button>
              {build.customJar && (
                <button
                  type="button"
                  onClick={() => void clearCustomJar()}
                  disabled={busy}
                  title={t("build.jar.remove")}
                  aria-label={t("build.jar.remove")}
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted/50 text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive disabled:opacity-50"
                >
                  <IconTrash className="h-4 w-4" strokeWidth={1.75} />
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-medium text-foreground">{t("build.jar.modsTitle")}</div>
            <p className="mt-0.5 text-xs text-muted-foreground">{t("build.jar.modsDesc")}</p>
          </div>
          <button
            type="button"
            onClick={() => void addJarMods()}
            disabled={busy}
            className="flex shrink-0 items-center gap-1.5 rounded-xl border border-primary/40 bg-primary/10 px-3 py-2 text-sm font-medium text-primary transition-colors hover:bg-primary/15 disabled:opacity-50"
          >
            <IconPlus className="h-4 w-4" strokeWidth={2} />
            {t("build.jar.add")}
          </button>
        </div>

        <div className="space-y-2">
          {jarMods.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border bg-muted/20 px-4 py-3 text-sm text-muted-foreground">
              {t("build.jar.empty")}
            </p>
          ) : jarMods.map((mod, index) => (
            <div key={mod.id} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-muted/30 p-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="pointer-events-none flex h-9 w-9 shrink-0 select-none items-center justify-center overflow-hidden rounded-lg bg-muted/50">
                  {icons[mod.file]
                    ? <img src={icons[mod.file]} alt="" draggable={false} className="h-full w-full object-cover" />
                    : <IconFileZip className="h-4 w-4 text-muted-foreground" strokeWidth={1.75} />}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                    <span className="shrink-0 text-xs text-muted-foreground">{index + 1}.</span>
                    <span className="truncate">{mod.name}</span>
                    {mod.enabled === false && (
                      <span className="shrink-0 rounded-md bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {t("build.jar.disabled")}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-muted-foreground">{mod.file}</div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => moveJarMod(index, -1)}
                  disabled={index === 0}
                  title={t("build.jar.moveUp")}
                  aria-label={t("build.jar.moveUp")}
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted/50 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-30"
                >
                  <IconArrowUp className="h-4 w-4" strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  onClick={() => moveJarMod(index, 1)}
                  disabled={index === jarMods.length - 1}
                  title={t("build.jar.moveDown")}
                  aria-label={t("build.jar.moveDown")}
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted/50 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-30"
                >
                  <IconArrowDown className="h-4 w-4" strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  onClick={() => toggleJarMod(mod)}
                  role="switch"
                  aria-checked={mod.enabled !== false}
                  aria-label={t("build.jar.enabled")}
                  title={mod.enabled !== false ? t("build.jar.disable") : t("build.jar.enable")}
                  className="settings-switch"
                >
                  <span className="settings-switch-thumb" />
                </button>
                <button
                  type="button"
                  onClick={() => void removeJarMod(mod)}
                  title={t("build.jar.remove")}
                  aria-label={t("build.jar.remove")}
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted/50 text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive"
                >
                  <IconTrash className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
            </div>
          ))}
        </div>

        {error && <p className="text-sm text-destructive">{error}</p>}
      </div>
    </div>
  )
}
