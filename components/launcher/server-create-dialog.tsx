import { IconFileCode } from "@tabler/icons-react"
import { SERVICE_URLS } from "@xnlc/urls"
import { IconPencil, IconPuzzle, IconVersions, IconSettings, IconCoffee, IconCpu, IconUsers, IconTerminal2, IconArrowRight, IconCreditCard } from "@tabler/icons-react"
import { IconX as LauncherCancelIcon } from "@tabler/icons-react"
import { useState, useEffect, useRef } from "react"
import { useTranslation } from "react-i18next"
import { IconPlayerPlay, IconServer, IconArrowLeft, IconCheck, IconFolderPlus, IconLoader2, IconShield, IconRouter, IconUpload, IconClipboard, IconExternalLink, IconGauge, IconCamera, IconTrash } from "@tabler/icons-react"
import type { XnConnectUsage } from "@xnlc/types"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { MemorySlider } from "@/components/ui/memory-slider"
import { DeleteButton } from "@/components/ui/delete-button"
import { useMemoryOptions } from "@/src/hooks/use-memory-options"
import { cn } from "@/lib/utils"
import { useHomeVersions } from "@/src/hooks/use-home-versions"
import { useLoaderVersionOptions } from "@/src/hooks/use-loader-version-options"
import { LoaderIcon } from "./instance/loader-icon"
import { XnConnectLogo } from "./server/xn-connect-logo"
import { SettingsSwitch } from "./settings/settings-switch"
import { IconPickerModal } from "./instance/icon-picker-modal"
import { EntityIcon } from "./instance/entity-icon"
import type { JavaInstallation } from "./settings/types"
import { JAVA_ARGS_PRESETS, currentJavaFlagsPlatform, trimJavaArgsForPlatform } from "./server/java-flag-presets"

interface ServerCreateDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreate: (params: { name: string; description?: string; gameVersion: string; modloader: string; modloaderVersion?: string; port?: number; javaPath?: string; relayEnabled?: boolean; xmx?: number; xms?: number; onlineMode?: boolean; maxPlayers?: number; customJarPath?: string; icon?: string; extraJavaArgs?: string }) => Promise<unknown>
}

const MODLOADERS = [
  { id: "vanilla", label: "Vanilla" },
  { id: "forge", label: "Forge" },
  { id: "fabric", label: "Fabric" },
  { id: "quilt", label: "Quilt" },
  { id: "neoforge", label: "NeoForge" },
  { id: "paper", label: "Paper" },
  { id: "spigot", label: "Spigot" },
  { id: "bukkit", label: "Bukkit" },
  { id: "purpur", label: "Purpur" },
  { id: "folia", label: "Folia" },
  { id: "sponge", label: "Sponge" },
  { id: "bungeecord", label: "BungeeCord" },
  { id: "velocity", label: "Velocity" },
  { id: "waterfall", label: "Waterfall" },
]

const STEP_ICONS = { name: IconPencil, modloader: IconPuzzle, version: IconVersions, port: IconRouter, settings: IconSettings, arguments: IconTerminal2, java: IconCoffee, connect: IconRouter }

const STEPS_FULL = ["name", "modloader", "version", "port", "java", "settings", "arguments", "connect"] as const
const STEPS_CUSTOM = ["name", "modloader", "port", "java", "settings", "arguments", "connect"] as const
type Step = (typeof STEPS_FULL)[number] | (typeof STEPS_CUSTOM)[number]

const STEP_KEYS: Record<(typeof STEPS_FULL)[number], string> = {
  name: "servers.create.step.name",
  modloader: "servers.create.step.modloader",
  version: "servers.create.step.version",
  port: "servers.create.step.port",
  settings: "servers.create.step.settings",
  arguments: "servers.create.step.arguments",
  java: "Java",
  connect: "servers.create.step.connect",
}

export function ServerCreateDialog({ open, onOpenChange, onCreate }: ServerCreateDialogProps) {
  const { t } = useTranslation()
  const [step, setStep] = useState<Step>("name")
  const [usage, setUsage] = useState<XnConnectUsage | null>(null)
  const [usageLimitShown, setUsageLimitShown] = useState(false)
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [icon, setIcon] = useState("")
  const [showIconPicker, setShowIconPicker] = useState(false)
  const [modloader, setModloader] = useState("vanilla")
  const [modloaderVersion, setModloaderVersion] = useState("")
  const [port, setPort] = useState("25565")
  const [javaPath, setJavaPath] = useState("auto")
  const [globalJavaPath, setGlobalJavaPath] = useState("")
  const [detectedJava, setDetectedJava] = useState<JavaInstallation[]>([])
  const [loadingJava, setLoadingJava] = useState(false)
  const [creating, setCreating] = useState(false)
  const [relayEnabled, setRelayEnabled] = useState(false)
  const [authing, setAuthing] = useState(false)
  const [authUrl, setAuthUrl] = useState<string | null>(null)
  const [authDone, setAuthDone] = useState(false)
  const [xmx, setXmx] = useState(2048)
  const [xms, setXms] = useState(1024)
  const [extraJavaArgs, setExtraJavaArgs] = useState("")
  const [argsPreset, setArgsPreset] = useState("")
  const [onlineMode, setOnlineMode] = useState(true)
  const [maxPlayers, setMaxPlayers] = useState(20)
  const [customJarPath, setCustomJarPath] = useState("")
  const customJarInputRef = useRef<HTMLInputElement>(null)
  const [analyzingJar, setAnalyzingJar] = useState(false)
  const [detectedVersion, setDetectedVersion] = useState<string | null>(null)
  const [detectedLoader, setDetectedLoader] = useState<string | null>(null)
  const [jarError, setJarError] = useState<string | null>(null)

  const { maxMb, snapPoints } = useMemoryOptions()

  const [spongeType, setSpongeType] = useState<"spongevanilla" | "spongeforge" | "spongeneo">("spongevanilla")
  const effectiveLoader = modloader === "sponge" ? "sponge" : modloader
  const { versions, versionsLoaded, selectedVersion, setSelectedVersion } = useHomeVersions(effectiveLoader)
  const loaderForOptions = modloader === "sponge" ? spongeType : modloader
  const { loaderVersions, loaderVersionsLoaded, defaultLoaderVersion } = useLoaderVersionOptions(loaderForOptions, selectedVersion)
  const requiresLoaderVersion = !["vanilla", "spigot", "bukkit", "bungeecord"].includes(modloader)

  const [spongeSupported, setSpongeSupported] = useState<{
    spongevanilla: string[]
    spongeforge: string[]
    spongeneo: string[]
  }>({
    spongevanilla: [],
    spongeforge: [],
    spongeneo: [],
  })

  useEffect(() => {
    if (modloader !== "sponge") return
    let cancelled = false
    Promise.all([
      window.electrobunAPI?.getSpongeSupported("spongevanilla") ?? Promise.resolve([]),
      window.electrobunAPI?.getSpongeSupported("spongeforge") ?? Promise.resolve([]),
      window.electrobunAPI?.getSpongeSupported("spongeneo") ?? Promise.resolve([]),
    ]).then(([sv, sf, sn]) => {
      if (!cancelled) {
        setSpongeSupported({
          spongevanilla: sv ?? [],
          spongeforge: sf ?? [],
          spongeneo: sn ?? [],
        })
      }
    }).catch(err => console.error("Failed to load sponge supported versions", err))

    return () => {
      cancelled = true
    }
  }, [modloader])

  // Automatically switch spongeType if current is unsupported for selected Minecraft version
  useEffect(() => {
    if (modloader !== "sponge" || !selectedVersion) return
    const currentList = spongeSupported[spongeType]
    if (currentList.length > 0 && !currentList.includes(selectedVersion)) {
      const supportedTypes: ("spongevanilla" | "spongeforge" | "spongeneo")[] = ["spongevanilla", "spongeforge", "spongeneo"]
      const candidate = supportedTypes.find(t => spongeSupported[t].includes(selectedVersion))
      if (candidate) {
        setSpongeType(candidate)
        setModloaderVersion("")
      }
    }
  }, [selectedVersion, spongeSupported, spongeType, modloader])

  const steps = customJarPath ? STEPS_CUSTOM : STEPS_FULL
  const platform = currentJavaFlagsPlatform()
  const availablePresets = JAVA_ARGS_PRESETS.filter(preset => !preset.platforms || preset.platforms.includes(platform))
  const activePreset = JAVA_ARGS_PRESETS.find(preset => preset.id === argsPreset)

  const loaderDesc = (id: string) => t(`servers.types.${id}.desc`)

  useEffect(() => {
    if (!open) return
    setStep("name")
    setName("")
    setDescription("")
    setIcon("")
    setShowIconPicker(false)
    setModloader("vanilla")
    setSpongeType("spongevanilla")
    setModloaderVersion("")
    setPort("25565")
    setJavaPath("auto")
    setCreating(false)
    setRelayEnabled(false)
    setXmx(2048)
    setXms(1024)
    setExtraJavaArgs("")
    setArgsPreset("")
    setOnlineMode(true)
    setMaxPlayers(20)
    setCustomJarPath("")
    setAnalyzingJar(false)
    setDetectedVersion(null)
    setDetectedLoader(null)
    setJarError(null)
    setAuthing(false)
    setAuthUrl(null)
    setAuthDone(false)
    window.electrobunAPI?.getSetting("javaPath").then(p => setGlobalJavaPath(p ?? ""))
  }, [open])

  useEffect(() => {
    if (!requiresLoaderVersion || !loaderVersionsLoaded) return
    if (loaderVersions.some(v => v.value === modloaderVersion)) return
    setModloaderVersion(defaultLoaderVersion ?? "")
  }, [loaderVersions, loaderVersionsLoaded, modloaderVersion, defaultLoaderVersion, requiresLoaderVersion])

  useEffect(() => {
    if (!open) return
    // Tunnel usage counter (used/max/plan) for the XN-Connect step
    window.electrobunAPI?.xnConnectUsage().then(u => { if (u) setUsage(u) })
    return window.electrobunAPI?.onXnConnectUsage((u) => setUsage(u))
  }, [open])

  useEffect(() => {
    if (!open || step !== "java") return
    setLoadingJava(true)
    void window.electrobunAPI?.detectJavaInstallations().then(installs => {
      setDetectedJava(installs ?? [])
      setLoadingJava(false)
    }).catch(() => {
      setDetectedJava([])
      setLoadingJava(false)
    })
  }, [open, step])

  useEffect(() => {
    if (!open) return
    return window.electrobunAPI?.onXnConnectAuthState((data) => {
      const s = data.state
      if (s.status === "auth_required" && "authUrl" in s && s.authUrl) {
        setAuthUrl(s.authUrl)
        setAuthing(true)
      } else if (s.status === "starting") {
        setAuthing(true)
        setAuthUrl(null)
      } else if (s.status === "running") {
        setAuthing(false)
        setAuthUrl(null)
        setAuthDone(true)
      } else if (s.status === "stopped") {
        setAuthing(false)
      }
    })
  }, [open])

  const stepIndex = (steps as readonly string[]).indexOf(step)

  const canNext = () => {
    if (step === "name") return name.trim().length > 0
    if (step === "modloader") return !analyzingJar
    if (step === "version") return !!selectedVersion && (!requiresLoaderVersion || (loaderVersionsLoaded && !!modloaderVersion))
    return true
  }

  const handleNext = async () => {
    const stepsArr = steps as readonly string[]
    const next = stepsArr.indexOf(step) + 1
    if (next >= stepsArr.length) return

    // Если выбран свой JAR — пропускаем шаг «Версия» и авто-определяем версию из JAR
    if (step === "modloader" && customJarPath) {
      setAnalyzingJar(true)
      setJarError(null)
      try {
        const info = await window.electrobunAPI?.mcServerAnalyzeJar(customJarPath)
        if (info?.error) {
          setJarError(info.error)
          return
        }
        if (!info?.minecraftVersion) {
          setJarError(t("servers.create.jarErrorDetect"))
          return
        }
        setSelectedVersion(info.minecraftVersion)
        setDetectedVersion(info.minecraftVersion)
        setDetectedLoader(info.loaderLabel ?? null)
        if (info.loaderId && MODLOADERS.some(m => m.id === info.loaderId)) {
          setModloader(info.loaderId)
        }
      } catch (e: any) {
        setJarError(e?.message ?? t("servers.create.jarErrorAnalysis"))
        return
      } finally {
        setAnalyzingJar(false)
      }
    }

    setStep(stepsArr[next] as Step)
  }

  const handleBack = () => {
    const stepsArr = steps as readonly string[]
    const prev = stepsArr.indexOf(step) - 1
    if (prev >= 0) setStep(stepsArr[prev] as Step)
  }

  const handleAuthorize = async () => {
    if (authing || authDone) return
    setAuthing(true)
    setAuthUrl(null)
    try {
      const ok = await window.electrobunAPI?.xnConnectAuthorize()
      if (ok) setAuthDone(true)
    } finally {
      setAuthing(false)
    }
  }

  const handleCreate = async () => {
    if (!name.trim() || !selectedVersion || creating) return
    setCreating(true)
    try {
      const finalLoader = modloader === "sponge" ? spongeType : modloader
      await onCreate({
        description: description.trim(),
        name: name.trim(),
        gameVersion: selectedVersion,
        modloader: finalLoader,
        modloaderVersion: modloaderVersion || undefined,
        port: parseInt(port) || 25565,
        javaPath: javaPath && javaPath !== "auto" ? javaPath : undefined,
        relayEnabled,
        xmx,
        xms,
        extraJavaArgs: extraJavaArgs || undefined,
        onlineMode,
        maxPlayers,
        customJarPath: customJarPath || undefined,
        icon: icon || undefined,
      })
      onOpenChange(false)
    } finally {
      setCreating(false)
    }
  }

  const loaderName = modloader === "sponge" ? (spongeType === "spongevanilla" ? "SpongeVanilla" : spongeType === "spongeforge" ? "SpongeForge" : "SpongeNeo")
    : modloader === "neoforge" ? "NeoForge"
    : modloader.charAt(0).toUpperCase() + modloader.slice(1)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-window="server-create-dialog-window-1" className="!w-[620px] !max-w-[94vw] max-h-[90dvh] gap-4 overflow-y-auto rounded-2xl bg-card p-6 sm:!max-w-[620px]">
        {/* Step indicator */}
        <div data-ui="server-create-dialog-div-1" data-component="server-create-dialog" className="space-y-5">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <div data-ui="server-create-dialog-div-2" className="w-8 h-8 rounded-lg bg-primary/20 flex items-center justify-center">
                <IconServer className="w-4 h-4 text-primary" />
              </div>
              {t("servers.addServer")}
            </DialogTitle>
          </DialogHeader>

          <div data-ui="server-create-dialog-div-3" className="grid gap-2 px-1" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
            {steps.map((item, index) => {
              const StepIcon = STEP_ICONS[item]
              const active = item === step
              return <div key={item} aria-current={active ? "step" : undefined} className="relative flex min-w-0 flex-col items-center gap-2">
                {index < steps.length - 1 && <span aria-hidden="true" className={cn("pointer-events-none absolute left-[calc(50%+1.25rem)] top-4 h-px w-[calc(100%-2rem)]", index < stepIndex ? "bg-primary/50" : "bg-border")} />}
                <span className={cn("flex size-8 items-center justify-center rounded-full border transition-colors", active ? "border-primary/50 bg-primary/15 text-primary ring-2 ring-primary/10" : index < stepIndex ? "border-primary/25 bg-primary/10 text-primary" : "border-border/70 bg-muted/30 text-muted-foreground")}>
                  {index < stepIndex ? <IconCheck className="size-3.5" strokeWidth={1.75} /> : <StepIcon className="size-3.5" strokeWidth={1.75} />}
                </span>
                <span className={cn("max-w-full truncate text-[10px] font-medium", active ? "text-primary" : "text-muted-foreground")}>{t(STEP_KEYS[item])}</span>
              </div>
            })}
          </div>
        </div>

        {/* Step content */}
        <div data-ui="server-create-dialog-div-9" data-component="server-create-dialog" className="min-h-0 rounded-2xl border border-border bg-card p-4">
          {step === "name" && (
            <div data-ui="server-create-dialog-div-10" className="flex flex-col gap-4 animate-in fade-in-0 slide-in-from-right-2 duration-200">

              <div data-ui="server-create-dialog-div-12" className="flex flex-col items-center gap-2">
                <button type="button" onClick={() => setShowIconPicker(true)} title={t("servers.create.iconTitle")} aria-label={t("servers.create.iconTitle")} className="relative flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-border bg-muted/40 text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary">
                  {icon ? <EntityIcon src={icon} className="size-full p-2 text-primary" imgClassName="size-full object-cover" /> : <IconCamera className="size-6 text-muted-foreground" strokeWidth={1.75} />}
                </button>
                {icon && <DeleteButton size="xs" label={t("common.delete")} onClick={() => setIcon("")} />}
              </div>

              <input data-ui="server-create-dialog-input-1"
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder={t("builds.name")}
                aria-label={t("builds.name")}
                className="w-full px-4 py-3 rounded-xl bg-muted/50 border border-border text-foreground text-sm placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors"
                autoFocus
                onKeyDown={e => e.key === "Enter" && canNext() && handleNext()}
              />
              <input value={description} onChange={event => setDescription(event.target.value)} placeholder={t("builds.description")} aria-label={t("builds.description")} maxLength={2000} className="w-full rounded-xl border border-border bg-muted/50 px-4 py-3 text-sm text-foreground placeholder:text-muted-foreground outline-none transition-colors focus:border-primary" />
            </div>
          )}

          {step === "modloader" && (
            <div data-ui="server-create-dialog-div-17" className="flex flex-col gap-4 animate-in fade-in-0 slide-in-from-right-2 duration-200">
              <div data-ui="server-create-dialog-div-19" className="grid grid-cols-2 gap-2.5 max-h-[190px] overflow-y-auto pr-1">
                {MODLOADERS.map(loader => (
                  <button data-ui="server-create-dialog-button-3"
                    key={loader.id}
                    type="button"
                    onClick={() => { setModloader(loader.id); setModloaderVersion(""); setCustomJarPath("") }}
                    className={cn(
                      "flex items-center gap-3 p-3 rounded-xl border text-left transition-all",
                      modloader === loader.id
                        ? "border-primary bg-primary/10 shadow-[0_0_12px_var(--glow-primary)]"
                        : "border-border bg-muted/20 hover:border-primary/40 hover:bg-muted/30"
                    )}
                  >
                    <div data-ui="server-create-dialog-div-20" className={cn(
                      "w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0",
                      modloader === loader.id ? "bg-primary/20" : "bg-muted/50",
                    )}>
                      <LoaderIcon
                        loaderId={loader.id}
                        className={cn("w-5 h-5", modloader === loader.id ? "text-primary" : "text-muted-foreground")}
                      />
                    </div>
                    <div data-ui="server-create-dialog-div-21" className="min-w-0">
                      <p data-ui="server-create-dialog-p-4" className="text-sm font-semibold text-foreground">{loader.label}</p>
                      <p data-ui="server-create-dialog-p-5" className="text-[11px] text-muted-foreground truncate">{loaderDesc(loader.id)}</p>
                    </div>
                    {modloader === loader.id && (
                      <div data-ui="server-create-dialog-div-22" className="ml-auto w-5 h-5 rounded-full bg-primary flex items-center justify-center flex-shrink-0">
                        <IconCheck className="w-3 h-3 text-primary-foreground" strokeWidth={2.5} />
                      </div>
                    )}
                  </button>
                ))}
              </div>

              {/* Custom JAR */}
              <div data-ui="server-create-dialog-div-23" className="space-y-2">
                <div data-ui="server-create-dialog-div-24" className="h-px bg-border" />
                <label data-ui="server-create-dialog-label-1" className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><IconFileCode className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />{t("servers.create.customJar")}</label>
                <input data-ui="server-create-dialog-input-2"
                  ref={customJarInputRef}
                  type="file"
                  accept=".jar"
                  className="hidden"
                  onChange={async e => {
                    const file = e.target.files?.[0]
                    e.currentTarget.value = ""
                    if (file) {
                      const filePath = await window.electrobunAPI?.getFilePath(file)
                      if (filePath) setCustomJarPath(filePath)
                    }
                  }}
                />
                <button data-ui="server-create-dialog-button-4"
                  type="button"
                  onClick={() => customJarInputRef.current?.click()}
                  className={cn(
                    "w-full flex items-center gap-3 p-3 rounded-xl border transition-all text-left",
                    customJarPath
                      ? "border-primary bg-primary/10"
                      : "border-dashed border-border bg-muted/20 hover:border-accent hover:bg-accent/5"
                  )}
                >
                  <div data-ui="server-create-dialog-div-25" className={cn(
                    "w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0",
                    customJarPath ? "bg-primary/20" : "bg-muted/50",
                  )}>
                    <IconUpload className="w-4 h-4 text-muted-foreground" strokeWidth={1.5} />
                  </div>
                  <div data-ui="server-create-dialog-div-26" className="min-w-0 flex-1">
                    {customJarPath ? (
                      <>
                        <p data-ui="server-create-dialog-p-6" className="text-sm font-medium text-foreground truncate">{customJarPath.split(/[\\/]/).pop()}</p>
                        <p data-ui="server-create-dialog-p-7" className="text-[11px] text-primary mt-0.5">{t("servers.create.customJarSelected")}</p>
                      </>
                    ) : (
                      <>
                        <p data-ui="server-create-dialog-p-8" className="text-sm font-medium text-foreground">{t("servers.create.customJarExample")}</p>
                        <p data-ui="server-create-dialog-p-9" className="text-[11px] text-muted-foreground mt-0.5">{t("servers.create.customJarDesc")}</p>
                      </>
                    )}
                  </div>
                  {customJarPath && (
                    <button data-ui="server-create-dialog-button-5"
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setCustomJarPath("") }}
                      className="shrink-0 rounded-md border border-border bg-muted/40 px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      {t("servers.create.remove")}
                    </button>
                  )}
                </button>
              </div>
            </div>
          )}

          {jarError && (
            <div data-ui="server-create-dialog-div-27" className="mt-3 p-3 rounded-xl border border-destructive/30 bg-destructive/10 text-xs text-destructive">
              {jarError}
            </div>
          )}

          {step === "version" && (
            <div data-ui="server-create-dialog-div-28" className="flex flex-col gap-4 animate-in fade-in-0 slide-in-from-right-2 duration-200">

              <div data-ui="server-create-dialog-div-30" className="space-y-3">
                <div data-ui="server-create-dialog-div-31" className="space-y-2">
                  <label data-ui="server-create-dialog-label-2" className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><IconVersions className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />
                    {modloader === "velocity" ? "Velocity version" : "Minecraft"}
                  </label>
                  <Select value={selectedVersion} onValueChange={setSelectedVersion}>
                    <SelectTrigger className="w-full h-[42px] rounded-xl bg-muted/50 border-border text-foreground text-sm">
                      <SelectValue placeholder={versionsLoaded ? t("servers.create.versionPlaceholder") : t("servers.create.loading")} />
                    </SelectTrigger>
                    <SelectContent>
                      {!versionsLoaded ? (
                        <div data-ui="server-create-dialog-div-32" className="px-3 py-2 text-sm text-muted-foreground">{t("servers.create.loading")}</div>
                      ) : versions.length === 0 ? (
                        <div data-ui="server-create-dialog-div-33" className="px-3 py-2 text-sm text-muted-foreground">{t("home.noLoaderVersions")}</div>
                      ) : (
                        versions.map(v => (
                          <SelectItem key={v} value={v}>{v}</SelectItem>
                        ))
                      )}
                    </SelectContent>
                  </Select>
                </div>

                {modloader === "sponge" && (
                  <div data-ui="server-create-dialog-div-34" className="space-y-2">
                    <label data-ui="server-create-dialog-label-3" className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><IconPuzzle className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />{t("servers.create.spongeType")}</label>
                    <div data-ui="server-create-dialog-div-35" className="grid grid-cols-3 gap-2">
                      {[
                        { id: "spongevanilla" as const, loaderIconId: "vanilla", label: "SpongeVanilla", desc: t("servers.create.spongevanillaDesc") },
                        { id: "spongeforge" as const, loaderIconId: "forge", label: "SpongeForge", desc: t("servers.create.spongeforgeDesc") },
                        { id: "spongeneo" as const, loaderIconId: "neoforge", label: "SpongeNeo", desc: t("servers.create.spongeneoDesc") },
                      ].map(type => {
                        const isSupported = selectedVersion
                          ? spongeSupported[type.id].length === 0 || spongeSupported[type.id].includes(selectedVersion)
                          : true

                        return (
                          <button data-ui="server-create-dialog-button-6"
                            key={type.id}
                            type="button"
                            disabled={!isSupported}
                            onClick={() => {
                              if (!isSupported) return
                              setSpongeType(type.id)
                              setModloaderVersion("")
                            }}
                            className={cn(
                              "flex flex-col items-start p-2.5 rounded-xl border text-left transition-all gap-1.5",
                              !isSupported && "opacity-40 cursor-not-allowed grayscale",
                              isSupported && spongeType === type.id
                                ? "border-primary bg-primary/15 text-primary shadow-sm"
                                : "border-border bg-muted/30 text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                            )}
                          >
                            <div data-ui="server-create-dialog-div-36" className="flex items-center gap-2 w-full">
                              <div data-ui="server-create-dialog-div-37" className={cn(
                                "w-6 h-6 rounded-md flex items-center justify-center flex-shrink-0",
                                isSupported && spongeType === type.id ? "bg-primary/25 text-primary" : "bg-muted/60 text-muted-foreground"
                              )}>
                                <LoaderIcon loaderId={type.loaderIconId} className="w-3.5 h-3.5" />
                              </div>
                              <span data-ui="server-create-dialog-span-3" className="text-xs font-semibold truncate text-foreground">{type.label}</span>
                            </div>
                            <span data-ui="server-create-dialog-span-4" className="text-[10px] text-muted-foreground leading-tight">
                              {!isSupported ? t("servers.create.notForMc") : type.desc}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}

                {requiresLoaderVersion && (
                  <div data-ui="server-create-dialog-div-38" className="space-y-2">
                    <label data-ui="server-create-dialog-label-4" className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><IconVersions className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />{loaderName} version</label>
                    <Select
                      value={modloaderVersion}
                      onValueChange={setModloaderVersion}
                      disabled={!loaderVersionsLoaded || loaderVersions.length === 0}
                    >
                      <SelectTrigger className="w-full h-[42px] rounded-xl bg-muted/50 border-border text-foreground text-sm">
                        <SelectValue placeholder={loaderVersionsLoaded ? t("servers.create.versionPlaceholder") : t("servers.create.loading")} />
                      </SelectTrigger>
                      <SelectContent>
                        {!loaderVersionsLoaded ? (
                          <div data-ui="server-create-dialog-div-39" className="px-3 py-2 text-sm text-muted-foreground">{t("servers.create.loading")}</div>
                        ) : loaderVersions.length === 0 ? (
                          <div data-ui="server-create-dialog-div-40" className="px-3 py-2 text-sm text-muted-foreground">{t("home.noLoaderVersions")}</div>
                        ) : (
                          loaderVersions.map(v => (
                            <SelectItem key={v.value} value={v.value}>{v.label}</SelectItem>
                          ))
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
            </div>
          )}

          {step === "port" && (
            <div data-ui="server-create-dialog-div-41" className="flex flex-col gap-4 animate-in fade-in-0 slide-in-from-right-2 duration-200">
              {detectedVersion && (
                <div data-ui="server-create-dialog-div-42" className="p-3 rounded-xl border border-primary/30 bg-primary/10 flex items-center gap-3">
                  <div data-ui="server-create-dialog-div-43" className="w-8 h-8 rounded-lg bg-primary/20 flex items-center justify-center flex-shrink-0">
                    <IconCheck className="w-4 h-4 text-primary" />
                  </div>
                  <div data-ui="server-create-dialog-div-44" className="min-w-0">
                    <p data-ui="server-create-dialog-p-11" className="text-xs text-muted-foreground">{t("servers.create.portDetected")}</p>
                    <div data-ui="server-create-dialog-div-45" className="flex items-center gap-1.5 text-sm font-semibold text-foreground truncate">
                      <span data-ui="server-create-dialog-span-5">{detectedVersion}</span>
                      {detectedLoader && (
                        <>
                          <span data-ui="server-create-dialog-span-6">·</span>
                          <LoaderIcon loaderId={detectedLoader.toLowerCase()} className="w-4 h-4 flex-shrink-0" />
                          <span data-ui="server-create-dialog-span-7" className="capitalize">{detectedLoader}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              )}

              <div data-ui="server-create-dialog-div-47" className="space-y-2">
                <label data-ui="server-create-dialog-label-5" className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><IconRouter className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />{t("servers.create.portLabel")}</label>
                <input data-ui="server-create-dialog-input-3"
                  type="number"
                  value={port}
                  onChange={e => setPort(e.target.value)}
                  min={1}
                  max={65535}
                  className="w-full px-4 py-3 rounded-xl bg-muted/50 border border-border text-foreground text-sm focus:outline-none focus:border-primary transition-colors font-mono"
                />
              </div>
            </div>
          )}

          {step === "settings" && (
            <div data-ui="server-create-dialog-div-48" className="flex flex-col gap-4 animate-in fade-in-0 slide-in-from-right-2 duration-200">

              <div data-ui="server-create-dialog-div-50" className="rounded-xl border border-border bg-muted/30 p-4 space-y-2">
                <label data-ui="server-create-dialog-label-6" className="flex items-center gap-2 text-xs font-medium text-foreground"><IconCpu className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />{t("servers.create.memoryAllocated")}</label>
                <MemorySlider
                  value={xmx}
                  min={512}
                  max={maxMb}
                  step={256}
                  snapPoints={snapPoints}
                  snapRange={512}
                  unit="MB"
                  onChange={(v) => {
                    setXmx(v)
                    if (xms > v) setXms(v)
                  }}
                />
              </div>
              <div data-ui="server-create-dialog-div-51" className="rounded-xl border border-border bg-muted/30 p-4 space-y-2">
                <label data-ui="server-create-dialog-label-7" className="flex items-center gap-2 text-xs font-medium text-foreground"><IconCpu className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />{t("servers.create.memoryInitial")}</label>
                <MemorySlider
                  value={xms}
                  min={256}
                  max={Math.max(256, xmx)}
                  step={256}
                  unit="MB"
                  onChange={(v) => setXms(Math.min(v, xmx))}
                />
              </div>

              <div data-ui="server-create-dialog-div-52" className="grid grid-cols-2 gap-3">
                <div data-ui="server-create-dialog-div-53" className="space-y-2">
                  <label data-ui="server-create-dialog-label-8" className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><IconUsers className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />{t("servers.create.maxPlayers")}</label>
                  <input data-ui="server-create-dialog-input-4"
                    type="number"
                    value={maxPlayers}
                    onChange={e => setMaxPlayers(Math.max(1, Math.min(1000, Number(e.target.value) || 1)))}
                    min={1}
                    max={1000}
                    className="w-full px-4 py-2.5 rounded-xl bg-muted/50 border border-border text-foreground text-sm font-mono focus:outline-none focus:border-primary transition-colors"
                  />
                </div>
                <div data-ui="server-create-dialog-div-54" className="space-y-2">
                  <div data-ui="server-create-dialog-label-9" className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><IconShield className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />{t("servers.create.pirateMode")}</div>
                  <div className="flex items-center justify-between rounded-xl border border-border bg-card px-4 py-2.5">
                    <span data-ui="server-create-dialog-span-8" className="text-sm text-foreground">{!onlineMode ? t("servers.create.on") : t("servers.create.off")}</span>
                    <SettingsSwitch label={t("servers.create.pirateMode")} checked={!onlineMode} onCheckedChange={enabled => setOnlineMode(!enabled)} />
                  </div>
                </div>
              </div>
            </div>
          )}

          {step === "arguments" && (
            <div data-ui="server-create-dialog-arguments" data-step="arguments" className="flex flex-col gap-3 animate-in fade-in-0 slide-in-from-right-2 duration-200">
              <div className="min-w-0 space-y-0.5">
                <p className="flex items-center gap-2 text-sm font-semibold text-foreground"><IconTerminal2 className="size-4 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />{t("servers.create.javaArgsTitle")}</p>
                <p className="text-[11px] leading-snug text-muted-foreground">{t("servers.create.javaArgsDesc")}</p>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">{t("servers.create.javaArgsPresets")}</label>
                  {activePreset?.source && (
                    <a href={activePreset.source} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground">
                      {t("servers.create.javaArgsSource")}
                      <IconExternalLink className="size-3" strokeWidth={1.75} />
                    </a>
                  )}
                </div>
                <Select
                  value={argsPreset || "custom"}
                  onValueChange={value => {
                    if (value === "custom") { setArgsPreset(""); return }
                    const preset = availablePresets.find(item => item.id === value)
                    if (!preset) return
                    setArgsPreset(preset.id)
                    setExtraJavaArgs(trimJavaArgsForPlatform(preset.flags, platform))
                  }}
                >
                  <SelectTrigger className="h-10 w-full rounded-xl border-border bg-muted/50 px-3.5 text-sm text-foreground">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="custom">{t("servers.create.javaArgsCustom")}</SelectItem>
                    {availablePresets.map(preset => <SelectItem key={preset.id} value={preset.id}>{t(preset.nameKey)}</SelectItem>)}
                  </SelectContent>
                </Select>
                {activePreset && <p className="text-[11px] leading-snug text-muted-foreground">{t(activePreset.descriptionKey)}</p>}
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">{t("settings.java.args")}</label>
                <div className="overflow-hidden rounded-xl border border-border bg-muted/50 transition-colors focus-within:border-primary">
                  <textarea
                    data-ui="server-create-dialog-java-args"
                    value={extraJavaArgs}
                    onChange={event => {
                      setExtraJavaArgs(event.target.value)
                      setArgsPreset("")
                    }}
                    placeholder={t("settings.java.argsPlaceholder")}
                    spellCheck={false}
                    rows={4}
                    className="scrollbar-none block w-full resize-none bg-transparent px-3.5 py-2.5 pr-3 font-mono text-xs leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none"
                  />
                </div>
                <p className="text-[11px] leading-snug text-muted-foreground">{t("servers.create.javaArgsHint")}</p>
              </div>
            </div>
          )}

          {step === "java" && (
            <div data-ui="server-create-dialog-div-58" className="flex flex-col gap-4 animate-in fade-in-0 slide-in-from-right-2 duration-200">

              <div data-ui="server-create-dialog-div-60" className="space-y-2">
                <label data-ui="server-create-dialog-label-11" className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><IconCoffee className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />{t("servers.create.javaExecutable")}</label>
                <button data-ui="server-create-dialog-button-8"
                  type="button"
                  onClick={() => setJavaPath("auto")}
                  className={cn(
                    "w-full p-4 rounded-xl border transition-all duration-200 text-left",
                    javaPath === "auto"
                      ? "border-primary bg-primary/10 shadow-[0_0_10px_var(--glow-primary)]"
                      : "border-border bg-muted/30 hover:border-primary/50 hover:bg-muted/50"
                  )}
                >
                  <div data-ui="server-create-dialog-div-61" className="flex items-center justify-between">
                    <div data-ui="server-create-dialog-div-62" className="font-medium text-foreground">{t("servers.create.autoJava")}</div>
                    <span data-ui="server-create-dialog-span-9" className={cn(
                      "text-xs px-2 py-1 rounded-md font-medium",
                      javaPath === "auto" ? "bg-primary/20 text-primary" : "bg-muted/50 text-muted-foreground"
                    )}>
                      {javaPath === "auto" ? t("servers.create.selected") : t("servers.create.select")}
                    </span>
                  </div>
                  <div data-ui="server-create-dialog-div-63" className="text-xs text-muted-foreground mt-1">{t("servers.create.autoJavaDesc")}</div>
                </button>

                {globalJavaPath && (
                  <button data-ui="server-create-dialog-button-9"
                    type="button"
                    onClick={() => setJavaPath("")}
                    className={cn(
                      "w-full p-3 rounded-xl border transition-all duration-200 text-left",
                      javaPath === ""
                        ? "border-primary bg-primary/10 shadow-[0_0_10px_var(--glow-primary)]"
                        : "border-border bg-muted/30 hover:border-primary/50 hover:bg-muted/50"
                    )}
                  >
                    <div data-ui="server-create-dialog-div-64" className="flex items-center justify-between">
                      <div data-ui="server-create-dialog-div-65" className="font-medium text-foreground text-sm">{t("servers.create.globalJava")}</div>
                      <span data-ui="server-create-dialog-span-10" className={cn(
                        "shrink-0 text-xs px-2 py-1 rounded-md font-medium",
                        javaPath === "" ? "bg-primary/20 text-primary" : "bg-muted/50 text-muted-foreground"
                      )}>
                        {javaPath === "" ? t("servers.create.selected") : t("servers.create.select")}
                      </span>
                    </div>
                    <div data-ui="server-create-dialog-div-66" className="text-xs text-muted-foreground mt-1 truncate">{globalJavaPath}</div>
                  </button>
                )}

                {loadingJava ? (
                  <div data-ui="server-create-dialog-div-67" className="w-full p-4 rounded-xl border border-border bg-muted/30 flex items-center justify-center gap-2">
                    <IconLoader2 className="w-4 h-4 animate-spin text-primary" strokeWidth={1.5} />
                    <span data-ui="server-create-dialog-span-11" className="text-sm text-muted-foreground">{t("servers.create.searchingJava")}</span>
                  </div>
                ) : detectedJava.length > 0 ? (
                  <div data-ui="server-create-dialog-div-68" className="space-y-2">
                    <div data-ui="server-create-dialog-div-69" className="text-xs font-medium text-muted-foreground px-1">{t("servers.create.detectedInstalls")}</div>
                    <div data-ui="server-create-dialog-div-70" className="max-h-[200px] space-y-2 overflow-y-auto pr-1">
                      {detectedJava.map((java, index) => (
                        <button data-ui="server-create-dialog-button-10"
                          key={index}
                          type="button"
                          onClick={() => setJavaPath(java.path)}
                          className={cn(
                            "w-full min-h-[60px] p-3 rounded-xl border transition-all duration-200 text-left",
                            javaPath === java.path
                              ? "border-primary bg-primary/10 shadow-[0_0_10px_var(--glow-primary)]"
                              : "border-border bg-muted/30 hover:border-primary/50 hover:bg-muted/50"
                          )}
                        >
                          <div data-ui="server-create-dialog-div-71" className="flex items-center justify-between gap-3">
                            <div data-ui="server-create-dialog-div-72" className="font-medium text-foreground text-sm">{java.label}</div>
                            <span data-ui="server-create-dialog-span-12" className={cn(
                              "shrink-0 text-xs px-2 py-1 rounded-md font-medium",
                              javaPath === java.path ? "bg-primary/20 text-primary" : "bg-muted/50 text-muted-foreground"
                            )}>
                              {javaPath === java.path ? t("servers.create.selected") : t("servers.create.select")}
                            </span>
                          </div>
                          <div data-ui="server-create-dialog-div-73" className="text-xs text-muted-foreground mt-1 truncate">{java.path}</div>
                          {(java.arch || java.vendor || java.fullVersion) && (
                            <div data-ui="server-create-dialog-div-74" className="flex flex-wrap items-center gap-1.5 mt-1.5">
                              {java.arch && <span data-ui="server-create-dialog-span-13" className="text-[10px] px-1.5 py-0.5 rounded bg-muted/50 text-muted-foreground">{java.arch}{t("servers.create.bit")}</span>}
                              {java.vendor && <span data-ui="server-create-dialog-span-14" className="text-[10px] px-1.5 py-0.5 rounded bg-muted/50 text-muted-foreground">{java.vendor}</span>}
                              {java.fullVersion && java.fullVersion !== java.version && <span data-ui="server-create-dialog-span-15" className="text-[10px] px-1.5 py-0.5 rounded bg-muted/50 text-muted-foreground">{java.fullVersion}</span>}
                            </div>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                <button data-ui="server-create-dialog-button-11"
                  onClick={async () => {
                    const picked = await window.electrobunAPI?.pickJavaFile()
                    if (picked) setJavaPath(picked)
                  }}
                  className="w-full p-3 rounded-xl border border-dashed border-border bg-muted/20 hover:border-accent hover:bg-accent/5 transition-all flex items-center justify-between px-4 text-muted-foreground hover:text-accent"
                >
                  <div data-ui="server-create-dialog-div-75" className="flex items-center gap-2">
                    <IconFolderPlus className="w-5 h-5" strokeWidth={1.5} />
                    <span data-ui="server-create-dialog-span-16" className="text-sm">{t("servers.create.browseFile")}</span>
                  </div>
                  <span data-ui="server-create-dialog-span-17" className="text-xs px-2 py-1 rounded-md bg-muted/50 font-medium">{t("servers.create.browse")}</span>
                </button>
              </div>
            </div>
          )}

          {step === "connect" && (
            <div data-ui="server-create-dialog-div-76" className="flex flex-col gap-4 animate-in fade-in-0 slide-in-from-right-2 duration-200">

              <div data-ui="server-create-dialog-div-78" className="p-4 rounded-xl border border-border bg-card/40">
                <div data-ui="server-create-dialog-div-79" className="flex items-start gap-3 mb-3">
                  <div data-ui="server-create-dialog-div-80" className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center flex-shrink-0">
                    <XnConnectLogo className="w-5 h-5 text-primary" />
                  </div>
                  <div data-ui="server-create-dialog-div-81">
                    <div data-ui="server-create-dialog-div-82" className="flex items-center gap-2">
                      <h4 data-ui="server-create-dialog-h4-1" className="text-sm font-semibold text-foreground">XN Connect</h4>
                      {usage && (
                        <div data-ui="server-create-dialog-div-83"
                          className={cn(
                            "flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium border",
                            usage.used >= usage.max
                              ? "border-destructive/30 bg-destructive/10 text-destructive"
                              : "border-border bg-muted/50 text-muted-foreground"
                          )}
                          title={t("servers.settings.xnconnect.usageHint")}
                        >
                          <IconGauge className="w-3 h-3" strokeWidth={1.75} />
                          <span data-ui="server-create-dialog-span-18" className="font-mono">{usage.used}/{usage.max}</span>
                          <span data-ui="server-create-dialog-span-19">·</span>
                          <span data-ui="server-create-dialog-span-20" className="capitalize">{usage.plan}</span>
                        </div>
                      )}
                    </div>
                    <p data-ui="server-create-dialog-p-16" className="text-xs text-muted-foreground mt-0.5">{t("servers.create.xnConnectDesc")}</p>
                  </div>
                </div>

                <div data-ui="server-create-dialog-div-84" className="space-y-2.5 text-xs text-muted-foreground">
                  <div data-ui="server-create-dialog-div-85" className="flex items-start gap-2">
                    <IconRouter className="w-4 h-4 text-primary/60 mt-0.5 flex-shrink-0" strokeWidth={1.5} />
                    <div data-ui="server-create-dialog-div-86">
                      <span data-ui="server-create-dialog-span-21" className="font-medium text-foreground">{t("servers.create.xnConnectFeature1")}</span> — {t("servers.create.xnConnectFeature1Desc")}
                      <span data-ui="server-create-dialog-span-22" className="font-mono text-primary ml-1">connect.xneon.org:PORT</span>
                    </div>
                  </div>
                  <div data-ui="server-create-dialog-div-87" className="flex items-start gap-2">
                    <IconShield className="w-4 h-4 text-primary/60 mt-0.5 flex-shrink-0" strokeWidth={1.5} />
                    <div data-ui="server-create-dialog-div-88">
                      <span data-ui="server-create-dialog-span-23" className="font-medium text-foreground">{t("servers.create.xnConnectFeature2")}</span> — {t("servers.create.xnConnectFeature2Desc")}
                    </div>
                  </div>
                </div>
              </div>

              <div data-ui="server-create-dialog-div-89" className="p-4 rounded-xl border border-border bg-card/40">
                <div data-ui="server-create-dialog-div-90" className="flex items-center justify-between">
                  <div data-ui="server-create-dialog-div-91">
                    <p data-ui="server-create-dialog-p-17" className="text-sm font-medium text-foreground">{t("servers.create.enableXnConnect")}</p>
                    <p data-ui="server-create-dialog-p-18" className="text-xs text-muted-foreground mt-0.5">{t("servers.create.enableXnConnectDesc")}</p>
                  </div>
                  <SettingsSwitch
                    label={t("servers.create.xnConnect")}
                    checked={relayEnabled}
                    onCheckedChange={enabled => {
                      if (enabled && usage && usage.used >= usage.max) {
                        setUsageLimitShown(true)
                        return
                      }
                      setUsageLimitShown(false)
                      setRelayEnabled(enabled)
                    }}
                  />
                </div>
                {relayEnabled && (
                  <div data-ui="server-create-dialog-div-93" className="mt-3 p-3 rounded-lg bg-primary/5 border border-primary/10">
                    {authDone ? (
                      <p data-ui="server-create-dialog-p-19" className="text-xs text-success flex items-center gap-1.5">
                        <IconCheck className="w-4 h-4" strokeWidth={1.75} />
                        {t("servers.create.authDone")}
                      </p>
                    ) : authing ? (
                      <div data-ui="server-create-dialog-div-94" className="space-y-3">
                        <p data-ui="server-create-dialog-p-20" className="text-xs text-primary/80 flex items-center gap-1.5">
                          <IconLoader2 className="w-3.5 h-3.5 animate-spin" />
                          {t("servers.create.authWaiting")}
                        </p>
                        {authUrl && (
                          <div data-ui="server-create-dialog-div-95" className="space-y-2">
                            <code data-ui="server-create-dialog-code-1" className="block text-xs text-foreground break-all font-mono leading-relaxed">
                              {authUrl}
                            </code>
                            <div data-ui="server-create-dialog-div-96" className="flex gap-2">
                              <button data-ui="server-create-dialog-button-13"
                                onClick={() => navigator.clipboard.writeText(authUrl)}
                                className="flex-[1] flex items-center justify-center gap-1.5 h-8 rounded-lg border border-border bg-muted/40 text-xs text-muted-foreground hover:text-foreground transition-colors"
                              >
                                <IconClipboard className="w-3.5 h-3.5" />
                                {t("servers.create.copy")}
                              </button>
                              <a data-ui="server-create-dialog-a-1"
                                href={authUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex-[1] flex items-center justify-center gap-1.5 h-8 rounded-lg bg-primary text-primary-foreground text-xs font-medium hover:bg-primary/90 transition-colors"
                              >
                                <IconExternalLink className="w-3.5 h-3.5" />
                                {t("servers.create.openBrowser")}
                              </a>
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div data-ui="server-create-dialog-div-97" className="flex items-center justify-between gap-2">
                        <p data-ui="server-create-dialog-p-21" className="text-xs text-primary/80">
                          {t("servers.create.authRequired")}
                        </p>
                        <button data-ui="server-create-dialog-button-14"
                          onClick={handleAuthorize}
                          className="flex-shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-medium hover:bg-primary/90 transition-colors"
                        >
                          <IconExternalLink className="w-3.5 h-3.5" />
                          {t("servers.create.authorize")}
                        </button>
                      </div>
                    )}
                  </div>
                )}
                {usageLimitShown && (
                  <div data-ui="server-create-dialog-div-98" className="mt-3 p-3 rounded-lg border border-destructive/30 bg-destructive/10">
                    <p data-ui="server-create-dialog-p-22" className="text-xs font-medium text-destructive">
                      {t("servers.settings.xnconnect.limitReached", {
                        used: usage?.used ?? 0,
                        max: usage?.max ?? 0,
                      })}
                    </p>
                    <p data-ui="server-create-dialog-p-23" className="text-xs text-muted-foreground mt-1 leading-relaxed">
                      {t("servers.settings.xnconnect.limitReachedDesc")}
                    </p>
                    <div data-ui="server-create-dialog-div-99" className="flex gap-2 mt-2.5">
                      <button data-ui="server-create-dialog-button-15"
                        onClick={() => window.electrobunAPI?.openExternal(`${SERVICE_URLS.connect}/dashboard`)}
                        className="px-3 h-8 rounded-lg border border-border bg-muted/30 text-xs text-foreground hover:bg-muted/60 transition-colors"
                      >
                        <IconExternalLink className="mr-1.5 inline-block size-4" aria-hidden="true" />{t("servers.settings.xnconnect.openDashboard")}
                      </button>
                      <button data-ui="server-create-dialog-button-16"
                        onClick={() => window.electrobunAPI?.openExternal(`${SERVICE_URLS.connect}/subscribe`)}
                        className="px-3 h-8 rounded-lg bg-primary text-primary-foreground text-xs font-medium hover:bg-primary/90 transition-colors"
                      >
                        <IconCreditCard className="mr-1.5 inline-block size-4" aria-hidden="true" />{t("servers.settings.xnconnect.subscribe")}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>


        {/* Navigation */}
        <div data-ui="server-create-dialog-div-101" data-component="server-create-dialog" className="flex shrink-0 items-center justify-end gap-2">
          <button data-ui="server-create-dialog-button-17"
            onClick={stepIndex === 0 ? () => onOpenChange(false) : handleBack}
            className={cn(
              "flex items-center gap-2 border border-border bg-muted/40 px-4 py-2.5 rounded-xl text-sm font-medium transition-colors",
              stepIndex === 0
                ? "text-muted-foreground hover:text-foreground hover:bg-muted"
                : "text-muted-foreground hover:text-foreground hover:bg-muted",
            )}
          >
            {stepIndex === 0 ? <span className="inline-flex items-center justify-center gap-2"><LauncherCancelIcon className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />{t("servers.cancel")}</span> : (
              <>
                <IconArrowLeft className="w-4 h-4" />
                {t("servers.create.back")}
              </>
            )}
          </button>

          {stepIndex < steps.length - 1 ? (
            <button data-ui="server-create-dialog-button-18"
              onClick={handleNext}
              disabled={!canNext()}
              className={cn(
                "flex items-center gap-2 px-5 py-2 rounded-xl text-sm font-bold transition-all",
                "bg-primary text-primary-foreground hover:bg-primary/90",
                "shadow-[0_0_15px_var(--glow-primary)] active:scale-[0.98]",
                "disabled:opacity-50 disabled:cursor-not-allowed disabled:shadow-none disabled:active:scale-100"
              )}
            >
              {analyzingJar ? (
                <>
                  <IconLoader2 className="w-4 h-4 animate-spin" />
                  {t("servers.create.analyzing")}
                </>
              ) : (
                <><IconArrowRight className="size-4" aria-hidden="true" />{t("servers.create.next")}</>
              )}
            </button>
          ) : (
            <button data-ui="server-create-dialog-button-19"
              onClick={handleCreate}
              disabled={!canNext() || creating}
              className={cn(
                "flex items-center gap-2 px-5 py-2 rounded-xl text-sm font-bold transition-all",
                "bg-primary text-primary-foreground hover:bg-primary/90",
                "shadow-[0_0_15px_var(--glow-primary)] active:scale-[0.98]",
                "disabled:opacity-50 disabled:cursor-not-allowed disabled:shadow-none disabled:active:scale-100"
              )}
            >
              {creating ? (
                <div data-ui="server-create-dialog-div-102" className="w-4 h-4 border-2 border-primary-foreground/30 border-t-primary-foreground rounded-full animate-spin" />
              ) : (
                <IconPlayerPlay className="w-4 h-4" />
              )}
              {t("servers.add")}
            </button>
          )}
        </div>
      </DialogContent>

      <IconPickerModal
        open={showIconPicker}
        onOpenChange={setShowIconPicker}
        value={icon}
        onChange={(newIcon: string) => setIcon(newIcon)}
      />
    </Dialog>
  )
}
