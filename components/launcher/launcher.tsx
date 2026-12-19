import { Activity, Suspense, lazy, startTransition, useCallback, useEffect, useRef, useState } from "react"
import { pageLoaders, preloadPage, serverDetailLoader, warmFrequentPages } from "./page-loaders"
import { preloadedPage } from "./preloaded-page"
import { useTranslation } from "react-i18next"
import { HomePage } from "./home-page"
import { ErrorBoundary } from "@/components/ui/error-boundary"
import { Sidebar, type TabId } from "./sidebar"
import { Spinner } from "./instance/spinner"
import { useThemeRegistry } from "./settings/theme-store"
import { ThemeBackgroundLayer } from "./theme-background-layer"
import { ThemeInspector } from "./settings/theme-inspector"
import { ThemeRuntime } from "./settings/theme-runtime"
import { changeLanguage } from "@/src/i18n"
import type { McServerInfo } from "@xnlc/types"
import type { SettingsTab } from "./settings/types"

// На старте загружается только главная; остальные разделы — по открытию.
const InstancePage = preloadedPage(pageLoaders.builds)
const AgentPage = preloadedPage(pageLoaders.agent)
/**
 * Скины загружаются по запросу. 3D-движок отдельно: каталог и пустое состояние
 * не должны ожидать three.js, пока не понадобилось реальное превью.
 */
const SkinsPage = preloadedPage(pageLoaders.skins)

const LogsPage = preloadedPage(pageLoaders.logs)
const SettingsPage = preloadedPage(pageLoaders.settings)
const AccountsPage = preloadedPage(pageLoaders.accounts)
const CloudPage = preloadedPage(pageLoaders.cloud)
const ServersPage = preloadedPage(pageLoaders.servers)
const ServerDetailPage = preloadedPage(serverDetailLoader)
const StatsPage = preloadedPage(pageLoaders.stats)
const OnboardingModal = lazy(() => import("./onboarding-modal").then(m => ({ default: m.OnboardingModal })))

/**
 * Заглушка на время загрузки lazy-страницы.
 *
 * Раньше здесь был пустой `<div>` — при первом заходе на тяжёлую вкладку
 * пользователь видел чёрный экран без признаков загрузки. Потом появился скелет
 * из прямоугольников, но он рисовал макет страницы, которой пользователь ещё не
 * видел: рамки прыгали и ничего не сообщали. Во всём остальном лаунчере загрузка
 * выглядит одинаково — центрированный `Spinner` (скины, библиотека, серверы,
 * аддоны, Modrinth/CurseForge/FTB), поэтому фолбэк приведён к тому же виду.
 */
function PageFallback() {
  return (
    <div data-ui="launcher-div-1" data-component="page-fallback" className="flex h-full w-full items-center justify-center" aria-busy="true" aria-live="polite">
      <Spinner />
    </div>
  )
}

interface LauncherProps {
  onReady?: () => void
}

export function Launcher({ onReady }: LauncherProps) {
  const { t } = useTranslation()
  /**
   * Единый реестр тем: применяет выбранную тему, хранит свои темы и сам
   * подхватывает изменения из main (`settings:updated`). Отдельные useState
   * и useEffect про тему лаунчеру больше не нужны.
   */
  const registry = useThemeRegistry()
  const [activeTab, updateActiveTab] = useState<TabId>("home")
  const navigationRequest = useRef(0)
  const setActiveTab = useCallback((tab: TabId) => {
    const request = ++navigationRequest.current
    // Старая страница остаётся интерактивной до готовности следующего модуля.
    void preloadPage(tab).then(() => {
      if (request === navigationRequest.current) startTransition(() => updateActiveTab(tab))
    })
  }, [])
  // Activity сохраняет UI-навигацию. Страница сборок в скрытом состоянии
  // снимает тяжёлое дерево и отпускает snapshots в ограниченный кеш.
  const [retained, setRetained] = useState<TabId[]>([])
  const retainedPages = ["builds", "settings"].includes(activeTab) && !retained.includes(activeTab)
    ? [...retained, activeTab] : retained
  useEffect(() => { if (retainedPages !== retained) setRetained(retainedPages) }, [retainedPages, retained])
  useEffect(() => {
    let stop = () => {}
    const warm = () => { stop(); stop = warmFrequentPages() }
    if (!document.getElementById("splash")) warm()
    window.addEventListener("app:hydrated", warm, { once: true })
    return () => { stop(); window.removeEventListener("app:hydrated", warm) }
  }, [])
  useEffect(() => {
    let active = true
    const api = window.electrobunAPI
    if (!api) return
    const read = async () => {
      try {
        const [build, openTab, playLast] = await Promise.all([
          api.startupLaunchBuild(),
          api.startupOpenTab(),
          api.startupPlayLast(),
        ])
        if (!active) return
        if (build) {
          // Ярлык/CLI `--launch`: открываем главную с выбранной сборкой, но
          // игру не запускаем. Заявку подтверждаем сразу, чтобы второй
          // экземпляр лаунчера не ждал результата запуска.
          const claimed = await api.startupLaunchBuild({ kind: "claim", id: build.id }).catch(() => null)
          if (!claimed) return
          try {
            localStorage.setItem("xneon-launcher:lastModLoader", "instance")
            localStorage.setItem("xneon-launcher:lastVersion", claimed.build)
            localStorage.removeItem("xneon-launcher:lastLoaderVersion")
            localStorage.setItem("xneon-launcher:autoLaunchBuild", claimed.build)
          } catch {
            // localStorage может быть недоступен — переход всё равно делаем.
          }
          setActiveTab("home")
          window.dispatchEvent(new CustomEvent("launcher:select-build", { detail: { name: claimed.build, launch: true } }))
          void api.startupLaunchBuild({ kind: "finish", id: claimed.id })
          return
        }
        if (openTab) {
          // Переиспользуем общий обработчик переходов по разделам (им же
          // пользуется агент), чтобы не держать второй список вкладок.
          window.dispatchEvent(new CustomEvent("launcher:open-section", { detail: { section: openTab } }))
          return
        }
        if (playLast) {
          // Home может быть ещё не смонтирован: заявку забирает либо он при
          // монтировании, либо слушатель события, если главная уже открыта.
          try { localStorage.setItem("xneon-launcher:autoPlayLast", "1") } catch {}
          setActiveTab("home")
          window.dispatchEvent(new Event("launcher:play-last"))
        }
      } catch (error) {
        console.error("[CLI] Failed to read launch request", error)
      }
    }
    const unsubscribe = api.onStartupLaunchPending(() => { void read() })
    void read()
    return () => { active = false; unsubscribe() }
  }, [])
  useEffect(() => {
    document.body.dataset.launcherPage = activeTab
    return () => { delete document.body.dataset.launcherPage }
  }, [activeTab])
  const [showOnboarding, setShowOnboarding] = useState(false)
  const [selectedMcServer, setSelectedMcServer] = useState<McServerInfo | null>(null)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("game")
  // Подсказка для страницы логов: открыта из-за краша игры.
  const [logsFocus, setLogsFocus] = useState<{ crash: boolean; at: number } | null>(null)
  /**
   * Счётчик «вернись к корню раздела». Растёт при повторном клике по уже активному
   * пункту меню: страницы, у которых есть вложенный экран (карточка сборки,
   * файловый браузер облака), по нему возвращаются на свой список.
   */
  const [sectionResetTokens, setSectionResetTokens] = useState({ builds: 0, servers: 0, cloud: 0 })
  const [pendingCloudThemeId, setPendingCloudThemeId] = useState<string | null>(null)


  // Настройки пишутся в БД из main (в т.ч. агентом Xneon AI) — применяем их
  // мгновенно, без перезапуска. Язык — здесь, через i18n (он же пишет
  // localStorage); тему (включая свои темы) применяет и подхватывает
  // `useThemeRegistry`.
  useEffect(() => {
    const off = window.electrobunAPI?.onSettingsUpdated?.(({ key, value }) => {
      if (key === "language") {
        void changeLanguage(value)
      }
    })
    return () => off?.()
  }, [])

  useEffect(() => {
    let cancelled = false

    const loadOnboardingState = async () => {
      const completed = await window.electrobunAPI?.getSetting("onboardingCompleted")
      if (!cancelled) {
        setShowOnboarding(completed !== "true")
      }
    }

    void loadOnboardingState()
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    const handleResetOnboarding = () => {
      setShowOnboarding(true)
      setActiveTab("home")
      setSelectedMcServer(null)
    }

    // Play на карточке сборки открывает главную: там уже выбран загрузчик
    // «Сборка» и сама сборка, остаётся нажать ИГРАТЬ.
    const handleOpenHome = () => {
      setSelectedMcServer(null)
      setActiveTab("home")
    }

    // Краш игры: показываем логи, а страница логов сама подсветит ошибки.
    const handleOpenLogs = (event: Event) => {
      const detail = (event as CustomEvent<{ crash?: boolean }>).detail
      setSelectedMcServer(null)
      setLogsFocus(detail?.crash ? { crash: true, at: Date.now() } : null)
      setActiveTab("logs")
    }

    // Переход в настройки из других экранов (например, из баннера ошибки
    // AI-агента: не хватает API-ключа). Раньше агент открывал внешний сайт.
    const handleOpenSettings = (event: Event) => {
      const requested = (event as CustomEvent<{ tab?: SettingsTab }>).detail?.tab
      setSettingsTab(requested === "ai" ? "ai" : "game")
      setSelectedMcServer(null)
      setActiveTab("settings")
    }

    const handleOpenAgent = () => {
      setSelectedMcServer(null)
      setActiveTab("agent")
    }

    const handleOpenCloudThemeUpload = (event: Event) => {
      const themeId = (event as CustomEvent<{ themeId?: string }>).detail?.themeId
      if (!themeId) return
      setPendingCloudThemeId(themeId)
      setSelectedMcServer(null)
      setActiveTab("cloud")
    }

    const handleOpenSection = (event: Event) => {
      const section = String((event as CustomEvent<{ section?: string }>).detail?.section || "")
      if (section === "agent:files") { setActiveTab("agent"); setTimeout(() => window.dispatchEvent(new Event("launcher:agent-pick-files")), 150); return }
      if (section.startsWith("settings:")) { const tab = section.split(":")[1]; if (["game","java","themes","language","ai","storage","about"].includes(tab)) { setSettingsTab(tab as SettingsTab); setSelectedMcServer(null); setActiveTab("settings") }; return }
      if (["home","builds","accounts","settings","cloud","skins","servers","stats","logs","agent"].includes(section)) { setSelectedMcServer(null); setActiveTab(section as TabId) }
    }
    window.addEventListener("launcher:open-section", handleOpenSection)
    window.addEventListener("launcher:onboarding-reset", handleResetOnboarding)
    window.addEventListener("launcher:open-home", handleOpenHome)
    window.addEventListener("launcher:open-logs", handleOpenLogs)
    window.addEventListener("launcher:open-settings", handleOpenSettings)
    window.addEventListener("launcher:open-agent", handleOpenAgent)
    window.addEventListener("launcher:open-cloud-theme-upload", handleOpenCloudThemeUpload)
    return () => {
      window.removeEventListener("launcher:open-section", handleOpenSection)
      window.removeEventListener("launcher:onboarding-reset", handleResetOnboarding)
      window.removeEventListener("launcher:open-home", handleOpenHome)
      window.removeEventListener("launcher:open-logs", handleOpenLogs)
      window.removeEventListener("launcher:open-settings", handleOpenSettings)
      window.removeEventListener("launcher:open-agent", handleOpenAgent)
      window.removeEventListener("launcher:open-cloud-theme-upload", handleOpenCloudThemeUpload)
    }
  }, [])

  const finishOnboarding = useCallback(() => {
    setShowOnboarding(false)
    void window.electrobunAPI?.setSetting("onboardingCompleted", "true")
  }, [])

  // Ручной переход по вкладкам сбрасывает подсказку краша: иначе при возврате
  // в логи фильтр «Ошибки» включился бы снова сам по себе.
  const handleTabChange = useCallback((tab: TabId) => {
    setLogsFocus(null)

    // Повторный клик по активному разделу — возврат к его корню: из карточки
    // сборки в список сборок, из конкретного сервера в список серверов, из
    // файлового браузера облака к списку хранилищ.
    if (tab === activeTab) {
      // Повторный клик также отменяет ещё не завершившийся переход на другую страницу.
      navigationRequest.current++
      // «Серверы» сбрасывают и выбранный сервер, и внутреннюю вкладку страницы
      // (корзина, Modrinth, CurseForge) — за это отвечает sectionResetToken.
      if (tab === "servers") {
        setSelectedMcServer(null)
        setSectionResetTokens(tokens => ({ ...tokens, servers: tokens.servers + 1 }))
      } else if (tab === "builds" || tab === "cloud") setSectionResetTokens(tokens => ({ ...tokens, [tab]: tokens[tab] + 1 }))
      return
    }

    setActiveTab(tab)
  }, [activeTab])

  useEffect(() => {
    // React уже смонтировал главную. RAF в скрытом окне ограничивается Chromium
    // и превращает несколько кадров в секунды ожидания, поэтому здесь его нет.
    onReady?.()
  }, [onReady])

  const renderPage = (tab: TabId) => {
    switch (tab) {
      case "home": return <HomePage />
      case "builds": return <InstancePage active={activeTab === "builds"} rootResetToken={sectionResetTokens.builds} />
      case "logs": return <LogsPage focus={logsFocus} />
      case "agent": return <AgentPage />
      case "stats": return <StatsPage />
      case "settings": return <SettingsPage initialTab={settingsTab} />
      case "accounts": return <AccountsPage />
      case "cloud": return <CloudPage rootResetToken={sectionResetTokens.cloud} pendingThemeId={pendingCloudThemeId} onPendingThemeHandled={() => setPendingCloudThemeId(null)} />
      case "servers":
        if (selectedMcServer) {
          return <ServerDetailPage server={selectedMcServer} onBack={() => setSelectedMcServer(null)} onServerUpdated={setSelectedMcServer} />
        }
        return <ServersPage onSelectServer={setSelectedMcServer} rootResetToken={sectionResetTokens.servers} />
      case "skins": return <SkinsPage />
      default: return null
    }
  }

  return (
    <div data-ui="launcher-div-2" data-component="launcher" id="launcher-root" className="flex h-full w-full overflow-hidden bg-background">
      <Sidebar activeTab={activeTab} onTabChange={handleTabChange} />
      <ThemeInspector />
      <ThemeRuntime theme={registry.selectedTheme} />

      <main data-ui="launcher-main-1" id="launcher-main" className="flex-1 min-h-0 min-w-0 overflow-hidden">
        <div data-ui="launcher-div-3" id="launcher-content" data-page={activeTab} className="h-full p-3 lg:p-4 overflow-hidden flex flex-col">
          <div data-ui="launcher-div-4" className="h-full w-full flex flex-col">
            {/*
              Граница ошибок вокруг страниц: без неё исключение в рендере
              размонтировало всё дерево, и вместо интерфейса оставался пустой
              (чёрный) экран. resetKey = активная вкладка: сбой одной страницы
              не «залипает» при переходе на другую.
            */}
            {retainedPages.map(tab => (
              <Activity key={tab} mode={activeTab === tab ? "visible" : "hidden"}>
                <ErrorBoundary resetKey={tab} label={`page:${tab}`}>
                  <Suspense fallback={<PageFallback />}>{renderPage(tab)}</Suspense>
                </ErrorBoundary>
              </Activity>
            ))}
            {!retainedPages.includes(activeTab) && <ErrorBoundary resetKey={activeTab} label={`page:${activeTab}`}>
              <Suspense fallback={<PageFallback />}>{renderPage(activeTab)}</Suspense>
            </ErrorBoundary>}
          </div>
        </div>
      </main>

      {/* Обои темы (если выбраны) — под контентом и под свечениями. */}
      <ThemeBackgroundLayer theme={registry.selectedTheme} />

      {/* Свечения фона берут цвет из темы (--ambient-*), а прозрачность — свою. */}
      <div data-ui="launcher-div-5" className="fixed inset-0 pointer-events-none overflow-hidden -z-10">
        <div data-ui="launcher-div-6"
          className="absolute top-0 left-1/4 w-96 h-96 rounded-full"
          style={{
            background:
              "radial-gradient(circle, color-mix(in oklab, var(--ambient-primary) 8%, transparent) 0%, transparent 70%)",
          }}
        />
        <div data-ui="launcher-div-7"
          className="absolute bottom-0 right-1/4 w-96 h-96 rounded-full"
          style={{
            background:
              "radial-gradient(circle, color-mix(in oklab, var(--ambient-accent) 8%, transparent) 0%, transparent 70%)",
          }}
        />
      </div>

      {showOnboarding && (
        <Suspense fallback={null}><OnboardingModal
          selectedTheme={registry.selectedThemeId}
          themes={registry.themes}
          onSelectTheme={registry.selectTheme}
          onFinish={finishOnboarding}
          onSkip={finishOnboarding}
        /></Suspense>
      )}

    </div>
  )
}
