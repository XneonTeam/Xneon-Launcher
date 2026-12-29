import { ModalCloseButton } from "@/components/ui/modal-close-button"
import { ModalTitleIcon } from "@/components/ui/modal-title-icon"
import { IconX as LauncherCancelIcon } from "@tabler/icons-react"
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import {
  IconColorSwatch, IconPlus, IconCopy, IconTrash, IconDownload, IconUpload, IconCategoryPlus,
  IconChevronDown, IconChevronRight,
  IconPencil, IconPuzzle, IconSparkles, IconMap,
  IconSettings, IconFolder, IconLayoutGrid, IconLayoutList, IconRefreshDot, IconPhoto,
  IconCheck, IconLoader2, IconPlayerPlay, IconLink,
  IconFileZip, IconFileTypeHtml, IconFileTypeCsv, IconFileText, IconJson, IconMarkdown,
} from "@tabler/icons-react"
import { cn } from "@/lib/utils"
import { ProviderIcon } from "@/components/launcher/provider-icon"
import { BuildExportDialog, type BuildExportTab } from "./build-export-dialog"
import { FloatingContextMenu } from "@/components/ui/floating-context-menu"
import { DeleteButton } from "@/components/ui/delete-button"
import { ModalLayer } from "@/components/ui/modal-layer"
import { InstanceExportModal } from "./instance-export-modal"
import { LoaderIcon, loaderLabel } from "./loader-icon"
import { PlatformBadge } from "@/components/launcher/platform-icon"
import { CategoryAssignModal } from "@/components/launcher/category-assign-modal"
import type { Build } from "./types"
import type { BuildExportCategory, BuildExportEntry, BuildExportFormat, BuildExportTree } from "@xnlc/types"
import { IconPickerModal } from "./icon-picker-modal"
import { usePersistentLayout } from "@/src/hooks/use-persistent-layout"
import { EntityIcon } from "./entity-icon"
import { InstanceTrashToast } from "./instance-trash-toast"
import type { CategoryIconMap } from "@/src/hooks/use-category-icons"
import { useActivityCenter } from "@/src/ActivityCenterContext"

interface InstanceListProps {
  builds: Build[]
  totalBuilds: number
  onCreate: () => void
  onDelete: (id: string) => void
  onTrash: (id: string) => Promise<boolean>
  onUndoTrash: () => Promise<Build | null>
  onDuplicate: (id: string) => Promise<Build | null>
  onExportTree: (id: string) => Promise<BuildExportTree>
  /** Сохранение `.packignore` при закрытии окна. */
  onSaveExportIgnore: (id: string, blocked: string[]) => Promise<void>
  onExportPack: (id: string, format: BuildExportFormat, categories?: BuildExportCategory[], blocked?: string[]) => Promise<{ success: boolean; path?: string; error?: string }>
  onExportModlist: (id: string, format: "html" | "markdown" | "json" | "csv" | "plaintext") => Promise<{ success: boolean; path?: string; error?: string }>
  onSetGroup: (id: string, group: string) => void
  onRenameGroup: (oldName: string, newName: string) => void
  onDeleteGroup: (group: string) => void
  /** Создание категории: только создаёт, вещь не перемещает. */
  onCreateCategory: (group: string) => void
  onOpen: (id: string) => void
  groups: string[]
  collapsedGroups: Set<string>
  onToggleGroupCollapse: (group: string) => void
  /** Иконки категорий (имя → src) и их правка — задаются в контекстном меню категории. */
  categoryIcons: CategoryIconMap
  onSetCategoryIcon: (group: string, icon: string) => void
  updatesCountByBuild?: Record<string, number>
}

const BUILD_DND_MIME = "application/x-xnlc-build-id"

const MODLIST_FORMATS: Array<{ id: "html" | "markdown" | "json" | "csv" | "plaintext"; label: string; icon: React.ReactNode }> = [
  { id: "html", label: "HTML", icon: <IconFileTypeHtml className="h-4 w-4" strokeWidth={1.75} /> },
  { id: "markdown", label: "MD", icon: <IconMarkdown className="h-4 w-4" strokeWidth={1.75} /> },
  { id: "json", label: "JSON", icon: <IconJson className="h-4 w-4" strokeWidth={1.75} /> },
  { id: "csv", label: "CSV", icon: <IconFileTypeCsv className="h-4 w-4" strokeWidth={1.75} /> },
  { id: "plaintext", label: "TXT", icon: <IconFileText className="h-4 w-4" strokeWidth={1.75} /> },
]

/** Форматы экспорта сборки — подменю в контекстном меню, как у модлиста. */
const EXPORT_FORMATS: Array<{ id: BuildExportFormat; label: string; descKey: string; icon: React.ReactNode }> = [
  { id: "xneon", label: "ZIP", descKey: "buildExport.formatXneonDesc", icon: <IconFileZip className="h-4 w-4" strokeWidth={1.75} /> },
  { id: "mrpack", label: "MRPACK", descKey: "buildExport.formatMrpackDesc", icon: <ProviderIcon source="modrinth" className="h-4 w-4" /> },
  { id: "curseforge", label: "CURSEFORGE", descKey: "buildExport.formatCurseforgeDesc", icon: <ProviderIcon source="curseforge" className="h-4 w-4" /> },
]

/**
 * Категории окна экспорта — прежнее моноокно. Внутри каждой категории main
 * разворачивает реальные папки сборки, поэтому созданные модами каталоги
 * (coremods и т.п.) попадают в «данные». Логи и кэши не предлагаются.
 */
function buildExportCategories(t: (key: string) => string): Array<{ id: BuildExportCategory; label: string; description: string; icon: React.ReactNode }> {
  return [
    { id: "mods", label: t("exportCat.mods"), description: t("exportCat.modsDesc"), icon: <IconPuzzle className="h-5 w-5 text-muted-foreground" strokeWidth={1.75} /> },
    { id: "resourcepacks", label: t("exportCat.resourcepacks"), description: t("exportCat.resourcepacksDesc"), icon: <IconPhoto className="h-5 w-5 text-muted-foreground" strokeWidth={1.75} /> },
    { id: "shaderpacks", label: t("exportCat.shaderpacks"), description: t("exportCat.shaderpacksDesc"), icon: <IconSparkles className="h-5 w-5 text-muted-foreground" strokeWidth={1.75} /> },
    { id: "saves", label: t("exportCat.saves"), description: t("exportCat.savesDesc"), icon: <IconMap className="h-5 w-5 text-muted-foreground" strokeWidth={1.75} /> },
    { id: "data", label: t("exportCat.data"), description: t("exportCat.dataDesc"), icon: <IconSettings className="h-5 w-5 text-muted-foreground" strokeWidth={1.75} /> },
  ]
}

const DEFAULT_EXPORT_CATEGORIES: BuildExportCategory[] = ["mods", "resourcepacks", "shaderpacks", "saves", "data"]

/** Все родительские пути дерева: по ним окно раскрывает ветки с исключениями. */
function exportPathAncestors(path: string): string[] {
  const parts = path.split("/")
  return parts.slice(1).map((_, index) => parts.slice(0, index + 1).join("/"))
}

export const InstanceList = memo(function InstanceList({
  builds, totalBuilds, onCreate, onDelete, onTrash, onUndoTrash, onDuplicate,
  onExportTree, onSaveExportIgnore, onExportPack, onExportModlist, onSetGroup, onRenameGroup,
  onDeleteGroup, onOpen, groups, collapsedGroups, onToggleGroupCollapse,
  categoryIcons, onSetCategoryIcon, onCreateCategory,
  updatesCountByBuild,
}: InstanceListProps) {
  const { t } = useTranslation()
  const { pushNotification } = useActivityCenter()
  const exportCategoryOptions = buildExportCategories(t)
  const [trashedName, setTrashedName] = useState<string | null>(null)
  // Сборка, которую сейчас отправляем в корзину: перемещение папки на диске занимает
  // время, поэтому плитка сразу гасится и показывает загрузку.
  const [trashingId, setTrashingId] = useState<string | null>(null)
  const undoTimeoutRef = useRef<number | null>(null)
  const [exportingId, setExportingId] = useState<string | null>(null)
  const [exportProgress, setExportProgress] = useState<{ current: number; total: number } | null>(null)
  const [exportDialogFor, setExportDialogFor] = useState<string | null>(null)
  const [exportFormat, setExportFormat] = useState<BuildExportFormat>("xneon")
  const [exportTab, setExportTab] = useState<BuildExportTab>("categories")
  const [exportCategories, setExportCategories] = useState<Set<BuildExportCategory>>(() => new Set(DEFAULT_EXPORT_CATEGORIES))
  const [exportEntries, setExportEntries] = useState<BuildExportEntry[]>([])
  const [exportEntriesLoading, setExportEntriesLoading] = useState(false)
  // Список исключённых путей — содержимое `.packignore`.
  const [exportBlocked, setExportBlocked] = useState<Set<string>>(() => new Set())
  const [exportExpanded, setExportExpanded] = useState<Set<string>>(() => new Set())
  // Ответ на дерево приходит асинхронно: закрытие/смена сборки не должны
  // перетирать состояние новой попытки.
  const exportEntriesRequestRef = useRef(0)
  // Сохранять `.packignore` можно только после успешной загрузки дерева, иначе
  // неудачная попытка затёрла бы прежние исключения пустым списком.
  const exportLoadedRef = useRef(false)
  const [modlistMenuFor, setModlistMenuFor] = useState<string | null>(null)
  const [exportMenuFor, setExportMenuFor] = useState<string | null>(null)
  const [assignMenu, setAssignMenu] = useState<{ id: string } | null>(null)
  const [groupContextMenu, setGroupContextMenu] = useState<{ group: string; x: number; y: number } | null>(null)
  const [buildContextMenu, setBuildContextMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const [renameGroupFor, setRenameGroupFor] = useState<string | null>(null)
  const [renameGroupDraft, setRenameGroupDraft] = useState("")
  // Перетаскивание сборки в категорию прямо в списке. Идентификатор держим ещё и
  // в ref: так drop работает, даже если браузер не отдал dataTransfer (и это
  // удобно проверять синтетическими событиями).
  const [dragOverGroup, setDragOverGroup] = useState<string | null>(null)
  const [draggingBuildId, setDraggingBuildId] = useState<string | null>(null)
  const draggingBuildIdRef = useRef<string | null>(null)
  const [pressedBuildId, setPressedBuildId] = useState<string | null>(null)
  // Категория, для которой сейчас выбирают иконку (null — пикер закрыт).
  const [iconPickerFor, setIconPickerFor] = useState<string | null>(null)
  const [layoutMode, changeLayout] = usePersistentLayout("xneon-launcher:buildsLayout")
  // На Android/тач-экранах HTML5 drag по долгому нажатию конфликтует с
  // контекстным меню: dragstart успевает включить «перетаскивание», а dragend
  // не приходит, и карточка навсегда остаётся полупрозрачной. Перетаскивание —
  // только для устройств с мышью; на тач-устройствах категория меняется из меню.
  const dragEnabled = useMemo(
    () => typeof window !== "undefined" && typeof window.matchMedia === "function"
      && window.matchMedia("(hover: hover) and (pointer: fine)").matches,
    [],
  )

  /**
   * Play на карточке сборки: открываем главную с уже выбранным загрузчиком
   * «Сборка» и этой сборкой, а главная сразу запускает игру — иначе клик
   * «Играть» выглядел как «ничего не произошло». Подписи главной читаются из
   * localStorage при её открытии, поэтому порядок «сначала prefs, потом переход»
   * важен. Флаг авто-запуска одноразовый: главная снимет его сама.
   */
  const openBuildOnHome = useCallback((build: Build) => {
    try {
      localStorage.setItem("xneon-launcher:lastModLoader", "instance")
      localStorage.setItem("xneon-launcher:lastVersion", build.name)
      localStorage.removeItem("xneon-launcher:lastLoaderVersion")
      localStorage.setItem("xneon-launcher:autoLaunchBuild", build.name)
    } catch {
      // localStorage может быть недоступен — переход всё равно делаем.
    }
    window.dispatchEvent(new Event("launcher:open-home"))
  }, [])

  // Прогресс сборки архива из main: иначе экспорт большой сборки выглядел зависанием.
  useEffect(() => {
    if (!exportingId) {
      setExportProgress(null)
      return
    }
    const off = window.electrobunAPI?.onBuildExportProgress?.((progress) => setExportProgress(progress))
    return () => off?.()
  }, [exportingId])

  const groupedBuilds = useMemo(() => {
    const map = new Map<string, Build[]>()
    for (const b of builds) {
      const key = b.group ?? ""
      const list = map.get(key)
      if (list) list.push(b)
      else map.set(key, [b])
    }
    return map
  }, [builds])

  // Сколько сборок в каждой категории — показываем в модале категорий.
  const groupCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const b of builds) {
      if (b.group) counts[b.group] = (counts[b.group] ?? 0) + 1
    }
    return counts
  }, [builds])

  const sortedGroupKeys = useMemo(() => {
    // Плюс созданные категории: пустая категория тоже должна быть видна в списке.
    const keys = Array.from(new Set<string>([...groupedBuilds.keys(), ...groups]))
    keys.sort((a, b) => {
      if (a === "") return 1
      if (b === "") return -1
      return a.localeCompare(b)
    })
    return keys
  }, [groupedBuilds, groups])

  /**
   * Во время перетаскивания «Без группы» должно быть доступно как цель сброса,
   * даже если неcategorized сборок сейчас нет — иначе сборку из категории
   * нельзя вернуть в общий список.
   */
  const dropTargetKeys = useMemo(() => {
    if (!draggingBuildId) return sortedGroupKeys
    if (sortedGroupKeys.includes("")) return sortedGroupKeys
    return [...sortedGroupKeys, ""]
  }, [sortedGroupKeys, draggingBuildId])

  const handleBuildDragStart = useCallback((event: React.DragEvent, build: Build) => {
    if (!dragEnabled) {
      event.preventDefault()
      return
    }
    draggingBuildIdRef.current = build.id
    setDraggingBuildId(build.id)
    event.dataTransfer.effectAllowed = "move"
    event.dataTransfer.setData(BUILD_DND_MIME, build.id)
    event.dataTransfer.setData("text/plain", build.name)
  }, [dragEnabled])

  const clearDragState = useCallback(() => {
    draggingBuildIdRef.current = null
    setDraggingBuildId(null)
    setDragOverGroup(null)
    setPressedBuildId(null)
  }, [])

  const handleBuildDragEnd = useCallback(() => {
    clearDragState()
  }, [clearDragState])

  const handleGroupDragOver = useCallback((event: React.DragEvent, groupKey: string) => {
    const id = draggingBuildIdRef.current ?? event.dataTransfer.getData(BUILD_DND_MIME)
    if (!id) return
    // Без preventDefault браузер считает элемент невалидной целью и drop не придёт.
    event.preventDefault()
    event.dataTransfer.dropEffect = "move"
    setDragOverGroup(prev => (prev === groupKey ? prev : groupKey))
  }, [])

  const handleGroupDrop = useCallback((event: React.DragEvent, groupKey: string) => {
    const id = event.dataTransfer.getData(BUILD_DND_MIME) || draggingBuildIdRef.current
    event.preventDefault()
    event.stopPropagation()
    draggingBuildIdRef.current = null
    setDraggingBuildId(null)
    setDragOverGroup(null)
    if (!id) return
    const build = builds.find(b => b.id === id)
    if (!build) return
    if ((build.group ?? "") === groupKey) return
    onSetGroup(id, groupKey)
  }, [builds, onSetGroup])

  const handleTrash = useCallback(async (id: string) => {
    const build = builds.find((b) => b.id === id)
    if (trashingId) return
    setTrashingId(id)
    try {
      const ok = await onTrash(id)
      if (!ok) return
      setTrashedName(build?.name ?? t("instanceList.build"))
      if (undoTimeoutRef.current !== null) window.clearTimeout(undoTimeoutRef.current)
      undoTimeoutRef.current = window.setTimeout(() => setTrashedName(null), 8000)
    } finally {
      setTrashingId(null)
    }
  }, [builds, onTrash, trashingId])

  const handleUndo = useCallback(async () => {
    if (undoTimeoutRef.current !== null) window.clearTimeout(undoTimeoutRef.current)
    await onUndoTrash()
    setTrashedName(null)
  }, [onUndoTrash])

  /**
   * Окно экспорта: формат выбран в меню, вкладка «Категории» повторяет обычный
   * набор, вкладка «Выборочно» подгружает дерево файлов сборки и сохранённые
   * исключения из `.packignore`.
   */
  const openExportDialog = useCallback((id: string, format: BuildExportFormat) => {
    const request = ++exportEntriesRequestRef.current
    exportLoadedRef.current = false
    setExportDialogFor(id)
    setExportFormat(format)
    setExportTab("categories")
    setExportCategories(new Set(DEFAULT_EXPORT_CATEGORIES))
    setExportEntries([])
    setExportBlocked(new Set())
    setExportExpanded(new Set())
    setExportEntriesLoading(true)
    void onExportTree(id).then(tree => {
      if (exportEntriesRequestRef.current !== request) return
      exportLoadedRef.current = true
      setExportEntries(tree.entries)
      setExportBlocked(new Set(tree.blocked))
      // Ветки со снятыми галочками сразу раскрыты, чтобы было
      // видно, что именно не попадёт в архив.
      setExportExpanded(new Set(tree.blocked.flatMap(path => exportPathAncestors(path))))
    }).catch(() => {
      if (exportEntriesRequestRef.current === request) setExportEntries([])
    }).finally(() => {
      if (exportEntriesRequestRef.current === request) setExportEntriesLoading(false)
    })
  }, [onExportTree])

  const closeExportDialog = useCallback(() => {
    exportEntriesRequestRef.current++
    const id = exportDialogFor
    if (id && exportLoadedRef.current) {
      exportLoadedRef.current = false
      void onSaveExportIgnore(id, Array.from(exportBlocked))
    }
    setExportDialogFor(null)
    setExportEntriesLoading(false)
  }, [exportDialogFor, exportBlocked, onSaveExportIgnore])

  const handleExportBuild = useCallback(async () => {
    const id = exportDialogFor
    if (!id) return
    const format = exportFormat
    const categories = exportTab === "categories" ? Array.from(exportCategories) : undefined
    const blocked = exportTab === "folders" ? Array.from(exportBlocked) : undefined
    closeExportDialog()
    setExportingId(id)
    try {
      const result = await onExportPack(id, format, categories, blocked)
      if (!result.success && result.error) console.warn("[Сборки] Экспорт не удался:", result.error)
    } finally { setExportingId(null) }
  }, [closeExportDialog, exportDialogFor, exportFormat, exportTab, exportCategories, exportBlocked, onExportPack])

  const handleExportModlist = useCallback(async (id: string, format: "html" | "markdown" | "json" | "csv" | "plaintext") => {
    setModlistMenuFor(null)
    const result = await onExportModlist(id, format)
    if (!result.success && result.error) console.warn("[Сборки] Экспорт модлиста не удался:", result.error)
  }, [onExportModlist])

  const handleCreateShortcut = useCallback(async (id: string) => {
    const build = builds.find(item => item.id === id)
    if (!build) return
    const result = await window.electrobunAPI?.createBuildShortcut?.(build.name)
    if (result?.success) {
      pushNotification({
        kind: "success",
        source: "install",
        title: t("instanceList.createShortcut"),
        message: t("instanceList.shortcutCreated", { name: build.name }),
      })
    } else {
      pushNotification({
        kind: "error",
        source: "install",
        title: t("instanceList.createShortcut"),
        message: result?.error || t("instanceList.shortcutFailed"),
      })
    }
  }, [builds, pushNotification, t])

  const handleGroupContextMenu = useCallback((e: React.MouseEvent, group: string) => {
    e.preventDefault()
    setGroupContextMenu({ group, x: e.clientX, y: e.clientY })
  }, [])

  const handleRenameGroup = useCallback(() => {
    if (!renameGroupFor) return
    const trimmed = renameGroupDraft.trim()
    if (trimmed && trimmed !== renameGroupFor) onRenameGroup(renameGroupFor, trimmed)
    setRenameGroupFor(null)
    setRenameGroupDraft("")
  }, [renameGroupFor, renameGroupDraft, onRenameGroup])

  return (
    <div data-ui="instance-instance-list-div-1" data-component="instance-list" data-layout={layoutMode} className="flex-1 overflow-y-auto relative" onClick={() => { setGroupContextMenu(null); setBuildContextMenu(null); setModlistMenuFor(null); clearDragState() }}>
      {totalBuilds === 0 ? (
        <div data-ui="instance-instance-list-div-2" className="flex h-full flex-col items-center justify-center rounded-xl border border-border bg-card px-4 text-center">
          <div data-ui="instance-instance-list-div-3" className="w-20 h-20 rounded-3xl bg-primary/10 text-primary border border-primary/20 flex items-center justify-center mb-5">
            <IconColorSwatch className="w-10 h-10" strokeWidth={1.75} />
          </div>
          <p data-ui="instance-instance-list-p-1" className="text-base font-medium text-foreground">{t("builds.noBuilds")}</p>
          <p data-ui="instance-instance-list-p-2" className="text-sm text-muted-foreground mt-1 mb-5">{t("builds.noBuildsDesc")}</p>
          <button data-ui="instance-instance-list-button-1" type="button" onClick={onCreate} className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-medium bg-primary text-primary-foreground hover:bg-primary/90">
            <IconPlus className="w-4 h-4" strokeWidth={1.75} />
            {t("builds.createBuild")}
          </button>
        </div>
      ) : (
        <div data-ui="instance-instance-list-div-4" className="flex flex-col gap-1">
          {totalBuilds > 0 && (
            <div data-ui="instance-instance-list-div-5" className="flex items-center justify-end px-3 pb-2">
              <div data-ui="instance-instance-list-div-6" className="flex items-center gap-0.5 p-0.5 rounded-lg bg-muted border border-border">
                <button data-ui="instance-instance-list-button-2"
                  type="button"
                  onClick={() => changeLayout("grid")}
                  className={cn(
                    "p-1.5 rounded-md transition-colors",
                    layoutMode === "grid" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground hover:bg-muted/80",
                  )}
                  title={t("instanceList.viewGrid")}
                >
                  <IconLayoutGrid className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
                <button data-ui="instance-instance-list-button-3"
                  type="button"
                  onClick={() => changeLayout("list")}
                  className={cn(
                    "p-1.5 rounded-md transition-colors",
                    layoutMode === "list" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground hover:bg-muted/80",
                  )}
                  title={t("instanceList.viewList")}
                >
                  <IconLayoutList className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              </div>
            </div>
          )}
          {dropTargetKeys.map(groupKey => {
            const groupBuilds = groupedBuilds.get(groupKey) ?? []
            const isCollapsed = groupKey !== "" && collapsedGroups.has(groupKey)
            const displayName = groupKey || t("builds.ungrouped", "Без группы")
            const isDropTarget = dragOverGroup === groupKey

            return (
              <div data-ui="instance-instance-list-div-7" data-component="build-group" key={groupKey || "__ungrouped__"}>
                <div data-ui="instance-instance-list-div-8"
                  className={cn(
                    "group flex items-center gap-2 px-3 py-2 rounded-lg bg-card text-card-foreground transition-colors",
                    groupKey !== "" ? "cursor-pointer hover:bg-muted/50 select-none" : "cursor-default",
                    // Подсветка категории, в которую сейчас упадёт сборка.
                    isDropTarget && "bg-primary/10 ring-1 ring-inset ring-primary/40",
                  )}
                  onClick={() => { if (groupKey) onToggleGroupCollapse(groupKey) }}
                  onContextMenu={(e) => { if (groupKey) handleGroupContextMenu(e, groupKey) }}
                  onDragOver={(e) => handleGroupDragOver(e, groupKey)}
                  onDragLeave={() => setDragOverGroup(prev => (prev === groupKey ? null : prev))}
                  onDrop={(e) => handleGroupDrop(e, groupKey)}
                  title={draggingBuildId ? t("instanceList.dropToCategory") : undefined}
                  data-category-drop={groupKey || "__ungrouped__"}
                >
                  {groupKey !== "" ? (
                    isCollapsed
                      ? <IconChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
                      : <IconChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
                  ) : <div data-ui="instance-instance-list-div-9" className="w-4" />}
                  {/* Иконку категории задаёт пользователь в контекстном меню категории. */}
                  {groupKey !== "" && categoryIcons[groupKey] && (
                    <EntityIcon src={categoryIcons[groupKey]} className="w-4 h-4 shrink-0 rounded p-0.5 text-primary" imgClassName="w-4 h-4 shrink-0 rounded object-contain" />
                  )}
                  <span data-ui="instance-instance-list-span-1" className={cn(
                    "text-sm font-semibold",
                    groupKey ? "text-foreground" : "text-muted-foreground italic",
                  )}>
                    {displayName}
                  </span>
                  <span data-ui="instance-instance-list-span-2" className="text-xs text-muted-foreground">({groupBuilds.length})</span>
                  <div data-ui="instance-instance-list-div-10" className="flex-1" />
                  {groupKey !== "" && (
                    <div data-ui="instance-instance-list-div-11" className="flex items-center gap-1"
                      onClick={(e) => e.stopPropagation()}>
                      <button data-ui="instance-instance-list-button-4" type="button" title={t("categoryMenu.icon")}
                        onClick={() => setIconPickerFor(groupKey)}
                        className="p-1.5 rounded-md border border-border bg-muted/60 hover:bg-muted text-muted-foreground hover:text-foreground transition-colors">
                        <IconPhoto className="w-3.5 h-3.5" />
                      </button>
                      <button data-ui="instance-instance-list-button-5" type="button" title={t("instanceList.renameGroup")}
                        onClick={() => { setRenameGroupFor(groupKey); setRenameGroupDraft(groupKey) }}
                        className="p-1.5 rounded-md border border-border bg-muted/60 hover:bg-muted text-muted-foreground hover:text-foreground transition-colors">
                        <IconPencil className="w-3.5 h-3.5" />
                      </button>
                      <DeleteButton data-ui="instance-instance-list-button-6" size="xs" title={t("instanceList.deleteGroup")} onClick={() => onDeleteGroup(groupKey)} />
                    </div>
                  )}
                </div>

                {!isCollapsed && layoutMode === "grid" && (
                  <div data-ui="instance-instance-list-div-12" data-slot="build-grid" className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,148px),1fr))] gap-4 px-3 pt-3 pb-4">
                    {groupBuilds.map(build => {
                      const hasImage = !!build.icon
                      const isLinkedModpack = (build.source === "modrinth" || build.source === "curseforge") && build.locked !== false
                      const updatesCount = isLinkedModpack ? 0 : (updatesCountByBuild?.[build.id] ?? 0)
                      const isTrashing = trashingId === build.id
                      return (
                        <div data-ui="instance-instance-list-div-13"
                          key={build.id}
                          data-component="build-card"
                          data-source={build.source ?? "local"}
                          data-busy={isTrashing}
                          className={cn(
                            "group relative rounded-2xl border border-border bg-card overflow-hidden hover:border-primary/50 hover:shadow-[0_0_20px_var(--glow-primary)] transition-colors flex flex-col",
                            isTrashing ? "pointer-events-none opacity-60" : "cursor-pointer",
                            draggingBuildId === build.id && "opacity-40",
                            !dragEnabled && (buildContextMenu?.id === build.id || pressedBuildId === build.id) && "opacity-40",
                          )}
                          draggable={dragEnabled && !isTrashing}
                          data-build-card={build.id}
                          onDragStart={e => handleBuildDragStart(e, build)}
                          onDragEnd={handleBuildDragEnd}
                          onPointerDown={e => { if (!isTrashing && e.button === 0) setPressedBuildId(build.id) }}
                          onPointerUp={() => setPressedBuildId(current => current === build.id ? null : current)}
                          onPointerCancel={() => setPressedBuildId(current => current === build.id ? null : current)}
                          onPointerLeave={() => setPressedBuildId(current => current === build.id ? null : current)}
                          onClick={() => { if (!isTrashing) onOpen(build.id) }}
                          onContextMenu={e => { e.preventDefault(); e.stopPropagation(); clearDragState(); setBuildContextMenu({ id: build.id, x: e.clientX, y: e.clientY }); setModlistMenuFor(null); setExportMenuFor(null) }}
                        >
                          <div data-ui="instance-instance-list-div-14" className="relative w-full" style={{ paddingBottom: "100%" }}>
                            <div data-ui="instance-instance-list-div-15" className="pointer-events-none absolute inset-0">
                              {hasImage ? (
                                <EntityIcon src={build.icon} className="w-full h-full p-[6%] text-primary" imgClassName="w-full h-full object-cover" />
                              ) : (
                                <div data-ui="instance-instance-list-div-16" className="w-full h-full bg-gradient-to-br from-primary/20 via-primary/10 to-accent/10 flex items-center justify-center">
                                <LoaderIcon loaderId={build.modLoader} className="w-10 h-10 text-primary/40" />
                                </div>
                              )}
                            </div>
                            {updatesCount > 0 && (
                              <div data-ui="instance-instance-list-div-17"
                                className="absolute top-2 right-2 flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold text-primary-foreground shadow-lg"
                                title={t("updates.badgeTitle", { count: updatesCount })}
                              >
                                <IconRefreshDot className="w-3 h-3 text-primary-foreground" strokeWidth={2} />
                                {updatesCount}
                              </div>
                            )}
                            {build.source === "modrinth" && (
                              <div data-ui="instance-instance-list-div-18" className="absolute top-2 left-2 p-1 rounded-md bg-card/90">
                                <svg data-ui="instance-instance-list-svg-1" data-icon="instance-instance-list-svg-1" xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24">
                                  <path data-ui="instance-instance-list-path-1" fill="#26a269" d="M12.252.004a11.78 11.768 0 0 0-8.92 3.73a11 11 0 0 0-2.17 3.11a11.37 11.359 0 0 0-1.16 5.169c0 1.42.17 2.5.6 3.77c.24.759.77 1.899 1.17 2.529a12.3 12.298 0 0 0 8.85 5.639c.44.05 2.54.07 2.76.02c.2-.04.22.1-.26-1.7l-.36-1.37l-1.01-.06a8.5 8.489 0 0 1-5.18-1.8a5.3 5.3 0 0 1-1.3-1.26c0-.05.34-.28.74-.5a37.572 37.545 0 0 1 2.88-1.629c.03 0 .5.45 1.06.98l1 .97l2.07-.43l2.06-.43l1.47-1.47c.8-.8 1.48-1.5 1.48-1.52c0-.09-.42-1.63-.46-1.7c-.04-.06-.2-.03-1.02.18c-.53.13-1.2.3-1.45.4l-.48.15l-.53.53l-.53.53l-.93.1l-.93.07l-.52-.5a2.7 2.7 0 0 1-.96-1.7l-.13-.6l.43-.57c.68-.9.68-.9 1.46-1.1c.4-.1.65-.2.83-.33c.13-.099.65-.579 1.14-1.069l.9-.9l-.7-.7l-.7-.7l-1.95.54c-1.07.3-1.96.53-1.97.53c-.03 0-2.23 2.48-2.63 2.97l-.29.35l.28 1.03c.16.56.3 1.16.31 1.34l.03.3l-.34.23c-.37.23-2.22 1.3-2.84 1.63-.36.2-.37.2-.44.1c-.08-.1-.23-.6-.32-1.03c-.18-.86-.17-2.75.02-3.73a8.84 8.84 0 0 1 7.9-6.93c.43-.03.77-.08.78-.1c.06-.17.5-2.999.47-3.039c-.01-.02-.1-.02-.2-.03Zm3.68.67c-.2 0-.3.1-.37.38c-.06.23-.46 2.42-.46 2.52c0 .04.1.11.22.16a8.51 8.499 0 0 1 2.99 2a8.38 8.379 0 0 1 2.16 3.449a6.9 6.9 0 0 1 .4 2.8c0 1.07 0 1.27-.1 1.73a9.4 9.4 0 0 1-1.76 3.769c-.32.4-.98 1.06-1.37 1.38c-.38.32-1.54 1.1-1.7 1.14c-.1.03-.1.06-.07.26c.03.18.64 2.56.7 2.78l.06.06a12.07 12.058 0 0 0 7.27-9.4c.13-.77.13-2.58 0-3.4a11.96 11.948 0 0 0-5.73-8.578c-.7-.42-2.05-1.06-2.25-1.06Z"/>
                                </svg>
                              </div>
                            )}
                            {build.source === "curseforge" && (
                              <div data-ui="instance-instance-list-div-19" className="absolute top-2 left-2 p-1 rounded-md bg-card/90">
                                <svg data-ui="instance-instance-list-svg-2" data-icon="instance-instance-list-svg-2" xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24">
                                  <path data-ui="instance-instance-list-path-2" fill="#e66100" d="M18.326 9.215s4.9-.773 5.674-3.027h-7.507V4.4H0l2.032 2.358v2.415s5.127-.266 7.11 1.237c2.714 2.516-3.053 5.917-3.053 5.917l-.99 3.273c1.547-1.473 4.494-3.377 9.899-3.286c-2.057.65-4.125 1.665-5.735 3.286h10.925l-1.029-3.273s-7.918-4.668-.833-7.112"/>
                                </svg>
                              </div>
                            )}
                            {build.source === "ftb" && (
                              <div data-ui="instance-instance-list-div-20" className="absolute top-2 left-2 p-1 rounded-md bg-card/90">
                                <svg data-ui="instance-instance-list-svg-3" data-icon="instance-instance-list-svg-3" xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 1544.031 1112.211">
                                  <path data-ui="instance-instance-list-path-3" fill="#0ea5e9" d="M456.147 246.012C470.315 163.992 483.696 81.758 499.344 0c30.976 9.746 63.159 15.542 95.61 16.596 77.388 2.528 154.771.841 232.157 1.316 65.324-.37 132.279 2.686 195.284-17.753 13.694 82.126 30.552 163.988 41.562 246.484-10.798 1.157-21.596 2.476-32.343 3.846-25.764-59.054-55.581-120.636-109.469-159.038-30.814-21.494-68.271-29.975-105.255-31.713-.686 238.267-.418 476.585-.896 714.853 22.809 3.057 45.728 5.269 68.589 8.112-.159 14.173-.159 28.392-.106 42.622-82.76-.318-165.518-.059-248.225-.165.16-13.797 0-27.601-.576-41.401 22.703-4.744 45.986-5.742 68.957-9.009.104-238.215-.051-476.482-.211-714.695-46.409.896-93.769 16.278-127.223 49.36-40.826 38.402-64.794 90.241-87.023 140.705-11.378-.895-22.757-2.158-34.029-4.108z"/>
                                  <path data-ui="instance-instance-list-path-4" fill="#0ea5e9" d="M405.68 305.171c38.929-.316 77.861-5.479 115.103-17.121 18.756 86.236 38.46 172.261 56.157 258.706-13.381 1.95-26.763 3.794-40.143 5.69-34.875-78.598-89.766-156.404-173.944-186.327-56.893-22.598-118.847-16.856-178.636-15.961-2.108 108.729-.581 217.669-1.105 326.453 44.196-1.316 95.244 7.32 132.381-22.491 27.657-27.766 35.929-68.276 44.829-105.047a1685.8 1685.8 0 0 1 40.039-.157c.052 99.196-.16 198.338-.262 297.533-13.016-.107-26.026-.052-39.037.053-10.854-37.931-17.439-82.285-49.782-108.682-38.455-25.389-87.291-17.486-130.854-19.015-.051 114.577-.211 229.204-.051 343.833 22.806 3.106 45.883 4.794 68.586 8.746a1749.451 1749.451 0 0 0-.16 40.621c-82.81.152-165.619-.319-248.435.205.211-13.905.268-27.813.159-41.67 22.548-3.9 46.988-2.367 68.271-9.848-.16-234.844.211-469.737-.946-704.529-22.707-1.95-45.25-4.85-67.851-7.641v-43.303c135.228-.1 270.455-.048 405.681-.048z"/>
                                  <path data-ui="instance-instance-list-path-5" fill="#0ea5e9" d="M942.955 305.277c87.765-.055 175.523-.055 263.286-.055 67.537-.262 137.388.528 200.813 26.551 45.408 16.964 84.656 53.894 97.193 101.513 13.117 50.678 11.692 108.625-17.121 153.823-33.607 49.048-91.926 75.223-148.817 86.129 63.374 15.752 126.69 44.776 167.466 97.615 33.82 44.617 42.776 103.458 36.295 157.928-4.161 50.104-28.289 98.883-68.375 129.806-48.784 37.93-112.204 50.569-172.632 53.102-119.212.524-238.424-.318-357.636.422.262-13.859.313-27.76.211-41.619 23.021-2.787 46.195-4.054 68.956-8.693-1.632-235.208-.159-470.474-1.79-705.685-22.651-2.107-45.251-4.898-67.851-7.587.002-14.434.002-28.87.002-43.25m183.904 44.987c-1.797 100.828-.269 201.708-1.056 302.59 67.167-1.214 137.964 2.737 200.494-26.134 39.406-17.542 67.063-56.731 72.012-99.402 4.48-38.876 1.898-80.969-19.332-114.945-15.485-25.707-43.671-40.036-71.482-48.623-58.426-17.91-120.323-15.698-180.636-13.486m-3.586 347.996c.106 122.005-.211 244.011.056 366.017 58.997 10.164 120.21 9.431 178.42-5.166 39.298-10.375 78.653-32.233 97.563-69.748 22.019-42.821 24.971-92.976 19.597-140.071-5.583-49.094-34.242-94.978-77.28-119.737-65.115-39.67-145.028-37.829-218.356-31.295z"/>
                                </svg>
                              </div>
                            )}
                            {/* Play — внутри области иконки, в правом нижнем углу: так же
                                выглядит кнопка запуска на плитках серверов. */}
                            <button data-ui="instance-instance-list-button-7"
                              type="button"
                              title={t("instanceList.playBuild")}
                              onClick={e => { e.stopPropagation(); if (!isTrashing) openBuildOnHome(build) }}
                              className="absolute bottom-2 right-2 p-2 rounded-xl bg-primary/80 hover:bg-primary text-primary-foreground shadow-lg shadow-primary/20 backdrop-blur-sm transition-all group-hover:scale-110"
                            >
                              <IconPlayerPlay className="w-4 h-4" />
                            </button>
                          </div>
                          {/* Удаление: папка сборки перемещается на диске, показываем это */}
                          {isTrashing && (
                            <div data-ui="instance-instance-list-div-21" className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 ">
                              <IconLoader2 className="w-6 h-6 animate-spin text-primary" />
                              <span data-ui="instance-instance-list-span-3" className="text-[11px] font-medium text-muted-foreground">{t("instanceList.trashing")}</span>
                            </div>
                          )}
                          <div data-ui="instance-instance-list-div-22" className="px-3 py-2.5 bg-card border-t border-border/50">
                            <p data-ui="instance-instance-list-p-3" className="text-sm font-semibold text-foreground truncate leading-tight">{build.name}</p>
                            <div data-ui="instance-instance-list-div-23" className="flex items-center gap-1.5 mt-1">
                              <LoaderIcon loaderId={build.modLoader} className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                              <span data-ui="instance-instance-list-span-4" className="text-[11px] text-muted-foreground truncate">{loaderLabel(build.modLoader)} · {build.version}</span>
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}

                {!isCollapsed && layoutMode === "list" && (
                  <div data-ui="instance-instance-list-div-24" className="flex flex-col gap-2 px-3 pt-3 pb-4">
                    {groupBuilds.map(build => {
                      const hasImage = !!build.icon
                      const isLinkedModpack = (build.source === "modrinth" || build.source === "curseforge") && build.locked !== false
                      const updatesCount = isLinkedModpack ? 0 : (updatesCountByBuild?.[build.id] ?? 0)
                      const sourceLabel = build.source === "modrinth" ? "Modrinth" : build.source === "curseforge" ? "CurseForge" : build.source === "ftb" ? "FTB" : null
                      const isTrashing = trashingId === build.id
                      return (
                        <div data-ui="instance-instance-list-div-25"
                          key={build.id}
                          data-component="build-card"
                          data-source={build.source ?? "local"}
                          data-busy={isTrashing}
                          className={cn(
                            "group flex items-center gap-3 rounded-xl border border-border bg-card px-3 py-2.5 hover:border-primary/50 hover:bg-muted/30 transition-colors",
                            isTrashing ? "pointer-events-none opacity-60" : "cursor-pointer",
                            draggingBuildId === build.id && "opacity-40",
                            !dragEnabled && (buildContextMenu?.id === build.id || pressedBuildId === build.id) && "opacity-40",
                          )}
                          draggable={dragEnabled && !isTrashing}
                          data-build-card={build.id}
                          onDragStart={e => handleBuildDragStart(e, build)}
                          onDragEnd={handleBuildDragEnd}
                          onPointerDown={e => { if (!isTrashing && e.button === 0) setPressedBuildId(build.id) }}
                          onPointerUp={() => setPressedBuildId(current => current === build.id ? null : current)}
                          onPointerCancel={() => setPressedBuildId(current => current === build.id ? null : current)}
                          onPointerLeave={() => setPressedBuildId(current => current === build.id ? null : current)}
                          onClick={() => { if (!isTrashing) onOpen(build.id) }}
                          onContextMenu={e => { e.preventDefault(); e.stopPropagation(); clearDragState(); setBuildContextMenu({ id: build.id, x: e.clientX, y: e.clientY }); setModlistMenuFor(null); setExportMenuFor(null) }}
                        >
                          <div data-ui="instance-instance-list-div-26" className="pointer-events-none w-10 h-10 rounded-xl overflow-hidden flex-shrink-0">
                            {hasImage ? (
                              <EntityIcon src={build.icon} className="w-full h-full p-0.5 text-primary" imgClassName="w-full h-full object-cover" />
                            ) : (
                              <div data-ui="instance-instance-list-div-27" className="w-full h-full bg-gradient-to-br from-primary/20 via-primary/10 to-accent/10 flex items-center justify-center">
                                <LoaderIcon loaderId={build.modLoader} className="w-5 h-5 text-primary/40" />
                              </div>
                            )}
                          </div>
                          <div data-ui="instance-instance-list-div-28" className="min-w-0 flex-1">
                            <p data-ui="instance-instance-list-p-4" className="text-sm font-medium text-foreground truncate">{build.name}</p>
                            <div data-ui="instance-instance-list-div-29" className="flex items-center gap-1.5 mt-0.5">
                              <LoaderIcon loaderId={build.modLoader} className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
                              <span data-ui="instance-instance-list-span-5" className="text-[11px] text-muted-foreground truncate">{loaderLabel(build.modLoader)} · {build.version}</span>
                            </div>
                          </div>
                          {build.source && (
                            <PlatformBadge source={build.source} showLabel className="shrink-0 text-[10px] py-0.5 px-2" iconSize={12} />
                          )}
                          {updatesCount > 0 && (
                            <span data-ui="instance-instance-list-span-6"
                              className="shrink-0 flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold text-primary-foreground"
                              title={t("updates.badgeTitle", { count: updatesCount })}
                            >
                              <IconRefreshDot className="w-3 h-3 text-primary-foreground" strokeWidth={2} />
                              {updatesCount}
                            </span>
                          )}
                          {isTrashing && (
                            <span data-ui="instance-instance-list-span-7" className="shrink-0 flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                              <IconLoader2 className="w-3.5 h-3.5 animate-spin text-primary" />
                              {t("instanceList.trashing")}
                            </span>
                          )}
                          <button data-ui="instance-instance-list-button-8"
                            type="button"
                            title={t("instanceList.playBuild")}
                            onClick={e => { e.stopPropagation(); if (!isTrashing) openBuildOnHome(build) }}
                            className="shrink-0 p-2 rounded-xl bg-primary/80 hover:bg-primary text-primary-foreground transition-colors"
                          >
                            <IconPlayerPlay className="w-4 h-4" />
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {exportingId && (
        <InstanceExportModal
          buildName={builds.find(b => b.id === exportingId)?.name ?? ""}
          buildIcon={builds.find(b => b.id === exportingId)?.icon}
          current={exportProgress?.current ?? null}
          total={exportProgress?.total ?? null}
        />
      )}

      {exportDialogFor && !exportingId && (
        <BuildExportDialog
          windowId="instance-instance-list-window-2"
          buildName={builds.find(b => b.id === exportDialogFor)?.name ?? ""}
          buildIcon={builds.find(b => b.id === exportDialogFor)?.icon}
          tab={exportTab}
          onTabChange={setExportTab}
          categories={exportCategoryOptions}
          selectedCategories={exportCategories}
          onCategoriesChange={setExportCategories}
          entries={exportEntries}
          entriesLoading={exportEntriesLoading}
          blocked={exportBlocked}
          onBlockedChange={setExportBlocked}
          expanded={exportExpanded}
          onExpandedChange={setExportExpanded}
          onClose={closeExportDialog}
          onExport={() => { void handleExportBuild() }}
        />
      )}

      {/* Перемещение сборки в категорию — модальное окно категорий */}
      {assignMenu && (
        <CategoryAssignModal
          open
          itemName={builds.find(b => b.id === assignMenu.id)?.name ?? ""}
          scope="builds"
          groups={groups}
          icons={categoryIcons}
          counts={groupCounts}
          current={builds.find(b => b.id === assignMenu.id)?.group ?? ""}
          onAssign={(group) => { onSetGroup(assignMenu.id, group); setAssignMenu(null) }}
          onCreate={onCreateCategory}
          onSetIcon={onSetCategoryIcon}
          onRename={onRenameGroup}
          onDelete={onDeleteGroup}
          onClose={() => setAssignMenu(null)}
        />
      )}

      {groupContextMenu && (
        <FloatingContextMenu position={groupContextMenu} minWidth={160} onClose={() => setGroupContextMenu(null)}>
          <button data-ui="instance-instance-list-button-13" type="button" className="flex items-center gap-2 w-full px-3 py-2 text-sm rounded-lg hover:bg-muted text-foreground"
            onClick={() => { setIconPickerFor(groupContextMenu.group); setGroupContextMenu(null) }}>
            <IconPhoto className="w-4 h-4 text-muted-foreground" />
            {t("categoryMenu.icon")}
          </button>
          <button data-ui="instance-instance-list-button-14" type="button" className="flex items-center gap-2 w-full px-3 py-2 text-sm rounded-lg hover:bg-muted text-foreground"
            onClick={() => { setRenameGroupFor(groupContextMenu.group); setRenameGroupDraft(groupContextMenu.group); setGroupContextMenu(null) }}>
            <IconPencil className="w-4 h-4 text-muted-foreground" />
            {t("instanceList.rename")}
          </button>
          <button data-ui="instance-instance-list-button-15" type="button" className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-foreground transition-colors hover:bg-muted"
            onClick={() => { onDeleteGroup(groupContextMenu.group); setGroupContextMenu(null) }}>
            <IconTrash className="w-4 h-4" strokeWidth={1.75} />
            {t("instanceList.deleteGroup")}
          </button>
        </FloatingContextMenu>
      )}

      {buildContextMenu && (
        <FloatingContextMenu position={buildContextMenu} minWidth={180} onClose={() => { setBuildContextMenu(null); setModlistMenuFor(null); setExportMenuFor(null) }}>
          <button data-ui="instance-instance-list-button-16" type="button" className="flex items-center gap-2 w-full px-3 py-2 text-sm rounded-lg hover:bg-muted text-foreground"
            onClick={() => {
              const build = builds.find(b => b.id === buildContextMenu.id)
              if (build) void window.electrobunAPI?.getBuildIntentPath(build.name).then(p => { if (p) window.electrobunAPI?.openPath(p) })
              setBuildContextMenu(null)
            }}>
            <IconFolder className="w-4 h-4 text-muted-foreground" />
            {t("instanceList.openFolder")}
          </button>
          <button data-ui="instance-instance-list-button-17" type="button" className="flex items-center gap-2 w-full px-3 py-2 text-sm rounded-lg hover:bg-muted text-foreground"
            onClick={() => { void onDuplicate(buildContextMenu.id); setBuildContextMenu(null) }}>
            <IconCopy className="w-4 h-4 text-muted-foreground" />
            {t("instanceList.duplicate")}
          </button>
          <button data-ui="instance-instance-list-button-18" type="button" disabled={exportingId === buildContextMenu.id} className="flex items-center gap-2 w-full px-3 py-2 text-sm rounded-lg hover:bg-muted text-foreground disabled:opacity-40"
            onClick={() => setExportMenuFor(previous => previous === buildContextMenu.id ? null : buildContextMenu.id)}>
            <IconDownload className="w-4 h-4 text-muted-foreground" />
            {t("instanceList.exportBuild")}
          </button>
          {exportMenuFor === buildContextMenu.id && (
            <div data-slot="export-formats" className="mx-1 mb-1 grid gap-0.5 rounded-lg border border-border bg-muted/50 p-1">
              {EXPORT_FORMATS.map(item => (
                <button data-slot="export-format" key={item.id} type="button"
                  title={t(item.descKey)}
                  onClick={e => {
                    e.stopPropagation()
                    openExportDialog(buildContextMenu.id, item.id)
                    setBuildContextMenu(null)
                    setExportMenuFor(null)
                  }}
                  className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11px] text-muted-foreground transition-colors hover:bg-primary/15 hover:text-primary">
                  <span aria-hidden="true" className="flex h-4 w-4 shrink-0 items-center justify-center">{item.icon}</span>
                  {item.label}
                </button>
              ))}
            </div>
          )}
          <button data-ui="instance-instance-list-button-19" type="button" className="flex items-center gap-2 w-full px-3 py-2 text-sm rounded-lg hover:bg-muted text-foreground"
            onClick={() => { setModlistMenuFor(prev => prev === buildContextMenu.id ? null : buildContextMenu.id) }}>
            <IconUpload className="w-4 h-4 text-muted-foreground" />
            {t("instanceList.exportModlist")}
          </button>
          {modlistMenuFor === buildContextMenu.id && (
            <div data-ui="instance-instance-list-div-39" className="mx-1 mb-1 grid gap-0.5 rounded-lg border border-border bg-muted/50 p-1">
              {MODLIST_FORMATS.map(format => (
                <button data-ui="instance-instance-list-button-20" key={format.id} type="button"
                  onClick={e => { e.stopPropagation(); void handleExportModlist(buildContextMenu.id, format.id) }}
                  className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11px] text-muted-foreground transition-colors hover:bg-primary/15 hover:text-primary">
                  <span aria-hidden="true" className="flex h-4 w-4 shrink-0 items-center justify-center">{format.icon}</span>
                  {format.label}
                </button>
              ))}
            </div>
          )}
          <button data-ui="instance-instance-list-button-21" type="button" className="flex items-center gap-2 w-full px-3 py-2 text-sm rounded-lg hover:bg-muted text-foreground"
            onClick={() => { setAssignMenu({ id: buildContextMenu.id }); setBuildContextMenu(null) }}>
            <IconCategoryPlus className="w-4 h-4 text-muted-foreground" />
            {t("categoryMenu.title")}
          </button>
          <button data-ui="instance-instance-list-button-25" type="button" className="flex items-center gap-2 w-full px-3 py-2 text-sm rounded-lg hover:bg-muted text-foreground"
            onClick={() => { void handleCreateShortcut(buildContextMenu.id); setBuildContextMenu(null) }}>
            <IconLink className="w-4 h-4 text-muted-foreground" />
            {t("instanceList.createShortcut")}
          </button>
          <div data-ui="instance-instance-list-div-40" className="mx-2 my-1 border-t border-border" />
          <button data-ui="instance-instance-list-button-22" type="button" className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-foreground transition-colors hover:bg-muted"
            onClick={() => { void handleTrash(buildContextMenu.id); setBuildContextMenu(null) }}>
            <IconTrash className="w-4 h-4" />
            {t("instanceList.toTrash")}
          </button>
        </FloatingContextMenu>
      )}

      {/* Category icon picker: те же встроенные логотипы, что у сборок и серверов */}
      <IconPickerModal
        open={iconPickerFor !== null}
        onOpenChange={(open) => { if (!open) setIconPickerFor(null) }}
        value={iconPickerFor ? (categoryIcons[iconPickerFor] ?? "") : ""}
        onChange={(icon) => { if (iconPickerFor) onSetCategoryIcon(iconPickerFor, icon) }}
        title={t("categoryMenu.icon")}
        description={t("categoryMenu.iconDesc")}
        removeLabel={t("categoryMenu.iconRemove")}
      />

      {renameGroupFor && (
        <ModalLayer windowId="instance-instance-list-window-1" className="" onClose={() => setRenameGroupFor(null)}>
          <div data-ui="instance-instance-list-div-41" className="relative w-72 rounded-2xl border border-border bg-card p-4 shadow-2xl">
            <div className="mb-3 flex items-center gap-2">
              <p data-ui="instance-instance-list-p-7" className="flex min-w-0 flex-1 items-center gap-2 text-sm font-semibold">
                <ModalTitleIcon><IconPencil className="size-4" strokeWidth={1.75} /></ModalTitleIcon>
                {t("instanceList.renameGroup")}
              </p>
              <ModalCloseButton onClick={() => setRenameGroupFor(null)} />
            </div>
            <input data-ui="instance-instance-list-input-1" autoFocus value={renameGroupDraft} onChange={e => setRenameGroupDraft(e.target.value)}
              onKeyDown={e => {
                if (e.key === "Enter") handleRenameGroup()
                if (e.key === "Escape") setRenameGroupFor(null)
              }}
              className="w-full rounded-xl border border-border bg-muted/40 px-3 py-2 text-sm outline-none focus:border-primary mb-3" />
            <div data-ui="instance-instance-list-div-42" className="flex justify-end gap-2">
              <button data-ui="instance-instance-list-button-23" type="button" onClick={() => setRenameGroupFor(null)} className="px-3 py-1.5 rounded-lg border border-border bg-muted text-xs font-medium hover:bg-muted/80 text-muted-foreground hover:text-foreground transition-colors">{<span className="inline-flex items-center justify-center gap-2"><LauncherCancelIcon className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />{t("common.cancel")}</span>}</button>
              <button data-ui="instance-instance-list-button-24" type="button" onClick={handleRenameGroup}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-primary text-primary-foreground"><span className="inline-flex items-center justify-center gap-2"><IconCheck className="h-4 w-4 shrink-0" aria-hidden="true" />{t("common.save")}</span></button>
            </div>
          </div>
        </ModalLayer>
      )}

      {trashedName && (
        <InstanceTrashToast name={trashedName} onUndo={() => void handleUndo()} />
      )}
    </div>
  )
})
