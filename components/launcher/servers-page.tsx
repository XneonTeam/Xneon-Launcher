import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { ModalTitleIcon } from "@/components/ui/modal-title-icon"
import { DeleteButton } from "@/components/ui/delete-button"
import { IconCheck } from "@tabler/icons-react"
import { IconX as LauncherCancelIcon } from "@tabler/icons-react"
import { CONTENT_ENTER_DELAYED, useContentEnter } from "./content-motion"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { IconPlus, IconServer, IconTrash, IconLayoutGrid, IconLayoutList, IconPlayerPlay, IconPlayerStop, IconTerminal2, IconPencil, IconChevronDown, IconChevronRight, IconPhoto } from "@tabler/icons-react"
import { cn } from "@/lib/utils"
import { useMcServers, useMcServerState } from "@/src/hooks/use-mc-servers"
import { useMinecraftVersionOptions } from "@/src/hooks/use-minecraft-version-options"
import { dataCache, MOD_SEARCH_CACHE_TTL } from "@/lib/swr"
import { ServerTile } from "./server-tile"
import { ServerContextMenu } from "./server/server-context-menu"
import { ServerCreateDialog } from "./server-create-dialog"
import { RemoteServerJoinDialog } from "./server/remote-access-dialog"
import { ServerPackInstallDialog, type PackInstallTarget } from "./server-pack-install-dialog"
import { ServerTrashView } from "./server-trash-view"
import { CategoryAssignModal } from "./category-assign-modal"
import { IconPickerModal } from "./instance/icon-picker-modal"
import { ModalLayer } from "@/components/ui/modal-layer"
import { ServersBrowse } from "./servers-browse"
import { Spinner } from "./instance/spinner"
import { SORT_OPTIONS_BY_SOURCE } from "./instance/sort-options"
import { InstanceModal } from "./instance/instance-modal"
import { LoaderIcon, loaderLabel } from "./instance/loader-icon"
import { usePersistentLayout } from "@/src/hooks/use-persistent-layout"
import { EntityIcon } from "./instance/entity-icon"
import { PlatformBadge } from "./platform-icon"
import type { McServerInfo, ModCategory } from "@xnlc/types"
import type { SelectedModCategory } from "./instance/use-mod-search"
import type { ModDetails, ModSearchResult, ModSort, ModVersion, ModalTab } from "./instance/types"

interface ServersPageProps {
  onSelectServer?: (server: McServerInfo) => void
  /**
   * Счётчик из launcher.tsx: меняется при повторном клике по разделу «Серверы»
   * в сайдбаре и возвращает страницу к списку серверов (из корзины, Modrinth,
   * CurseForge). Первый рендер и обычные ре-рендеры сброса не делают.
   */
  rootResetToken?: number
}

const PAGE_SIZE = 20
const SERVER_DND_MIME = "application/x-xneon-server"

export function ServersPage({ onSelectServer, rootResetToken }: ServersPageProps) {
  const { t } = useTranslation()
  const { servers, loading, createServer, deleteServer, duplicateServer, reload,
    setServerGroup, renameGroup, deleteGroup, addCategory, groups, collapsedGroups, toggleGroupCollapse,
    categoryIcons, setCategoryIcon } = useMcServers()
  const { visibleVersions, versionsLoaded } = useMinecraftVersionOptions()
  const [showCreate, setShowCreate] = useState(false)
  const [showRemoteJoin, setShowRemoteJoin] = useState(false)
  const [view, setView] = useState<"servers" | "trash" | "modrinth" | "curseforge">("servers")
  const contentEnter = useContentEnter(!loading)
  const [layoutMode, changeLayout] = usePersistentLayout("xneon-launcher:serversLayout")
  // Категории/группы серверов: меню действий над группой + назначение сервера в группу.
  const [groupMenu, setGroupMenu] = useState<{ name: string; x: number; y: number } | null>(null)
  const [renameGroupFor, setRenameGroupFor] = useState<string | null>(null)
  const [renameGroupDraft, setRenameGroupDraft] = useState("")
  const [draggingServerId, setDraggingServerId] = useState<string | null>(null)
  const draggingServerIdRef = useRef<string | null>(null)
  const [dragOverGroup, setDragOverGroup] = useState<string | null>(null)
  const [pressedServerId, setPressedServerId] = useState<string | null>(null)
  const [menuServerId, setMenuServerId] = useState<string | null>(null)
  // На Android/тач-экранах HTML5 drag по долгому нажатию конфликтует с
  // контекстным меню: dragstart успевает включить «перетаскивание», а dragend
  // не приходит. Перетаскивание — только для устройств с мышью.
  const dragEnabled = useMemo(
    () => typeof window !== "undefined" && typeof window.matchMedia === "function"
      && window.matchMedia("(hover: hover) and (pointer: fine)").matches,
    [],
  )
  const [assignMenu, setAssignMenu] = useState<{ serverId: string } | null>(null)
  // Категория, для которой сейчас выбирают иконку (null — пикер закрыт).
  const [iconPickerFor, setIconPickerFor] = useState<string | null>(null)
  // ── Marketplace state ──
  const [mrSearch, setMrSearch] = useState("")
  const [cfSearch, setCfSearch] = useState("")
  const [mrPage, setMrPage] = useState(0)
  const [cfPage, setCfPage] = useState(0)
  const [mrSortBy, setMrSortBy] = useState<ModSort>("relevance")
  const [cfSortBy, setCfSortBy] = useState<ModSort>("downloads")
  const [selectedVersion, setSelectedVersion] = useState("all")
  const [selectedModLoader, setSelectedModLoader] = useState("all")
  const [modCategories, setModCategories] = useState<SelectedModCategory[]>([])
  const [marketplaceCategories, setMarketplaceCategories] = useState<Array<ModCategory & { source?: "modrinth" | "curseforge" }>>([])
  const [mrLoading, setMrLoading] = useState(true)
  const [cfLoading, setCfLoading] = useState(true)
  const [mrResults, setMrResults] = useState<ModSearchResult[]>([])
  const [cfResults, setCfResults] = useState<ModSearchResult[]>([])
  const [mrTotalHits, setMrTotalHits] = useState(0)
  const [cfTotalHits, setCfTotalHits] = useState(0)
  const [mrInstallingKey, setMrInstallingKey] = useState<string | null>(null)
  const [cfInstallingKey, setCfInstallingKey] = useState<string | null>(null)

  // ── Details modal state ──
  const [selectedDetails, setSelectedDetails] = useState<ModDetails | null>(null)
  const [projectVersions, setProjectVersions] = useState<ModVersion[]>([])
  const [modalTab, setModalTab] = useState<ModalTab>("description")
  const [loadingModal, setLoadingModal] = useState(false)
  const [modalInstalling, setModalInstalling] = useState(false)

  // ── Pack install settings modal ──
  const [pendingPack, setPendingPack] = useState<PackInstallTarget | null>(null)
  const [showPackInstall, setShowPackInstall] = useState(false)

  const catsKey = modCategories.map(c => `${c.source ?? "both"}:${c.name}`).join(",")

  const fetchMrModpacks = useCallback(async (query: string, currentPage: number) => {
    setMrLoading(true)
    try {
      const searchQuery = query.trim()
      const mrCats = modCategories.filter(c => c.source !== "curseforge").map(c => c.name)
      const catsMr = mrCats.length > 0 ? mrCats : undefined
      const key = `servers:modrinth:${searchQuery}:${selectedVersion}:${selectedModLoader}:${mrSortBy}:${catsKey}:${currentPage}`
      const resp = await dataCache.getOrFetch(
        key,
        () => window.electrobunAPI?.modsModrinthSearch(
          searchQuery,
          "modpack",
          selectedVersion === "all" ? undefined : selectedVersion,
          selectedModLoader === "all" ? undefined : selectedModLoader as "vanilla" | "fabric" | "neoforge" | "quilt",
          mrSortBy,
          currentPage,
          catsMr,
          "server",
        ) ?? null,
        { ttl: MOD_SEARCH_CACHE_TTL, persist: true },
      )
      setMrResults(resp?.results ?? [])
      setMrTotalHits(resp?.totalCount ?? 0)
    } catch {
      setMrResults([])
      setMrTotalHits(0)
    } finally { setMrLoading(false) }
  }, [mrSortBy, selectedModLoader, selectedVersion, modCategories, catsKey])

  const fetchCfModpacks = useCallback(async (query: string, currentPage: number) => {
    setCfLoading(true)
    try {
      const searchQuery = query.trim()
      const cfCats = modCategories.filter(c => c.source !== "modrinth").map(c => c.name)
      const catsCf = cfCats.length > 0 ? cfCats : undefined
      const key = `servers:curseforge:${searchQuery}:${selectedVersion}:${selectedModLoader}:${cfSortBy}:${catsKey}:${currentPage}`
      const resp = await dataCache.getOrFetch(
        key,
        () => window.electrobunAPI?.modsCurseforgeSearch(
          searchQuery,
          "modpack",
          selectedVersion === "all" ? undefined : selectedVersion,
          selectedModLoader === "all" ? undefined : selectedModLoader,
          cfSortBy,
          currentPage,
          catsCf,
          "server",
        ) ?? null,
        { ttl: MOD_SEARCH_CACHE_TTL, persist: true },
      )
      setCfResults(resp?.results ?? [])
      setCfTotalHits(resp?.totalCount ?? 0)
    } catch {
      setCfResults([])
      setCfTotalHits(0)
    } finally { setCfLoading(false) }
  }, [cfSortBy, selectedModLoader, selectedVersion, modCategories, catsKey])

  useEffect(() => {
    if (view !== "modrinth") return
    const t = setTimeout(() => void fetchMrModpacks(mrSearch, mrPage), 350)
    return () => clearTimeout(t)
  }, [fetchMrModpacks, mrSearch, mrPage, view])

  useEffect(() => {
    if (view !== "curseforge") return
    const t = setTimeout(() => void fetchCfModpacks(cfSearch, cfPage), 350)
    return () => clearTimeout(t)
  }, [fetchCfModpacks, cfSearch, cfPage, view])

  /**
   * Повторный клик по «Серверам» в сайдбаре возвращает к списку серверов:
   * внутренняя вкладка (корзина, Modrinth, CurseForge) живёт в состоянии этой
   * страницы, поэтому сброс выбранного сервера в launcher.tsx её не менял —
   * раздел выглядел «застрявшим» на маркетплейсе.
   */
  const rootResetRef = useRef(rootResetToken ?? 0)
  useEffect(() => {
    if (rootResetToken === undefined || rootResetToken === rootResetRef.current) return
    rootResetRef.current = rootResetToken
    setView("servers")
    void reload()
  }, [rootResetToken, reload])

  useEffect(() => { setMrPage(0) }, [mrSearch, mrSortBy, selectedModLoader, selectedVersion, modCategories, catsKey])
  useEffect(() => { setCfPage(0) }, [cfSearch, cfSortBy, selectedModLoader, selectedVersion, modCategories, catsKey])

  useEffect(() => {
    if (view !== "modrinth" && view !== "curseforge") return
    if (marketplaceCategories.length > 0) return
    let cancelled = false
    const loadCategories = async () => {
      try {
        const [mrCats, cfCats] = await Promise.all([
          window.electrobunAPI?.modsModrinthCategories() ?? Promise.resolve([]),
          window.electrobunAPI?.modsCurseforgeCategories() ?? Promise.resolve([]),
        ])
        if (cancelled) return
        const merged = [
          ...(mrCats ?? []).map(c => ({ ...c, source: "modrinth" as const })),
          ...(cfCats ?? []).map(c => ({ ...c, source: "curseforge" as const })),
        ]
        if (merged.length > 0) setMarketplaceCategories(merged)
      } catch {}
    }
    loadCategories()
    return () => { cancelled = true }
  }, [view, marketplaceCategories.length])

  const installModrinthPack = (project: ModSearchResult) => {
    setPendingPack({
      source: "modrinth",
      projectSlug: project.slug,
      name: project.name,
      icon: project.iconUrl || undefined,
    })
    setShowPackInstall(true)
  }

  const installCfPack = (project: ModSearchResult) => {
    if (!project.modId || !project.primaryFileId) return
    setPendingPack({
      source: "curseforge",
      modId: project.modId,
      fileId: project.primaryFileId,
      name: project.name,
      icon: project.iconUrl || undefined,
    })
    setShowPackInstall(true)
  }

  const openServerPackModal = async (item: ModSearchResult) => {
    setModalTab("description")
    setLoadingModal(true)
    setSelectedDetails({
      id: item.id, slug: item.slug, name: item.name, summary: item.summary,
      description: item.summary, iconUrl: item.iconUrl, downloadCount: item.downloadCount,
      categories: item.categories, versions: [], gallery: [], source: item.source,
      modId: item.modId, projectId: item.projectId,
    })
    try {
      if (item.source === "modrinth") {
        const [details, versions] = await Promise.all([
          dataCache.getOrFetch(`servers-modrinth:details:${item.slug}`, () => window.electrobunAPI?.modsModrinthDetails(item.slug) ?? null, { immutable: true }),
          dataCache.getOrFetch(`servers-modrinth:versions:${item.slug}`, () => window.electrobunAPI?.modsModrinthVersions(item.slug) ?? null, { immutable: true }),
        ])
        if (details) setSelectedDetails(details)
        setProjectVersions(versions ?? [])
      } else if (item.source === "curseforge" && item.modId != null) {
        const details = await dataCache.getOrFetch(`servers-curseforge:details:${item.modId}`, () => window.electrobunAPI?.modsCurseforgeDetails(item.modId!) ?? null, { immutable: true })
        if (details) setSelectedDetails(details)
        setProjectVersions(details?.versions ?? [])
      }
    } catch {
      // ignore
    }
    setLoadingModal(false)
  }

  const closeServerPackModal = () => { setSelectedDetails(null); setProjectVersions([]) }

  const displayedModalVersions = useMemo(() => {
    if (!selectedDetails) return []
    const filtered = projectVersions.filter(v => {
      if (selectedVersion !== "all" && v.gameVersion && !v.gameVersion.split(", ").includes(selectedVersion)) return false
      if (selectedModLoader !== "all" && v.loaders && v.loaders.length > 0) {
        const loaders = v.loaders.map(l => l.toLowerCase())
        if (!loaders.includes(selectedModLoader)) return false
      }
      return true
    })
    return filtered.length > 0 ? filtered : projectVersions
  }, [projectVersions, selectedDetails, selectedModLoader, selectedVersion])

  const installModalVersion = (version: ModVersion) => {
    if (!selectedDetails) return
    if (selectedDetails.source === "modrinth") {
      setPendingPack({
        source: "modrinth",
        projectSlug: selectedDetails.slug,
        versionId: version.id,
        name: selectedDetails.name,
        icon: selectedDetails.iconUrl || undefined,
      })
    } else if (selectedDetails.source === "curseforge" && selectedDetails.modId != null) {
      setPendingPack({
        source: "curseforge",
        modId: selectedDetails.modId,
        fileId: Number(version.id),
        name: selectedDetails.name,
        icon: selectedDetails.iconUrl || undefined,
      })
    } else {
      return
    }
    setShowPackInstall(true)
  }

  // ── Категории (группы) серверов: как группы у сборок ──
  const groupedServers = useMemo(() => {
    const map = new Map<string, McServerInfo[]>()
    for (const server of servers) {
      const key = server.group ?? ""
      const list = map.get(key) ?? (map.set(key, []), map.get(key)!)
      list.push(server)
    }
    return map
  }, [servers])

  // Сколько серверов в каждой категории — показываем в модале категорий.
  const groupCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const server of servers) {
      if (server.group) counts[server.group] = (counts[server.group] ?? 0) + 1
    }
    return counts
  }, [servers])

  const sortedGroupKeys = useMemo(() => {
    // Плюс созданные категории: пустая категория тоже должна быть видна в списке.
    const named = Array.from(new Set<string>([...groupedServers.keys(), ...groups]))
      .filter(k => k !== "")
      .sort((a, b) => a.localeCompare(b))
    // «Без группы» — всегда последней; показываем её только если есть серверы без группы.
    if (groupedServers.has("")) named.push("")
    return named
  }, [groupedServers, groups])

  // «Без категории» остаётся доступной целью, даже если все серверы распределены.
  const dropTargetKeys = draggingServerId && !sortedGroupKeys.includes("")
    ? [...sortedGroupKeys, ""] : sortedGroupKeys

  const clearServerDragState = useCallback(() => {
    draggingServerIdRef.current = null
    setDraggingServerId(null)
    setDragOverGroup(null)
    setPressedServerId(null)
  }, [])

  const handleServerDragStart = (event: React.DragEvent, server: McServerInfo) => {
    if (!dragEnabled) {
      event.preventDefault()
      return
    }
    draggingServerIdRef.current = server.id
    setDraggingServerId(server.id)
    event.dataTransfer.effectAllowed = "move"
    event.dataTransfer.setData(SERVER_DND_MIME, server.id)
    event.dataTransfer.setData("text/plain", server.name)
  }

  const handleServerDragEnd = () => {
    clearServerDragState()
  }

  const handleServerMenuOpenChange = useCallback((serverId: string, open: boolean) => {
    if (open) {
      clearServerDragState()
      setMenuServerId(serverId)
    } else {
      setMenuServerId(current => current === serverId ? null : current)
    }
  }, [clearServerDragState])

  const handleGroupDragOver = (event: React.DragEvent, group: string) => {
    if (!draggingServerIdRef.current) return
    event.preventDefault()
    event.dataTransfer.dropEffect = "move"
    setDragOverGroup(group)
  }

  const handleGroupDrop = (event: React.DragEvent, group: string) => {
    const id = draggingServerIdRef.current
    if (!id) return
    event.preventDefault()
    event.stopPropagation()
    handleServerDragEnd()
    const server = servers.find(server => server.id === id)
    if (server && (server.group ?? "") !== group) void setServerGroup(id, group)
  }

  const handleGroupContextMenu = useCallback((e: React.MouseEvent, group: string) => {
    e.preventDefault()
    e.stopPropagation()
    setGroupMenu({ name: group, x: e.clientX, y: e.clientY })
  }, [])

  const handleRenameGroupConfirm = useCallback(() => {
    if (!renameGroupFor) return
    const trimmed = renameGroupDraft.trim()
    if (trimmed && trimmed !== renameGroupFor) void renameGroup(renameGroupFor, trimmed)
    setRenameGroupFor(null)
    setRenameGroupDraft("")
  }, [renameGroupFor, renameGroupDraft, renameGroup])

  const handleAssignGroup = useCallback((serverId: string, group: string) => {
    void setServerGroup(serverId, group)
    setAssignMenu(null)
  }, [setServerGroup])

  // Меню категории закрывается любым кликом/скроллом. Модалу категорий это не нужно:
  // он портальный, закрывается сам (клик по фону, Esc, кнопка) — иначе клик внутри
  // модала (переименование, иконка) закрывал бы его сразу.
  useEffect(() => {
    if (!groupMenu) return
    const close = () => setGroupMenu(null)
    window.addEventListener("click", close)
    window.addEventListener("scroll", close, true)
    window.addEventListener("keydown", close)
    return () => {
      window.removeEventListener("click", close)
      window.removeEventListener("scroll", close, true)
      window.removeEventListener("keydown", close)
    }
  }, [groupMenu])

  return (
    <div data-ui="servers-page-div-1" data-component="servers-page" id="servers-page" data-view={view} className="flex flex-col h-full gap-4" onClick={() => clearServerDragState()}>
      {/* Header */}
      <div data-ui="servers-page-div-2" className={`launcher-page-header flex items-center justify-between gap-4 mb-6 ${CONTENT_ENTER_DELAYED}`}>
        <div data-ui="servers-page-div-3" className="flex items-center gap-3">
          <div data-ui="servers-page-div-4" className="w-10 h-10 rounded-xl bg-primary/20 flex items-center justify-center">
            <IconServer className="w-5 h-5 text-primary" />
          </div>
          <div data-ui="servers-page-div-5">
            <h1 data-ui="servers-page-h1-1" className="text-xl font-bold text-foreground">{t("servers.title")}</h1>
            <p data-ui="servers-page-p-1" className="text-sm text-muted-foreground">{t("servers.subtitle")}</p>
          </div>
        </div>
        <div data-ui="servers-page-div-6" className="flex min-w-0 max-w-full items-center gap-2 max-lg:overflow-x-auto max-lg:whitespace-nowrap max-lg:[&>*]:shrink-0">
          {/* Табы страницы — в общем контейнере, как в настройках и в шапке сборок. */}
          <div data-ui="servers-page-div-7" className="flex gap-0.5 p-1 rounded-xl bg-card border border-border/50">
          <button data-ui="servers-page-button-1" key="servers" type="button" onClick={() => setView("servers")}
            className={cn("flex items-center justify-center gap-1.5 px-3 py-1 rounded-lg text-[13px] font-medium transition-all duration-200",
              view === "servers" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground hover:bg-muted/80")}>
            <IconServer className="w-3.5 h-3.5" strokeWidth={1.75} />
            {t("servers.title")}
          </button>
          <button data-ui="servers-page-button-2" data-action="open-trash" key="trash" type="button" onClick={() => setView("trash")}
            className={cn("flex items-center justify-center gap-1.5 px-3 py-1 rounded-lg text-[13px] font-medium transition-all duration-200",
              view === "trash" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground hover:bg-muted/80")}>
            <IconTrash className="w-3.5 h-3.5 text-current" strokeWidth={1.75} />
            {t("servers.trash")}
          </button>
          <div data-ui="servers-page-div-8" className="w-px h-5 bg-border mx-0.5 self-center" />
          <button data-ui="servers-page-button-3" key="modrinth" type="button" onClick={() => setView("modrinth")}
            className={cn("flex items-center justify-center gap-1.5 px-3 py-1 rounded-lg text-[13px] font-medium transition-all duration-200",
              view === "modrinth" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground hover:bg-muted/80")}>
            <svg data-ui="servers-page-svg-1" data-icon="servers-page-svg-1" className="w-3.5 h-3.5" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
              <path data-ui="servers-page-path-1" fill="currentColor" d="M12.252.004a11.78 11.768 0 0 0-8.92 3.73a11 11 0 0 0-2.17 3.11a11.37 11.359 0 0 0-1.16 5.169c0 1.42.17 2.5.6 3.77c.24.759.77 1.899 1.17 2.529a12.3 12.298 0 0 0 8.85 5.639c.44.05 2.54.07 2.76.02c.2-.04.22.1-.26-1.7l-.36-1.37l-1.01-.06a8.5 8.489 0 0 1-5.18-1.8a5.3 5.3 0 0 1-1.3-1.26c0-.05.34-.28.74-.5a37.572 37.545 0 0 1 2.88-1.629c.03 0 .5.45 1.06.98l1 .97l2.07-.43l2.06-.43l1.47-1.47c.8-.8 1.48-1.5 1.48-1.52c0-.09-.42-1.63-.46-1.7c-.04-.06-.2-.03-1.02.18c-.53.13-1.2.3-1.45.4l-.48.15l-.53.53l-.53.53l-.93.1l-.93.07l-.52-.5a2.7 2.7 0 0 1-.96-1.7l-.13-.6l.43-.57c.68-.9.68-.9 1.46-1.1c.4-.1.65-.2.83-.33c.13-.099.65-.579 1.14-1.069l.9-.9l-.7-.7l-.7-.7l-1.95.54c-1.07.3-1.96.53-1.97.53c-.03 0-2.23 2.48-2.63 2.97l-.29.35l.28 1.03c.16.56.3 1.16.31 1.34l.03.3l-.34.23c-.37.23-2.22 1.3-2.84 1.63-.36.2-.37.2-.44.1c-.08-.1-.23-.6-.32-1.03c-.18-.86-.17-2.75.02-3.73a8.84 8.84 0 0 1 7.9-6.93c.43-.03.77-.08.78-.1c.06-.17.5-2.999.47-3.039c-.01-.02-.1-.02-.2-.03Zm3.68.67c-.2 0-.3.1-.37.38c-.06.23-.46 2.42-.46 2.52c0 .04.1.11.22.16a8.51 8.499 0 0 1 2.99 2a8.38 8.379 0 0 1 2.16 3.449a6.9 6.9 0 0 1 .4 2.8c0 1.07 0 1.27-.1 1.73a9.4 9.4 0 0 1-1.76 3.769c-.32.4-.98 1.06-1.37 1.38c-.38.32-1.54 1.1-1.7 1.14c-.1.03-.1.06-.07.26c.03.18.64 2.56.7 2.78l.06.06a12.07 12.058 0 0 0 7.27-9.4c.13-.77.13-2.58 0-3.4a11.96 11.948 0 0 0-5.73-8.578c-.7-.42-2.05-1.06-2.25-1.06Z"/>
            </svg>Modrinth
          </button>
          <button data-ui="servers-page-button-4" key="curseforge" type="button" onClick={() => setView("curseforge")}
            className={cn("flex items-center justify-center gap-1.5 px-3 py-1 rounded-lg text-[13px] font-medium transition-all duration-200",
              view === "curseforge" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground hover:bg-muted/80")}>
            <svg data-ui="servers-page-svg-2" data-icon="servers-page-svg-2" className="w-3.5 h-3.5" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
              <path data-ui="servers-page-path-2" fill="currentColor" d="M18.326 9.215s4.9-.773 5.674-3.027h-7.507V4.4H0l2.032 2.358v2.415s5.127-.266 7.11 1.237c2.714 2.516-3.053 5.917-3.053 5.917l-.99 3.273c1.547-1.473 4.494-3.377 9.899-3.286c-2.057.65-4.125 1.665-5.735 3.286h10.925l-1.029-3.273s-7.918-4.668-.833-7.112"/>
            </svg>CurseForge
          </button>
          </div>

          {view === "servers" && (
            <>
              <div data-ui="servers-page-div-9" className="w-px h-6 bg-border mx-1" />
              <div data-ui="servers-page-div-10" className="flex items-center gap-0.5 p-0.5 rounded-lg bg-muted border border-border">
                <button data-ui="servers-page-button-5"
                  type="button"
                  onClick={() => changeLayout("grid")}
                  className={cn(
                    "p-1.5 rounded-md transition-colors",
                    layoutMode === "grid" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground hover:bg-muted/80",
                  )}
                  title={t("servers.viewGrid")}
                >
                  <IconLayoutGrid className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
                <button data-ui="servers-page-button-6"
                  type="button"
                  onClick={() => changeLayout("list")}
                  className={cn(
                    "p-1.5 rounded-md transition-colors",
                    layoutMode === "list" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground hover:bg-muted/80",
                  )}
                  title={t("servers.viewList")}
                >
                  <IconLayoutList className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              </div>
              <div data-ui="servers-page-div-11" className="w-px h-6 bg-border mx-1" />
              <button type="button" onClick={() => setShowRemoteJoin(true)} className="flex items-center gap-2 rounded-xl border border-border bg-muted/30 px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"><IconServer className="h-4 w-4 text-primary" />{t("remoteServer.joinTitle")}</button>
              <button data-ui="servers-page-button-7"
                onClick={() => setShowCreate(true)}
                className="flex items-center gap-2 px-4 py-2 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 transition-colors text-sm font-medium shadow-[0_0_15px_var(--glow-primary)] active:scale-[0.98]"
              >
                <IconPlus className="w-4 h-4" strokeWidth={1.75} />
                {t("servers.addServer")}
              </button>
            </>
          )}
        </div>
      </div>

      {view === "trash" ? (
        // Возврат из корзины обязан перечитать список: восстановленный сервер
        // меняет БД, а состояние хука осталось с момента загрузки вкладки —
        // без reload сервер не появлялся в списке до перезахода на вкладку.
        <ServerTrashView onBack={() => { setView("servers"); void reload() }} />
      ) : view === "modrinth" ? (
        <ServersBrowse
          key="modrinth"
          source="modrinth"
          search={mrSearch}
          setSearch={setMrSearch}
          loading={mrLoading}
          results={mrResults}
          installingKey={mrInstallingKey}
          sortBy={mrSortBy}
          setSortBy={setMrSortBy}
          sortOptions={SORT_OPTIONS_BY_SOURCE.modrinth}
          selectedVersion={selectedVersion}
          setSelectedVersion={setSelectedVersion}
          versionsLoaded={versionsLoaded}
          versionOptions={visibleVersions}
          selectedModLoader={selectedModLoader}
          setSelectedModLoader={setSelectedModLoader}
          page={mrPage}
          totalPages={Math.max(1, Math.ceil(mrTotalHits / PAGE_SIZE))}
          onPageChange={setMrPage}
          onInstall={installModrinthPack}
          onOpenDetails={openServerPackModal}
          categories={marketplaceCategories}
          modCategories={modCategories}
          setModCategories={setModCategories}
        />
      ) : view === "curseforge" ? (
        <ServersBrowse
          key="curseforge"
          source="curseforge"
          search={cfSearch}
          setSearch={setCfSearch}
          loading={cfLoading}
          results={cfResults}
          installingKey={cfInstallingKey}
          sortBy={cfSortBy}
          setSortBy={setCfSortBy}
          sortOptions={SORT_OPTIONS_BY_SOURCE.curseforge}
          selectedVersion={selectedVersion}
          setSelectedVersion={setSelectedVersion}
          versionsLoaded={versionsLoaded}
          versionOptions={visibleVersions}
          selectedModLoader={selectedModLoader}
          setSelectedModLoader={setSelectedModLoader}
          page={cfPage}
          totalPages={Math.max(1, Math.ceil(cfTotalHits / PAGE_SIZE))}
          onPageChange={setCfPage}
          onInstall={installCfPack}
          onOpenDetails={openServerPackModal}
          categories={marketplaceCategories}
          modCategories={modCategories}
          setModCategories={setModCategories}
        />
      ) : (
        <div data-ui="servers-page-content" className={cn("flex flex-1 min-h-0 flex-col", contentEnter)}>
          {/* Server grid */}
          {loading && servers.length === 0 ? (
            <div data-ui="servers-page-div-12" className="flex flex-1 min-h-0 items-center justify-center">
              <Spinner />
            </div>
          ) : servers.length === 0 ? (
            <div data-ui="servers-page-div-14" className="flex flex-1 flex-col items-center justify-center gap-4 rounded-xl border border-border bg-card px-4 py-6 text-center">
              <div data-ui="servers-page-div-15" className="flex h-20 w-20 shrink-0 items-center justify-center rounded-3xl border border-primary/20 bg-primary/10 text-primary">
                <IconServer className="w-10 h-10" strokeWidth={1.75} aria-hidden="true" />
              </div>
              <div data-ui="servers-page-div-16">
                <p data-ui="servers-page-p-2" className="font-medium text-foreground">{t("servers.noServers")}</p>
                <p data-ui="servers-page-p-3" className="text-sm text-muted-foreground mt-1">{t("servers.noServersDesc")}</p>
              </div>
              <button data-ui="servers-page-button-8"
                onClick={() => setShowCreate(true)}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-medium bg-primary text-primary-foreground hover:bg-primary/90 transition-all shadow-[0_0_15px_var(--glow-primary)] active:scale-[0.98]"
              >
                <IconPlus className="w-4 h-4" strokeWidth={1.75} />
                {t("servers.addServer")}
              </button>
            </div>
          ) : (
            <div data-ui="servers-page-div-17" className="flex flex-col gap-3 px-3 pb-4 overflow-y-auto flex-1 min-h-0">
              {dropTargetKeys.map(groupKey => {
                const groupServers = groupedServers.get(groupKey) ?? []
                const isCollapsed = groupKey !== "" && collapsedGroups.has(groupKey)
                const displayName = groupKey || t("servers.ungrouped", "Без категории")
                return (
                  <div data-ui="servers-page-div-18" data-component="server-group" data-group={groupKey} key={groupKey || "__ungrouped__"} className="flex flex-col gap-2"
                    onDragOver={event => handleGroupDragOver(event, groupKey)}
                    onDragLeave={event => {
                      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragOverGroup(previous => previous === groupKey ? null : previous)
                    }}
                    onDrop={event => handleGroupDrop(event, groupKey)}
                  >
                    {/* Заголовок категории */}
                    <div data-ui="servers-page-div-19"
                      className={cn(
                          "group/head flex items-center gap-2 px-2 py-1.5 rounded-lg bg-card text-card-foreground transition-colors",
                        groupKey !== "" ? "cursor-pointer hover:bg-muted/50 select-none" : "cursor-default",
                        dragOverGroup === groupKey && "bg-primary/10 ring-1 ring-inset ring-primary/40",
                      )}
                      onClick={() => { if (groupKey) toggleGroupCollapse(groupKey) }}
                      onContextMenu={(e) => { if (groupKey) handleGroupContextMenu(e, groupKey) }}
                    >
                      {groupKey !== "" ? (
                        isCollapsed
                          ? <IconChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
                          : <IconChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
                      ) : <div data-ui="servers-page-div-20" className="w-4" />}
                      {/* Иконку категории задаёт пользователь в контекстном меню категории. */}
                      {groupKey !== "" && categoryIcons[groupKey] && (
                        <EntityIcon src={categoryIcons[groupKey]} className="w-4 h-4 shrink-0 rounded p-0.5 text-primary" imgClassName="w-4 h-4 shrink-0 rounded object-contain" />
                      )}
                      <span data-ui="servers-page-span-1" className={cn(
                        "text-sm font-semibold",
                        groupKey ? "text-foreground" : "text-muted-foreground italic",
                      )}>
                        {displayName}
                      </span>
                      <span data-ui="servers-page-span-2" className="text-xs text-muted-foreground">({groupServers.length})</span>
                      <div data-ui="servers-page-div-21" className="flex-1" />
                      {groupKey !== "" && (
                        <div data-ui="servers-page-div-22"
                          className="flex items-center gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button data-ui="servers-page-button-9" type="button" title={t("categoryMenu.icon")}
                            onClick={() => setIconPickerFor(groupKey)}
                            className="p-1.5 rounded-md border border-border bg-muted/60 hover:bg-muted text-muted-foreground hover:text-foreground transition-colors">
                            <IconPhoto className="w-3.5 h-3.5" />
                          </button>
                          <button data-ui="servers-page-button-10" type="button" title={t("servers.renameGroup", "Переименовать категорию")}
                            onClick={() => { setRenameGroupFor(groupKey); setRenameGroupDraft(groupKey) }}
                            className="p-1.5 rounded-md border border-border bg-muted/60 hover:bg-muted text-muted-foreground hover:text-foreground transition-colors">
                            <IconPencil className="w-3.5 h-3.5" />
                          </button>
                          <DeleteButton data-ui="servers-page-button-11" size="xs" title={t("servers.deleteGroup", "Удалить категорию")}
                            onClick={() => void deleteGroup(groupKey)}
                          />
                        </div>
                      )}
                    </div>

                    {!isCollapsed && (
                      layoutMode === "grid" ? (
                        <div data-ui="servers-page-div-23" className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,148px),1fr))] gap-3 items-start">
                          {groupServers.map(server => (
                            <div key={server.id} data-server-id={server.id} draggable={dragEnabled}
                              className={cn("min-w-0", (draggingServerId === server.id || (!dragEnabled && (pressedServerId === server.id || menuServerId === server.id))) && "opacity-40")}
                              onDragStart={event => handleServerDragStart(event, server)}
                              onDragEnd={handleServerDragEnd}
                              onPointerDown={event => { if (event.button === 0) setPressedServerId(server.id) }}
                              onPointerUp={() => setPressedServerId(current => current === server.id ? null : current)}
                              onPointerCancel={() => setPressedServerId(current => current === server.id ? null : current)}
                              onPointerLeave={() => setPressedServerId(current => current === server.id ? null : current)}
                            >
                            <ServerTileWrapper
                              server={server}
                              onClick={() => onSelectServer?.(server)}
                              onDelete={() => deleteServer(server.id)}
                              onDuplicate={() => void duplicateServer(server.id)}
                              onAssignGroup={() => setAssignMenu({ serverId: server.id })}
                              onMenuOpenChange={open => handleServerMenuOpenChange(server.id, open)}
                            />
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div data-ui="servers-page-div-24" className="flex flex-col gap-1">
                          {groupServers.map(server => (
                            <div key={server.id} data-server-id={server.id} draggable={dragEnabled}
                              className={cn("min-w-0", (draggingServerId === server.id || (!dragEnabled && (pressedServerId === server.id || menuServerId === server.id))) && "opacity-40")}
                              onDragStart={event => handleServerDragStart(event, server)}
                              onDragEnd={handleServerDragEnd}
                              onPointerDown={event => { if (event.button === 0) setPressedServerId(server.id) }}
                              onPointerUp={() => setPressedServerId(current => current === server.id ? null : current)}
                              onPointerCancel={() => setPressedServerId(current => current === server.id ? null : current)}
                              onPointerLeave={() => setPressedServerId(current => current === server.id ? null : current)}
                            >
                            <ServerListRow
                              server={server}
                              onClick={() => onSelectServer?.(server)}
                              onDelete={() => deleteServer(server.id)}
                              onDuplicate={() => void duplicateServer(server.id)}
                              onAssignGroup={() => setAssignMenu({ serverId: server.id })}
                              onMenuOpenChange={open => handleServerMenuOpenChange(server.id, open)}
                            />
                            </div>
                          ))}
                        </div>
                      )
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Group context menu (rename/delete category) */}
      {groupMenu && (
        <div data-ui="servers-page-div-25"
          className="fixed z-50 min-w-[168px] rounded-xl border border-border bg-popover p-1 shadow-2xl"
          style={{ left: groupMenu.x, top: groupMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <button data-ui="servers-page-button-12" type="button"
            onClick={() => { setIconPickerFor(groupMenu.name); setGroupMenu(null) }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm text-foreground hover:bg-muted">
            <IconPhoto className="w-4 h-4 text-muted-foreground" />
            {t("categoryMenu.icon")}
          </button>
          <button data-ui="servers-page-button-13" type="button"
            onClick={() => { setRenameGroupFor(groupMenu.name); setRenameGroupDraft(groupMenu.name); setGroupMenu(null) }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm text-foreground hover:bg-muted">
            <IconPencil className="w-4 h-4 text-muted-foreground" />
            {t("servers.renameGroup", "Переименовать категорию")}
          </button>
          <button data-ui="servers-page-button-14" type="button"
            onClick={() => { void deleteGroup(groupMenu.name); setGroupMenu(null) }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm text-foreground transition-colors hover:bg-muted">
            <IconTrash className="w-4 h-4" />
            {t("servers.deleteGroup", "Удалить категорию")}
          </button>
        </div>
      )}

      {/* Перемещение сервера в категорию — модальное окно категорий */}
      {assignMenu && (
        <CategoryAssignModal
          open
          itemName={servers.find(s => s.id === assignMenu.serverId)?.name ?? ""}
          scope="servers"
          groups={groups}
          icons={categoryIcons}
          counts={groupCounts}
          current={servers.find(s => s.id === assignMenu.serverId)?.group ?? ""}
          onAssign={(group) => handleAssignGroup(assignMenu.serverId, group)}
          onCreate={addCategory}
          onSetIcon={setCategoryIcon}
          onRename={(oldName, newName) => void renameGroup(oldName, newName)}
          onDelete={(group) => void deleteGroup(group)}
          onClose={() => setAssignMenu(null)}
        />
      )}

      {/* Category icon picker: те же встроенные логотипы, что у сборок и серверов */}
      <IconPickerModal
        open={iconPickerFor !== null}
        onOpenChange={(open) => { if (!open) setIconPickerFor(null) }}
        value={iconPickerFor ? (categoryIcons[iconPickerFor] ?? "") : ""}
        onChange={(icon) => { if (iconPickerFor) setCategoryIcon(iconPickerFor, icon) }}
        title={t("categoryMenu.icon")}
        description={t("categoryMenu.iconDesc")}
        removeLabel={t("categoryMenu.iconRemove")}
      />

      <Dialog open={renameGroupFor !== null} onOpenChange={open => { if (!open) setRenameGroupFor(null) }}>
        <DialogContent data-window="servers-rename-category" className="max-w-sm gap-5 rounded-2xl border-border bg-card p-5">
          <DialogHeader><DialogTitle className="flex items-center gap-2 text-base"><ModalTitleIcon><IconPencil className="size-4" strokeWidth={1.75} /></ModalTitleIcon>{t("servers.renameGroup")}</DialogTitle></DialogHeader>
          <input data-ui="servers-page-input-1" autoFocus value={renameGroupDraft} onChange={event => setRenameGroupDraft(event.target.value)} aria-label={t("servers.renameGroup")} onKeyDown={event => { if (event.key === "Enter" && renameGroupDraft.trim()) handleRenameGroupConfirm() }} className="w-full rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary" />
          <DialogFooter className="gap-2 border-t border-border/60 pt-4">
            <button type="button" onClick={() => setRenameGroupFor(null)} className="inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-muted/40 px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted"><LauncherCancelIcon className="size-4" strokeWidth={1.75} aria-hidden="true" />{t("common.cancel")}</button>
            <button type="button" onClick={handleRenameGroupConfirm} disabled={!renameGroupDraft.trim()} className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"><IconCheck className="size-4" strokeWidth={1.75} aria-hidden="true" />{t("common.save")}</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Create dialog */}
      <RemoteServerJoinDialog open={showRemoteJoin} onClose={() => setShowRemoteJoin(false)} onJoined={() => { void reload() }} />
      <ServerCreateDialog
        open={showCreate}
        onOpenChange={setShowCreate}
        onCreate={createServer}
      />

      {/* Pack install settings modal */}
      <ServerPackInstallDialog
        open={showPackInstall}
        onOpenChange={setShowPackInstall}
        pack={pendingPack}
        onInstalled={() => reload()}
      />

      {/* Details modal */}
      {selectedDetails && (
        <InstanceModal
          selectedDetails={selectedDetails}
          modalTab={modalTab}
          setModalTab={setModalTab}
          loadingModal={loadingModal}
          displayedModalVersions={displayedModalVersions}
          onInstallVersion={installModalVersion}
          onClose={closeServerPackModal}
        />
      )}
    </div>
  )
}

function ServerTileWrapper({ server, onClick, onDelete, onDuplicate, onAssignGroup, onMenuOpenChange }: { server: McServerInfo; onClick: () => void; onDelete: () => void; onDuplicate: () => void; onAssignGroup: (x: number, y: number) => void; onMenuOpenChange?: (open: boolean) => void }) {  const { state, start, stop } = useMcServerState(server.id)

  return (
    <ServerTile
      server={server}
      state={state}
      onClick={onClick}
      onStart={start}
      onStop={stop}
      onDelete={onDelete}
      onDuplicate={onDuplicate}
      onOpenAssignGroup={onAssignGroup}
      onMenuOpenChange={onMenuOpenChange}
    />
  )
}

function ServerListRow({ server, onClick, onDelete, onDuplicate, onAssignGroup, onMenuOpenChange }: { server: McServerInfo; onClick: () => void; onDelete: () => void; onDuplicate: () => void; onAssignGroup: (x: number, y: number) => void; onMenuOpenChange?: (open: boolean) => void }) {
  const { t } = useTranslation()
  const { state, start, stop } = useMcServerState(server.id)
  const [menuOpen, setMenuOpen] = useState(false)
  const [menuPos, setMenuPos] = useState({ x: 0, y: 0 })

  const isRunning = state.status === "running"
  const isStarting = state.status === "starting"
  const isStopping = state.status === "stopping"
  /** Гасим и стартующий сервер. */
  const canStop = isRunning || isStarting

  const loaderName = loaderLabel(server.modloader)

  const handlePlayStop = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (isStopping) return
    if (canStop) {
      stop()
      return
    }
    // Как и в плитке: запуск сразу открывает страницу сервера.
    start()
    onClick()
  }

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setMenuPos({ x: e.clientX, y: e.clientY })
    setMenuOpen(true)
    onMenuOpenChange?.(true)
  }

  return (
    <>
      <div data-ui="servers-page-div-28" data-component="server-list-row"
        className="group flex items-center gap-3 rounded-xl border border-border bg-card px-3 py-2.5 hover:border-primary/50 hover:bg-muted/30 transition-colors cursor-pointer"
        onClick={onClick}
        onContextMenu={handleContextMenu}
      >
        <div data-ui="servers-page-div-29" className="pointer-events-none w-10 h-10 rounded-xl overflow-hidden flex-shrink-0">
          {server.icon ? (
            <EntityIcon src={server.icon} className="w-full h-full p-1 text-primary" imgClassName="w-full h-full object-cover" />
          ) : (
            <div data-ui="servers-page-div-30" className="w-full h-full bg-gradient-to-br from-primary/20 via-primary/10 to-accent/10 flex items-center justify-center">
              <LoaderIcon loaderId={server.modloader} className="w-5 h-5 text-primary/40" />
            </div>
          )}
        </div>
        <div data-ui="servers-page-div-31" className="min-w-0 flex-1">
          <p data-ui="servers-page-p-4" className="text-sm font-medium text-foreground truncate">{server.name}</p>
          <div data-ui="servers-page-div-32" className="flex items-center gap-1.5 mt-0.5">
            <LoaderIcon loaderId={server.modloader} className="w-3.5 h-3.5 text-primary flex-shrink-0" />
            <span data-ui="servers-page-span-3" className="text-[11px] text-muted-foreground truncate">{loaderName} · {server.gameVersion}</span>
            {server.source && (
              <PlatformBadge source={server.source} showLabel className="shrink-0 text-[10px] py-0 px-1.5" iconSize={11} />
            )}
          </div>
        </div>
        <div data-ui="servers-page-div-33" className="flex items-center gap-1.5 shrink-0">
          {isRunning && (
            <span data-ui="servers-page-span-4" className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-success/15 text-success">
              {t("servers.running")}
            </span>
          )}
          <button data-ui="servers-page-button-17"
            onClick={handlePlayStop}
            disabled={isStopping || !!server.remote && !(canStop ? server.remote.permissions.stop : server.remote.permissions.start)}
            className={cn(
              "p-2 rounded-xl transition-all",
              canStop
                ? "bg-destructive/80 hover:bg-destructive text-destructive-foreground"
                : "bg-primary/80 hover:bg-primary text-primary-foreground",
              isStopping && "opacity-50 cursor-not-allowed"
            )}
          >
            {canStop ? (
              <IconPlayerStop className="w-4 h-4" />
            ) : (
              <IconPlayerPlay className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>

      {menuOpen && (
        <ServerContextMenu
          server={server}
          position={menuPos}
          isRunning={isRunning}
          isBusy={isStopping}
          onConnect={onClick}
          onToggleRun={() => { if (canStop) stop(); else start() }}
          onDelete={onDelete}
          onDuplicate={onDuplicate}
          onClose={() => { setMenuOpen(false); onMenuOpenChange?.(false) }}
          onOpenAssignGroup={onAssignGroup}
        />
      )}
    </>
  )
}
