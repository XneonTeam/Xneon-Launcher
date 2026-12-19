import type { RendererId } from "./android-game-settings"

/**
 * Идентификаторы рендереров Android-игры.
 *
 * `opengles2` (GL4ES) встроен в APK и компонента не требует, остальные
 * рендереры сопоставляются с именами устанавливаемых компонентов.
 */
export const ANDROID_RENDERER_COMPONENTS: Record<Exclude<RendererId, "opengles2">, string> = {
  opengles3: "renderer-krypton",
  gallium_virgl: "renderer-virgl",
  opengles3_desktopgl_zink_kopper: "renderer-kopper-zink",
  opengles3_mobileglues: "renderer-mobileglues",
  gallium_freedreno: "renderer-freedreno",
  gallium_panfrost: "renderer-panfrost",
}

/**
 * Компонент, который реализует рендерер. `null` — встроенный GL4ES
 * (`opengles2`).
 */
export function rendererComponentOf(renderer: RendererId | string): string | null {
  if (renderer === "opengles2") return null
  if (Object.hasOwn(ANDROID_RENDERER_COMPONENTS, renderer)) {
    return ANDROID_RENDERER_COMPONENTS[renderer as keyof typeof ANDROID_RENDERER_COMPONENTS]
  }
  throw new Error("Неизвестный Android-рендерер: " + renderer)
}
