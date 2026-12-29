import { EntityIcon } from "./entity-icon"
import { useTranslation } from "react-i18next"
import { IconCategory, IconChevronRight, IconDownload, IconFile, IconFileCode, IconFileText, IconFileZip, IconFolder, IconJson, IconListTree, IconLoader2, IconMusic, IconPackageExport, IconPhoto, IconX } from "@tabler/icons-react"
import { ModalLayer } from "@/components/ui/modal-layer"
import { ModalTitleIcon } from "@/components/ui/modal-title-icon"
import { Checkbox } from "@/components/ui/checkbox"
import { cn } from "@/lib/utils"
import type { BuildExportCategory, BuildExportEntry } from "@xnlc/types"
import type { ExportCategoryOption } from "../export-categories-dialog"

/** «Категории» — привычный список, «Выборочно» — дерево файлов сборки. */
export type BuildExportTab = "categories" | "folders"

type BuildExportDialogProps = {
  windowId: string
  buildName: string
  buildIcon?: string
  tab: BuildExportTab
  onTabChange: (tab: BuildExportTab) => void
  categories: ExportCategoryOption<BuildExportCategory>[]
  selectedCategories: ReadonlySet<BuildExportCategory>
  onCategoriesChange: (selected: Set<BuildExportCategory>) => void
  /** Дерево файлов сборки: пути относительно её корня, в глубину. */
  entries: BuildExportEntry[]
  entriesLoading: boolean
  /** Исключённые пути сохраняются в `.packignore`. */
  blocked: ReadonlySet<string>
  onBlockedChange: (blocked: Set<string>) => void
  expanded: ReadonlySet<string>
  onExpandedChange: (expanded: Set<string>) => void
  onClose: () => void
  onExport: () => void
}

type EntryState = "on" | "partial" | "off"

/** Иконки как в файловом менеджере сервера: папки цветные, файлы — по расширению. */
function EntryIcon({ name, isDirectory }: { name: string; isDirectory: boolean }) {
  const className = "h-5 w-5 shrink-0"
  if (isDirectory) return <IconFolder className={`${className} text-primary/70`} strokeWidth={1.5} aria-hidden="true" />
  const lower = name.toLowerCase()
  if (lower.endsWith(".jar") || lower.endsWith(".zip")) return <IconFileZip className={`${className} text-primary`} strokeWidth={1.5} aria-hidden="true" />
  if (lower.endsWith(".json")) return <IconJson className={`${className} text-muted-foreground`} strokeWidth={1.5} aria-hidden="true" />
  if (lower.endsWith(".yml") || lower.endsWith(".yaml") || lower.endsWith(".toml") || lower.endsWith(".cfg") || lower.endsWith(".conf") || lower.endsWith(".properties")) {
    return <IconFileCode className={`${className} text-muted-foreground`} strokeWidth={1.5} aria-hidden="true" />
  }
  if (lower.endsWith(".txt") || lower.endsWith(".md") || lower.endsWith(".log")) return <IconFileText className={`${className} text-muted-foreground`} strokeWidth={1.5} aria-hidden="true" />
  if (lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".webp") || lower.endsWith(".gif")) {
    return <IconPhoto className={`${className} text-muted-foreground`} strokeWidth={1.5} aria-hidden="true" />
  }
  if (lower.endsWith(".ogg") || lower.endsWith(".mp3") || lower.endsWith(".wav")) return <IconMusic className={`${className} text-muted-foreground`} strokeWidth={1.5} aria-hidden="true" />
  return <IconFile className={`${className} text-muted-foreground`} strokeWidth={1.5} aria-hidden="true" />
}

/** Путь или кто-то из его родителей снят — значит, узел в архив не попадает. */
function coverOf(path: string, blocked: ReadonlySet<string>): string | null {
  if (blocked.has(path)) return path
  let parent = path
  while (parent.includes("/")) {
    parent = parent.slice(0, parent.lastIndexOf("/"))
    if (blocked.has(parent)) return parent
  }
  return null
}

function hasBlockedInside(path: string, blocked: ReadonlySet<string>): boolean {
  for (const entry of blocked) {
    if (entry.startsWith(`${path}/`)) return true
  }
  return false
}

/**
 * Окно экспорта сборки: сверху две вкладки. Первая повторяет обычный выбор
 * категорий, вторая — дерево файлов сборки с галочками:
 * снятая галочка исключает папку или файл, а список исключений живёт в
 * `.packignore` и переживает перезапуск.
 */
export function BuildExportDialog({
  windowId, buildName, buildIcon, tab, onTabChange, categories, selectedCategories, onCategoriesChange,
  entries, entriesLoading, blocked, onBlockedChange, expanded, onExpandedChange, onClose, onExport,
}: BuildExportDialogProps) {
  const { t } = useTranslation()
  const allCategories = categories.length > 0 && categories.every(category => selectedCategories.has(category.id))
  const canExport = tab === "categories"
    ? selectedCategories.size > 0
    : !entriesLoading && entries.length > 0

  const stateOf = (path: string): EntryState =>
    coverOf(path, blocked) ? "off" : hasBlockedInside(path, blocked) ? "partial" : "on"

  /** Видимые строки: потомки свёрнутой папки пропускаются целиком. */
  const rows: Array<{ entry: BuildExportEntry; depth: number }> = []
  let collapsedDepth: number | null = null
  for (const entry of entries) {
    const depth = entry.path.split("/").length - 1
    if (collapsedDepth !== null) {
      if (depth > collapsedDepth) continue
      collapsedDepth = null
    }
    rows.push({ entry, depth })
    if (entry.isDirectory && !expanded.has(entry.path)) collapsedDepth = depth
  }

  /**
   * Снятие галочки исключает узел целиком, а
   * возврат галочки внутри исключённой ветки оставляет включёнными только путь
   * к узлу и его содержимое, остальных соседей — снова без галочки.
   */
  const toggleEntry = (path: string, checked: boolean) => {
    const next = new Set(blocked)
    if (!checked) {
      for (const entry of [...next]) {
        if (entry === path || entry.startsWith(`${path}/`)) next.delete(entry)
      }
      next.add(path)
      onBlockedChange(next)
      return
    }
    if (next.delete(path)) {
      onBlockedChange(next)
      return
    }
    const cover = coverOf(path, next)
    if (!cover) {
      onBlockedChange(next)
      return
    }
    next.delete(cover)
    for (const entry of entries) {
      if (entry.path === cover || !entry.path.startsWith(`${cover}/`)) continue
      if (entry.path === path || entry.path.startsWith(`${path}/`) || path.startsWith(`${entry.path}/`)) continue
      next.add(entry.path)
    }
    onBlockedChange(next)
  }

  const toggleExpanded = (path: string) => {
    const next = new Set(expanded)
    if (next.has(path)) next.delete(path)
    else next.add(path)
    onExpandedChange(next)
  }

  const anyBlocked = blocked.size > 0
  const selectAll = () => {
    if (tab === "categories") {
      onCategoriesChange(allCategories ? new Set() : new Set(categories.map(category => category.id)))
      return
    }
    // «Снять всё» исключает корневые узлы — этого достаточно, они покрывают всё.
    onBlockedChange(anyBlocked ? new Set() : new Set(entries.filter(entry => !entry.path.includes("/")).map(entry => entry.path)))
  }

  return (
    <ModalLayer windowId={windowId} className="p-4" onClose={onClose}>
      <div data-component="build-export-dialog" className="w-full max-w-[460px] rounded-2xl border border-border bg-card p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            {buildIcon ? (
              <div className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-xl bg-primary/10 text-primary">
                <EntityIcon src={buildIcon} className="size-full p-1" imgClassName="size-full object-cover" />
              </div>
            ) : <ModalTitleIcon><IconPackageExport className="h-4 w-4" strokeWidth={1.75} /></ModalTitleIcon>}
            <div className="min-w-0">
              <p className="text-base font-semibold text-foreground">{t("instanceList.exportBuild")}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{t("instanceList.exportBuildDesc", { name: buildName })}</p>
            </div>
          </div>
          <button data-modal-close type="button" onClick={onClose} aria-label={t("common.cancel")} className="rounded-md p-1 text-muted-foreground hover:bg-muted">
            <IconX className="h-4 w-4" />
          </button>
        </div>

        <div data-slot="export-tabs" role="group" aria-label={t("instanceList.exportBuild")} className="mt-4 flex gap-0.5 rounded-xl border border-border/60 bg-muted/40 p-1">
          <button data-tab="categories" type="button" aria-pressed={tab === "categories"} onClick={() => onTabChange("categories")}
            className={cn(
              "flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium transition-all duration-200 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary",
              tab === "categories" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-muted/80 hover:text-foreground",
            )}>
            <IconCategory className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            {t("exportDialog.tabCategories")}
          </button>
          <button data-tab="folders" type="button" aria-pressed={tab === "folders"} onClick={() => onTabChange("folders")}
            className={cn(
              "flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium transition-all duration-200 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary",
              tab === "folders" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-muted/80 hover:text-foreground",
            )}>
            <IconListTree className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            {t("exportDialog.tabFolders")}
          </button>
        </div>

        {tab === "categories" ? (
          <div data-slot="export-categories" className="mt-3 space-y-2">
            {categories.map(category => (
              <label key={category.id} data-category={category.id} className="flex items-center gap-3 rounded-xl border border-border bg-muted/30 px-3 py-2.5 cursor-pointer transition-colors hover:border-primary/40">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center">{category.icon}</span>
                <Checkbox
                  checked={selectedCategories.has(category.id)}
                  onCheckedChange={checked => {
                    const next = new Set(selectedCategories)
                    if (checked === true) next.add(category.id)
                    else next.delete(category.id)
                    onCategoriesChange(next)
                  }}
                />
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-foreground">{category.label}</span>
                  <span className="block text-xs text-muted-foreground">{category.description}</span>
                </span>
              </label>
            ))}
          </div>
        ) : (
          <div data-slot="export-tree" className="mt-3 max-h-[280px] overflow-y-auto rounded-xl border border-border/70 bg-card">
            {entriesLoading ? (
              <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
                <IconLoader2 className="h-4 w-4 animate-spin" />
                {t("buildExport.loading")}
              </div>
            ) : rows.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">{t("buildExport.empty")}</p>
            ) : (
              <div className="space-y-0.5 p-1">
                {rows.map(({ entry, depth }) => {
                  const state = stateOf(entry.path)
                  const name = entry.path.slice(entry.path.lastIndexOf("/") + 1)
                  const isExpanded = expanded.has(entry.path)
                  return (
                    <div key={entry.path} data-entry={entry.path} data-state={state}
                      className="flex items-center gap-2.5 rounded-xl py-1.5 pr-3 transition-[background-color,box-shadow] duration-150 hover:bg-muted/30 hover:shadow-[inset_0_0_0_1px_var(--primary)]"
                      style={{ paddingLeft: 10 + depth * 16 }}>
                      {entry.isDirectory ? (
                        <button data-action="toggle-expand" type="button" aria-expanded={isExpanded}
                          aria-label={isExpanded ? t("common.collapse") : t("common.expand")}
                          onClick={() => toggleExpanded(entry.path)}
                          className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground/60 hover:bg-muted hover:text-foreground">
                          <IconChevronRight className={cn("h-3.5 w-3.5 transition-transform duration-150", isExpanded && "rotate-90")} strokeWidth={2} />
                        </button>
                      ) : <span className="h-5 w-5 shrink-0" />}
                      <Checkbox
                        checked={state === "on" ? true : state === "partial" ? "indeterminate" : false}
                        onCheckedChange={checked => toggleEntry(entry.path, checked === true)}
                        aria-label={name}
                        className={cn(state === "partial" && "data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary/70 data-[state=indeterminate]:text-primary-foreground")}
                      />
                      <EntryIcon name={name} isDirectory={entry.isDirectory} />
                      <span className={cn("min-w-0 flex-1 truncate text-sm", state === "off" ? "text-muted-foreground line-through decoration-muted-foreground/50" : "text-foreground", entry.isDirectory && "font-medium")}>
                        {name}
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}

        <div className="mt-5 flex items-center justify-between gap-2">
          <button data-action="select-all" type="button" disabled={tab === "folders" && (entriesLoading || entries.length === 0)} onClick={selectAll}
            className="px-3 py-1.5 rounded-lg border border-border bg-muted text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted/80 transition-colors disabled:opacity-50">
            {tab === "folders"
              ? (anyBlocked ? t("instanceList.selectAll") : t("buildExport.selectNone"))
              : (allCategories ? t("buildExport.selectNone") : t("instanceList.selectAll"))}
          </button>
          <div className="flex gap-2">
            <button data-action="cancel" type="button" onClick={onClose} className="px-4 py-2 rounded-xl border border-border bg-muted text-sm font-medium hover:bg-muted/80 text-muted-foreground hover:text-foreground transition-colors">
              <span className="inline-flex items-center justify-center gap-2"><IconX className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />{t("common.cancel")}</span>
            </button>
            <button data-action="export" type="button" disabled={!canExport} onClick={onExport}
              className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed">
              <IconDownload className="w-4 h-4" />
              {t("instanceList.export")}
            </button>
          </div>
        </div>
      </div>
    </ModalLayer>
  )
}
