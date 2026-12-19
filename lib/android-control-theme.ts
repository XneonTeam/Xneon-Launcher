/** WebView переводит CSS-цвета, включая OKLCH, в sRGB перед передачей в Android. */
export function androidThemeSnapshot(raw: string): string {
  try {
    const snapshot = JSON.parse(raw)
    const context = document.createElement("canvas").getContext("2d")
    if (!context) return raw
    for (const key of ["--background", "--foreground", "--primary"]) {
      const css = snapshot.colors[key]
      if (!css || !CSS.supports("color", css) || /^#[0-9a-f]{6}$/i.test(css)) continue
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = css
      context.fillRect(0, 0, 1, 1)
      const rgb = context.getImageData(0, 0, 1, 1).data.slice(0, 3)
      snapshot.colors[key] = "#" + Array.from(rgb, n => n.toString(16).padStart(2, "0")).join("")
    }
    return JSON.stringify(snapshot)
  } catch { return raw }
}

/** Знаковые ARGB для JSONObject.optInt и android.graphics.Paint. */
export function controlPalette(snapshot: string | null) {
  if (!snapshot) return undefined
  const { colors, mode } = JSON.parse(snapshot)
  const light = mode === "light"
  const color = (key: string, fallback: number) => {
    const hex = colors[key]
    return 0xff000000 | (/^#[0-9a-f]{6}$/i.test(hex) ? parseInt(hex.slice(1), 16) : fallback)
  }
  const primary = color("--primary", 0xf64b00)
  const [r, g, b] = [16, 8, 0].map(shift => {
    const value = ((primary >>> shift) & 255) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return {
    surface: color("--background", light ? 0xf5f6fa : 0x101114),
    foreground: color("--foreground", light ? 0x101114 : 0xffffff),
    primary,
    onPrimary: 0.2126*r + 0.7152*g + 0.0722*b > 0.179 ? -16777216 : -1,
  }
}
