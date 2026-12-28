import { ModalCloseButton } from "@/components/ui/modal-close-button"
import { createPortal } from "react-dom"
import { useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { IconArrowLeft, IconArrowRight, IconCheck, IconLoader2, IconPlayerPlay, IconX } from "@tabler/icons-react"
import { cn } from "@/lib/utils"
import { useAccounts } from "@/src/AccountsContext"
import { changeLanguage } from "@/src/i18n"
import type { Theme } from "./settings/types"
import { ONBOARDING_COPY, type OnboardingLanguage } from "./onboarding/translations"
import { mbToMemory, memoryToMb } from "@/lib/memory"
import { isAndroidRenderer } from "@/lib/app-platform"
import { androidProfile, androidProfileKey } from "@/lib/android-game-settings"
import { StepDots } from "./onboarding/step-dots"
import { StepLanguage } from "./onboarding/step-language"
import { StepTheme } from "./onboarding/step-theme"
import { StepImport } from "./onboarding/step-import"
import { StepLayout } from "./onboarding/step-layout"
import { StepAccount } from "./onboarding/step-account"
import { StepMemory } from "./onboarding/step-memory"
import { OfflineModal } from "./onboarding/offline-modal"

type OnboardingModalProps = {
  selectedTheme: string
  /** Пресеты вместе со своими темами — из реестра тем лаунчера. */
  themes: Theme[]
  onSelectTheme: (themeId: string) => void
  onFinish: () => void
  onSkip: () => void
}

function normalizeMemoryValue(value: string | undefined, fallback: string) {
  const trimmed = value?.trim()
  if (!trimmed) return fallback
  const upper = trimmed.toUpperCase()
  if (upper.endsWith("G") || upper.endsWith("M")) return upper
  return `${upper}G`
}

function getAvatarUrl(account: { uuid?: string; type?: string; skinUrl?: string }, username: string) {
  if (account.type === "offline") return "avatar://head/Steve"
  const name = username || "Steve"
  const params = new URLSearchParams()
  if (account.type) params.set("type", account.type)
  if (account.uuid) params.set("uuid", account.uuid)
  if (account.skinUrl) params.set("skin_url", account.skinUrl)
  const qs = params.toString() ? `?${params.toString()}` : ""
  return `avatar://head/${encodeURIComponent(name)}${qs}`
}

export function OnboardingModal({ selectedTheme, themes, onSelectTheme, onFinish, onSkip }: OnboardingModalProps) {
  const { accounts, addAccount, activeAccount, setActiveAccount } = useAccounts()
  const { t } = useTranslation()
  const isAndroid = isAndroidRenderer()
  const [mounted, setMounted] = useState(false)
  const [stepIndex, setStepIndex] = useState(0)
  const [selectedLanguage, setSelectedLanguage] = useState<OnboardingLanguage>(() => {
    const stored = localStorage.getItem("language")
    return stored && stored in ONBOARDING_COPY ? stored as OnboardingLanguage : "ru"
  })
  const [offlineUsername, setOfflineUsername] = useState("")
  const [allowInvalidUsername, setAllowInvalidUsername] = useState(false)
  const [showOfflineAccountModal, setShowOfflineAccountModal] = useState(false)
  const [memoryMin, setMemoryMin] = useState("512M")
  const [memoryMax, setMemoryMax] = useState("4G")
  const [importableInstances, setImportableInstances] = useState<ImportableLauncherInstance[]>([])
  const [selectedImportIds, setSelectedImportIds] = useState<string[]>([])
  const [importingInstances, setImportingInstances] = useState(false)
  const [activeFilter, setActiveFilter] = useState<string | null>(null)
  const [importedCount, setImportedCount] = useState(0)
  const [elyByLoading, setElyByLoading] = useState(false)
  const [xnSkinsLoading, setXnSkinsLoading] = useState(false)
  const [microsoftLoading, setMicrosoftLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    setMounted(true)
    return () => setMounted(false)
  }, [])

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail
      if (detail) addAccount({ ...detail, isActive: accounts.length === 0 })
    }
    window.addEventListener("onboarding:add-account", handler)
    return () => window.removeEventListener("onboarding:add-account", handler)
  }, [accounts.length, addAccount])

  useEffect(() => {
    let cancelled = false
    const loadSettings = async () => {
      const api = window.electrobunAPI
      if (!api) return
      const [min, max, discoveredInstances, androidRaw] = await Promise.all([
        api.getSetting("memoryMin"),
        api.getSetting("memoryMax"),
        isAndroid ? Promise.resolve([]) : (api.discoverImportableInstances?.() ?? Promise.resolve([])),
        isAndroid ? api.getSetting(androidProfileKey("default")) : Promise.resolve(null),
      ])
      if (cancelled) return
      if (isAndroid) {
        const profile = androidProfile(androidRaw)
        setMemoryMin(normalizeMemoryValue(profile.memoryMin, "512M"))
        setMemoryMax(profile.memoryMode === "manual"
          ? normalizeMemoryValue(profile.memoryMax, "4G")
          : mbToMemory(profile.memory))
      } else {
        setMemoryMin(normalizeMemoryValue(min, "512M"))
        setMemoryMax(normalizeMemoryValue(max, "4G"))
      }
      setImportableInstances(discoveredInstances)
      setSelectedImportIds(discoveredInstances.map((i: ImportableLauncherInstance) => i.id))
    }
    void loadSettings()
    return () => { cancelled = true }
  }, [])

  const copy = ONBOARDING_COPY[selectedLanguage] ?? ONBOARDING_COPY.en
  const steps = useMemo(
    () => isAndroid
      ? copy.steps.map((step, index) => index === 2 ? copy.layoutStep : step)
      : copy.steps,
    [copy, isAndroid]
  )
  const anyLoginLoading = elyByLoading || xnSkinsLoading || microsoftLoading
  const isLastStep = stepIndex === steps.length - 1
  const currentStep = steps[stepIndex]
  const STEP_ICONS = [IconPlayerPlay, IconPlayerPlay, IconPlayerPlay, IconPlayerPlay, IconPlayerPlay]
  const CurrentStepIcon = STEP_ICONS[stepIndex] ?? IconPlayerPlay

  const canProceed = useMemo(() => {
    if (stepIndex === 0) return Boolean(selectedLanguage)
    if (stepIndex === 1) return Boolean(selectedTheme)
    if (stepIndex === 2) return true
    if (stepIndex === 3) return accounts.length > 0
    if (stepIndex === 4) {
      const minMb = memoryToMb(memoryMin)
      const maxMb = memoryToMb(memoryMax)
      return minMb > 0 && maxMb >= minMb
    }
    return true
  }, [accounts.length, memoryMax, memoryMin, selectedLanguage, selectedTheme, stepIndex])

  const persistLanguage = (languageId: OnboardingLanguage) => {
    setSelectedLanguage(languageId)
    changeLanguage(languageId)
    setError("")
  }

  /**
   * Выбор темы целиком делегирован реестру (`onSelectTheme` — это
   * `registry.selectTheme`): он применяет тему и пишет её в localStorage + БД.
   * Раньше здесь был ещё и свой поиск по `presetThemes` с `applyTheme` — он не
   * знал о своих темах и дублировал работу реестра.
   */
  const persistTheme = (themeId: string) => {
    onSelectTheme(themeId)
    setError("")
  }

  const addOfflineAccount = () => {
    const username = offlineUsername.trim()
    if (!username) { setError(copy.errors.offlineUsername); return }
    if (!/^[A-Za-z0-9_]{3,16}$/.test(username) && !allowInvalidUsername) { setError(copy.errors.offlineUsernameInvalid); return }
    addAccount({ id: `${Date.now()}`, type: "offline", username, isActive: accounts.length === 0 })
    setOfflineUsername("")
    setAllowInvalidUsername(false)
    setShowOfflineAccountModal(false)
    setError("")
  }

  const handleProviderLogin = async (provider: "elyby" | "xnskins" | "microsoft", requestId?: string) => {
    setError("")
    const loadingSetters = { elyby: setElyByLoading, xnskins: setXnSkinsLoading, microsoft: setMicrosoftLoading }
    const loginFns = { elyby: "loginElyBy", xnskins: "loginXnSkins", microsoft: "loginMicrosoft" } as const
    loadingSetters[provider](true)
    try {
      const result = await (window.electrobunAPI as any)?.[loginFns[provider]](requestId)
      if (result) addAccount({ id: result.id, type: provider, username: result.username, uuid: result.uuid, skinUrl: result.skinUrl, isActive: accounts.length === 0 })
    } catch (e) { setError(e instanceof Error ? e.message : copy.errors.loginFailed) }
    finally { loadingSetters[provider](false) }
  }

  const toggleImportSelection = (instanceId: string) => {
    setSelectedImportIds((c) => c.includes(instanceId) ? c.filter((id) => id !== instanceId) : [...c, instanceId])
  }

  const filterSource = (source: string) => {
    setActiveFilter((prev) => prev === source ? null : source)
  }

  const importSelectedInstances = async () => {
    if (!selectedImportIds.length) return
    setImportingInstances(true)
    setError("")
    try {
      const api = window.electrobunAPI
      if (!api) return
      const importFn = api.importLauncherInstances ?? api.importGdLauncherInstances
      if (!importFn) return
      const result = await importFn.call(api, selectedImportIds)
      if (!result.success) { setError(result.error || copy.errors.importFailed); return }
      setImportedCount(result.imported)
      if (result.imported > 0) {
        window.dispatchEvent(new CustomEvent("cloud:imported", { detail: { type: "build" } }))
      }
    } catch (e) { setError(e instanceof Error ? e.message : copy.errors.importFailed) }
    finally { setImportingInstances(false) }
  }

  const persistLauncherSettings = async () => {
    const api = window.electrobunAPI
    if (!api) return
    const memoryMinValue = normalizeMemoryValue(memoryMin, "512M")
    const memoryMaxValue = normalizeMemoryValue(memoryMax, "4G")
    const writes: Promise<unknown>[] = [
      api.setSetting("language", selectedLanguage),
      api.setSetting("memoryMin", memoryMinValue),
      api.setSetting("memoryMax", memoryMaxValue),
    ]
    if (isAndroidRenderer()) {
      // На Android игра берёт память из android.game.default, а не из глобальных
      // memoryMin/memoryMax — сохраняем выбранный максимум в оба места.
      writes.push((async () => {
        let stored: Record<string, unknown> = {}
        try {
          const raw = JSON.parse(await api.getSetting(androidProfileKey("default")) || "{}")
          if (raw && typeof raw === "object" && !Array.isArray(raw)) stored = raw
        } catch {}
        stored.memoryMode = "slider"
        stored.memory = memoryToMb(memoryMaxValue)
        stored.memoryMin = memoryMinValue
        stored.memoryMax = memoryMaxValue
        await api.setSetting(androidProfileKey("default"), JSON.stringify(stored))
      })())
    }
    await Promise.all(writes)
  }

  const handleContinue = async () => {
    if (!canProceed) return
    if (!isLastStep) { setError(""); setStepIndex((c) => c + 1); return }
    setSaving(true)
    setError("")
    try { await persistLauncherSettings(); onFinish() }
    catch (e) { setError(e instanceof Error ? e.message : copy.errors.settingsFailed) }
    finally { setSaving(false) }
  }

  const handleSkip = () => {
    // Язык уже применён через changeLanguage (localStorage); синхронизируем его
    // с настройками main, чтобы после пропуска онбординга не терялся при смене профиля.
    void window.electrobunAPI?.setSetting("language", selectedLanguage).catch(() => {})
    onSkip()
  }

  const handleBack = () => { if (stepIndex > 0) { setError(""); setStepIndex((c) => c - 1) } }

  useEffect(() => {
    if (!mounted) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || showOfflineAccountModal) return
      event.preventDefault()
      void window.electrobunAPI?.setSetting("language", selectedLanguage).catch(() => {})
      onSkip()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [mounted, onSkip, selectedLanguage, showOfflineAccountModal])

  const renderStepContent = () => {
    switch (stepIndex) {
      case 0: return <StepLanguage selectedLanguage={selectedLanguage} copy={copy} onSelect={persistLanguage} />
      case 1: return <StepTheme themes={themes} selectedTheme={selectedTheme} onSelect={persistTheme} />
      case 2: return isAndroid
        ? <StepLayout copy={copy} />
        : <StepImport copy={copy} importableInstances={importableInstances} selectedImportIds={selectedImportIds} activeFilter={activeFilter} importingInstances={importingInstances} importedCount={importedCount} onToggle={toggleImportSelection} onFilterSource={filterSource} onImport={importSelectedInstances} />
      case 3: return <StepAccount copy={copy} accounts={accounts as any} anyLoginLoading={anyLoginLoading} getAvatarUrl={getAvatarUrl} setActiveAccount={setActiveAccount} onProviderLogin={handleProviderLogin} onOpenOffline={() => setShowOfflineAccountModal(true)} />
      case 4: return <StepMemory copy={copy} memoryMin={memoryMin} memoryMax={memoryMax} onChange={(min, max) => { setMemoryMin(min); setMemoryMax(max) }} onError={setError} />
      default: return null
    }
  }

  if (!mounted) return null

  return createPortal(
    <div data-ui="onboarding-modal-div-1" data-component="onboarding-modal" className="launcher-modal-overlay fixed inset-0 z-[100] flex items-center justify-center bg-background/72 px-4 py-5 backdrop-blur-sm">
      <div data-ui="onboarding-modal-div-2" className="mx-auto flex h-[min(680px,calc(100dvh_-_6rem_-_env(safe-area-inset-top)_-_env(safe-area-inset-bottom)))] w-full max-w-[980px] flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl">
        <div data-ui="onboarding-modal-div-3" className="border-b border-border px-5 py-4">
          <div data-ui="onboarding-modal-div-4" className="flex items-start justify-between gap-4">
            <div data-ui="onboarding-modal-div-5" className="flex min-w-0 items-start gap-3">
              <div data-ui="onboarding-modal-div-6" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary shadow-[0_0_16px_var(--glow-primary)]">
                <CurrentStepIcon className="h-5 w-5" strokeWidth={1.8} />
              </div>
              <div data-ui="onboarding-modal-div-7" className="min-w-0">
                <h2 data-ui="onboarding-modal-h2-1" className="text-xl font-semibold text-foreground">{t("onboarding.initialSetup")}</h2>
                <p data-ui="onboarding-modal-p-1" className="mt-1 text-sm text-muted-foreground">{currentStep.description}</p>
              </div>
            </div>
            <ModalCloseButton onClick={handleSkip} title={copy.skip} />
          </div>
          <div data-ui="onboarding-modal-div-8" className="mt-4 h-2 overflow-hidden rounded-full bg-muted">
            <div data-ui="onboarding-modal-div-9" className="h-full rounded-full bg-primary transition-all duration-300"
              style={{ width: `${((stepIndex + 1) / steps.length) * 100}%` }} />
          </div>
          <div data-ui="onboarding-modal-div-10" className="mt-3 flex items-center justify-between gap-3">
            <div data-ui="onboarding-modal-div-11" className="text-sm text-muted-foreground">
              {t("onboarding.step", { current: stepIndex + 1, total: steps.length })}
            </div>
          </div>
          <div data-ui="onboarding-modal-div-12" className="mt-4">
            <StepDots steps={steps} stepIndex={stepIndex} android={isAndroid} onSelectStep={(i) => { setError(""); setStepIndex(i) }} />
          </div>
        </div>

        <div data-ui="onboarding-modal-div-13" className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
          <div data-ui="onboarding-modal-div-14" className="mx-auto max-w-5xl">
            {renderStepContent()}
            {error && (
              <div data-ui="onboarding-modal-div-15" className="mt-5 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                {error}
              </div>
            )}
          </div>
        </div>

        {showOfflineAccountModal && (
          <OfflineModal copy={copy} offlineUsername={offlineUsername} allowInvalidUsername={allowInvalidUsername} onUsernameChange={setOfflineUsername} onAllowInvalidChange={setAllowInvalidUsername} onAdd={addOfflineAccount} onClose={() => setShowOfflineAccountModal(false)} />
        )}

        <div data-ui="onboarding-modal-div-16" className="flex items-center justify-between gap-3 max-lg:flex-wrap border-t border-border px-5 py-4">
          <button data-ui="onboarding-modal-button-2" type="button" onClick={handleBack} disabled={stepIndex === 0 || saving}
            className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-border bg-card px-5 text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50">
            <IconArrowLeft className="h-4 w-4" strokeWidth={1.9} /> {copy.back}
          </button>
          <div data-ui="onboarding-modal-div-17" className="flex items-center gap-3">
            <button data-ui="onboarding-modal-button-3" type="button" onClick={() => void handleContinue()} disabled={!canProceed || anyLoginLoading || saving}
              className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-primary px-6 font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60">
              {saving ? <IconLoader2 className="h-4 w-4 animate-spin" strokeWidth={2} /> : null}
              {isLastStep ? copy.finish : copy.next}
              {!saving && <IconArrowRight className="h-4 w-4" strokeWidth={1.9} />}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
