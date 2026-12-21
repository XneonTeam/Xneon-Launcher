import { useLayoutEffect, useRef } from "react"
import { IconAdjustments, IconDeviceGamepad, IconDeviceGamepad2, IconLayoutGrid, IconCoffee, IconPalette, IconLanguage, IconInfoCircle, IconRobotAi, IconDatabase } from "@tabler/icons-react"
import type { SettingsTab } from "./types"

const ICONS: Record<string, React.ComponentType<{ className?: string; strokeWidth?: number }>> = {
  IconDeviceGamepad2,
  IconDeviceGamepad,
  IconAdjustments,
  IconLayoutGrid,
  IconCoffee,
  IconPalette,
  IconLanguage,
  IconInfoCircle,
  IconRobotAi,
  IconDatabase,
}

interface SettingsTabsProps {
  tabs: { id: SettingsTab; labelKey: string; icon: string }[]
  activeTab: SettingsTab
  setActiveTab: (tab: SettingsTab) => void
  t: (key: string) => string
}

export function SettingsTabs({ tabs, activeTab, setActiveTab, t }: SettingsTabsProps) {
  const activeButton = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const button = activeButton.current
    const nav = button?.parentElement
    if (!button || !nav) return
    const reveal = () => {
      const item = button.getBoundingClientRect()
      const bounds = nav.getBoundingClientRect()
      if (item.left < bounds.left) nav.scrollLeft += item.left - bounds.left - 5
      else if (item.right > bounds.right) nav.scrollLeft += item.right - bounds.right + 5
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(nav)
    observer.observe(button)
    return () => observer.disconnect()
  }, [activeTab, t])

  return (
    <nav data-ui="settings-settings-tabs-div-1" data-component="settings-tabs" className="settings-nav" aria-label={t("settings.title")}>
      {tabs.map((tab) => {
        const Icon = ICONS[tab.icon]
        return (
          <button data-ui="settings-settings-tabs-button-1"
            key={tab.id}
            ref={activeTab === tab.id ? activeButton : undefined}
            type="button"
            aria-current={activeTab === tab.id ? "page" : undefined}
            aria-controls="settings-panel"
            data-tab={tab.id}
            data-active={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className="settings-nav-item"
          >
            {Icon && <Icon className="w-4 h-4 text-current" strokeWidth={1.75} aria-hidden="true" />}
            {t(tab.labelKey)}
          </button>
        )
      })}
    </nav>
  )
}

