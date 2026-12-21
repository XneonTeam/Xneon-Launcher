import { expect, test } from "bun:test"
import {
  androidInstanceProfile, graphicsOptions, switchController, mobileGluesConfig,
  androidProfile,
  androidProfileKey,
  androidStoredRenderer,
  defaultControlLayout,
  defaultControlLayoutId,
  deviceRenderers,
  readControlAssignments,
  readControlLayouts,
  rendererMatchesGpu,
  resolveControlLayout,
  sanitizeControlLayout,
  supportedRenderers,
} from "../../lib/android-game-settings"

test("Android-профиль сохраняет импортированную Java и отвергает небезопасные имена", () => {
  const name = "custom-12345678-1234-1234-1234-123456789abc"
  expect(androidProfile(JSON.stringify({java:name})).java).toBe(name)
  expect(androidProfile(JSON.stringify({java:"jre-21"})).java).toBe("21")
  expect(androidProfile(JSON.stringify({java:"../outside"})).java).toBe("auto")
  expect(androidInstanceProfile("{}", JSON.stringify({java:name})).java).toBe(name)
})

test("Профили экземпляров независимы и ограничивают память и масштаб", () => {
  expect(androidProfileKey("a")).not.toBe(androidProfileKey("b"))
  expect(androidProfile("{")).toEqual(androidProfile())
  expect(androidProfile(JSON.stringify({ scale: 0, memory: 999999, renderer: "missing" }))).toEqual(androidProfile())
  const profile = androidInstanceProfile('{"scale":50,"fps":60,"gui":2}', '{"memory":1536,"vsync":false,"distance":10,"mipmap":1}')
  expect(profile).toMatchObject({ scale: 50, memory: 1536, mipmap: 1 })
  for (const key of ['fps', 'gui', 'vsync', 'distance']) expect(profile).not.toHaveProperty(key)
})

test("Рендерер учитывает GLES, встроенный GL4ES и предел GL4ES", () => {
  const base = { gles: 0x30000, libraries: ["libgl4es_114.so"] }
  // Компонентные рендереры (Krypton, VirGL, Zink, MobileGlues, Freedreno,
  // Panfrost) ставятся On-Demand и доступны до установки пакета.
  expect(supportedRenderers({ ...base, gles: 0x20000 }, "1.21.4")).toEqual(["opengles2"])
  expect(supportedRenderers(base, "1.21.4")).toEqual([
    "opengles2", "opengles3", "gallium_virgl", "opengles3_desktopgl_zink_kopper",
    "opengles3_mobileglues", "gallium_freedreno", "gallium_panfrost",
  ])
  expect(supportedRenderers({ gles: 0x30000, libraries: [] }, "1.21.4")).not.toContain("opengles2")
  expect(supportedRenderers({ ...base, vulkan: false }, "1.21.4")).not.toContain("opengles3_desktopgl_zink_kopper")
  expect(supportedRenderers({ libraries: [], gles: 0x30000 }, "1.20.1")).not.toContain("opengles2")
  expect(supportedRenderers(base, "26.1")).not.toContain("opengles2")
})

test("Глобальный рендерер из настроек лаунчера подхватывается экземпляром без своего", () => {
  const device = { libraries: ["libgl4es_114.so"], gles: 0x30000 }
  expect(deviceRenderers(device)).toEqual([
    "opengles2", "opengles3", "gallium_virgl", "opengles3_desktopgl_zink_kopper",
    "opengles3_mobileglues", "gallium_freedreno", "gallium_panfrost",
  ])
  const globalRaw = JSON.stringify({ renderer: "opengles3" })
  const choices = supportedRenderers(device, "1.7.10")
  expect(androidStoredRenderer(globalRaw, choices)).toBe("opengles3")
  expect(androidStoredRenderer(JSON.stringify({ renderer: "gallium_virgl" }), ["opengles2"])).toBeUndefined()
  expect(androidInstanceProfile(JSON.stringify({ scale: 50 }), globalRaw, choices))
    .toMatchObject({ renderer: "opengles3", scale: 50 })
  expect(androidInstanceProfile(JSON.stringify({ renderer: "opengles2" }), globalRaw, choices))
    .toMatchObject({ renderer: "opengles2" })
  expect(androidInstanceProfile(null, globalRaw, choices)).toMatchObject({ renderer: "opengles3" })
  expect(androidInstanceProfile(null, JSON.stringify({ renderer: "gallium_virgl" }), ["opengles2"]))
    .toMatchObject({ renderer: "opengles2" })
})

test("Экземпляр наследует глобальные дисплей и управление, но свои поля важнее", () => {
  const global = JSON.stringify({ scale: 50, refreshRate: 120, lookSensitivity: 150, gamepadDeadzone: 30, renderer: "opengles3" })
  const choices: ("opengles2" | "opengles3")[] = ["opengles2", "opengles3"]
  expect(androidInstanceProfile(JSON.stringify({ memory: 1536 }), global, choices))
    .toMatchObject({ scale: 50, refreshRate: 120, lookSensitivity: 150, gamepadDeadzone: 30, memory: 1536, renderer: "opengles3" })
  expect(androidInstanceProfile(JSON.stringify({ scale: 75 }), global, choices))
    .toMatchObject({ scale: 75, refreshRate: 120, renderer: "opengles3" })
})

test("Компонентные рендереры доступны до установки, а версия и GPU ограничивают выбор", () => {
  const device = { gles: 0x30000, libraries: ["libgl4es_114.so"] }
  const all: string[] = [
    "opengles2", "opengles3", "gallium_virgl", "opengles3_desktopgl_zink_kopper",
    "opengles3_mobileglues", "gallium_freedreno", "gallium_panfrost",
  ]
  expect(deviceRenderers(device)).toEqual(all)
  // `components` отражает статус установки, но не скрывает рендерер.
  expect(deviceRenderers({ ...device, components: [
    { id: "renderer-krypton", installed: true },
    { id: "renderer-kopper-zink", installed: false },
  ] })).toEqual(all)
  // SFPEW входит в компонент MobileGlues: до 1.17 он работает только через него.
  expect(supportedRenderers(device, "1.7.10")).toContain("opengles3_mobileglues")
  expect(supportedRenderers(device, "1.7.10", false)).not.toContain("opengles3_mobileglues")
  expect(supportedRenderers(device, "1.20.1", false)).toContain("opengles3_mobileglues")
  expect(supportedRenderers(device, "26.1")).toContain("opengles3")
  expect(supportedRenderers(device, "26.4.1")).toContain("opengles3")
  expect(supportedRenderers(device, "26.1")).not.toContain("opengles2")
})

test("Раскладки управления валидируются и назначаются экземплярам", () => {
  const layout = defaultControlLayout()
  expect(layout.id).toBe(defaultControlLayoutId)
  expect(layout.buttons.some(button => button.action === "jump")).toBe(true)
  const custom = sanitizeControlLayout({ id: "custom", name: "PvP", buttons: [{ id: "a", action: "jump", x: 999, y: -999, size: 999 }] })
  expect(custom).toMatchObject({ id: "custom", buttons: [{ x: 120, y: -20, size: 40 }] })
  const stored = JSON.stringify([custom])
  const layouts = readControlLayouts(stored)
  expect(layouts.map(item => item.id)).toEqual([defaultControlLayoutId, "xneon-left-handed", "xneon-compact", "custom"])
  expect(resolveControlLayout(layouts, { build: "custom" }, "build", defaultControlLayoutId).id).toBe("custom")
  expect(resolveControlLayout(layouts, { build: "missing" }, "build", defaultControlLayoutId).id).toBe(defaultControlLayoutId)
  expect(readControlAssignments(JSON.stringify({ a: "custom", b: 1 }))).toEqual({ a: "custom" })
  expect(androidProfile(JSON.stringify({ resolutionMode: "custom", resolutionWidth: 1280, resolutionHeight: 720,
    refreshRate: 120, orientation: "portrait", controlsEnabled: false, gamepadDeadzone: 30 })))
    .toMatchObject({ resolutionMode: "custom", resolutionWidth: 1280, resolutionHeight: 720, refreshRate: 120,
      orientation: "portrait", controlsEnabled: false, gamepadDeadzone: 30 })
})
test("Рендерер Adreno/Mali распознаёт SoC телефона, а не только название GPU", () => {
  const base = { gles: 0x30000, libraries: [] as string[] }
  const adreno = { ...base, soc: "SM6375", device: "RMX3472" }
  expect(rendererMatchesGpu(adreno, "gallium_freedreno")).toBe(true)
  expect(rendererMatchesGpu(adreno, "gallium_panfrost")).toBe(false)
  const mali = { ...base, soc: "MT6789", device: "Pixel" }
  expect(rendererMatchesGpu(mali, "gallium_panfrost")).toBe(true)
  expect(rendererMatchesGpu(mali, "gallium_freedreno")).toBe(false)
  expect(rendererMatchesGpu({ ...base, soc: "" }, "gallium_freedreno")).toBe(true)
})
test("Режим устройства не стирает прежнее разрешение, масштаб и ориентацию", () => {
  const legacy = androidProfile(JSON.stringify({ scale: 75, orientation: "portrait", resolutionWidth: 960, resolutionHeight: 540 }))
  expect(legacy.resolutionMode).toBe("percentage")
  expect(androidProfile()).toMatchObject({ resolutionMode: "device", useLauncherTheme: true })
  const saved = androidProfile(JSON.stringify({ ...legacy, resolutionMode: "device", useLauncherTheme: false }))
  expect(saved).toMatchObject({ resolutionMode: "device", scale: 75, resolutionWidth: 960, orientation: "portrait", useLauncherTheme: false })
})

test("Версия Java профиля валидируется и наследуется экземпляром", () => {
  expect(androidProfile().java).toBe("auto")
  expect(androidProfile(JSON.stringify({ java: "21" })).java).toBe("21")
  expect(androidProfile(JSON.stringify({ java: 8 })).java).toBe("8")
  expect(androidProfile(JSON.stringify({ java: "11" })).java).toBe("auto")
  expect(androidProfile(JSON.stringify({ java: "26" })).java).toBe("auto")
  expect(androidInstanceProfile(JSON.stringify({ scale: 50 }), JSON.stringify({ java: "25" })).java).toBe("25")
  expect(androidInstanceProfile(JSON.stringify({ java: "17" }), JSON.stringify({ java: "25" })).java).toBe("17")
})

test("Графический API учитывает существующий выбор Minecraft", () => {
  const old = ['preferredGraphicsBackend:"vulkan"']
  expect(graphicsOptions("DEFAULT_OPENGL", old)).toEqual({})
  expect(graphicsOptions("DEFAULT", old)).toEqual({})
  expect(graphicsOptions("DEFAULT_OPENGL", [])).toEqual({ preferredGraphicsBackend: '"opengl"' })
  expect(graphicsOptions("VULKAN", [])).toEqual({ preferredGraphicsBackend: '"vulkan"' })
  expect(graphicsOptions("OPENGL", old)).toEqual({ preferredGraphicsBackend: '"opengl"' })
})

test("Контроллеры сохраняют независимые привязки и чувствительность", () => {
  const a = switchController(androidProfile(), "a")
  a.gamepadSensitivity = 155
  const b = switchController(a, "b")
  expect(b.gamepadSensitivity).toBe(100)
  b.gamepadInvertY = true
  b.fullscreen = false
  const restored = switchController(androidProfile(JSON.stringify(b)), "a")
  expect(restored).toMatchObject({ gamepadSensitivity: 155, gamepadInvertY: false, fullscreen: false })
  expect(switchController(restored, "b").gamepadInvertY).toBe(true)
})

test("MobileGlues наследует порядок MultiDraw, проверяет значения и требует SFPEW до 1.17", () => {
  const config = mobileGluesConfig({ multidrawOrder: "unroll,native", customGLVersion: 99 })
  expect(config.multidrawOrderArrays).toBe("unroll,multiarrays,multiindirect")
  expect(config.customGLVersion).toBe(0)
  const gpu = { gles: 0x30000, libraries: ["libmobileglues.so", "libSimpleFPEWrapper.so"] }
  expect(supportedRenderers(gpu, "1.7.10")).toContain("opengles3_mobileglues")
  expect(supportedRenderers(gpu, "1.7.10", false)).not.toContain("opengles3_mobileglues")
})
