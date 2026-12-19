import { CONTENT_ENTER_DELAYED } from "../content-motion"
import { useEffect, useMemo, useRef, useState } from "react"
import { supportsQuickPlay } from "@xnlc/core/game-features"
import { useAccounts } from "@/src/AccountsContext"
import { getAvatarUrl } from "@/lib/home-page-shared"
import { useHomeLaunch } from "@/src/hooks/use-home-launch"
import { useHomeVersions } from "@/src/hooks/use-home-versions"
import { useLoaderVersionOptions } from "@/src/hooks/use-loader-version-options"
import { HomeControls } from "./controls"
import { NewsSection } from "./news"

function getSavedLaunchPrefs(): { version?: string; modLoader?: string; loaderVersion?: string } {
  try {
    return {
      version: localStorage.getItem("xneon-launcher:lastVersion") ?? undefined,
      modLoader: localStorage.getItem("xneon-launcher:lastModLoader") ?? undefined,
      loaderVersion: localStorage.getItem("xneon-launcher:lastLoaderVersion") ?? undefined,
    }
  } catch {
    return {}
  }
}

function saveHomeSelectionPrefs(version: string, modLoader: string, loaderVersion?: string) {
  try {
    localStorage.setItem("xneon-launcher:lastVersion", version)
    localStorage.setItem("xneon-launcher:lastModLoader", modLoader)
    if (loaderVersion) localStorage.setItem("xneon-launcher:lastLoaderVersion", loaderVersion)
    else localStorage.removeItem("xneon-launcher:lastLoaderVersion")
  } catch {
    // ignore storage errors
  }
}

/**
 * Одноразовая заявка на авто-запуск сборки: её кладёт кнопка Play на карточке
 * сборки. Читаем и сразу снимаем — повторный запуск при следующем заходе на
 * главную не нужен.
 */
function consumeAutoLaunchBuild(): string | null {
  try {
    const value = localStorage.getItem("xneon-launcher:autoLaunchBuild")
    if (value) localStorage.removeItem("xneon-launcher:autoLaunchBuild")
    return value
  } catch {
    return null
  }
}

/**
 * Одноразовая заявка «запусти последнее» из задачи Windows Jump List.
 * Читаем и сразу снимаем — следующий заход на главную не должен запускать игру.
 */
function consumeAutoPlayLast(): boolean {
  try {
    const value = localStorage.getItem("xneon-launcher:autoPlayLast")
    if (value) localStorage.removeItem("xneon-launcher:autoPlayLast")
    return Boolean(value)
  } catch {
    return false
  }
}

export function HomePage() {
  const saved = getSavedLaunchPrefs()
  const { accounts, activeAccount, setActiveAccount, avatarVersion } = useAccounts()
  const [selectedModLoader, setSelectedModLoader] = useState(saved.modLoader ?? "vanilla")
  const [selectedLoaderVersion, setSelectedLoaderVersion] = useState(saved.loaderVersion ?? "")
  const [accountComboOpen, setAccountComboOpen] = useState(false)
  const { versions, versionsLoaded, selectedVersion, setSelectedVersion, buildIcons, buildMinecraftVersions } = useHomeVersions(selectedModLoader, saved.version)
  const quickPlayAvailable = supportsQuickPlay(selectedModLoader === "instance" ? buildMinecraftVersions[selectedVersion] : selectedVersion)
  const { loaderVersions, loaderVersionsLoaded, defaultLoaderVersion } = useLoaderVersionOptions(selectedModLoader, selectedVersion)
  const account = activeAccount ?? accounts[0]
  const activeAvatarUrl = useMemo(() => account ? getAvatarUrl(account, account.username, avatarVersion) : "", [account, avatarVersion])
  const accountAvatarUrls = useMemo(() => Object.fromEntries(accounts.map(a => [a.id, getAvatarUrl(a, a.username, avatarVersion)])), [accounts, avatarVersion])
  const { isRunning, launchUi, launchDetails, handlePlay, handleQuickPlay } = useHomeLaunch({ account, selectedVersion, selectedModLoader, selectedLoaderVersion })

  // Play на карточке сборки привёл сюда с заявкой на запуск: ждём, пока выбор
  // сборки реально применится (список сборок грузится асинхронно), и стартуем
  // один раз. Если игра уже запущена — заявку просто гасим, без сюрпризов.
  const [autoLaunchBuild, setAutoLaunchBuild] = useState(() => consumeAutoLaunchBuild())
  const autoLaunchHandledRef = useRef(false)

  // Ярлык/CLI `--launch` открывает главную с выбранной сборкой. При холодном
  // старте выбор приходит из localStorage; если главная уже смонтирована —
  // обновляем его событием, а с `launch: true` ещё и запускаем игру.
  useEffect(() => {
    const onSelectBuild = (event: Event) => {
      const detail = (event as CustomEvent<{ name?: string; launch?: boolean }>).detail
      const name = detail?.name
      if (!name) return
      setSelectedModLoader("instance")
      setSelectedVersion(name)
      if (detail?.launch) {
        autoLaunchHandledRef.current = false
        setAutoLaunchBuild(name)
        // Заявку из localStorage снимаем: её уже обработали событием.
        try { localStorage.removeItem("xneon-launcher:autoLaunchBuild") } catch {}
      }
    }
    window.addEventListener("launcher:select-build", onSelectBuild)
    return () => window.removeEventListener("launcher:select-build", onSelectBuild)
  }, [setSelectedVersion])

  useEffect(() => {
    if (!autoLaunchBuild || autoLaunchHandledRef.current) return
    if (selectedModLoader !== "instance") return
    if (!versionsLoaded || selectedVersion !== autoLaunchBuild) return

    autoLaunchHandledRef.current = true
    if (isRunning || launchUi.isLaunching) return
    void handlePlay()
  }, [
    autoLaunchBuild,
    handlePlay,
    isRunning,
    launchUi.isLaunching,
    selectedModLoader,
    selectedVersion,
    versionsLoaded,
  ])

  // «Запустить последнее» из Jump List: прошлый выбор версии/сборки
  // восстанавливается асинхронно, поэтому ждём его и стартуем ровно один раз.
  const [autoPlayLast] = useState(() => consumeAutoPlayLast())
  const [playLastToken, setPlayLastToken] = useState(0)
  const playLastHandledRef = useRef(false)

  useEffect(() => {
    const onPlayLast = () => {
      // Заявку мог оставить launcher.tsx для холодного старта — снимаем её,
      // чтобы следующий заход на главную не запустил игру сам по себе.
      try { localStorage.removeItem("xneon-launcher:autoPlayLast") } catch {}
      playLastHandledRef.current = false
      setPlayLastToken(token => token + 1)
    }
    window.addEventListener("launcher:play-last", onPlayLast)
    return () => window.removeEventListener("launcher:play-last", onPlayLast)
  }, [])

  useEffect(() => {
    if (!autoPlayLast && playLastToken === 0) return
    if (playLastHandledRef.current) return
    if (!versionsLoaded || !selectedVersion) return
    // Для загрузчика нужен разрешённый loaderVersion, иначе запуск уйдёт без него.
    if (selectedModLoader !== "vanilla" && selectedModLoader !== "instance" && !loaderVersionsLoaded) return

    playLastHandledRef.current = true
    if (isRunning || launchUi.isLaunching) return
    void handlePlay()
  }, [
    autoPlayLast,
    playLastToken,
    versionsLoaded,
    selectedVersion,
    selectedModLoader,
    loaderVersionsLoaded,
    isRunning,
    launchUi.isLaunching,
    handlePlay,
  ])

  useEffect(() => {
    if (selectedModLoader === "vanilla" || selectedModLoader === "instance") {
      if (selectedLoaderVersion !== "") setSelectedLoaderVersion("")
      return
    }

    if (!loaderVersionsLoaded) return
    if (selectedLoaderVersion && loaderVersions.some(option => option.value === selectedLoaderVersion)) return
    setSelectedLoaderVersion(defaultLoaderVersion ?? "")
  }, [loaderVersions, loaderVersionsLoaded, defaultLoaderVersion, selectedLoaderVersion, selectedModLoader])

  useEffect(() => {
    saveHomeSelectionPrefs(selectedVersion, selectedModLoader, selectedLoaderVersion)
  }, [selectedLoaderVersion, selectedModLoader, selectedVersion])

  return (
    <div data-ui="home-index-div-1" data-component="home-page" id="home-page-root" className={`flex h-full min-h-0 gap-5 overflow-hidden items-start lg:h-[min(100%,calc(100dvh-5rem))] ${CONTENT_ENTER_DELAYED}`}>
      <HomeControls
        accounts={accounts}
        account={account}
        accountComboOpen={accountComboOpen}
        setAccountComboOpen={setAccountComboOpen}
        setActiveAccount={setActiveAccount}
        versions={versions}
        versionsLoaded={versionsLoaded}
        selectedVersion={selectedVersion}
        setSelectedVersion={setSelectedVersion}
        buildIcons={buildIcons}
        selectedModLoader={selectedModLoader}
        setSelectedModLoader={setSelectedModLoader}
        loaderVersions={loaderVersions}
        loaderVersionsLoaded={loaderVersionsLoaded}
        selectedLoaderVersion={selectedLoaderVersion}
        setSelectedLoaderVersion={setSelectedLoaderVersion}
        activeAvatarUrl={activeAvatarUrl}
        accountAvatarUrls={accountAvatarUrls}
        launchUi={launchUi}
        launchDetails={launchDetails}
        isRunning={isRunning}
        onPlay={handlePlay}
        onQuickPlayLaunch={handleQuickPlay}
        quickPlayAvailable={quickPlayAvailable}
      />
      <div data-ui="home-index-div-2" id="home-news-container" className="h-full min-w-0 flex-1 overflow-hidden"><NewsSection /></div>
    </div>
  )
}
