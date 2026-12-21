import { MemorySlider } from "@/components/ui/memory-slider"
import { MemorySettings } from "@/components/launcher/memory-settings"
import { mbToMemory, memoryToMb, normalizeMemorySize } from "@/lib/memory"
import { cn } from "@/lib/utils"
import { SettingsWindowRow } from "./settings-window"
import { GamepadButtonIcon } from "./gamepad-button-icon"
import {
  IconAdjustmentsHorizontal,
  IconAlertTriangle,
  IconCheck,
  IconCpu,
  IconDeviceDesktop,
  IconDeviceGamepad,
  IconDeviceGamepad2,
  IconDeviceMobileRotated,
  IconGauge,
  IconHandFinger,
  IconKeyboard,
  IconLayoutGrid,
  IconMouse,
  IconPackage,
  IconPlugConnected,
  IconPlugConnectedX,
  IconTable,
} from "@tabler/icons-react"
import { SettingsSwitch } from "./settings-switch"
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  androidProfile, androidInstanceProfile, switchController, graphicsApis, androidJavaVersions, type ResolutionMode,
  androidProfileKey,
  androidRenderers,
  deviceRenderers,
  graphicsKey,
  readControlAssignments,
  readControlLayouts,
  rendererComponentState,
  rendererMatchesGpu,
  supportedRenderers,
  type AndroidOrientation,
  type AndroidProfile,
  defaultGamepadMapping, defaultMenuMapping, padBindings, padKeyboard, cursorDefaults,
  type GraphicsCapabilities,
  type RendererId,
} from "@/lib/android-game-settings"

/** Карточка раздела в стиле лаунчера: иконка и заголовок. */
export function Panel({ title, children, icon, tone, description, action, className }: {
  title: string
  children: ReactNode
  icon?: ReactNode
  tone?: "blue" | "amber" | "violet" | "cyan" | "primary"
  description?: string
  action?: ReactNode
  className?: string
}) {
  return <section data-settings-tone={tone} className={cn("settings-color-panel launcher-settings-panel grid min-w-0 content-start gap-3 text-sm", className)}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="launcher-settings-heading flex min-w-0 items-center gap-2 font-semibold text-foreground">
        {icon && <span aria-hidden="true" className="flex shrink-0 items-center text-primary [&>svg]:size-4">{icon}</span>}
        <span className="min-w-0">{title}</span>
      </h3>
      {action}
    </div>
    {description && <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>}
    {children}
  </section>
}

/** Строка-переключатель во внутренней карточке раздела. */
export function ToggleRow({ label, description, checked, onCheckedChange, disabled, className }: {
  label: string
  description?: string
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  disabled?: boolean
  className?: string
}) {
  return <div className={cn("flex min-w-0 items-center justify-between gap-3 rounded-xl border border-border bg-background/50 p-3", className)}>
    <div className="min-w-0">
      <div className="text-sm font-medium text-foreground">{label}</div>
      {description && <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{description}</p>}
    </div>
    <SettingsSwitch label={label} checked={checked} disabled={disabled} onCheckedChange={onCheckedChange} />
  </div>
}

/** Подпись, значение и ползунок в едином оформлении разделов. */
export function AndroidRange({ label, description, value, min, max, step = 1, unit = "", onChange }: {
  label: string
  description?: string
  value: number
  min: number
  max: number
  step?: number
  unit?: string
  onChange: (value: number) => void
}) {
  return <div className="grid gap-2">
    <div className="min-w-0">
      <div className="text-sm font-medium text-foreground">{label}</div>
      {description && <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{description}</p>}
    </div>
    <MemorySlider min={min} max={max} step={step} unit={unit} hideBounds value={value} onChange={onChange} />
  </div>
}

// Общая очередь не даёт следующей вкладке прочитать устаревший профиль во время записи.
let pendingWrite = Promise.resolve()

type CachedAndroidProfile = { profile: AndroidProfile, stored: Record<string, unknown> }
// Кэш на время жизни окна: вкладка сразу рисует последний известный профиль без мигания загрузки.
const profileCache = new Map<string, CachedAndroidProfile>()
let graphicsCache: GraphicsCapabilities | undefined
let writeRevision = 0

/** После сброса настроек кэш не должен показывать прежние значения профилей. */
export function invalidateAndroidProfileCache() {
  profileCache.clear()
  writeRevision++
}

export function useAndroidProfile(key: string) {
  const { t } = useTranslation()
  const cached = profileCache.get(key)
  const [profile, setProfile] = useState<AndroidProfile | undefined>(cached?.profile)
  const [error, setError] = useState("")
  const current = useRef<AndroidProfile | undefined>(cached?.profile)
  const stored = useRef<Record<string, unknown>>(cached ? { ...cached.stored } : {})
  useEffect(() => {
    let active = true
    const entry = profileCache.get(key)
    current.current = entry?.profile
    stored.current = entry ? { ...entry.stored } : {}
    setProfile(entry?.profile)
    setError("")
    const api = window.electrobunAPI
    if (!api) return
    const instance = key !== androidProfileKey("default")
    const revision = writeRevision
    // Ждём общую очередь записи, но не блокируем вкладку, если запись зависла.
    const timeout = new Promise<void>(resolve => { setTimeout(resolve, 1000) })
    void Promise.race([pendingWrite, timeout]).then(() => Promise.all([
      api.getSetting(key), instance ? api.getSetting(androidProfileKey("default")) : null,
    ])).then(([raw, globalRaw]) => {
      if (!active || revision !== writeRevision) return
      const data = JSON.parse(raw || "{}")
      const nextStored = data && typeof data === "object" && !Array.isArray(data) ? data : {}
      // Устаревшие игровые параметры удаляются при следующем сохранении профиля.
      for (const field of ["gui", "fps", "distance", "vsync"]) delete nextStored[field]
      stored.current = nextStored
      const next = instance ? androidInstanceProfile(raw, globalRaw) : androidProfile(raw)
      current.current = next
      profileCache.set(key, { profile: next, stored: nextStored })
      setProfile(next)
    }).catch(() => { if (active && !profileCache.has(key)) setError(t("settings.androidErrors.load")) })
    return () => { active = false }
  }, [key, t])
  const update = useCallback((patch: Partial<AndroidProfile>) => {
    const previous = current.current
    if (!previous) return
    writeRevision++
    const next = androidProfile(JSON.stringify({ ...previous, ...patch }), [previous.renderer])
    current.current = next
    setProfile(next)
    // Не закрепляем у экземпляра унаследованные значения, которые пользователь не менял.
    const values = { ...stored.current }
    for (const field of Object.keys(patch) as (keyof AndroidProfile)[]) values[field] = next[field]
    if (patch.scale !== undefined || patch.orientation !== undefined) values.resolutionMode = next.resolutionMode
    stored.current = values
    profileCache.set(key, { profile: next, stored: { ...values } })
    pendingWrite = pendingWrite.then(async () => {
      await window.electrobunAPI!.setSetting(key, JSON.stringify(values))
      if (current.current === next) setError("")
    }).catch(() => { if (current.current === next) setError(t("settings.androidErrors.save")) })
  }, [key, t])
  return { profile, update, error }
}

export function useGraphicsCapabilities() {
  const [device, setDevice] = useState<GraphicsCapabilities | undefined>(graphicsCache)
  useEffect(() => {
    let active = true
    void window.electrobunAPI?.getSetting(graphicsKey).then(raw => {
      if (!active || !raw) return
      try {
        const parsed = JSON.parse(raw) as GraphicsCapabilities
        graphicsCache = parsed
        setDevice(parsed)
      } catch {}
    }).catch(() => {})
    return () => { active = false }
  }, [])
  return device
}

function RendererGlyph({ children }: { children: ReactNode }) {
  return <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
}

const rendererIcons: Record<RendererId, ReactNode> = {
  opengles2: <RendererGlyph>
    <path d="M13 3l-8 11h15" />
    <path d="M13 3v18" />
    <path d="M16 10l4 4l-4 4" />
  </RendererGlyph>,
  opengles3: <IconTable />,
  gallium_virgl: <RendererGlyph>
    <rect x="5" y="5" width="14" height="14" rx="2" strokeDasharray="2.5 2.5" />
    <path d="M9 3v2M15 3v2M9 19v2M15 19v2M3 9h2M3 15h2M19 9h2M19 15h2" />
  </RendererGlyph>,
  opengles3_desktopgl_zink_kopper: <RendererGlyph>
    <path d="M12 2l4 5v10l-4 5l-4-5V7z" />
    <path d="M12 2v20" />
    <path d="M8 7l4 3l4-3" />
    <path d="M8 17l4-3l4 3" />
  </RendererGlyph>,
  opengles3_mobileglues: <RendererGlyph>
    <path d="M12 3l8 4.5v9l-8 4.5l-8-4.5v-9z" />
    <path d="M4 7.5l8 4.5l8-4.5" />
    <path d="M12 12v9" />
    <path d="M4 12.5c1.5 1.5 2.5-1 4 .5c1.5 1.5 2.5-1 4 .5c1.5-1.5 2.5 1 4-.5c1.5-1.5 2.5 1 4-.5" />
    <path d="M12 6.2l2.6 1.5l-2.6 1.5l-2.6-1.5z" />
  </RendererGlyph>,
  gallium_freedreno: <RendererGlyph>
    <rect x="5" y="5" width="14" height="14" rx="2" />
    <path d="M9 3v2M15 3v2M9 19v2M15 19v2M3 9h2M3 15h2M19 9h2M19 15h2" />
    <circle cx="12" cy="12" r="3.42" strokeWidth={1.5} />
    <path strokeWidth={1.5} d="M12 8.58a1.71 1.71 0 0 0 0 3.42a1.71 1.71 0 0 1 0 3.42" />
    <circle cx="12" cy="10.29" r="0.55" fill="currentColor" stroke="none" />
    <circle cx="12" cy="13.71" r="0.55" fill="currentColor" stroke="none" />
  </RendererGlyph>,
  gallium_panfrost: <RendererGlyph>
    <rect x="5" y="5" width="14" height="14" rx="2" />
    <path d="M9 3v2M15 3v2M9 19v2M15 19v2M3 9h2M3 15h2M19 9h2M19 15h2" />
    <path d="M12 8v8M8.5 10l7 4M8.5 14l7-4" />
  </RendererGlyph>,
}

export function AndroidRendererSection({ profile, update, device, version }: {
  profile: AndroidProfile
  update: (patch: Partial<AndroidProfile>) => void
  device?: GraphicsCapabilities
  version?: string
}) {
  const { t } = useTranslation()
  const choices: RendererId[] = device ? (version ? supportedRenderers(device, version, !!profile.mobileGlues.sfpewLayer) : deviceRenderers(device)) : []
  return <Panel title={t("settings.androidRenderer.title")} icon={<IconDeviceGamepad2 />} tone="blue" description={t("settings.androidRenderer.desc")}>
    {!device && <p className="rounded-xl border border-border bg-background/50 p-3 text-xs text-muted-foreground">{t("settings.androidRenderer.loading")}</p>}
    {device && choices.length === 0 && <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">{t("settings.androidRenderer.unavailable")}</p>}
    {device && !choices.includes(profile.renderer) && <p role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-500">{t("settings.androidRenderer.unsupported")}</p>}
    {choices.length > 0 && <div role="radiogroup" aria-label={t("settings.androidRenderer.title")} className="grid gap-2">
      {choices.map(id => {
        const spec = androidRenderers[id]
        const active = id === profile.renderer
        const gpuMismatch = device ? !rendererMatchesGpu(device, id) : false
        const component = device ? rendererComponentState(device, id) : null
        return <button key={id} type="button" role="radio" aria-checked={active} onClick={() => update({ renderer: id })}
          className={cn(
            "group flex w-full items-center gap-3 rounded-2xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60",
            active ? "border-primary/60 bg-primary/10" : "border-border bg-background/50 hover:border-primary/40 hover:bg-muted/40",
          )}>
          <span aria-hidden="true" className="flex shrink-0 items-center text-primary [&>svg]:size-5">{rendererIcons[id]}</span>
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-sm font-medium text-foreground">{spec.name}</span>
              {component && !component.installed && <span className="inline-flex items-center gap-1 rounded-md bg-muted/70 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                <IconPackage aria-hidden="true" className="size-3" />{t("settings.androidRenderer.componentDownload")}
              </span>}
              {gpuMismatch && <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-500">
                <IconAlertTriangle aria-hidden="true" className="size-3" />{t("settings.androidRenderer.gpuMismatch")}
              </span>}
            </span>
            <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">{t(`settings.androidRenderer.renderers.${id}`)}</span>
          </span>
          <span aria-hidden="true" className={cn(
            "flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors",
            active ? "border-primary bg-primary text-primary-foreground" : "border-border text-transparent group-hover:border-primary/50",
          )}>
            <IconCheck className="size-3.5" strokeWidth={2.5} />
          </span>
        </button>
      })}
    </div>}
    <p className="text-xs leading-relaxed text-muted-foreground">{t("settings.androidRenderer.note")}</p>
  </Panel>
}

const orientationOptions: { value: AndroidOrientation, key: string }[] = [
  { value: "sensorLandscape", key: "sensorLandscape" },
  { value: "landscape", key: "landscape" },
  { value: "sensorPortrait", key: "sensorPortrait" },
  { value: "portrait", key: "portrait" },
  { value: "sensor", key: "sensor" },
]

export function AndroidDisplaySection({ profile, update, device }: {
  profile: AndroidProfile
  update: (patch: Partial<AndroidProfile>) => void
  device?: GraphicsCapabilities
}) {
  const { t } = useTranslation()
  const rates = Array.from(new Set((device?.modes ?? []).map(mode => Math.round(mode.refreshRate * 10) / 10)))
    .filter(rate => rate > 0).sort((a, b) => a - b)
  const sizes = Array.from(new Set(["854x480", "1280x720", "1920x1080", ...(device?.modes ?? [])
    .filter(mode => mode.width > 0 && mode.height > 0 && Math.max(mode.width, mode.height) <= 4096)
    .flatMap(mode => [mode.width + "x" + mode.height, mode.height + "x" + mode.width])]))
  const hasCurrent = rates.includes(profile.refreshRate)
  const range = (field: "scale", label: string, min: number, max: number, step = 1, unit = "") =>
    <AndroidRange label={label} min={min} max={max} step={step} unit={unit} value={profile[field]} onChange={value => update({ [field]: value })} />
  return <Panel title={t("settings.resolution")} icon={<IconDeviceDesktop />} tone="blue" description={t("settings.androidDisplay.desc")}>
    <SettingsWindowRow title={t("settings.fullscreen")} description={t("settings.androidDisplay.fullscreenDesc")}>
      <SettingsSwitch label={t("settings.fullscreen")} checked={profile.fullscreen} onCheckedChange={fullscreen => update({ fullscreen })} />
    </SettingsWindowRow>

    <SettingsWindowRow title={t("settings.androidDisplay.resolutionMode")} description={t("settings.androidDisplay.desc")}>
      <Select value={profile.resolutionMode} onValueChange={value => update(value === "custom" ? {
          resolutionMode: "custom", resolutionWidth: profile.resolutionWidth || 1280, resolutionHeight: profile.resolutionHeight || 720,
        } : { resolutionMode: value as ResolutionMode })}>
        <SelectTrigger className="w-auto bg-input"><SelectValue /></SelectTrigger>
        <SelectContent>{["device", "custom", "percentage"].map(mode =>
          <SelectItem key={mode} value={mode}>{t("settings.androidDisplay." + mode)}</SelectItem>)}</SelectContent>
      </Select>
    </SettingsWindowRow>
    {profile.resolutionMode === "custom" && <Select value="" onValueChange={value => {
      const [resolutionWidth, resolutionHeight] = value.split("x").map(Number)
      update({ resolutionWidth, resolutionHeight })
    }}>
      <SelectTrigger className="w-full bg-input"><SelectValue placeholder={t("settings.resolution")} /></SelectTrigger>
      <SelectContent>{sizes.map(size => <SelectItem key={size} value={size}>{size.replace("x"," × ")}</SelectItem>)}</SelectContent>
    </Select>}
    {profile.resolutionMode === "percentage" ? range("scale", t("settings.androidDisplay.scale"), 25, 300, 5, "%") : profile.resolutionMode === "custom" && (
      <div className="grid grid-cols-2 gap-3">
        <label className="grid gap-1"><span>{t("settings.androidDisplay.width")}</span>
          <input type="number" min={320} max={4096} step={1} value={profile.resolutionWidth || ""} placeholder="1280"
            className="rounded-lg border border-border bg-input px-3 py-2 text-foreground"
            onChange={event => update({ resolutionWidth: Number.parseInt(event.target.value, 10) || 0 })} /></label>
        <label className="grid gap-1"><span>{t("settings.androidDisplay.height")}</span>
          <input type="number" min={240} max={4096} step={1} value={profile.resolutionHeight || ""} placeholder="720"
            className="rounded-lg border border-border bg-input px-3 py-2 text-foreground"
            onChange={event => update({ resolutionHeight: Number.parseInt(event.target.value, 10) || 0 })} /></label>
      </div>
    )}
    <label className="grid gap-2">
      <span>{t("settings.androidDisplay.refreshRate")}</span>
      <Select value={profile.refreshRate || profile.requestMaxRefreshRate ? String(profile.refreshRate) : "system"} onValueChange={value => update({ refreshRate: Number(value) || 0, requestMaxRefreshRate: value === "0" })}>
        <SelectTrigger className="w-full rounded-xl border-border bg-input text-foreground"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="system">{t("settings.androidDisplay.device")}</SelectItem>
          <SelectItem value="0">{t("settings.androidDisplay.refreshAuto")}{device?.refreshRate ? ` (${Math.round(device.refreshRate)} Hz)` : ""}</SelectItem>
          {rates.map(rate => <SelectItem key={rate} value={String(rate)}>{rate} Hz</SelectItem>)}
          {profile.refreshRate > 0 && !hasCurrent && <SelectItem value={String(profile.refreshRate)}>{profile.refreshRate} Hz ({t("settings.androidDisplay.unsupportedRate")})</SelectItem>}
        </SelectContent>
      </Select>
      <small className="text-muted-foreground">{t("settings.androidDisplay.refreshRateDesc")}</small>
    </label>
    {profile.resolutionMode !== "device" && <label className="grid gap-2">
      <span>{t("settings.androidDisplay.orientation")}</span>
      <Select value={profile.orientation} onValueChange={value => update({ orientation: value as AndroidOrientation })}>
        <SelectTrigger className="w-full rounded-xl border-border bg-input text-foreground"><SelectValue /></SelectTrigger>
        <SelectContent>
          {orientationOptions.map(option => <SelectItem key={option.value} value={option.value}>{t(`settings.androidDisplay.orientations.${option.key}`)}</SelectItem>)}
        </SelectContent>
      </Select>
    </label>}
    <SettingsWindowRow title={t("settings_game_graphics_api_title")} description={t("settings_game_graphics_api_summary")}>
      <Select value={profile.graphicsApi} onValueChange={value => update({ graphicsApi: value as AndroidProfile["graphicsApi"] })}>
        <SelectTrigger className="w-auto bg-input"><SelectValue /></SelectTrigger>
        <SelectContent>{graphicsApis.map(api => <SelectItem key={api} value={api} disabled={api === "VULKAN" && !device?.vulkan}>
          {api.startsWith("DEFAULT") ? t("settings_game_graphics_api_" + api.toLowerCase()) : api === "VULKAN" ? "Vulkan" : "OpenGL"}
        </SelectItem>)}</SelectContent>
      </Select>
    </SettingsWindowRow>
  </Panel>
}

export function AndroidPerformanceSection({ profile, update }: {
  profile: AndroidProfile
  update: (patch: Partial<AndroidProfile>) => void
}) {
  const { t } = useTranslation()
  const [runtimes, setRuntimes] = useState<Awaited<ReturnType<NonNullable<Window["electrobunAPI"]>["androidJavaList"]>>>([])
  useEffect(() => {
    let active = true
    void window.electrobunAPI?.androidJavaList().then(items => { if (active) setRuntimes(items) }).catch(() => {})
    return () => { active = false }
  }, [])
  return <Panel title={t("settings.androidPerformance.title")} icon={<IconGauge />} tone="amber">
    <SettingsWindowRow title={t("settings.androidPerformance.java")} description={t("settings.androidPerformance.javaDesc")}>
      <Select value={profile.java} onValueChange={value => update({ java: value as AndroidProfile["java"] })}>
        <SelectTrigger className="w-auto bg-input"><SelectValue /></SelectTrigger>
        <SelectContent>{androidJavaVersions.map(version => <SelectItem key={version} value={version}>
          {version === "auto" ? t("settings.androidPerformance.javaAuto") : `Java ${version}`}
        </SelectItem>)}
          {runtimes.filter(item => !item.managed).map(item => <SelectItem key={item.name} value={item.name}>Java {item.version} · {item.name}</SelectItem>)}
          {profile.java.startsWith("custom-") && !runtimes.some(item => item.name === profile.java) && <SelectItem value={profile.java} disabled>{profile.java} · {t("settings.androidJava.missing")}</SelectItem>}
        </SelectContent>
      </Select>
    </SettingsWindowRow>
    <AndroidRange label={t("settings.androidPerformance.cores")} min={1} max={8} value={profile.cores} onChange={cores => update({ cores })} />
    <ToggleRow label={t("settings.androidPerformance.serial")} checked={profile.serial} onCheckedChange={serial => update({ serial })} />
    <ToggleRow label={t("settings.androidPerformance.shaders")} checked={profile.shaders} onCheckedChange={shaders => update({ shaders })} />
    <ToggleRow label={t("settings.androidPerformance.sustained")} checked={profile.sustained} onCheckedChange={checked => update({ sustained: checked })} />
    <AndroidRange label={t("settings.androidPerformance.mipmap")} min={0} max={4} value={profile.mipmap} onChange={mipmap => update({ mipmap })} />
  </Panel>
}

export function AndroidMemorySection({ profile, update }: {
  profile: AndroidProfile
  update: (patch: Partial<AndroidProfile>) => void
}) {
  const { t } = useTranslation()
  const mode = profile.memoryMode
  return <section data-settings-tone="amber" className="settings-color-panel settings-memory-panel launcher-settings-panel space-y-3 p-4">
    <h3 className="launcher-settings-heading flex items-center gap-2 font-semibold text-foreground">
      <span aria-hidden="true" className="flex shrink-0 items-center text-primary"><IconCpu className="size-4" /></span>
      {t("settings.ram")}
    </h3>
    <MemorySettings
      mode={mode}
      min={profile.memoryMin}
      max={mode === "slider" ? `${profile.memory}M` : profile.memoryMax}
      permGen={profile.permGen}
      onModeChange={next => {
        if (next === mode) return
        if (next === "manual") update({ memoryMode: "manual", memoryMax: mbToMemory(profile.memory) })
        else update({ memoryMode: "slider" })
      }}
      onChange={(field, value) => {
        if (field === "memoryMax") {
          const size = normalizeMemorySize(value)
          update(size ? { memoryMax: value, memory: memoryToMb(size) } : { memoryMax: value })
        } else if (field === "memoryMin") update({ memoryMin: value })
        else update({ permGen: value })
      }}
      normalize={(_field, raw) => normalizeMemorySize(raw) ?? raw.trim()}
    />
  </section>
}

const imeKeys: Record<string,number> = {
  ...Object.fromEntries(Array.from({length:12},(_,i) => [`F${i+1}`,131+i])),
  ...Object.fromEntries(Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', (k,i) => [`Key${k}`,29+i])),
  ...Object.fromEntries(Array.from('0123456789', (k,i) => [`Digit${k}`,7+i])),
  Space:62, Enter:66, Tab:61, Backspace:67, Escape:111, AltLeft:57, AltRight:58, ShiftLeft:59, ShiftRight:60,
  ControlLeft:113, ControlRight:114, CapsLock:115, Insert:124, Delete:112, Backquote:68, Backslash:73,
  ArrowUp:19, ArrowDown:20, ArrowLeft:21, ArrowRight:22, Home:122, End:123, PageUp:92, PageDown:93,
}

export function AndroidControlsSection({ profile, update }: {
  profile: AndroidProfile
  update: (patch: Partial<AndroidProfile>) => void
}) {
  const { t } = useTranslation()
  const title = (key: string) => t("settings.androidControls." + key)
  const [shape,setShape] = useState('Arrow')
  const point = profile.cursorHotspots[shape]
  const setPoint = (next:number[]) => update({cursorHotspots:{...profile.cursorHotspots,[shape]:next}})
  const [listening,setListening] = useState(false)
  useEffect(() => {
    if (!listening) return
    function capture(event: KeyboardEvent) {
      if (event.repeat || !imeKeys[event.code]) return
      event.preventDefault()
      event.stopPropagation()
      update({physicalKeyImeCode:imeKeys[event.code]})
      setListening(false)
    }
    window.addEventListener('keydown',capture,true)
    return () => window.removeEventListener('keydown',capture,true)
  }, [listening,update])
  const description = (key: string) => t("settings.androidControls." + key + "Desc", { defaultValue: "" })
  const toggle = (
    key: "physicalMouseMode" | "sdlAutoShowIme" | "imeMagnifierAutoShow" | "hideMouse" | "enableMouseClick" | "gestureControl" | "gyroscopeControl" | "gyroscopeSmoothing" | "gyroscopeInvertX" | "gyroscopeInvertY" | "touchController",
    disabled = false,
  ) => (
    <SettingsWindowRow title={title(key)} description={description(key)}>
      <SettingsSwitch disabled={disabled} checked={profile[key]} label={title(key)} onCheckedChange={value => update({ [key]: value })} />
    </SettingsWindowRow>
  )
  const range = (
    key: "lookSensitivity" | "buttonScale" | "controlsOpacity" | "mouseSize" | "cursorSensitivity" | "mouseCaptureSensitivity" | "mouseLongPressDelay" |
      "gestureLongPressDelay" | "gyroscopeSensitivity" | "gyroscopeSampleRate" | "gyroscopeSmoothingWindow",
    min: number, max: number, unit = "%", step = 1,
  ) => {
    const label = key === "lookSensitivity" ? t("settings.androidControls.sensitivity")
      : key === "buttonScale" ? t("settings.androidControls.buttonScale")
      : key === "controlsOpacity" ? t("settings.androidControls.opacity") : title(key)
    const hint = description(key)
    return <div className="grid min-w-0 gap-2">
      <div>
        <div className="text-sm font-medium text-foreground">{label}</div>
        {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
      </div>
      <MemorySlider min={min} max={max} step={step} unit={unit} hideBounds value={profile[key]} onChange={value => update({ [key]: value })} />
    </div>
  }
  const choice = (key: "gestureTapMouseAction" | "gestureLongPressMouseAction" | "slide", options: string[]) => (
    <SettingsWindowRow title={title(key)} description={description(key)}>
      <Select disabled={key !== "slide" && !profile.gestureControl} value={String(Number(profile[key]))}
        onValueChange={value => update({ [key]: key === "slide" ? value === "1" : Number(value) })}>
        <SelectTrigger className="bg-input text-foreground"><SelectValue /></SelectTrigger>
        <SelectContent>{options.map((option, i) => <SelectItem key={option} value={String(i)}>{title(option)}</SelectItem>)}</SelectContent>
      </Select>
    </SettingsWindowRow>
  )
  return <>
    <Panel title={t("settings.androidControls.title")} icon={<IconDeviceGamepad className="size-4 text-primary" />}>
      <SettingsWindowRow title={t("settings.androidControls.enabled")} description={t("settings.androidControls.desc")}>
        <SettingsSwitch label={t("settings.androidControls.enabled")} checked={profile.controlsEnabled} onCheckedChange={controlsEnabled => update({ controlsEnabled })} />
      </SettingsWindowRow>
      {toggle("touchController")}
      {range("lookSensitivity", 25, 300)}
      {range("buttonScale", 50, 200, "%", 5)}
      {range("controlsOpacity", 20, 100, "%", 5)}
      <p className="text-xs text-muted-foreground">{t("settings.androidControls.layoutsHint")}</p>
    </Panel>
    <Panel title={t("settings.androidControls.mouse")} icon={<IconMouse className="size-4 text-primary" />}>
      <div className="divide-y divide-border">
        {toggle('physicalMouseMode')}
        {choice("slide", ["tap", "swipe"])}
        <SettingsWindowRow title={title('block')} description={description('block')}>
          <Select value={profile.mouseTouchBlockMode} onValueChange={mouseTouchBlockMode => update({mouseTouchBlockMode})}>
            <SelectTrigger aria-label={title('block')}><SelectValue /></SelectTrigger>
            <SelectContent>{['NONE','LEFT','RIGHT'].map(value => <SelectItem key={value} value={value}>{title('block'+value)}</SelectItem>)}</SelectContent>
          </Select>
        </SettingsWindowRow>
        {toggle("hideMouse", profile.slide)}
        {toggle("enableMouseClick", !profile.slide)}
      </div>
      {range("mouseSize", 5, 50, "dp")}
      {range("cursorSensitivity", 25, 300)}
      {range('mouseCaptureSensitivity', 25, 300)}
      {range("mouseLongPressDelay", 100, 1000, "ms")}
      <SettingsWindowRow title={title('hotspot')} description={description('hotspot')}>
        <Select value={shape} onValueChange={setShape}>
          <SelectTrigger aria-label={title('hotspot')}><SelectValue /></SelectTrigger>
          <SelectContent>{Object.keys(cursorDefaults).map(key => <SelectItem key={key} value={key}>{title('cursor'+key)}</SelectItem>)}</SelectContent>
        </Select>
      </SettingsWindowRow>
      <div className="grid grid-cols-[6rem_1fr] items-center gap-4">
        <button type="button" aria-label={title('hotspot')} className="relative grid aspect-square place-items-center rounded-xl border border-border bg-muted text-6xl" onClick={e => {
          if (!e.detail) return
          const r = e.currentTarget.getBoundingClientRect()
          setPoint([Math.round((e.clientX-r.left)*100/r.width),Math.round((e.clientY-r.top)*100/r.height)])
        }}>
          <span aria-hidden>{{Arrow:'↖',Hand:'☝︎',IBeam:'Ⅰ',CrossHair:'⊕',ResizeNS:'↕',ResizeEW:'↔',ResizeAll:'✥',NotAllowed:'⊘'}[shape]}</span>
          <span className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background bg-primary" style={{left:point[0]+'%',top:point[1]+'%'}} />
        </button>
        <div className="grid min-w-0 gap-2">
          {['X','Y'].map((axis,index) => <AndroidRange key={axis} label={axis} min={0} max={100} step={1} unit="%" value={point[index]} onChange={n => setPoint(point.map((v,i)=>i===index?n:v))} />)}
          <button type="button" className="justify-self-end text-xs text-primary" onClick={()=>setPoint(cursorDefaults[shape])}>{t('themeEditor.reset')}</button>
        </div>
      </div>
    </Panel>
    <Panel title={title('keyboard')} icon={<IconKeyboard />}>
      <SettingsWindowRow title={title('imeKey')} description={description('imeKey')}>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={padButton} aria-pressed={listening} onClick={()=>setListening(!listening)}>{listening ? title('pressKey') : Object.keys(imeKeys).find(k=>imeKeys[k]===profile.physicalKeyImeCode) ?? title('bindKey')}</button>
          <button type="button" className={padButton} onClick={()=>{setListening(false);update({physicalKeyImeCode:0})}}>{t('themeEditor.reset')}</button>
        </div>
      </SettingsWindowRow>
      {toggle('sdlAutoShowIme')}
      {toggle('imeMagnifierAutoShow')}
    </Panel>
    <Panel title={t("settings.androidControls.gestures")} icon={<IconHandFinger className="size-4 text-primary" />}>
      {toggle("gestureControl")}
      <fieldset className="grid min-w-0 gap-3 disabled:opacity-50" disabled={!profile.gestureControl}>
        <div className="divide-y divide-border">
          {choice("gestureTapMouseAction", ["left", "right"])}
          {choice("gestureLongPressMouseAction", ["left", "right"])}
        </div>
        {range("gestureLongPressDelay", 100, 1000, "ms")}
      </fieldset>
    </Panel>
    <Panel title={t("settings.androidControls.gyroscope")} icon={<IconDeviceMobileRotated className="size-4 text-primary" />}>
      {toggle("gyroscopeControl")}
      <fieldset className="grid min-w-0 gap-3 disabled:opacity-50" disabled={!profile.gyroscopeControl}>
        {range("gyroscopeSensitivity", 25, 300)}
        {range("gyroscopeSampleRate", 5, 50, "ms")}
        {toggle("gyroscopeSmoothing")}
        <fieldset className="min-w-0 disabled:opacity-50" disabled={!profile.gyroscopeSmoothing}>
          {range("gyroscopeSmoothingWindow", 2, 10, "")}
        </fieldset>
        <div className="divide-y divide-border">
          {toggle("gyroscopeInvertX")}
          {toggle("gyroscopeInvertY")}
        </div>
      </fieldset>
    </Panel>
  </>
}

export const gamepadTokens = ["A", "B", "X", "Y", "LB", "RB", "LT", "RT", "START", "SELECT", "THUMBL", "THUMBR", "DPAD_UP", "DPAD_DOWN", "DPAD_LEFT", "DPAD_RIGHT"] as const

const gamepadTokenLabels: Record<string, string> = {
  THUMBL: "L3", THUMBR: "R3",
  DPAD_UP: "D-Pad ↑", DPAD_DOWN: "D-Pad ↓", DPAD_LEFT: "D-Pad ←", DPAD_RIGHT: "D-Pad →",
}
const padButton = "min-h-10 rounded-lg border border-border bg-background px-3 text-xs text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 aria-pressed:border-primary aria-pressed:text-foreground"

export const gamepadActions: { value: string, key: string }[] = [
  { value: "jump", key: "jump" },
  { value: "sneak", key: "sneak" },
  { value: "sprint", key: "sprint" },
  { value: "attack", key: "attack" },
  { value: "use", key: "use" },
  { value: "pick", key: "pick" },
  { value: "inventory", key: "inventory" },
  { value: "chat", key: "chat" },
  { value: "pause", key: "pause" },
  { value: "drop", key: "drop" },
  { value: "swap", key: "swap" },
]

export function AndroidGamepadSection({ profile, update, device }: {
  profile: AndroidProfile
  update: (patch: Partial<AndroidProfile>) => void
  device?: GraphicsCapabilities
}) {
  const { t } = useTranslation()
  const [connected, setConnected] = useState<GraphicsCapabilities["gamepads"]>()
  const [testing, setTesting] = useState(false)
  const [readings, setReadings] = useState<string[]>([])
  useEffect(() => {
    let active = true
    let timeout: ReturnType<typeof setTimeout>
    async function refresh() {
      try {
        const raw = await window.electrobunAPI?.getSetting("android.graphics.controllers")
        if (active && raw) setConnected(JSON.parse(raw).gamepads)
      } catch { /* При недоступном мосте остаётся последний список устройств. */ }
      if (active) timeout = setTimeout(refresh, 1500)
    }
    void refresh()
    return () => { active = false; clearTimeout(timeout) }
  }, [])
  useEffect(() => {
    if (!testing) return
    const timer = setInterval(() => {
      const pads = Array.from(navigator.getGamepads?.() ?? [])
      setReadings(pads.flatMap(pad => pad?.connected ? [
        pad.id + " · " + pad.buttons.map((b,i) => b.pressed ? "B" + i : "").filter(Boolean).join(" ")
        + " · " + pad.axes.map((v,i) => "A" + i + " " + v.toFixed(2)).join("  ")
      ] : []))
    }, 80)
    return () => clearInterval(timer)
  }, [testing])
  const devices = connected ?? device?.gamepads ?? []
  return <>
    <Panel title={t("settings.androidGamepad.connection")} icon={<IconPlugConnected />} tone="blue" description={t("settings.androidGamepad.desc")}>
      <div className="grid gap-2">
        <span className="text-xs font-medium text-muted-foreground">{t("settings.androidGamepad.devices")}</span>
        <Select value={profile.gamepadDevice || "all"} onValueChange={id => {
          const next = switchController(profile, id === "all" ? "" : id)
          update(Object.fromEntries(Object.entries(next).filter(([key]) => key.startsWith("gamepad") || key === "swapSticks")))
        }}>
          <SelectTrigger className="w-full rounded-xl border-border bg-input text-foreground">
            <span className="flex min-w-0 items-center gap-2">
              <IconDeviceGamepad2 aria-hidden="true" className="size-4 shrink-0 text-primary" />
              <SelectValue />
            </span>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("settings.androidGamepad.all")}</SelectItem>
            {devices.filter(d => d.descriptor).map(d => <SelectItem key={d.id} value={d.descriptor!}>{d.name}</SelectItem>)}
            {profile.gamepadDevice && !devices.some(d => d.descriptor === profile.gamepadDevice) &&
              <SelectItem value={profile.gamepadDevice} disabled>{t("settings.androidGamepad.offline")}</SelectItem>}
          </SelectContent>
        </Select>
        <div className="flex flex-wrap gap-1.5">
          {devices.length > 0 ? devices.map(d => <span key={d.id} className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border bg-background/60 px-2.5 py-1 text-[11px] text-muted-foreground">
            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-primary" />
            <span className="truncate">{d.name}</span>
          </span>) : <span className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-border px-2.5 py-1 text-[11px] text-muted-foreground">
            <IconPlugConnectedX aria-hidden="true" className="size-3.5" />{t("settings.androidGamepad.noDevices")}
          </span>}
        </div>
      </div>
      <div className="rounded-xl border border-border bg-background/50 p-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-medium text-foreground">{t("settings.androidGamepad.test")}</div>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{t("settings.androidGamepad.testHelp")}</p>
          </div>
          <SettingsSwitch label={t("settings.androidGamepad.test")} checked={testing} onCheckedChange={setTesting} />
        </div>
        {testing && <output className="mt-3 block max-h-36 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-muted/30 p-2.5 font-mono text-[11px] leading-relaxed text-primary">{readings.join("\n") || "—"}</output>}
      </div>
    </Panel>

    <Panel title={t("settings.androidGamepad.sticks")} icon={<IconAdjustmentsHorizontal />} tone="amber">
      <ToggleRow label={t("settings.androidGamepad.enabled")} checked={profile.gamepadEnabled} onCheckedChange={checked => update({ gamepadEnabled: checked })} />
      <ToggleRow label={t('settings.androidGamepad.direct')} checked={profile.gamepadDirect} onCheckedChange={gamepadDirect => update({ gamepadDirect })} />
      {profile.gamepadDirect ? <p className="text-xs text-muted-foreground">{t('settings.androidGamepad.directHelp')}</p> : <>
      <AndroidRange label={t('settings.androidGamepad.scale')} min={50} max={200} step={5} unit="%" value={profile.gamepadDeadzoneScale} onChange={gamepadDeadzoneScale => update({ gamepadDeadzoneScale })} />
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="text-sm font-medium text-foreground">{t("settings.androidControls.swapSticks")}</div>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{t(profile.swapSticks ? "settings.androidControls.rightStick" : "settings.androidControls.leftStick")}</p>
        </div>
        <Select value={profile.swapSticks ? "rightStick" : "leftStick"} onValueChange={key => update({ swapSticks: key === "rightStick" })}>
          <SelectTrigger className="w-full rounded-lg border-border bg-input text-foreground sm:w-52"><SelectValue /></SelectTrigger>
          <SelectContent>{["leftStick","rightStick"].map(key => <SelectItem key={key} value={key}>{t("settings.androidControls." + key)}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <AndroidRange label={t("settings.androidControls.camera")} min={25} max={300} step={5} unit="%" value={profile.gamepadSensitivity} onChange={value => update({ gamepadSensitivity: value })} />
      <AndroidRange label={t("settings.androidControls.gamepadCursorSensitivity")} min={25} max={300} step={5} unit="%" value={profile.gamepadCursorSensitivity} onChange={value => update({ gamepadCursorSensitivity: value })} />
      <div className="grid gap-2 sm:grid-cols-2">
        <ToggleRow label={t("settings.androidGamepad.invertX")} checked={profile.gamepadInvertX} onCheckedChange={value => update({ gamepadInvertX: value })} />
        <ToggleRow label={t("settings.androidGamepad.invertY")} checked={profile.gamepadInvertY} onCheckedChange={value => update({ gamepadInvertY: value })} />
      </div>
      </>}
    </Panel>

    {!profile.gamepadDirect && <PadEditor key={JSON.stringify([profile.gamepadDevice,profile.gamepadPreset])} profile={profile} update={update} playstation={/playstation|dualshock|dualsense/i.test(devices.find(d => d.descriptor === profile.gamepadDevice)?.name ?? "")} />}
  </>
}

function PadEditor({profile, update, playstation}: {profile: AndroidProfile, update: (patch: Partial<AndroidProfile>) => void, playstation: boolean}) {
  const {t} = useTranslation()
  const [mode,setMode] = useState<'game'|'menu'|'hardware'>('game')
  const [edit,setEdit] = useState('')
  const [draft,setDraft] = useState<string[]>([])
  const [name,setName] = useState('')
  const [deleting,setDeleting] = useState(false)
  const presets = profile.gamepadPresets
  const active = Object.hasOwn(presets,profile.gamepadPreset) ? profile.gamepadPreset : ''
  const bindings = padBindings(profile)
  const hardware = mode === 'hardware'
  const defaults = mode === 'game' ? defaultGamepadMapping : defaultMenuMapping
  const labels: Record<string,string> = {
    ...Object.fromEntries(gamepadActions.map(({value,key}) => [value,t('settings.androidGamepad.actions.'+key)])),
    scrollUp:t('settings.androidGamepad.scrollUp'),scrollDown:t('settings.androidGamepad.scrollDown'),none:'—',
  }
  const label = (key:string) => Object.hasOwn(labels,key) ? labels[key] : key
  const tokenLabel = (token: string) => (playstation ? ({ A: "✕", B: "○", X: "□", Y: "△", LB: "L1", RB: "R1", LT: "L2", RT: "R2" } as Record<string, string>)[token] : undefined) ?? gamepadTokenLabels[token] ?? token
  function bind(token:string,value:string) {
    if (mode === 'hardware') return update({gamepadHardware:{...profile.gamepadHardware,[token]:value}})
    const next = {...bindings[mode],[token]:value}
    if (active) update({gamepadPresets:{...presets,[active]:{...bindings,[mode]:next}}})
    else update(mode === 'game' ? {gamepadMapping:next} : {gamepadMenuMapping:next})
    setEdit('')
  }
  const trimmed = name.trim()
  const duplicate = trimmed === 'default' || Object.hasOwn(presets,trimmed)
  return <Panel title={t("settings.androidGamepad.mapping")} icon={<IconKeyboard />} tone="violet" description={t("settings.androidGamepad.mappingDesc")}>
      <div className="grid grid-cols-3 gap-1">
        {(['game','menu','hardware'] as const).map(key => <button type="button" className={padButton} key={key} aria-pressed={mode===key} onClick={() => {setMode(key);setEdit('');setDeleting(false)}}>
          {t(key==='game'?'settings.androidControls.inGame':key==='menu'?'settings.androidControls.inMenu':'settings.androidGamepad.hardware')}
        </button>)}
      </div>
      {hardware ? <button type="button" className={padButton} onClick={() => update({gamepadHardware:{}})}>{t('buildDetail.resetAll')}</button> : <>
        <div className="flex flex-wrap gap-2">
          <Select value={active || 'default'} onValueChange={id => update({gamepadPreset:id==='default'?'':id})}>
            <SelectTrigger aria-label={t('settings.androidLayouts.name')} className="min-w-0 flex-1"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="default">{t('launcherNews.resetDefault')}</SelectItem>
              {Object.keys(presets).map(id => <SelectItem value={id} key={id}>{id}</SelectItem>)}
            </SelectContent>
          </Select>
          {active && <button type="button" className={padButton+' text-destructive'} onClick={() => {
            if (!deleting) return setDeleting(true)
            const remaining = {...presets}
            delete remaining[active]
            update({gamepadPreset:'',gamepadPresets:remaining})
          }}>{t('settings.androidLayouts.remove')}{deleting && ` «${active}»?`}</button>}
          {deleting && <button type="button" className={padButton} onClick={() => setDeleting(false)}>{t('common.cancel')}</button>}
        </div>
        <div className="flex gap-2">
          <input className={padButton+' min-w-0 flex-1'} maxLength={48} placeholder={t('settings.androidLayouts.newName')} value={name} onChange={e => setName(e.target.value)} />
          <button type="button" className={padButton} disabled={!trimmed || duplicate} onClick={() => update({gamepadPreset:trimmed,gamepadPresets:{...presets,[trimmed]:bindings}})}>{t('settings.androidLayouts.duplicate')}</button>
        </div>
        {duplicate && <p role="alert" className="text-xs text-destructive">{t('settings.androidGamepad.duplicate')}</p>}
      </>}
      <div className="grid gap-2">
        {gamepadTokens.map(token => {
          const value = mode==='hardware' ? profile.gamepadHardware[token] ?? token : bindings[mode][token]
          return <div key={token} className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-2 rounded-xl border border-border bg-background/50 p-2">
          <span aria-label={tokenLabel(token)} title={tokenLabel(token)} className="inline-flex size-10 items-center justify-center">
            <GamepadButtonIcon token={token} playstation={playstation} />
          </span>
          {hardware ? <Select value={value} onValueChange={v => bind(token,v)}>
            <SelectTrigger aria-label={token}><SelectValue /></SelectTrigger>
            <SelectContent>{gamepadTokens.map(id => <SelectItem key={id} value={id}>{tokenLabel(id)}</SelectItem>)}</SelectContent>
          </Select> : <button type="button" aria-expanded={edit===token} className={padButton+' truncate text-left'} onClick={() => {
            setEdit(edit===token?'':token); setDraft(value==='none'?[]:value.split('+'))
          }}>{value.split('+').map(label).join(' + ')}</button>}
          <button type="button" className={padButton} aria-label={t('themeEditor.reset')+' '+token} onClick={() => bind(token,hardware?token:defaults[token])}>↺</button>
          {edit===token && <div className="col-span-full grid gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs"><strong className="flex-1 break-words">{draft.map(label).join(' + ') || '—'}</strong>
              <button type="button" className={padButton} onClick={() => setDraft([])}>{t('settings.androidGamepad.clear')}</button>
              <button type="button" className={padButton} onClick={() => setEdit('')}>{t('common.cancel')}</button>
              <button type="button" className={padButton+' text-primary'} onClick={() => bind(token,draft.join('+') || 'none')}>{t('common.save')}</button>
            </div>
            <div className="flex max-h-56 flex-wrap gap-1 overflow-y-auto">
              {[...Object.keys(labels).filter(k=>k!=='none'),...Object.keys(padKeyboard)].map(k => <button key={k} type="button" className={padButton} aria-pressed={draft.includes(k)} onClick={() => setDraft(prev => prev.includes(k)?prev.filter(v=>v!==k):[...prev,k])}>{label(k)}</button>)}
            </div>
          </div>}
        </div>})}
      </div>
    </Panel>
}

/** Выбор раскладки для конкретного экземпляра (ID сборки). */
export function AndroidLayoutAssignment({ buildId }: { buildId: string }) {
  const { t } = useTranslation()
  const [layouts, setLayouts] = useState(() => readControlLayouts(null))
  const [assignments, setAssignments] = useState<Record<string, string>>({})
  const [value, setValue] = useState("")
  useEffect(() => {
    let active = true
    const api = window.electrobunAPI
    if (!api) return
    void Promise.all([
      api.getSetting("android.control.layouts"),
      api.getSetting("android.control.assignments"),
    ]).then(([layoutsRaw, assignmentsRaw]) => {
      if (!active) return
      const list = readControlLayouts(layoutsRaw)
      const map = readControlAssignments(assignmentsRaw)
      setLayouts(list)
      setAssignments(map)
      setValue(list.some(layout => layout.id === map[buildId]) ? map[buildId] : "default")
    }).catch(() => {})
    return () => { active = false }
  }, [buildId])
  async function select(next: string) {
    setValue(next)
    const map = { ...assignments }
    if (next === "default") delete map[buildId]
    else map[buildId] = next
    setAssignments(map)
    await window.electrobunAPI?.setSetting("android.control.assignments", JSON.stringify(map))
  }
  return <Panel title={t("settings.androidLayouts.instanceTitle")} icon={<IconLayoutGrid />} tone="violet" description={t("settings.androidLayouts.instanceDesc")}>
    <Select value={value} onValueChange={value => void select(value)}>
      <SelectTrigger className="w-full rounded-xl border-border bg-input text-foreground"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="default">{t("settings.androidLayouts.useDefault")}</SelectItem>
        {layouts.map(layout => <SelectItem key={layout.id} value={layout.id}>{layout.builtin && layout.id === 'xneon-left-handed' ? t('settings.androidLayouts.leftHanded') : layout.builtin && layout.id === 'xneon-compact' ? t('settings.androidLayouts.compact') : layout.name}</SelectItem>)}
      </SelectContent>
    </Select>
  </Panel>
}
