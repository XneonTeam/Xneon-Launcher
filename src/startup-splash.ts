/** Страница готовится под заставкой, но её анимации ещё не должны проигрываться. */
export function prepareStartupReveal() {
  if (document.getElementById("splash")) document.documentElement.dataset.launcherReveal = "pending"
}

// На Android показываем всю анимацию заливки (2,2 с задержки + 0,6 с).
// На desktop готовое приложение не задерживается ради заставки.
export function startupSplashWait(platform: string | undefined, reducedMotion: boolean, startedAt: number | undefined, now: number) {
  if (platform !== "android" || reducedMotion) return 0
  const elapsed = startedAt === undefined || !Number.isFinite(startedAt) ? 0 : Math.max(0, now - startedAt)
  return Math.max(0, 2800 - elapsed)
}

export function dismissStartupSplash(): Promise<void> {
  const splash = document.getElementById("splash")
  const reveal = () => {
    splash?.remove()
    delete document.documentElement.dataset.launcherReveal
    window.dispatchEvent(new Event("app:revealed"))
  }
  if (!splash) { reveal(); return Promise.resolve() }
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches
  return new Promise(resolve => {
    const finish = () => { reveal(); resolve() }
    if (reducedMotion) { finish(); return }
    const fade = () => {
      splash.style.transition = "opacity 180ms ease-out"
      splash.style.opacity = "0"
      window.setTimeout(finish, 180)
    }
    const start = splash.dataset.startedAt
    const wait = startupSplashWait(document.documentElement.dataset.platform, reducedMotion, start === undefined ? undefined : Number(start), performance.now())
    if (wait > 0) window.setTimeout(fade, wait)
    else fade()
  })
}
