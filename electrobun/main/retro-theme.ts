/** В JVM передаём только семь цветов sRGB, без CSS или имени темы. */
export function retroTheme(snapshot: string | null): string | undefined {
  if (!snapshot) return
  try {
    const { retroauth, colors, mode } = JSON.parse(snapshot)
    if (typeof retroauth === "string" && /^v1(:[a-f0-9]{6}){7}$/i.test(retroauth)) return retroauth
    // Снимки предыдущих версий лаунчера не содержат отдельного цвета карточек.
    const rgb = (key: string, fallback: string) => {
      const raw = String(colors?.["--" + key] ?? "").trim()
      if (/^#[0-9a-f]{6}$/i.test(raw)) return raw.slice(1)
      const match = /^rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/.exec(raw)
      return match ? match.slice(1,4).map(n => Math.min(255, Number(n)).toString(16).padStart(2,"0")).join("") : fallback
    }
    const light = mode === "light"
    const bg = rgb("background", light ? "ffffff" : "000000")
    const primary = rgb("primary","")
    if (!primary) return
    return ["v1", bg, rgb("card",bg), rgb("foreground",light ? "101010" : "f0f0f0"),
      rgb("muted-foreground",light ? "555555" : "ababab"), rgb("border",light ? "cccccc" : "1c1c1c"),
      primary, rgb("accent",primary)].join(":")
  } catch { return }
}
