import { ImportProgressPanel } from "./import-progress-panel"
import { IconX as LauncherCancelIcon } from "@tabler/icons-react"
import { mergeImportProgress } from "./import-progress-model"
import { useEffect, useMemo, useRef, useState, useCallback } from "react"
import { useTranslation } from "react-i18next"
import { IconArrowLeft, IconCamera, IconCheck, IconColorSwatch, IconDownload, IconFolder, IconKey, IconLoader2, IconPlus, IconRefresh, IconSettings, IconTrash } from "@tabler/icons-react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogClose } from "@/components/ui/dialog"
import { ModalTitleIcon } from "@/components/ui/modal-title-icon"
import { DeleteButton } from "@/components/ui/delete-button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"
import { BUILD_MOD_LOADERS } from "./constants"
import { LoaderIcon } from "./loader-icon"
import { IconPickerModal } from "./icon-picker-modal"
import { EntityIcon } from "./entity-icon"
import { useHomeVersions } from "@/src/hooks/use-home-versions"
import { useLoaderVersionOptions } from "@/src/hooks/use-loader-version-options"
import type { ImportProgress } from "@xnlc/types"
import type { LocalZipImportFormat } from "./use-import"
import { useShare } from "./shared/use-share"
import { ShareInstallDialog } from "./shared/share-install-dialog"
import { ShareAccessNotice } from "./shared/share-access-notice"

interface InstanceCreateDialogProps {
  open: boolean
  setOpen: (v: boolean) => void
  onCreate: (params: { name: string; description: string; version: string; modLoader: string; loaderVersion?: string; icon: string }) => Promise<void>
  onImported: () => Promise<void>
  onImportFile: (format?: LocalZipImportFormat) => Promise<void>
}

type ImportSource = "gdlauncher" | "prism" | "multimc" | "polymc" | "xlauncher" | "modrinthapp" | "millida"

const IMPORT_SOURCES: ImportSource[] = ["gdlauncher", "prism", "multimc", "polymc", "xlauncher", "modrinthapp", "millida"]

const SOURCE_ICON_SRC: Record<ImportSource, string> = {
  gdlauncher: "./launcher-icons/gdlauncher.png",
  prism: "./launcher-icons/prism.png",
  multimc: "./launcher-icons/multimc.png",
  polymc: "./launcher-icons/polymc.png",
  xlauncher: "./launcher-icons/xlauncher.svg",
  modrinthapp: "./launcher-icons/modrinthapp.png",
  millida: "./launcher-icons/millida.svg",
}

export function InstanceCreateDialog({ open, setOpen, onCreate, onImported, onImportFile }: InstanceCreateDialogProps) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<"create" | "import" | "invitation">("create")
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [modLoader, setModLoader] = useState(BUILD_MOD_LOADERS[0].id)
  const [loaderVersion, setLoaderVersion] = useState("")
  const [icon, setIcon] = useState("")
  const [importableInstances, setImportableInstances] = useState<ImportableLauncherInstance[]>([])
  const [selectedImportSource, setSelectedImportSource] = useState<ImportSource | null>(null)
  const [selectedImportIds, setSelectedImportIds] = useState<string[]>([])
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  /** Ждём файл для импорта: диалог закроется с первым событием прогресса. */
  const fileImportPendingRef = useRef(false)
  const [importProgress, setImportProgress] = useState<ImportProgress | null>(null)
  const [customPaths, setCustomPaths] = useState<Record<ImportSource, string>>({
    gdlauncher: "", prism: "", multimc: "", polymc: "", xlauncher: "", modrinthapp: "", millida: "",
  })
  const [showIconPicker, setShowIconPicker] = useState(false)
  const { versions, versionsLoaded, selectedVersion: version, setSelectedVersion: setVersion } = useHomeVersions(modLoader)
  const { loaderVersions, loaderVersionsLoaded, defaultLoaderVersion } = useLoaderVersionOptions(modLoader, version)
  const formFileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setMode("create")
      setSelectedImportSource(null)
      setModLoader(BUILD_MOD_LOADERS[0].id)
      setLoaderVersion("")
      setImportProgress(null)
      setImportError(null)
      void window.electrobunAPI?.discoverImportableInstances?.().then((instances) => {
        const next = instances ?? []
      setImportableInstances(next)
      setSelectedImportIds([])
      })
    }
  }, [open])

  useEffect(() => {
    if (!open) { setImportProgress(null); return }
    const off = window.electrobunAPI?.onImportProgress?.((progress) => {
      setImportProgress(previous => mergeImportProgress(previous, progress))
      // Первое событие прогресса = файл уже выбран в системном окне: закрываем
      // диалог сразу, иначе «Локальный импорт» висит поверх всего импорта.
      if (fileImportPendingRef.current) {
        fileImportPendingRef.current = false
        setOpen(false)
        reset()
      }
    })
    return () => { off?.() }
  }, [open])

  const reset = () => {
    setName("")
    setDescription("")
    setIcon("")
    setLoaderVersion("")
  }

  useEffect(() => {
    if (modLoader === "vanilla" || modLoader === "instance") {
      if (loaderVersion !== "") setLoaderVersion("")
      return
    }

    if (!loaderVersionsLoaded) return
    if (loaderVersions.some(option => option.value === loaderVersion)) return
    setLoaderVersion(defaultLoaderVersion ?? "")
  }, [loaderVersion, loaderVersions, loaderVersionsLoaded, modLoader, defaultLoaderVersion])

  const handleCreate = async () => {
    await onCreate({ name, description, version, modLoader, loaderVersion: loaderVersion || undefined, icon })
    reset()
    setOpen(false)
  }

  const iconHasImage = !!icon
  const requiresLoaderVersion = modLoader !== "vanilla" && modLoader !== "instance"
  const createDisabled = !name.trim() || (requiresLoaderVersion && (!loaderVersionsLoaded || !loaderVersion))
  const sourceCounts = useMemo(() => {
    const counts = new Map<ImportSource, number>()
    for (const item of importableInstances) {
      counts.set(item.source, (counts.get(item.source) ?? 0) + 1)
    }
    return counts
  }, [importableInstances])

  const sourceNames: Record<ImportSource, string> = {
    gdlauncher: "GDLauncher",
    prism: "Prism Launcher",
    multimc: "MultiMC",
    polymc: "PolyMC",
    xlauncher: "X Launcher",
    modrinthapp: "Modrinth App",
    millida: "Millida Launcher",
  }

  const filteredImportableInstances = useMemo(() => {
    if (!selectedImportSource) return []
    return importableInstances.filter((item) => item.source === selectedImportSource)
  }, [importableInstances, selectedImportSource])

  const toggleImportSelection = (instanceId: string) => {
    setSelectedImportIds((current) =>
      current.includes(instanceId) ? current.filter((id) => id !== instanceId) : [...current, instanceId]
    )
  }

  const handleImport = async () => {
    if (!selectedImportIds.length) return
    setImporting(true)
    setImportError(null)
    const firstSelected = filteredImportableInstances.find(item => selectedImportIds.includes(item.id))
    setImportProgress({
      current: 0,
      total: selectedImportIds.length,
      message: t("import.preparing"),
      phase: "preparing",
      operation: "launcher",
      source: "local",
      title: firstSelected?.name,
      launcherInstanceId: firstSelected?.id,
      iconUrl: firstSelected?.icon ?? "",
    })
    try {
      const result = await window.electrobunAPI?.importLauncherInstances(selectedImportIds)
      if (!result || !result.success || result.imported === 0) {
        setImportError(result?.error || t("import.error"))
        return
      }
      if (result.error) setImportError(result.error)
      await onImported()
      if (result.error) {
        setSelectedImportIds([])
        setImportProgress(null)
        return
      }
      setOpen(false)
      reset()
    } catch (error) {
      setImportError(error instanceof Error ? error.message : t("import.error"))
    } finally {
      setImporting(false)
    }
  }

  const handleImportModpackFile = (format: LocalZipImportFormat = "modpack") => {
    // Не ждём весь импорт: диалог закроется сам, когда прилетит первый прогресс
    // (то есть сразу после выбора файла).
    fileImportPendingRef.current = true
    void onImportFile(format)
      .then(() => onImported())
      .catch(() => {})
      .finally(() => { fileImportPendingRef.current = false })
  }

  const handleImportZipFile = (format: LocalZipImportFormat) => {
    handleImportModpackFile(format)
  }

  const handlePickCustomPath = useCallback(async (source: ImportSource) => {
    const pickedPath = await window.electrobunAPI?.pickFolder(t("builds.pickFolderTitle", { source: sourceNames[source] }))
    if (!pickedPath) return
    setImportError(null)
    setCustomPaths((prev) => ({ ...prev, [source]: pickedPath }))
    const instances = await window.electrobunAPI?.discoverFromPath(source, pickedPath)
    if (instances) {
      setImportableInstances((prev) => {
        const withoutSource = prev.filter((item) => item.source !== source)
        return [...withoutSource, ...instances]
      })
      setSelectedImportIds([])
    }
  }, [])

  return (
    <>
      <button data-ui="instance-instance-create-dialog-button-1" data-component="instance-create-dialog" type="button" onClick={() => { setOpen(true); reset() }} className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium bg-primary text-primary-foreground hover:bg-primary/90">
        <IconPlus className="w-4 h-4" strokeWidth={1.75} />
        {t("builds.createBuild")}
      </button>
      {open && <Dialog open onOpenChange={v => { setOpen(v); if (!v) reset() }}>
      <DialogContent data-window="instance-instance-create-dialog-window-1" className="!w-[580px] !max-w-[90vw] sm:!max-w-[580px] max-h-[82vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ModalTitleIcon><IconColorSwatch className="h-4 w-4" strokeWidth={1.75} /></ModalTitleIcon>
            {t("builds.creatingBuild")}
          </DialogTitle>
        </DialogHeader>
        <div data-ui="instance-instance-create-dialog-div-1" data-component="instance-create-dialog" className="grid gap-4 py-3">
          <div data-ui="instance-instance-create-dialog-div-2" className="flex gap-0.5 p-1 rounded-xl bg-muted/30 border border-border/50">
            <button data-ui="instance-instance-create-dialog-button-2"
              type="button"
              onClick={() => setMode("create")}
              className={cn(
                "flex flex-1 items-center justify-center gap-1.5 rounded-lg px-4 py-1.5 text-[13px] font-medium transition-all duration-200",
                mode === "create" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground hover:bg-muted/80"
              )}
            >
              <IconPlus className="w-4 h-4" strokeWidth={1.75} />
              {t("builds.createBuild")}
            </button>
            <button data-ui="instance-instance-create-dialog-button-3"
              type="button"
              onClick={() => setMode("import")}
              className={cn(
                "flex flex-1 items-center justify-center gap-1.5 rounded-lg px-4 py-1.5 text-[13px] font-medium transition-all duration-200",
                mode === "import" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground hover:bg-muted/80"
              )}
            >
              <IconDownload className="w-4 h-4" strokeWidth={1.75} />
              {t("builds.import")}
            </button>
            <button
              type="button"
              data-action="install-shared-instance"
              onClick={() => setMode("invitation")}
              className={cn(
                "flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-[13px] font-medium transition-all duration-200",
                mode === "invitation" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground hover:bg-muted/80"
              )}
            >
              <IconKey className="w-4 h-4" strokeWidth={1.75} />
              {t("builds.installInvitation")}
            </button>
          </div>

          {mode === "invitation" ? (
            <div data-ui="instance-instance-create-dialog-div-invitation" className="rounded-2xl border border-border bg-card p-4">
              <InvitationInstall onClose={() => setOpen(false)} onInstalled={() => {
                setOpen(false)
                reset()
                void onImported()
              }} />
            </div>
          ) : mode === "create" ? (
            <div data-ui="instance-instance-create-dialog-div-3" className="grid gap-4 rounded-2xl border border-border bg-card p-4">
              <div data-ui="instance-instance-create-dialog-div-4" className="flex items-center justify-center gap-4">
                <div data-ui="instance-instance-create-dialog-div-5"
                  className="w-16 h-16 rounded-xl bg-muted/70 overflow-hidden border border-border cursor-pointer hover:border-primary/50 transition-colors flex-shrink-0 flex items-center justify-center"
                  onClick={() => setShowIconPicker(true)}
                >
                  {iconHasImage ? <EntityIcon src={icon} className="w-full h-full p-2 text-primary" imgClassName="w-full h-full object-cover" /> : <IconCamera className="w-6 h-6 text-muted-foreground" />}
                </div>
                {iconHasImage && (
                  <DeleteButton data-ui="instance-instance-create-dialog-button-4" size="xs" label={t("builds.remove")} onClick={() => setIcon("")} />
                )}
              </div>
              <input data-ui="instance-instance-create-dialog-input-1" type="text" value={name} onChange={e => setName(e.target.value)} placeholder={t("builds.name")} className="w-full px-4 py-2.5 rounded-xl bg-muted/50 border border-border text-foreground text-sm placeholder:text-muted-foreground focus:outline-none focus:border-primary" />
              <input data-ui="instance-instance-create-dialog-input-2" type="text" value={description} onChange={e => setDescription(e.target.value)} placeholder={t("builds.description")} className="w-full px-4 py-2.5 rounded-xl bg-muted/50 border border-border text-foreground text-sm placeholder:text-muted-foreground focus:outline-none focus:border-primary" />
              <div data-ui="instance-instance-create-dialog-div-6" className={cn("grid gap-3", requiresLoaderVersion ? "grid-cols-3" : "grid-cols-2")}>
                <Select value={version} onValueChange={setVersion}>
                  <SelectTrigger className="w-full h-[42px] rounded-xl bg-muted/50 border-border text-foreground">
                    <SelectValue placeholder="Minecraft" />
                  </SelectTrigger>
                  <SelectContent>
                    {!versionsLoaded ? <div data-ui="instance-instance-create-dialog-div-7" className="px-3 py-2 text-sm text-muted-foreground">{t("home.loadingVersions")}</div>
                      : versions.length === 0 ? <div data-ui="instance-instance-create-dialog-div-8" className="px-3 py-2 text-sm text-muted-foreground">{t("home.failedToLoadVersions")}</div>
                      : versions.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={modLoader} onValueChange={setModLoader}>
                  <SelectTrigger className="w-full h-[42px] rounded-xl bg-muted/50 border-border text-foreground">
                    <SelectValue placeholder={t("builds.modLoader")} />
                  </SelectTrigger>
                  <SelectContent>
                    {BUILD_MOD_LOADERS.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        <span data-ui="instance-instance-create-dialog-span-1" className="flex items-center gap-2">
                          <LoaderIcon loaderId={item.id} className="w-4 h-4 flex-shrink-0" />
                          {item.name}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {requiresLoaderVersion && (
                  <Select value={loaderVersion} onValueChange={setLoaderVersion} disabled={!loaderVersionsLoaded || loaderVersions.length === 0}>
                    <SelectTrigger className="w-full h-[42px] rounded-xl bg-muted/50 border-border text-foreground">
                      <SelectValue placeholder={loaderVersionsLoaded ? t("home.loaderVersion") : t("home.loadingVersions")} />
                    </SelectTrigger>
                    <SelectContent>
                      {!loaderVersionsLoaded ? <div data-ui="instance-instance-create-dialog-div-9" className="px-3 py-2 text-sm text-muted-foreground">{t("home.loaderVersionLoading")}</div>
                        : loaderVersions.length === 0 ? <div data-ui="instance-instance-create-dialog-div-10" className="px-3 py-2 text-sm text-muted-foreground">{t("home.noLoaderVersions")}</div>
                        : loaderVersions.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
              </div>
              {requiresLoaderVersion && (
                <p data-ui="instance-instance-create-dialog-p-1" className="text-xs text-muted-foreground">
                  {!loaderVersionsLoaded
                    ? t("home.loaderVersionLoading")
                    : loaderVersion
                      ? t("home.loaderVersionSelected", { version: loaderVersion })
                      : t("home.chooseLoaderVersion")}
                </p>
              )}
            </div>
          ) : (
            <div data-ui="instance-instance-create-dialog-div-11" className="grid gap-4 rounded-2xl border border-border bg-card p-4">
              {selectedImportSource ? (
                <>
                  <div data-ui="instance-instance-create-dialog-div-12" className="flex items-center justify-between gap-3">
                    <div data-ui="instance-instance-create-dialog-div-13" className="flex items-center gap-3">
                      <button data-ui="instance-instance-create-dialog-button-5"
                        type="button"
                        onClick={() => setSelectedImportSource(null)}
                        className="flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-muted/20 text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
                      >
                        <IconArrowLeft className="h-4 w-4" strokeWidth={1.75} />
                      </button>
                      <div data-ui="instance-instance-create-dialog-div-14">
                        <div data-ui="instance-instance-create-dialog-div-15" className="flex items-center gap-2 text-sm font-medium text-foreground"><img src={SOURCE_ICON_SRC[selectedImportSource]} alt="" className="size-5 shrink-0 object-contain" />{sourceNames[selectedImportSource]}</div>
                        <div data-ui="instance-instance-create-dialog-div-16" className="text-xs text-muted-foreground">{t("builds.chooseBuildsToImport")}</div>
                      </div>
                    </div>
                    <button data-ui="instance-instance-create-dialog-button-6"
                      type="button"
                      onClick={handleImport}
                      disabled={!selectedImportIds.some((id) => filteredImportableInstances.some((item) => item.id === id)) || importing}
                      className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {importing ? <IconLoader2 className="w-4 h-4 animate-spin" strokeWidth={1.75} /> : <IconDownload className="w-4 h-4" strokeWidth={1.75} />}
                      {t("builds.import")}
                    </button>
                  </div>

                  <div data-ui="instance-instance-create-dialog-div-17" className="flex items-center gap-2">
                    <div data-ui="instance-instance-create-dialog-div-18" className="relative flex-1">
                      <IconFolder className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                      <input data-ui="instance-instance-create-dialog-input-3"
                        type="text"
                        readOnly
                        value={customPaths[selectedImportSource] || t("builds.autoDetect")}
                        className="w-full pl-9 pr-3 py-2 rounded-xl bg-muted/30 border border-border text-xs text-muted-foreground cursor-default"
                        title={customPaths[selectedImportSource] || t("builds.pathAutoDetected")}
                      />
                    </div>
                    <button data-ui="instance-instance-create-dialog-button-7"
                      type="button"
                      onClick={() => void handlePickCustomPath(selectedImportSource)}
                      className="flex h-[38px] shrink-0 items-center gap-1.5 px-3 rounded-xl border border-border bg-muted/30 text-xs text-muted-foreground hover:bg-muted/50 hover:text-foreground transition-colors"
                    >
                      <IconFolder className="h-3.5 w-3.5" strokeWidth={1.75} />
                      {t("builds.browse")}
                    </button>
                  </div>

                  {importing && importProgress && (
                    <ImportProgressPanel
                      key={importProgress.launcherInstanceId}
                      progress={{
                        ...importProgress,
                        operation: "launcher",
                        iconUrl: importableInstances.find(item => item.id === importProgress.launcherInstanceId)?.icon ?? importProgress.iconUrl,
                      }}
                      compact
                    />
                  )}

                  {importError && (
                    <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                      {importError}
                    </div>
                  )}

                  <div data-ui="instance-instance-create-dialog-div-23" className="max-h-[360px] space-y-2 overflow-y-auto pr-1">
                    {filteredImportableInstances.length === 0 && (
                      <div data-ui="instance-instance-create-dialog-div-24" className="rounded-xl border border-dashed border-border px-4 py-6 text-sm text-center text-muted-foreground">
                        {t("builds.nothingFoundForLauncher")}
                      </div>
                    )}

                    {filteredImportableInstances.map((instance) => (
                      <button data-ui="instance-instance-create-dialog-button-8"
                        key={instance.id}
                        type="button"
                        onClick={() => toggleImportSelection(instance.id)}
                        className={cn(
                          "w-full rounded-xl border p-3 text-left transition-colors",
                          selectedImportIds.includes(instance.id)
                            ? "border-primary bg-primary/10"
                            : "border-border bg-muted/20 hover:border-primary/40"
                        )}
                      >
                        <div data-ui="instance-instance-create-dialog-div-25" className="flex items-center gap-3">
                          <div data-ui="instance-instance-create-dialog-div-26" className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-lg bg-background border border-border shrink-0">
                            {instance.icon ? (
                              <img data-ui="instance-instance-create-dialog-img-1" src={instance.icon} alt="" className="h-full w-full object-cover" />
                            ) : (
                              <img data-ui="instance-instance-create-dialog-img-2" src={SOURCE_ICON_SRC[instance.source]} alt="" className="h-5 w-5 object-contain" />
                            )}
                          </div>
                          <div data-ui="instance-instance-create-dialog-div-27" className="min-w-0 flex-1">
                            <div data-ui="instance-instance-create-dialog-div-28" className="flex items-center gap-2">
                              <span data-ui="instance-instance-create-dialog-span-4" className="truncate font-medium text-foreground">{instance.name}</span>
                            </div>
                            <div data-ui="instance-instance-create-dialog-div-29" className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                              <span data-ui="instance-instance-create-dialog-span-5">{instance.version}</span>
                              <span data-ui="instance-instance-create-dialog-span-6">•</span>
                              <LoaderIcon loaderId={instance.modLoader} className="w-3.5 h-3.5 flex-shrink-0" />
                              <span data-ui="instance-instance-create-dialog-span-7" className="capitalize">{instance.loaderVersion ? `${instance.modLoader} ${instance.loaderVersion}` : instance.modLoader}</span>
                            </div>
                          </div>
                          <div data-ui="instance-instance-create-dialog-div-30" className={cn(
                            "flex h-7 w-7 items-center justify-center rounded-full border shrink-0",
                            selectedImportIds.includes(instance.id)
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-background text-transparent"
                          )}>
                            <IconCheck className="w-4 h-4" strokeWidth={2} />
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <div data-ui="instance-instance-create-dialog-div-31" className="rounded-2xl border border-border bg-muted/10 p-4">
                    <div data-ui="instance-instance-create-dialog-div-32" className="flex items-center gap-2 text-sm font-medium text-foreground"><IconDownload className="size-4 text-primary" strokeWidth={1.75} aria-hidden="true" />{t("builds.localImport")}</div>
                    <div data-ui="instance-instance-create-dialog-div-33" className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{t("builds.localImportDesc")}</div>

                    <div data-ui="instance-instance-create-dialog-div-34" className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                      <button data-ui="instance-instance-create-dialog-button-9"
                        type="button"
                        onClick={() => handleImportZipFile("modpack")}
                        className="flex min-h-[112px] items-center justify-center rounded-2xl border border-border bg-muted/20 p-2.5 text-center transition-colors hover:border-primary/40 hover:bg-muted/30"
                      >
                        <div data-ui="instance-instance-create-dialog-div-35" className="flex flex-col items-center justify-center gap-2.5">
                          <div data-ui="instance-instance-create-dialog-div-36" className="flex h-14 w-14 items-center justify-center rounded-xl border border-primary/20 bg-background text-primary">
                            <svg data-ui="instance-instance-create-dialog-svg-1" data-icon="instance-instance-create-dialog-svg-1" className="h-8 w-8" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
                              <path data-ui="instance-instance-create-dialog-path-1" fill="currentColor" d="M12.252.004a11.78 11.768 0 0 0-8.92 3.73a11 11 0 0 0-2.17 3.11a11.37 11.359 0 0 0-1.16 5.169c0 1.42.17 2.5.6 3.77c.24.759.77 1.899 1.17 2.529a12.3 12.298 0 0 0 8.85 5.639c.44.05 2.54.07 2.76.02c.2-.04.22.1-.26-1.7l-.36-1.37l-1.01-.06a8.5 8.489 0 0 1-5.18-1.8a5.3 5.3 0 0 1-1.3-1.26c0-.05.34-.28.74-.5a37.572 37.545 0 0 1 2.88-1.629c.03 0 .5.45 1.06.98l1 .97l2.07-.43l2.06-.43l1.47-1.47c.8-.8 1.48-1.5 1.48-1.52c0-.09-.42-1.63-.46-1.7c-.04-.06-.2-.03-1.02.18c-.53.13-1.2.3-1.45.4l-.48.15l-.53.53l-.53.53l-.93.1l-.93.07l-.52-.5a2.7 2.7 0 0 1-.96-1.7l-.13-.6l.43-.57c.68-.9.68-.9 1.46-1.1c.4-.1.65-.2.83-.33c.13-.099.65-.579 1.14-1.069l.9-.9l-.7-.7l-.7-.7l-1.95.54c-1.07.3-1.96.53-1.97.53c-.03 0-2.23 2.48-2.63 2.97l-.29.35l.28 1.03c.16.56.3 1.16.31 1.34l.03.3l-.34.23c-.37.23-2.22 1.3-2.84 1.63-.36.2-.37.2-.44.1c-.08-.1-.23-.6-.32-1.03c-.18-.86-.17-2.75.02-3.73a8.84 8.84 0 0 1 7.9-6.93c.43-.03.77-.08.78-.1c.06-.17.5-2.999.47-3.039c-.01-.02-.1-.02-.2-.03Zm3.68.67c-.2 0-.3.1-.37.38c-.06.23-.46 2.42-.46 2.52c0 .04.1.11.22.16a8.51 8.499 0 0 1 2.99 2a8.38 8.379 0 0 1 2.16 3.449a6.9 6.9 0 0 1 .4 2.8c0 1.07 0 1.27-.1 1.73a9.4 9.4 0 0 1-1.76 3.769c-.32.4-.98 1.06-1.37 1.38c-.38.32-1.54 1.1-1.7 1.14c-.1.03-.1.06-.07.26c.03.18.64 2.56.7 2.78l.06.06a12.07 12.058 0 0 0 7.27-9.4c.13-.77.13-2.58 0-3.4a11.96 11.948 0 0 0-5.73-8.578c-.7-.42-2.05-1.06-2.25-1.06Z"/>
                            </svg>
                          </div>
                          <div data-ui="instance-instance-create-dialog-div-37" className="text-sm font-medium leading-tight text-foreground">{t("builds.importMrpack")}</div>
                        </div>
                      </button>

                      <button data-ui="instance-instance-create-dialog-button-10"
                        type="button"
                        onClick={() => handleImportZipFile("curseforge")}
                        className="flex min-h-[112px] items-center justify-center rounded-2xl border border-border bg-muted/20 p-2.5 text-center transition-colors hover:border-primary/40 hover:bg-muted/30"
                      >
                        <div data-ui="instance-instance-create-dialog-div-38" className="flex flex-col items-center justify-center gap-2.5">
                          <div data-ui="instance-instance-create-dialog-div-39" className="flex h-14 w-14 items-center justify-center rounded-xl border border-primary/20 bg-background text-primary">
                            <svg data-ui="instance-instance-create-dialog-svg-2" data-icon="instance-instance-create-dialog-svg-2" className="h-8 w-8" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
                              <path data-ui="instance-instance-create-dialog-path-2" fill="currentColor" d="M18.326 9.215s4.9-.773 5.674-3.027h-7.507V4.4H0l2.032 2.358v2.415s5.127-.266 7.11 1.237c2.714 2.516-3.053 5.917-3.053 5.917l-.99 3.273c1.547-1.473 4.494-3.377 9.899-3.286c-2.057.65-4.125 1.665-5.735 3.286h10.925l-1.029-3.273s-7.918-4.668-.833-7.112"/>
                            </svg>
                          </div>
                          <div data-ui="instance-instance-create-dialog-div-40" className="text-sm font-medium leading-tight text-foreground">{t("builds.importCurseforgeZip")}</div>
                        </div>
                      </button>

                      <button data-ui="instance-instance-create-dialog-button-11"
                        type="button"
                        onClick={() => handleImportZipFile("xneon")}
                        className="flex min-h-[112px] items-center justify-center rounded-2xl border border-border bg-muted/20 p-2.5 text-center transition-colors hover:border-primary/40 hover:bg-muted/30"
                      >
                        <div data-ui="instance-instance-create-dialog-div-41" className="flex flex-col items-center justify-center gap-2.5">
                          <div data-ui="instance-instance-create-dialog-div-42" className="flex h-14 w-14 items-center justify-center rounded-xl border border-primary/25 bg-background text-primary">
                            <IconDownload className="h-8 w-8" strokeWidth={1.5} />
                          </div>
                          <div data-ui="instance-instance-create-dialog-div-43" className="text-sm font-medium leading-tight text-foreground">{t("builds.importXneon")}</div>
                        </div>
                      </button>

                      {IMPORT_SOURCES.map((source) => {
                        const foundCount = sourceCounts.get(source) ?? 0
                        return (
                        <button data-ui="instance-instance-create-dialog-button-12"
                          key={source}
                          type="button"
                          onClick={() => setSelectedImportSource(source)}
                          className="relative flex min-h-[112px] w-full items-center justify-center rounded-2xl border border-border bg-muted/20 p-2.5 text-center transition-colors hover:border-primary/40 hover:bg-muted/30"
                        >
                          {foundCount > 0 && (
                            <span className="absolute right-2.5 top-2.5 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-primary">
                              {foundCount}
                            </span>
                          )}
                          <div data-ui="instance-instance-create-dialog-div-44" className="flex flex-col items-center justify-center gap-2.5">
                            <div data-ui="instance-instance-create-dialog-div-45" className="flex h-14 w-14 items-center justify-center rounded-xl border border-border bg-background">
                              <img data-ui="instance-instance-create-dialog-img-3" src={SOURCE_ICON_SRC[source]} alt="" className="h-8 w-8 object-contain" />
                            </div>
                            <div data-ui="instance-instance-create-dialog-div-46" className="text-sm font-medium leading-tight text-foreground">{sourceNames[source]}</div>
                          </div>
                        </button>
                        )
                      })}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
        {mode !== "invitation" && <div data-ui="instance-instance-create-dialog-div-48" data-component="instance-create-dialog" className="flex justify-end gap-2">
          <DialogClose className="inline-flex items-center justify-center gap-2 border border-border bg-muted/40 px-4 py-2.5 rounded-xl text-sm font-medium text-foreground hover:bg-muted transition-colors">
            <LauncherCancelIcon className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            {t("settings.cancel")}
          </DialogClose>
          {mode === "create" && (
            <button data-ui="instance-instance-create-dialog-button-13" type="button" onClick={handleCreate} disabled={createDisabled} className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-medium bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed">
              <IconPlus className="w-4 h-4" strokeWidth={1.75} />
              {t("builds.createBuild")}
            </button>
          )}
        </div>}
      </DialogContent>

      <IconPickerModal open={showIconPicker} onOpenChange={setShowIconPicker} value={icon} onChange={setIcon} />
      </Dialog>}
    </>
  )
}

function InvitationInstall({ onClose, onInstalled }: { onClose(): void; onInstalled(): void }) {
  const controller = useShare("")
  const available = controller.data.eligible && controller.data.signedIn && !controller.data.wrongAccount
  return available
    ? <ShareInstallDialog controller={controller} onInstalled={onInstalled} onCancel={onClose} />
    : <ShareAccessNotice controller={controller} onClose={onClose} />
}
