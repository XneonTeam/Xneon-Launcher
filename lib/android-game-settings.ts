import mobileGluesSpec from "./android-mobileglues.json"
import templateLayout from "./android-default-layout.json"
import { rendererComponentOf } from "./android-components"
/**
 * Настройки Android-игры.
 *
 * Один профиль хранится в `android.game.<id>` (id экземпляра или `default`).
 * Глобальный профиль `default` задаёт значения по умолчанию для экземпляров,
 * у которых своё значение ещё не выбрано.
 */

export type ResolutionMode = "device" | "percentage" | "custom"
export type AndroidOrientation = "sensorLandscape" | "landscape" | "sensorPortrait" | "portrait" | "sensor"
/** Выбранная версия Java для Android: `auto` — минимально подходящая сборке. */
export const androidJavaVersions = ["auto", "8", "17", "21", "25"] as const
export type AndroidJavaVersion = string
export function androidJavaSelection(value: unknown): string {
  const text = String(value ?? "")
  if (androidJavaVersions.some(version => version === text)) return text
  if (/^jre-(8|17|21|25)$/.test(text)) return text.slice(4)
  return /^custom-[a-f0-9-]{36}$/.test(text) ? text : "auto"
}
export type ControlAction =
  | "gui" | "ime"
  | "look"
  | "joystick"
  | "key"
  | "attack"
  | "use"
  | "pick"
  | "jump"
  | "sneak"
  | "sprint"
  | "inventory"
  | "chat"
  | "pause"
  | "drop"
  | "swap"
  | "hotbar"

export interface AndroidRenderer {
  name: string
  /** Библиотека, которую загружает GameActivity. */
  library: string
  /** EGL-библиотека для POJAVEXEC_EGL. */
  egl?: string
  /** OSMesa-совместимый libOSMesa*, которому нужен LIB_MESA_NAME. */
  mesa?: boolean
  /** Zink: LIB_MESA_NAME + MESA_LOADER_DRIVER_OVERRIDE. */
  zink?: boolean
  /** Минимальная версия Minecraft, если рендерер не работает на старых. */
  minVersion?: string
  maxVersion?: string
  /** Дополнительные нативные библиотеки, без которых вариант не показывается. */
  requires: string[]
  /** Минимальный OpenGL ES. */
  gles: number
  /** Для чего предназначен драйвер (подсказка в настройках). */
  gpu?: "adreno" | "mali" | "any"
  env?: Record<string, string>
}

export const androidRendererIds = [
  "opengles2",
  "opengles3",
  "gallium_virgl",
  "opengles3_desktopgl_zink_kopper",
  "opengles3_mobileglues",
  "gallium_freedreno",
  "gallium_panfrost",
] as const

export type RendererId = typeof androidRendererIds[number]

export const androidRenderers: Record<RendererId, AndroidRenderer> = {
  opengles2: {
    name: "GL4ES",
    library: "libgl4es_114.so",
    mesa: false,
    maxVersion: "1.21.4",
    requires: ["libgl4es_114.so"],
    gles: 0x20000,
    gpu: "any",
  },
  opengles3: {
    name: "Krypton Wrapper",
    library: "libng_gl4es.so",
    mesa: false,
    requires: ["libng_gl4es.so"],
    gles: 0x30000,
    gpu: "any",
    env: { LIBGL_USE_MC_COLOR: "1", LIBGL_GL: "31", LIBGL_ES: "3", LIBGL_NORMALIZE: "1", LIBGL_NOERROR: "1" },
  },
  gallium_virgl: {
    name: "VirGL",
    library: "libOSMesa_2121.so",
    mesa: true,
    requires: ["libOSMesa_2121.so", "libvirgl_test_server.so"],
    gles: 0x30000,
    gpu: "any",
  },
  opengles3_desktopgl_zink_kopper: {
    name: "Kopper Zink",
    library: "libglxshim.so",
    egl: "libEGL_mesa.so",
    mesa: true,
    zink: true,
    requires: ["libglxshim.so", "libEGL_mesa.so", "libzink_dri.so", "libglapi.so", "libcutils.so"],
    gles: 0x30000,
    gpu: "any",
    env: { LIBGL_ES: "3" },
  },
  opengles3_mobileglues: {
    name: "MobileGlues",
    library: "libmobileglues.so",
    egl: "libmobileglues.so",
    mesa: false,
    minVersion: "1.17",
    requires: ["libmobileglues.so"],
    gles: 0x30000,
    gpu: "any",
    env: { LIBGL_ES: "3", LIBGL_EGL: "libmobileglues.so" },
  },
  gallium_freedreno: {
    name: "Freedreno (Adreno)",
    library: "libOSMesa_8.so",
    mesa: true,
    requires: ["libOSMesa_8.so"],
    gles: 0x30000,
    gpu: "adreno",
  },
  gallium_panfrost: {
    name: "Panfrost (Mali)",
    library: "libOSMesa_2300d.so",
    mesa: true,
    requires: ["libOSMesa_2300d.so"],
    gles: 0x30000,
    gpu: "mali",
  },
}

export const availableRenderers: RendererId[] = [...androidRendererIds]

export const graphicsKey = "android.graphics.capabilities"

export interface AndroidDisplayMode {
  id: number
  width: number
  height: number
  refreshRate: number
}

export interface AndroidGamepadInfo {
  descriptor?: string
  id: number
  name: string
  sources: string
}

export interface GraphicsCapabilities {
  gpu?: string
  downloadable?: RendererId[]
  drivers?: { id: string, name: string, gpu: string }[]
  vulkan?: boolean
  gles: number
  libraries: string[]
  /** Компоненты движка, установленные на устройстве (заполняет Android-бэкенд). */
  components?: { id: string, installed: boolean }[]
  modes?: AndroidDisplayMode[]
  refreshRate?: number
  device?: string
  soc?: string
  gamepads?: AndroidGamepadInfo[]
}

function versionNumbers(value: string): number[] | null {
  const text = value.trim()
  if (!/^\d+(?:\.\d+)*$/.test(text)) return null
  return text.split(".").map(Number)
}

function compareVersion(left: string, right: string): number {
  const a = versionNumbers(left)
  const b = versionNumbers(right)
  // Старые alpha/beta и снапшоты не являются числовыми версиями: в
  // ограничениях minVersion/maxVersion считаем их старее любого релиза.
  if (!a || !b) {
    if (a && !b) return 1
    if (!a && b) return -1
    return left.localeCompare(right)
  }
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

/** Компонент рендерера и его статус в текущих возможностях устройства. */
export function rendererComponentState(device: GraphicsCapabilities, id: RendererId) {
  const component = rendererComponentOf(id)
  if (!component) return null
  const entry = device.components?.find(item => item.id === component)
  return entry ?? { id: component, installed: false }
}

/**
 * Рендереры, доступные на GPU/GLES устройства.
 *
 * Компонентные рендереры (Krypton, VirGL, Zink, MobileGlues, Freedreno,
 * Panfrost) доступны до установки пакета, если устройство им подходит.
 * Встроенный `opengles2` (GL4ES) проверяется по `libraries`.
 */
export function deviceRenderers(device: GraphicsCapabilities): RendererId[] {
  return availableRenderers.filter(id => {
    const spec = androidRenderers[id]
    if (spec.zink && device.vulkan === false) return false
    if (device.gles < spec.gles) return false
    const component = rendererComponentState(device, id)
    if (component || device.downloadable?.includes(id)) return true
    if (spec.requires.some(library => !device.libraries.includes(library))) return false
    return true
  })
}

/** Рендереры, допустимые для конкретной версии Minecraft. */
export function supportedRenderers(device: GraphicsCapabilities, version: string, sfpew = true): RendererId[] {
  if (!/^(?!\.)(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(version)) return []
  return deviceRenderers(device).filter(id => {
    const spec = androidRenderers[id]
    if (id === "opengles3_mobileglues" && sfpew) {
      // SFPEW входит в компонент MobileGlues; старые кэши возможностей
      // определяют его по установленной библиотеке.
      const component = rendererComponentState(device, id)
      if (component || device.libraries.includes("libSimpleFPEWrapper.so")) return true
    }
    if (spec.minVersion && compareVersion(version, spec.minVersion) < 0) return false
    if (spec.maxVersion && compareVersion(version, spec.maxVersion) > 0) return false
    return true
  })
}

/**
 * Подходит ли GPU рендереру по подсказке (Adreno/Mali); неизвестный GPU не блокирует.
 *
 * Android отдаёт модель SoC (`SM6375`, `MT6789`), а не название GPU, поэтому
 * Qualcomm и MediaTek/Exynos распознаются по префиксам платформ.
 */
export function rendererMatchesGpu(device: GraphicsCapabilities, id: RendererId): boolean {
  const target = androidRenderers[id].gpu
  if (!target || target === "any") return true
  if (device.gpu) return device.gpu.toLowerCase().includes(target)
  const soc = `${device.soc ?? ""} ${device.device ?? ""}`.toLowerCase()
  if (!soc.trim()) return true
  return target === "adreno"
    ? /adreno|qualcomm|qcom|\bsm\d|\bmsm\d|\bsdm\d/.test(soc)
    : /mali|panfrost|exynos|mediatek|mt\d{4}|kirin|tensor|unisoc|sprd/.test(soc)
}

export const androidProfileKey = (id: string) => "android.game." + id

// После установки проверяем реальные файлы, а не доступность скачивания компонента.
export function validateGraphics(device: GraphicsCapabilities, profile: AndroidProfile, version: string, directVulkan: boolean, fpeMod = false) {
  const id = profile.renderer
  const spec = androidRenderers[id]
  if (!spec) throw new Error(`Unknown Android renderer: ${id}`)
  if ((directVulkan || spec.zink) && !device.vulkan) throw new Error(`Vulkan unavailable: ${device.device ?? id}`)
  if (device.gles < spec.gles) throw new Error(`${spec.name}: GLES ${spec.gles >> 16} required`)
  if (device.gpu && !rendererMatchesGpu(device, id)) throw new Error(`${spec.name}: ${spec.gpu} required, GPU: ${device.gpu}`)
  const required = [...spec.requires]
  if (id === 'opengles3_mobileglues') {
    if (profile.mobileGlues.sfpewLayer && !fpeMod) required.push('libSimpleFPEWrapper.so')
    if (profile.mobileGlues.enableANGLE === 3) required.push('libEGL_angle.so', 'libGLESv2_angle.so')
  }
  if (id === 'gallium_freedreno') required.push('libcutils.so')
  const missing = required.filter(file => !device.libraries.includes(file))
  if (missing.length) throw new Error(`${spec.name}: missing ${missing.join(', ')}`)
  if (!directVulkan && !supportedRenderers(device, version, !!profile.mobileGlues.sfpewLayer || fpeMod).includes(id)) {
    if (fpeMod && id === 'opengles3_mobileglues' && compareVersion(version, '1.17') < 0) return
    throw new Error(`${spec.name}: Minecraft ${version} unsupported (OpenGL ${spec.minVersion ?? '*'} – ${spec.maxVersion ?? '*'})`)
  }
}

/** Сохранённый глобальный рендерер, если он допустим на устройстве и для версии. */
export function androidStoredRenderer(raw?: string | null, choices: RendererId[] = availableRenderers): RendererId | undefined {
  try {
    const data = JSON.parse(raw || "{}") as { renderer?: unknown } | null
    return availableRenderers.find(key => key === data?.renderer && choices.includes(key))
  } catch { return undefined }
}

export interface AndroidControlButton {
  id: string
  label: string
  template?: boolean
  layer?: string
  action: ControlAction
  /** GLFW-код для action = "key". */
  key?: number
  /** Слот 1–9 для action = "hotbar". */
  slot?: number
  /** Центр кнопки в процентах от ширины/высоты экрана. */
  x: number
  y: number
  /** Диаметр в процентах от меньшей стороны. */
  size: number
  opacity: number
  visible: boolean
  toggle: boolean
}

export interface AndroidControlLayout {
  id: string
  name: string
  builtin?: boolean
  template?: boolean
  lookSensitivity: number
  buttonScale: number
  controlsOpacity: number
  joystick: { x: number, y: number, size: number, opacity: number, visible: boolean }
  buttons: AndroidControlButton[]
}

export const controlLayoutsKey = "android.control.layouts"
export const controlDefaultLayoutKey = "android.control.default"
export const controlAssignmentsKey = "android.control.assignments"
export const defaultControlLayoutId = "xneon-default"

const orientationValues: AndroidOrientation[] = ["sensorLandscape", "landscape", "sensorPortrait", "portrait", "sensor"]

// MobileGluesRenderer.kt, a82ffd63, MovTery и участники, GPL-3.0.
export type MobileValues = Record<string, boolean | number | string>
export function mobileGluesConfig(input: unknown): MobileValues {
  const raw = input && typeof input === "object" ? input as MobileValues : {}
  const result: MobileValues = {}
  for (const { id, initial, kind, options, native } of mobileGluesSpec) {
    const value = raw[id]
    result[id] = initial
    if (kind === "switch" && typeof value === "boolean") result[id] = value
    if (kind === "number" && typeof value === "number" && Number.isInteger(value) && value >= -1 && value <= 2147483647) result[id] = value
    if (kind === "choice" && options.some(option => option[0] === String(value))) result[id] = Number(value)
    if (kind === "orderedChoice") {
      const enabled = !native || raw[id + "Enabled"] === true
      if (native) result[id + "Enabled"] = enabled
      const order = enabled ? String(value ?? initial) : String(result.multidrawOrder).replace("native", native!)
      const valid = String(initial).split(",")
      result[id] = [...new Set([...order.split(",").filter(item => valid.includes(item)), ...valid])].join(",")
    }
  }
  return result
}

export const graphicsApis = ["DEFAULT", "DEFAULT_OPENGL", "OPENGL", "VULKAN"] as const
export type GraphicsApi = typeof graphicsApis[number]

export function graphicsOptions(api: GraphicsApi, lines: string[]) {
  if (api.startsWith("DEFAULT") && lines.some(line => line.startsWith("preferredGraphicsBackend:"))) return {}
  return { preferredGraphicsBackend: JSON.stringify(api === "DEFAULT_OPENGL" ? "opengl" : api.toLowerCase()) }
}

export const padKeys = ["gamepadDeadzone", "gamepadSensitivity", "gamepadCursorSensitivity", "gamepadInvertX",
  "gamepadInvertY", "swapSticks", "gamepadMapping", "gamepadMenuMapping", "gamepadDirect",
  "gamepadPreset", "gamepadPresets", "gamepadDeadzoneScale", "gamepadHardware"] as const
type PadPreset = { game: Record<string,string>, menu: Record<string,string> }

function padMap(value: unknown): Record<string,string> {
  if (!value || typeof value !== 'object') return {}
  return Object.fromEntries(Object.entries(value).filter(([id,v]) => Object.hasOwn(defaultGamepadMapping,id) && typeof v === 'string' && v.length <= 512))
}

function padPresets(raw: unknown): Record<string,PadPreset> {
  if (!raw || typeof raw !== 'object') return {}
  return Object.fromEntries(Object.entries(raw).filter(([name,v]) => name.trim() && name !== 'default' && v && typeof v === 'object')
    .map(([name,v]) => [name, {game:padMap(v.game),menu:padMap(v.menu)}]))
}
type PadSettings = Record<string, unknown>

export const cursorDefaults: Record<string, number[]> = {
  Arrow:[0,0], Hand:[23,0], IBeam:[50,50], CrossHair:[50,50],
  ResizeNS:[50,50], ResizeEW:[50,50], ResizeAll:[50,50], NotAllowed:[50,50],
}

function cursorHotspots(raw: unknown): Record<string,number[]> {
  return Object.fromEntries(Object.entries(cursorDefaults).map(([shape, fallback]) => {
    const point = (raw as Record<string,unknown> | null)?.[shape]
    const valid = Array.isArray(point) && point.length === 2 && point.every(v => Number.isInteger(v) && v >= 0 && v <= 100)
    return [shape, valid ? point : [...fallback]]
  }))
}

export const androidProfileDefault = {
  graphicsApi: "DEFAULT_OPENGL" as GraphicsApi,
  vulkanDriver: "default turnip",
  gamepadDevice: "",
  gamepadDirect: false,
  gamepadDeadzoneScale: 100,
  gamepadPreset: '',
  gamepadPresets: {} as Record<string,PadPreset>,
  gamepadHardware: {} as Record<string,string>,
  gamepadProfiles: {} as Record<string, PadSettings>,
  useLauncherTheme: true,
  mobileGlues: mobileGluesConfig(null),
  sfpewRelaxedContext: false,
  zinkPreferSystemDriver: false,
  vsyncInZink: false,
  requestMaxRefreshRate: true,
  resolutionMode: "device" as ResolutionMode,
  resolutionWidth: 0,
  resolutionHeight: 0,
  mipmap: 2,
  scale: 100,
  memory: 1024,
  memoryMode: "slider" as "slider" | "manual",
  memoryMin: "512M",
  memoryMax: "4G",
  permGen: "",
  cores: 4,
  shaders: false,
  sustained: false,
  serial: false,
  fullscreen: true,
  orientation: "sensorLandscape" as AndroidOrientation,
  refreshRate: 0,
  controlsEnabled: true,
  touchController: true,
  lookSensitivity: 100,
  buttonScale: 100,
  controlsOpacity: 100,
  slide: true,
  physicalMouseMode: true,
  physicalKeyImeCode: 0,
  mouseCaptureSensitivity: 100,
  mouseTouchBlockMode: 'NONE',
  cursorHotspots: cursorHotspots(null),
  sdlAutoShowIme: true,
  imeMagnifierAutoShow: true,
  hideMouse: false,
  enableMouseClick: true,
  mouseSize: 24,
  cursorSensitivity: 100,
  mouseLongPressDelay: 300,
  gestureControl: false,
  gestureTapMouseAction: 1,
  gestureLongPressMouseAction: 0,
  gestureLongPressDelay: 300,
  gyroscopeControl: false,
  gyroscopeSensitivity: 100,
  gyroscopeSampleRate: 16,
  gyroscopeSmoothing: true,
  gyroscopeSmoothingWindow: 4,
  gyroscopeInvertX: false,
  gyroscopeInvertY: false,
  gamepadCursorSensitivity: 100,
  swapSticks: false,
  gamepadMenuMapping: null as Record<string, string> | null,
  gamepadEnabled: true,
  gamepadDeadzone: 20,
  gamepadSensitivity: 100,
  gamepadInvertX: false,
  gamepadInvertY: false,
  gamepadMapping: null as Record<string, string> | null,
  renderer: "opengles2" as RendererId,
  java: "auto" as AndroidJavaVersion,
}

export function androidProfile(raw?: string | null, defaults: RendererId[] = availableRenderers) {
  let data: Record<string, unknown> = {}
  try { data = JSON.parse(raw || "{}") ?? {} } catch {}
  const number = (key: string, fallback: number, min: number, max: number) => {
    const n = data[key]
    return typeof n === "number" && Number.isInteger(n) && n >= min && n <= max ? n : fallback
  }
  const bool = (key: string, fallback: boolean) => typeof data[key] === "boolean" ? data[key] as boolean : fallback
  return {
    ...androidProfileDefault,
    graphicsApi: graphicsApis.find(api => api === data.graphicsApi) ?? "DEFAULT_OPENGL",
    vulkanDriver: typeof data.vulkanDriver === "string" && data.vulkanDriver ? data.vulkanDriver : "default turnip",
    gamepadDevice: typeof data.gamepadDevice === "string" ? data.gamepadDevice : "",
    gamepadDirect: bool('gamepadDirect', false),
    gamepadDeadzoneScale: Math.max(50, Math.min(200, number('gamepadDeadzoneScale', 100, -Infinity, Infinity))),
    gamepadPreset: typeof data.gamepadPreset === 'string' ? data.gamepadPreset : '',
    gamepadPresets: padPresets(data.gamepadPresets),
    gamepadHardware: padMap(data.gamepadHardware),
    gamepadProfiles: data.gamepadProfiles && typeof data.gamepadProfiles === "object" ? data.gamepadProfiles as Record<string, PadSettings> : {},
    useLauncherTheme: bool("useLauncherTheme", true),
    mobileGlues: mobileGluesConfig(data.mobileGlues),
    sfpewRelaxedContext: bool("sfpewRelaxedContext", false),
    zinkPreferSystemDriver: bool("zinkPreferSystemDriver", false),
    vsyncInZink: bool("vsyncInZink", false),
    requestMaxRefreshRate: bool("requestMaxRefreshRate", true),
    renderer: availableRenderers.find(key => key === data.renderer) ?? defaults[0] ?? "opengles2",
    java: androidJavaSelection(data.java),
    mipmap: number("mipmap", androidProfileDefault.mipmap, 0, 4),
    scale: number("scale", androidProfileDefault.scale, 25, 300),
    memory: number("memory", androidProfileDefault.memory, 512, 65536),
    memoryMode: data.memoryMode === "manual" ? "manual" as const : "slider" as const,
    memoryMin: typeof data.memoryMin === "string" && data.memoryMin ? data.memoryMin.slice(0, 32) : androidProfileDefault.memoryMin,
    memoryMax: typeof data.memoryMax === "string" && data.memoryMax ? data.memoryMax.slice(0, 32) : androidProfileDefault.memoryMax,
    permGen: typeof data.permGen === "string" ? data.permGen.slice(0, 32) : "",
    cores: number("cores", androidProfileDefault.cores, 1, 8),
    shaders: bool("shaders", androidProfileDefault.shaders),
    sustained: bool("sustained", androidProfileDefault.sustained),
    serial: bool("serial", androidProfileDefault.serial),
    resolutionMode: data.resolutionMode === "custom" ? "custom" as const : data.resolutionMode === "percentage" || (data.resolutionMode !== "device" && (data.orientation || data.scale)) ? "percentage" as const : "device" as const,
    resolutionWidth: number("resolutionWidth", androidProfileDefault.resolutionWidth, 0, 4096),
    resolutionHeight: number("resolutionHeight", androidProfileDefault.resolutionHeight, 0, 4096),
    refreshRate: number("refreshRate", androidProfileDefault.refreshRate, 0, 360),
    fullscreen: bool("fullscreen", androidProfileDefault.fullscreen),
    orientation: orientationValues.find(value => value === data.orientation) ?? androidProfileDefault.orientation,
    controlsEnabled: bool("controlsEnabled", androidProfileDefault.controlsEnabled),
    touchController: bool("touchController", androidProfileDefault.touchController),
    lookSensitivity: number("lookSensitivity", androidProfileDefault.lookSensitivity, 25, 300),
    buttonScale: number("buttonScale", androidProfileDefault.buttonScale, 50, 200),
    controlsOpacity: number("controlsOpacity", androidProfileDefault.controlsOpacity, 20, 100),
    slide: bool("slide", androidProfileDefault.slide),
    physicalMouseMode: bool('physicalMouseMode', true),
    physicalKeyImeCode: number('physicalKeyImeCode', 0, 0, 1024),
    mouseCaptureSensitivity: number('mouseCaptureSensitivity', 100, 25, 300),
    mouseTouchBlockMode: data.mouseTouchBlockMode === 'LEFT' || data.mouseTouchBlockMode === 'RIGHT' ? data.mouseTouchBlockMode : 'NONE',
    cursorHotspots: cursorHotspots(data.cursorHotspots),
    sdlAutoShowIme: bool('sdlAutoShowIme', true),
    imeMagnifierAutoShow: bool('imeMagnifierAutoShow', true),
    hideMouse: bool("hideMouse", androidProfileDefault.hideMouse),
    enableMouseClick: bool("enableMouseClick", androidProfileDefault.enableMouseClick),
    mouseSize: number("mouseSize", androidProfileDefault.mouseSize, 5, 50),
    cursorSensitivity: number("cursorSensitivity", androidProfileDefault.cursorSensitivity, 25, 300),
    mouseLongPressDelay: number("mouseLongPressDelay", androidProfileDefault.mouseLongPressDelay, 100, 1000),
    gestureControl: bool("gestureControl", androidProfileDefault.gestureControl),
    gestureTapMouseAction: number("gestureTapMouseAction", androidProfileDefault.gestureTapMouseAction, 0, 1),
    gestureLongPressMouseAction: number("gestureLongPressMouseAction", androidProfileDefault.gestureLongPressMouseAction, 0, 1),
    gestureLongPressDelay: number("gestureLongPressDelay", androidProfileDefault.gestureLongPressDelay, 100, 1000),
    gyroscopeControl: bool("gyroscopeControl", androidProfileDefault.gyroscopeControl),
    gyroscopeSensitivity: number("gyroscopeSensitivity", androidProfileDefault.gyroscopeSensitivity, 25, 300),
    gyroscopeSampleRate: number("gyroscopeSampleRate", androidProfileDefault.gyroscopeSampleRate, 5, 50),
    gyroscopeSmoothing: bool("gyroscopeSmoothing", androidProfileDefault.gyroscopeSmoothing),
    gyroscopeSmoothingWindow: number("gyroscopeSmoothingWindow", androidProfileDefault.gyroscopeSmoothingWindow, 2, 10),
    gyroscopeInvertX: bool("gyroscopeInvertX", androidProfileDefault.gyroscopeInvertX),
    gyroscopeInvertY: bool("gyroscopeInvertY", androidProfileDefault.gyroscopeInvertY),
    gamepadCursorSensitivity: number("gamepadCursorSensitivity", androidProfileDefault.gamepadCursorSensitivity, 25, 300),
    swapSticks: bool("swapSticks", androidProfileDefault.swapSticks),
    gamepadMenuMapping: data.gamepadMenuMapping ? padMap(data.gamepadMenuMapping) : null,
    gamepadEnabled: bool("gamepadEnabled", androidProfileDefault.gamepadEnabled),
    gamepadDeadzone: number("gamepadDeadzone", androidProfileDefault.gamepadDeadzone, 0, 50),
    gamepadSensitivity: number("gamepadSensitivity", androidProfileDefault.gamepadSensitivity, 25, 300),
    gamepadInvertX: bool("gamepadInvertX", androidProfileDefault.gamepadInvertX),
    gamepadInvertY: bool("gamepadInvertY", androidProfileDefault.gamepadInvertY),
    gamepadMapping: data.gamepadMapping ? padMap(data.gamepadMapping) : null,
  }
}

export type AndroidProfile = ReturnType<typeof androidProfile>

/**
 * Профиль экземпляра: свои поля важнее глобальных.
 *
 * Раньше экземпляр наследовал только рендерер. Теперь разрешение, дисплей,
 * управление и геймпад тоже берутся из `android.game.default`, пока поле не
 * сохранено в профиле конкретной сборки.
 */
export function androidInstanceProfile(
  raw?: string | null,
  globalRaw?: string | null,
  choices: RendererId[] = availableRenderers,
): AndroidProfile {
  const preferred = androidStoredRenderer(globalRaw, choices)
  const defaults = preferred ? [preferred, ...choices.filter(choice => choice !== preferred)] : choices
  const instance = androidProfile(raw, defaults)
  let own: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(raw || "{}")
    if (parsed && typeof parsed === "object") own = parsed as Record<string, unknown>
  } catch {}
  const global = androidProfile(globalRaw, defaults)
  global.renderer = preferred ?? defaults[0] ?? global.renderer
  if (Object.keys(own).length === 0) return global
  const merged = { ...global }
  for (const key of Object.keys(global) as (keyof AndroidProfile)[]) {
    if (Object.hasOwn(own, key)) (merged as Record<string, unknown>)[key] = instance[key]
  }
  return merged
}

/** Исходная раскладка версии 2.9.3 хранится без изменений. MovTery и участники, GPL-3.0. */
export function defaultControlLayout(): AndroidControlLayout {
  const actions: Record<string, ControlAction> = {
    GLFW_KEY_ESCAPE: "pause", GLFW_KEY_E: "inventory", GLFW_KEY_T: "chat",
    GLFW_KEY_LEFT_CONTROL: "sprint", GLFW_KEY_LEFT_SHIFT: "sneak", GLFW_KEY_SPACE: "jump",
    GLFW_MOUSE_BUTTON_LEFT: "attack", GLFW_MOUSE_BUTTON_RIGHT: "use", "launcher.event.switch_ime": "ime",
  }
  const keys: Record<string, number> = { GLFW_KEY_F3: 292, GLFW_KEY_F5: 294, GLFW_KEY_TAB: 258, GLFW_KEY_LEFT_ALT: 342 }
  const stick = templateLayout.layers.flatMap(layer => layer.joystickButtons ?? [])[0]
  return {
    id: defaultControlLayoutId, name: "Xneon Launcher", builtin: true, template: true,
    lookSensitivity: 100, buttonScale: 100, controlsOpacity: 100,
    joystick: { x: stick.position.x / 100, y: stick.position.y / 100, size: stick.sizePercentage / 100, opacity: 100, visible: true },
    buttons: templateLayout.layers.flatMap(layer => (layer.normalButtons ?? []).map(button => {
      const event = button.clickEvents[0]
      const action: ControlAction = event.type === "switch_layer" ? "gui" : actions[event.key] ?? "key"
      return {
        id: button.uuid, layer: layer.name, label: button.text.default, action, key: keys[event.key], template: true,
        x: button.position.x / 100, y: button.position.y / 100,
        size: button.buttonSize.heightPercentage / 100, opacity: 100, visible: true, toggle: button.isToggleable,
      }
    })),
  }
}

/** Встроенные варианты не записываются в пользовательскую коллекцию. */
export function builtinControlLayouts(): AndroidControlLayout[] {
  const standard = defaultControlLayout()
  const leftHanded: AndroidControlLayout = {
    ...standard, id: 'xneon-left-handed', name: 'Xneon Left-handed',
    joystick: { ...standard.joystick, x: 100 - standard.joystick.x },
    buttons: standard.buttons.map(button => ({ ...button, x: 100 - button.x })),
  }
  const compact: AndroidControlLayout = {
    ...defaultControlLayout(), id: 'xneon-compact', name: 'Xneon Compact', buttonScale: 75,
  }
  return [standard, leftHanded, compact]
}

export function templateButtonStyle(id: string) {
  for (const layer of templateLayout.layers) {
    const button = layer.normalButtons?.find(item => item.uuid === id)
    if (!button) continue
    const style = templateLayout.styles.find(item => item.uuid === button.buttonStyle)?.darkStyle
    if (!style) continue
    return {
      ratio: button.buttonSize.widthPercentage / button.buttonSize.heightPercentage,
      corners: Object.values(style.borderRadius),
      background: style.backgroundColor, pressed: style.pressedBackgroundColor,
      inGame: layer.visibilityType === "in_game", passThrough: button.isPenetrable,
    }
  }
}

/** Валидирует пользовательскую раскладку, отбрасывая некорректные элементы. */
export function sanitizeControlLayout(raw: unknown): AndroidControlLayout | null {
  if (!raw || typeof raw !== "object") return null
  const value = raw as Record<string, unknown>
  if (typeof value.id !== "string" || !value.id) return null
  const clamp = (input: unknown, fallback: number, min: number, max: number) =>
    typeof input === "number" && Number.isFinite(input) ? Math.min(max, Math.max(min, Math.round(input * 100) / 100)) : fallback
  const actionValues: ControlAction[] = ["gui", "ime", "look", "joystick", "key", "attack", "use", "pick", "jump", "sneak", "sprint", "inventory", "chat", "pause", "drop", "swap", "hotbar"]
  const buttons = Array.isArray(value.buttons) ? value.buttons.slice(0, 64).flatMap(entry => {
    if (!entry || typeof entry !== "object") return []
    const item = entry as Record<string, unknown>
    if (typeof item.id !== "string" || !item.id) return []
    const action = actionValues.find(candidate => candidate === item.action) ?? "key"
    return [{
      id: item.id.slice(0, 64),
      template: (item.template ?? item.zalith) === true,
      layer: typeof item.layer === "string" ? item.layer.slice(0, 48) : undefined,
      label: typeof item.label === "string" ? item.label.slice(0, 24) : "",
      action,
      key: action === "key" ? clamp(item.key, 32, 0, 512) : undefined,
      slot: action === "hotbar" ? clamp(item.slot, 1, 1, 9) : undefined,
      x: clamp(item.x, 50, -20, 120),
      y: clamp(item.y, 50, -20, 120),
      size: clamp(item.size, 9, 3, 40),
      opacity: clamp(item.opacity, 100, 0, 100),
      visible: item.visible !== false,
      toggle: item.toggle === true,
    }]
  }) : []
  const joystick = value.joystick && typeof value.joystick === "object" ? value.joystick as Record<string, unknown> : {}
  return {
    id: value.id.slice(0, 64),
    template: (value.template ?? value.zalith) === true,
    name: typeof value.name === "string" && value.name.trim() ? value.name.slice(0, 48) : value.id,
    lookSensitivity: clamp(value.lookSensitivity, 100, 25, 300),
    buttonScale: clamp(value.buttonScale, 100, 50, 200),
    controlsOpacity: clamp(value.controlsOpacity, 100, 20, 100),
    joystick: {
      x: clamp(joystick.x, 16, -20, 120),
      y: clamp(joystick.y, 72, -20, 120),
      size: clamp(joystick.size, 24, 8, 50),
      opacity: clamp(joystick.opacity, 100, 0, 100),
      visible: joystick.visible !== false,
    },
    buttons,
  }
}

/** Библиотека раскладок: всегда содержит встроенную раскладку. */
export function readControlLayouts(raw?: string | null): AndroidControlLayout[] {
  let custom: unknown[] = []
  try {
    const parsed = JSON.parse(raw || "[]")
    if (Array.isArray(parsed)) custom = parsed
  } catch {}
  const layouts = builtinControlLayouts()
  for (const entry of custom) {
    const layout = sanitizeControlLayout(entry)
    if (layout && layout.id !== defaultControlLayoutId && !layouts.some(item => item.id === layout.id)) layouts.push(layout)
  }
  return layouts
}

export function readControlAssignments(raw?: string | null): Record<string, string> {
  try {
    const parsed = JSON.parse(raw || "{}") as Record<string, unknown>
    return Object.fromEntries(Object.entries(parsed ?? {}).filter(([, value]) => typeof value === "string")) as Record<string, string>
  } catch { return {} }
}

/** Раскладка экземпляра: назначение сборки, затем глобальная, затем встроенная. */
export function resolveControlLayout(
  layouts: AndroidControlLayout[],
  assignments: Record<string, string>,
  buildId: string | undefined,
  defaultId?: string | null,
): AndroidControlLayout {
  const assigned = buildId ? assignments[buildId] : undefined
  return layouts.find(item => item.id === assigned)
    ?? layouts.find(item => item.id === defaultId)
    ?? layouts[0]!
}
/** Привязки GamepadMap.kt версии 2.9.3. */
export const defaultGamepadMapping: Record<string, string> = {
  A: "jump", B: "sneak", X: "F1", Y: "inventory", LB: "scrollUp", RB: "scrollDown",
  LT: "use", RT: "attack", START: "pause", SELECT: "pick", THUMBL: "sprint", THUMBR: "none",
  DPAD_UP: "F5", DPAD_DOWN: "drop", DPAD_LEFT: "swap", DPAD_RIGHT: "chat",
}
export const defaultMenuMapping: Record<string, string> = {
  ...Object.fromEntries(Object.keys(defaultGamepadMapping).map(key => [key, "none"])),
  A: "attack", B: "pause", START: "pause", SELECT: "Tab",
}

export function padBindings(profile: typeof androidProfileDefault) {
  const name = profile.gamepadPreset
  const preset = Object.hasOwn(profile.gamepadPresets,name) ? profile.gamepadPresets[name] : undefined
  return {
    game: {...defaultGamepadMapping, ...(preset?.game ?? profile.gamepadMapping)},
    menu: {...defaultMenuMapping, ...(preset?.menu ?? profile.gamepadMenuMapping)},
  }
}

export const padKeyboard: Record<string,number> = {
  Ctrl:341,Shift:340,Alt:342,Super:343,Space:32,Esc:256,Enter:257,Tab:258,Backspace:259,
  Insert:260,Delete:261,Right:262,Left:263,Down:264,Up:265,PageUp:266,PageDown:267,Home:268,End:269,
  CapsLock:280,ScrollLock:281,NumLock:282,PrintScreen:283,Pause:284,RShift:344,RCtrl:345,RAlt:346,RSuper:347,Menu:348,
  ...Object.fromEntries(Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',-./;=[\\]`", k => [k,k.charCodeAt(0)])),
  ...Object.fromEntries(Array.from({length:25},(_,i) => [`F${i+1}`,290+i])),
  ...Object.fromEntries(Array.from({length:10},(_,i) => [`KP${i}`,320+i])),
  KPDecimal:330,KPDivide:331,KPMultiply:332,KPSubtract:333,KPAdd:334,KPEnter:335,KPEqual:336,
}

// При переключении сохраняем только настройки контроллера. Остальные поля профиля общие.
export function switchController(profile: AndroidProfile, descriptor: string): AndroidProfile {
  const snapshot = Object.fromEntries(padKeys.map(key => [key, profile[key]]))
  const gamepadProfiles = { ...profile.gamepadProfiles, [profile.gamepadDevice]: snapshot }
  const stored = gamepadProfiles[descriptor] ?? gamepadProfiles[""] ?? snapshot
  const patch = Object.fromEntries(padKeys.map(key => [key, stored[key] ?? androidProfileDefault[key]]))
  return androidProfile(JSON.stringify({ ...profile, ...patch, gamepadProfiles, gamepadDevice: descriptor }))
}
