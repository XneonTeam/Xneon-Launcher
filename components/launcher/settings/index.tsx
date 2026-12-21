import { SETTINGS_CONTENT_ENTER_DELAYED } from "./settings-motion"
import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { changeLanguage } from "@/src/i18n"
import { cn } from "@/lib/utils"
import { IconCpu, IconDeviceDesktop, IconShield, IconCloud, IconFolder, IconPlayerPlay, IconSettings, IconVersions, IconLoader2, IconRefresh } from "@tabler/icons-react"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { visibleSettingsTabs } from "./data"
import { useThemeRegistry } from "./theme-store"
import { SettingsTabs } from "./settings-tabs"
import { SettingsSwitch } from "./settings-switch"
import "./settings-layout.css"
import "./settings-colors.css"
import { SettingsWindow } from "./settings-window"
import { SettingsJava } from "./settings-java"
import { SettingsAndroidJava } from "./settings-android-java"
import { SettingsAndroidDiscord } from "./settings-android-discord"
import { SettingsAuthlib } from "./settings-authlib"
import { SettingsVersions } from "./settings-versions"
import { SettingsThemes } from "./settings-themes"
import { SettingsLanguage } from "./settings-language-about"
import { SettingsAbout } from "./settings-language-about"
import { SettingsResetCard } from "./settings-reset-card"
import { invalidateAndroidProfileCache } from "./android-settings-sections"
import { RESET_LOCAL_STORAGE_KEYS } from "@/lib/settings-reset"
import { SettingsAi } from "./settings-ai"
import { SettingsStorage } from "./settings-storage"
import { SettingsAndroidRenderer, SettingsAndroidGame } from "./settings-android-renderer"
import { SettingsAndroidControls } from "./settings-android-controls"
import { SettingsAndroidLayouts } from "./settings-android-layouts"
import { isAndroidRenderer } from "@/lib/app-platform"
import { MemorySettings } from "@/components/launcher/memory-settings"
import { isGameResolutionDimension } from "@xnlc/core/game-resolution"
import { readGameResolution } from "@/src/hooks/use-build-launch"
import { normalizeMemorySize } from "@/lib/memory"
import type { SettingsTab, JavaInstallation } from "./types"

export function SettingsPage({ initialTab = "game" }: { initialTab?: SettingsTab } = {}) {
  const { t } = useTranslation()
  const settingsHydratedRef = useRef(false)
  const pendingSettingsRef = useRef<Record<string, { timeoutId: number; value: string }>>({})
  const lastPersistedSettingsRef = useRef<Record<string, string>>({})
  const [activeSettingsTab, setActiveSettingsTab] = useState<SettingsTab>(initialTab)
  const initialTabRef = useRef(initialTab)
  useEffect(() => {
    if (initialTabRef.current === initialTab) return
    initialTabRef.current = initialTab
    setActiveSettingsTab(initialTab)
  }, [initialTab])
  const [resWidth, setResWidth] = useState("")
  const [resHeight, setResHeight] = useState("")
  const [fullscreen, setFullscreen] = useState(false)
  const [selectedJavaPath, setSelectedJavaPath] = useState("")
  const [javaArgs, setJavaArgs] = useState("")
  const [memoryMin, setMemoryMin] = useState("512M")
  const [memoryMax, setMemoryMax] = useState("4G")
  const [memoryMode, setMemoryMode] = useState<"slider" | "manual">("slider")
  const [permGen, setPermGen] = useState("")
  const [showJavaModal, setShowJavaModal] = useState(false)
  const [editingJavaVersion, setEditingJavaVersion] = useState("")
  const [detectedJavaInstallations, setDetectedJavaInstallations] = useState<JavaInstallation[]>([])
  const [loadingJavaInstallations, setLoadingJavaInstallations] = useState(false)
  const [showAlpha, setShowAlpha] = useState(false)
  const [showBeta, setShowBeta] = useState(false)
  const [showSnapshot, setShowSnapshot] = useState(false)
  const [useBmclapi, setUseBmclapi] = useState(false)
  const [authlibInjectorEnabled, setAuthlibInjectorEnabled] = useState(false)
  const [injectorType, setInjectorType] = useState<"authlib" | "retroauth">("retroauth")
  const [showAuthlibWarningModal, setShowAuthlibWarningModal] = useState(false)
  const [autoJoinServer, setAutoJoinServer] = useState(false)
  const [serverAddress, setServerAddress] = useState("")
  const [serverPort, setServerPort] = useState("25565")
  const [afterLaunch, setAfterLaunch] = useState<"nothing" | "minimize" | "close">("nothing")
  const [autoGameLanguage, setAutoGameLanguage] = useState(false)
  const [selectedLanguage, setSelectedLanguage] = useState(() => {
    const stored = typeof window !== "undefined" ? localStorage.getItem("language") : null
    return stored || "ru"
  })
  const [instancesRoot, setInstancesRoot] = useState("")
  const [pendingDataRoot, setPendingDataRoot] = useState("")
  const [dataMoveBusy, setDataMoveBusy] = useState(false)
  const [dataMoveError, setDataMoveError] = useState("")

  /**
   * Тема — из общего реестра: он сам применяет выбранную тему, пишет выбор в
   * localStorage и БД и подхватывает изменения из main, поэтому локального
   * состояния и эффектов применения здесь больше нет.
   */
  const registry = useThemeRegistry()

  useEffect(() => {
    changeLanguage(selectedLanguage)
    localStorage.setItem("language", selectedLanguage)
    // Дублируем в БД, чтобы агент (get_settings) видел реальный язык, а не
    // устаревшее значение — иначе он отвечает не на том языке.
    window.electrobunAPI?.setSetting("language", selectedLanguage)
  }, [selectedLanguage])

  /**
   * Читает глобальные настройки в локальное состояние. Вызывается при
   * открытии страницы и после сброса, чтобы вкладка сразу показала значения
   * по умолчанию, не дожидаясь повторного монтирования.
   */
  const loadSettings = useCallback(async (isCancelled: () => boolean = () => false) => {
      settingsHydratedRef.current = false
      const api = window.electrobunAPI
      if (!api) {
        settingsHydratedRef.current = true
        return
      }

      const [
        authlibSetting,
        retroauthSetting,
        javaPathSetting,
        javaArgsSetting,
        memoryMinSetting,
        memoryMaxSetting,
        memoryModeSetting,
        permGenSetting,
        showAlphaSetting,
        showBetaSetting,
        showSnapshotSetting,
        useBmclapiSetting,
        autoJoinServerSetting,
        serverSetting,
        serverPortSetting,
        afterLaunchSetting,
        autoGameLanguageSetting,
        forceFullscreenSetting,
        languageSetting,
      ] = await (async () => {
        const keys = ["authlibInjectorEnabled", "retroauthInjectorEnabled", "javaPath", "javaArgs",
          "memoryMin", "memoryMax", "memoryMode", "permGen", "showAlpha", "showBeta", "showSnapshot",
          "useBmclapi", "autoJoinServer",
          "server", "serverPort", "afterLaunch", "autoGameLanguage", "forceFullscreen", "language"]
        const values = await api.getSettings(keys)
        return keys.map(key => values[key])
      })()

      if (isCancelled()) return

      const authlibEnabled = authlibSetting === "true"
      const retroauthEnabled = retroauthSetting === "true"
      setAuthlibInjectorEnabled(authlibEnabled || retroauthEnabled)
      setInjectorType(authlibEnabled ? "authlib" : "retroauth")
      if (javaPathSetting) {
        const base = javaPathSetting.split(/[\\/]/).pop()?.toLowerCase() ?? ""
        const valid = base === "java" || base === "java.exe" || base === "javaw.exe"
        if (!valid) {
          void api.setSetting("javaPath", "")
        } else {
          setSelectedJavaPath(javaPathSetting)
        }
      } else {
        // После сброса путь к Java пуст — убираем прежнюю подпись в интерфейсе.
        setSelectedJavaPath("")
      }
      setJavaArgs(javaArgsSetting ?? "")
      if (memoryMinSetting) setMemoryMin(memoryMinSetting)
      if (memoryMaxSetting) setMemoryMax(memoryMaxSetting)
      setMemoryMode(memoryModeSetting === "manual" ? "manual" : "slider")
      setPermGen(permGenSetting ?? "")
      setShowAlpha(showAlphaSetting === "true")
      setShowBeta(showBetaSetting === "true")
      setShowSnapshot(showSnapshotSetting === "true")
      setUseBmclapi(useBmclapiSetting === "true")
      setAutoJoinServer(autoJoinServerSetting === "true")
      setServerAddress(serverSetting ?? "")
      if (serverPortSetting) setServerPort(serverPortSetting)
      // Размер окна читается общей функцией: она же переводит прежние ключи.
      const resolution = await readGameResolution(api)
      if (isCancelled()) return
      setResWidth(String(resolution.width))
      setResHeight(String(resolution.height))
      setFullscreen(forceFullscreenSetting === "true")
      setAfterLaunch(afterLaunchSetting === "minimize" || afterLaunchSetting === "close" ? afterLaunchSetting : "nothing")
      setAutoGameLanguage(autoGameLanguageSetting === "true")
      if (languageSetting) setSelectedLanguage(languageSetting)
      lastPersistedSettingsRef.current = {
        javaArgs: javaArgsSetting ?? "",
        memoryMin: memoryMinSetting ?? "512M",
        memoryMax: memoryMaxSetting ?? "4G",
        memoryMode: memoryModeSetting === "manual" ? "manual" : "slider",
        permGen: permGenSetting ?? "",
        showAlpha: String(showAlphaSetting === "true"),
        showBeta: String(showBetaSetting === "true"),
        showSnapshot: String(showSnapshotSetting === "true"),
        useBmclapi: String(useBmclapiSetting === "true"),
        gameResolutionWidth: String(resolution.width),
        gameResolutionHeight: String(resolution.height),
        forceFullscreen: String(forceFullscreenSetting === "true"),
        autoGameLanguage: String(autoGameLanguageSetting === "true"),
      }
      try {
        const root = await api.getInstancesRoot()
        const move = await api.getDataMoveStatus()
        if (!isCancelled()) { setInstancesRoot(root ?? ""); setPendingDataRoot(move.pendingRoot ?? ""); setDataMoveError(move.error ?? "") }
      } catch {}
      settingsHydratedRef.current = true
  }, [])

  useEffect(() => {
    let cancelled = false
    void loadSettings(() => cancelled)
    return () => { cancelled = true }
  }, [loadSettings])

  /** Единственная точка фактической записи настройки: обновляет снапшот и шлёт событие. */
  const flushSetting = useCallback((key: string, value: string) => {
    if (lastPersistedSettingsRef.current[key] === value) return
    lastPersistedSettingsRef.current[key] = value
    void window.electrobunAPI?.setSetting(key, value)
    window.dispatchEvent(new CustomEvent("launcher-setting-changed", { detail: { key, value } }))
  }, [])

  const persistSetting = useCallback((key: string, value: string) => {
    if (!settingsHydratedRef.current) return
    if (isAndroidRenderer() && ["gameResolutionWidth", "gameResolutionHeight", "forceFullscreen", "memoryMin", "memoryMax", "memoryMode", "permGen"].includes(key)) return
    if (lastPersistedSettingsRef.current[key] === value) return
    const pending = pendingSettingsRef.current[key]
    if (pending) {
      window.clearTimeout(pending.timeoutId)
    }
    pendingSettingsRef.current[key] = {
      value,
      timeoutId: window.setTimeout(() => {
        delete pendingSettingsRef.current[key]
        flushSetting(key, value)
      }, 250),
    }
  }, [flushSetting])

  /** Сбрасывает только глобальные настройки и сразу обновляет локальное состояние. */
  const resetSettings = useCallback(async () => {
    // Отложенные записи не должны вернуть прежние значения после сброса.
    for (const pending of Object.values(pendingSettingsRef.current)) {
      window.clearTimeout(pending.timeoutId)
    }
    pendingSettingsRef.current = {}
    const ok = await window.electrobunAPI?.resetSettings()
    if (ok === false) throw new Error("SETTINGS_RESET_FAILED")
    invalidateAndroidProfileCache()
    try {
      for (const key of RESET_LOCAL_STORAGE_KEYS) localStorage.removeItem(key)
    } catch { /* localStorage может быть недоступен. */ }
    await loadSettings()
    // Фильтры версий (снапшоты/бета/альфа) слушают это событие и сразу обновят список.
    window.dispatchEvent(new CustomEvent("launcher-setting-changed", { detail: { key: "", value: "" } }))
  }, [loadSettings])

  // Уходим с вкладки (или закрываем окно) — дописываем несохранённые настройки.
  // Раньше таймеры debounce просто очищались: переключатель успевал отработать
  // в интерфейсе, но в БД не попадал, и настройка откатывалась после перезахода.
  useEffect(() => {
    const flushPending = () => {
      for (const [key, pending] of Object.entries(pendingSettingsRef.current)) {
        window.clearTimeout(pending.timeoutId)
        flushSetting(key, pending.value)
      }
      pendingSettingsRef.current = {}
    }
    window.addEventListener("pagehide", flushPending)
    return () => {
      window.removeEventListener("pagehide", flushPending)
      flushPending()
    }
  }, [flushSetting])

  useEffect(() => {
    persistSetting("javaArgs", javaArgs)
  }, [javaArgs, persistSetting])
  useEffect(() => { persistSetting("memoryMin", memoryMin.trim() || "512M") }, [memoryMin, persistSetting])
  useEffect(() => { persistSetting("memoryMax", memoryMax.trim() || "4G") }, [memoryMax, persistSetting])
  useEffect(() => { persistSetting("memoryMode", memoryMode) }, [memoryMode, persistSetting])
  useEffect(() => { persistSetting("permGen", permGen.trim()) }, [permGen, persistSetting])

  useEffect(() => { persistSetting("showAlpha", String(showAlpha)) }, [persistSetting, showAlpha])
  useEffect(() => { persistSetting("showBeta", String(showBeta)) }, [persistSetting, showBeta])
  useEffect(() => { persistSetting("showSnapshot", String(showSnapshot)) }, [persistSetting, showSnapshot])
  useEffect(() => { persistSetting("useBmclapi", String(useBmclapi)) }, [persistSetting, useBmclapi])
  useEffect(() => { persistSetting("autoJoinServer", String(autoJoinServer)) }, [autoJoinServer, persistSetting])
  useEffect(() => { if (serverAddress) persistSetting("server", serverAddress) }, [serverAddress, persistSetting])
  useEffect(() => { persistSetting("serverPort", serverPort.trim() || "25565") }, [serverPort, persistSetting])
  // Пустое или неверное поле не пишется: при чтении остаётся последняя
  // проверенная пара, а при её отсутствии — размер по умолчанию.
  useEffect(() => {
    if (isGameResolutionDimension(Number(resWidth))) persistSetting("gameResolutionWidth", resWidth.trim())
  }, [persistSetting, resWidth])
  useEffect(() => {
    if (isGameResolutionDimension(Number(resHeight))) persistSetting("gameResolutionHeight", resHeight.trim())
  }, [persistSetting, resHeight])
  useEffect(() => { persistSetting("forceFullscreen", String(fullscreen)) }, [fullscreen, persistSetting])
  useEffect(() => { persistSetting("afterLaunch", afterLaunch) }, [afterLaunch, persistSetting])
  useEffect(() => { persistSetting("autoGameLanguage", String(autoGameLanguage)) }, [autoGameLanguage, persistSetting])

  /**
   * Список установленных Java кэшируется в main-процессе (скан реестра +
   * запуск java.exe стоят секунды). force — кнопка «Обновить» в модалке:
   * пользователь мог поставить новую Java уже после открытия настроек.
   */
  const loadJavaInstallations = useCallback(async (force = false) => {
    setLoadingJavaInstallations(true)
    try {
      const installs = await window.electrobunAPI?.detectJavaInstallations(force)
      setDetectedJavaInstallations(installs ?? [])
    } catch {
      setDetectedJavaInstallations([])
    } finally {
      setLoadingJavaInstallations(false)
    }
  }, [])

  useEffect(() => {
    if (!showJavaModal) return
    void loadJavaInstallations()
  }, [showJavaModal, loadJavaInstallations])

  const handlePickJavaFile = async () => {
    const picked = await window.electrobunAPI?.pickJavaFile()
    if (picked) {
      setSelectedJavaPath(picked)
      void window.electrobunAPI?.setSetting("javaPath", picked)
      setShowJavaModal(false)
    }
  }

  const handleChangeInstancesDir = async () => {
    if (!window.electrobunAPI || dataMoveBusy) return
    const picked = await window.electrobunAPI.pickFolder(t("settings.buildsFolder.pickTitle"))
    if (!picked) return
    setDataMoveBusy(true); setDataMoveError("")
    try {
      const result = await window.electrobunAPI.setInstancesRoot(picked)
      if (result.success && result.root) {
        setPendingDataRoot(result.requiresRestart ? result.root : "")
      } else setDataMoveError(result.error ?? "DATA_MOVE_FAILED")
    } catch (error) { setDataMoveError(error instanceof Error ? error.message : String(error)) }
    finally { setDataMoveBusy(false) }
  }
  const restartForMove = async () => {
    if (!window.electrobunAPI || dataMoveBusy) return
    setDataMoveBusy(true); setDataMoveError("")
    try {
      const result = await window.electrobunAPI.restartForDataMove()
      if (!result.success) setDataMoveError(result.error ?? "DATA_MOVE_FAILED")
    } catch (error) { setDataMoveError(error instanceof Error ? error.message : String(error)) }
    finally { setDataMoveBusy(false) }
  }

  const android = isAndroidRenderer()
  const visibleTabs = visibleSettingsTabs(android)

  return (
    <div data-ui="settings-index-div-1" data-component="settings-page" id="settings-page" data-tab={activeSettingsTab} className="flex h-full min-h-0 flex-col">
      <div data-ui="settings-index-div-2" className="flex h-full min-h-0 flex-col">
        {/* Значок у заголовка — как у остальных разделов лаунчера */}
        <div data-ui="settings-index-div-3" className={`launcher-page-header mb-4 flex items-center gap-3 ${SETTINGS_CONTENT_ENTER_DELAYED}`}>
          <div data-ui="settings-index-div-4" className="w-10 h-10 rounded-xl bg-primary/20 flex items-center justify-center">
            <IconSettings className="w-5 h-5 text-primary" />
          </div>
          <div data-ui="settings-index-div-5">
            <h2 data-ui="settings-index-h2-1" className="text-xl font-bold text-foreground">{t("settings.title")}</h2>
            <p data-ui="settings-index-p-1" className="mt-0.5 text-sm text-muted-foreground">{t("settings.subtitle")}</p>
          </div>
        </div>

        <div className="settings-workspace">
        <SettingsTabs tabs={visibleTabs} activeTab={activeSettingsTab} setActiveTab={setActiveSettingsTab} t={t} />
        <div id="settings-panel" className="settings-panel">

        {activeSettingsTab === "game" && (
          <div data-ui="settings-index-div-6" data-settings-section="game" className={`min-h-0 flex-1 overflow-y-auto ${SETTINGS_CONTENT_ENTER_DELAYED}`}>

            {android ? <SettingsAndroidGame /> : <>
            <section data-ui="settings-index-section-1" data-settings-tone="blue" className="settings-color-panel space-y-4">
              <h3 data-ui="settings-index-h3-1" className="text-lg font-medium text-foreground flex items-center gap-2">
                <IconDeviceDesktop className="w-5 h-5 text-primary" strokeWidth={1.75} />
                {t("settings.resolution")}
              </h3>
              <SettingsWindow
                fullscreen={fullscreen}
                setFullscreen={setFullscreen}
                width={resWidth}
                height={resHeight}
                setWidth={setResWidth}
                setHeight={setResHeight}
              />
            </section>

            {/* Общий блок с первоначальной настройкой: RamAllocation */}
            {/* Память: ползунок или ручные Xms/Xmx/PermGen — как в настройках сборки. */}
            <section data-settings-tone="amber" className="settings-color-panel settings-memory-panel space-y-3 p-4">
              <h3 className="flex items-center gap-2 text-lg font-medium text-foreground">
                <IconCpu className="w-5 h-5 text-primary" strokeWidth={1.5} />
                {t("settings.ram")}
              </h3>
              <MemorySettings
                mode={memoryMode}
                min={memoryMin}
                max={memoryMax}
                permGen={permGen}
                onModeChange={setMemoryMode}
                onChange={(field, value) => {
                  if (field === "memoryMin") setMemoryMin(value)
                  else if (field === "memoryMax") setMemoryMax(value)
                  else setPermGen(value)
                }}
                normalize={(_field, raw) => normalizeMemorySize(raw) ?? raw.trim()}
              />
            </section>
            </>}

            {android && <SettingsAndroidDiscord />}
            <section data-ui="settings-index-section-2" data-settings-tone="blue" className="settings-color-panel space-y-4">
              <h3 data-ui="settings-index-h3-2" className="text-lg font-medium text-foreground flex items-center gap-2">
                <IconCloud className="w-5 h-5 text-primary" strokeWidth={1.5} />
                {t("settings.autoJoin.title")}
              </h3>
              <div data-ui="settings-index-div-7" className="p-4 rounded-xl border border-border bg-muted/30">
                <div data-ui="settings-index-div-8" className="flex items-center justify-between">
                  <div data-ui="settings-index-div-9" className="flex-1">
                    <div data-ui="settings-index-div-10" className="text-sm font-medium text-foreground">{t("settings.autoJoin.label")}</div>
                    <p data-ui="settings-index-p-2" className="text-xs text-muted-foreground mt-1">{t("settings.autoJoin.desc")}</p>
                  </div>
                  <SettingsSwitch checked={autoJoinServer} onCheckedChange={setAutoJoinServer} label={t("settings.autoJoin.label")} />
                </div>
                {autoJoinServer && (
                  <div data-ui="settings-index-div-11" className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div data-ui="settings-index-div-12" className="sm:col-span-2 space-y-1.5">
                      <label data-ui="settings-index-label-1" className="block text-sm font-medium text-foreground">{t("settings.autoJoin.ip")}</label>
                      <input data-ui="settings-index-input-1"
                        type="text"
                        value={serverAddress}
                        onChange={(e) => setServerAddress(e.target.value)}
                        placeholder="play.example.com"
                        className="w-full px-4 py-3 rounded-xl bg-input border border-border text-foreground text-sm placeholder:text-muted-foreground focus:border-primary focus:ring-1 focus:ring-primary outline-none"
                      />
                    </div>
                    <div data-ui="settings-index-div-13" className="space-y-1.5">
                      <label data-ui="settings-index-label-2" className="block text-sm font-medium text-foreground">{t("settings.autoJoin.port")}</label>
                      <input data-ui="settings-index-input-2"
                        type="text"
                        value={serverPort}
                        onChange={(e) => setServerPort(e.target.value)}
                        placeholder="25565"
                        className="w-full px-4 py-3 rounded-xl bg-input border border-border text-foreground text-sm placeholder:text-muted-foreground focus:border-primary focus:ring-1 focus:ring-primary outline-none"
                      />
                    </div>
                  </div>
                )}
              </div>
            </section>

            <section data-ui="settings-index-section-3" data-settings-tone="primary" className="settings-color-panel space-y-4">
              <h3 data-ui="settings-index-h3-3" className="text-lg font-medium text-foreground flex items-center gap-2">
                <IconPlayerPlay className="w-5 h-5 text-primary" strokeWidth={1.75} />
                {t("settings.afterLaunch.title")}
              </h3>
              <div data-ui="settings-index-div-14" className="p-4 rounded-xl border border-border bg-muted/30">
                <p data-ui="settings-index-p-3" className="text-sm text-muted-foreground mb-3">{t("settings.afterLaunch.desc")}</p>
                <Select value={afterLaunch} onValueChange={(v) => setAfterLaunch(v as "nothing" | "minimize" | "close")}>
                  <SelectTrigger className="w-full max-w-xs rounded-xl border-border bg-input text-foreground focus:border-primary focus:ring-1 focus:ring-primary">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="nothing">{t("settings.afterLaunch.nothing")}</SelectItem>
                    <SelectItem value="minimize">{t("settings.afterLaunch.minimize")}</SelectItem>
                    <SelectItem value="close">{t("settings.afterLaunch.close")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </section>

            <section data-ui="settings-index-section-4" data-settings-tone="amber" className="settings-color-panel space-y-4">
              <h3 data-ui="settings-index-h3-4" className="text-lg font-medium text-foreground flex items-center gap-2">
                <IconVersions className="w-5 h-5 text-primary" strokeWidth={1.75} aria-hidden="true" />
                {t("settings.versionTypes")}
              </h3>
              <SettingsVersions
                showAlpha={showAlpha}
                setShowAlpha={setShowAlpha}
                showBeta={showBeta}
                setShowBeta={setShowBeta}
                showSnapshot={showSnapshot}
                setShowSnapshot={setShowSnapshot}
              />
            </section>


            {!android && <section data-ui="settings-index-section-5" data-settings-tone="cyan" className="settings-color-panel space-y-4">
              <h3 data-ui="settings-index-h3-5" className="text-lg font-medium text-foreground flex items-center gap-2">
                <IconFolder className="w-5 h-5 text-primary" strokeWidth={1.75} />
                {t("settings.buildsFolder.title")}
              </h3>
              <div data-ui="settings-index-div-15" className="p-4 rounded-xl border border-border bg-muted/30">
                <p data-ui="settings-index-p-4" className="text-sm text-muted-foreground mb-3">{t("settings.buildsFolder.desc")}</p>
                <div data-ui="settings-index-div-16" className="flex items-center gap-3">
                  <code data-ui="settings-index-code-1" className="flex-1 truncate rounded-lg bg-background/60 border border-border px-3 py-2 text-xs text-muted-foreground">{instancesRoot || t("settings.buildsFolder.loading")}</code>
                  <button data-ui="settings-index-button-2" type="button" onClick={() => void handleChangeInstancesDir()} disabled={dataMoveBusy} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-primary text-primary-foreground hover:bg-primary/90 shrink-0 disabled:opacity-50">
                    {dataMoveBusy && <IconLoader2 className="h-3.5 w-3.5 animate-spin text-primary-foreground" />}
                    {t("settings.buildsFolder.change")}
                  </button>
                </div>
                {pendingDataRoot && <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/20 bg-primary/10 p-3">
                  <div className="min-w-0 text-xs"><p className="text-sm font-medium text-foreground">{t("settings.buildsFolder.pending")}</p><code className="mt-1 block break-all text-muted-foreground">{pendingDataRoot}</code></div>
                  <button type="button" disabled={dataMoveBusy} onClick={() => void restartForMove()} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-medium text-primary-foreground disabled:opacity-50"><IconRefresh className="h-3.5 w-3.5 text-primary-foreground" />{t("settings.buildsFolder.restart")}</button>
                </div>}
                {dataMoveError && <p role="alert" className="mt-3 text-xs text-destructive">{t(`settings.buildsFolder.errors.${dataMoveError}`, { defaultValue: t("settings.buildsFolder.failed", { message: dataMoveError }) })}</p>}
              </div>
            </section>}

            <section data-ui="settings-index-section-6" data-settings-tone="violet" className="settings-color-panel space-y-4">
              <h3 data-ui="settings-index-h3-6" className="text-lg font-medium text-foreground flex items-center gap-2">
                <IconShield className="w-5 h-5 text-primary" strokeWidth={1.75} />
                {t("settings.authlib")}
              </h3>
              <SettingsAuthlib
                enabled={authlibInjectorEnabled}
                setEnabled={setAuthlibInjectorEnabled}
                injectorType={injectorType}
                setInjectorType={setInjectorType}
                showWarningModal={showAuthlibWarningModal}
                setShowWarningModal={setShowAuthlibWarningModal}
              />
            </section>

            <section data-ui="settings-index-section-7" data-settings-tone="cyan" className="settings-color-panel space-y-4">
              <h3 data-ui="settings-index-h3-7" className="text-lg font-medium text-foreground flex items-center gap-2">
                <IconCloud className="w-5 h-5 text-primary" strokeWidth={1.75} />
                BMCL API
              </h3>
              <div data-ui="settings-index-div-17" className="p-4 rounded-xl border border-border bg-muted/30">
                <div data-ui="settings-index-div-18" className="flex items-center justify-between">
                  <div data-ui="settings-index-div-19" className="flex-1">
                    <div data-ui="settings-index-div-20" className="text-sm font-medium text-foreground">BMCL API</div>
                    <p data-ui="settings-index-p-5" className="text-xs text-muted-foreground mt-1">{t("settings.bmclapiDesc")}</p>
                  </div>
                  <SettingsSwitch checked={useBmclapi} onCheckedChange={setUseBmclapi} label={t("settings.bmclapiDesc")} />
                </div>
              </div>
            </section>
          </div>
        )}

        {android && activeSettingsTab === "android-renderer" && (
          <div data-settings-section="android-renderer" className={SETTINGS_CONTENT_ENTER_DELAYED + " min-h-0 flex-1 space-y-6 overflow-y-auto"}>
            <SettingsAndroidRenderer />
          </div>
        )}

        {(activeSettingsTab === "android-controls" || activeSettingsTab === "android-gamepad") && (
          <div data-settings-section="android-controls" className={`min-h-0 flex-1 space-y-6 overflow-y-auto ${SETTINGS_CONTENT_ENTER_DELAYED}`}>
            <SettingsAndroidControls />
          </div>
        )}

        {activeSettingsTab === "android-layouts" && (
          <div data-settings-section="android-layouts" className={`min-h-0 flex-1 space-y-6 overflow-y-auto ${SETTINGS_CONTENT_ENTER_DELAYED}`}>
            <SettingsAndroidLayouts />
          </div>
        )}

        {activeSettingsTab === "java" && (
          <div data-ui="settings-index-div-21" data-settings-section="java" className="min-h-0 flex-1 overflow-y-auto">
            {android ? <SettingsAndroidJava javaArgs={javaArgs} setJavaArgs={setJavaArgs} /> : <SettingsJava
              selectedJavaPath={selectedJavaPath}
              setSelectedJavaPath={setSelectedJavaPath}
              javaArgs={javaArgs}
              setJavaArgs={setJavaArgs}
              showJavaModal={showJavaModal}
              setShowJavaModal={setShowJavaModal}
              editingJavaVersion={editingJavaVersion}
              setEditingJavaVersion={setEditingJavaVersion}
              detectedJavaInstallations={detectedJavaInstallations}
              loadingJavaInstallations={loadingJavaInstallations}
              onPickJavaFile={handlePickJavaFile}
              onRefreshJava={() => void loadJavaInstallations(true)}
            />}
          </div>
        )}

        {activeSettingsTab === "themes" && (
          <div data-ui="settings-index-div-22" data-settings-section="themes" className="min-h-0 flex-1 overflow-y-auto">
            <SettingsThemes registry={registry} />
          </div>
        )}

        {activeSettingsTab === "language" && (
          <div data-ui="settings-index-div-23" data-settings-section="language" className="min-h-0 flex-1 overflow-y-auto">
            <SettingsLanguage
              selectedLanguage={selectedLanguage}
              setSelectedLanguage={setSelectedLanguage}
              autoGameLanguage={autoGameLanguage}
              setAutoGameLanguage={setAutoGameLanguage}
              t={t}
            />
          </div>
        )}

        {activeSettingsTab === "ai" && (
          <div data-ui="settings-index-div-24" data-settings-section="ai" className="min-h-0 flex-1 overflow-y-auto">
            <SettingsAi />
          </div>
        )}

        {activeSettingsTab === "storage" && (
          <div data-ui="settings-index-div-25" data-settings-section="storage" className="min-h-0 flex-1 overflow-y-auto">
            <SettingsStorage />
          </div>
        )}

        {activeSettingsTab === "about" && (
          <div data-ui="settings-index-div-26" data-settings-section="about" className={`min-h-0 flex-1 overflow-y-auto space-y-8 ${SETTINGS_CONTENT_ENTER_DELAYED}`}>
            <SettingsAbout t={t} resetCard={<SettingsResetCard onReset={resetSettings} />} />

          </div>
        )}
        </div>
        </div>
      </div>
    </div>
  )
}
