import clientIcon from "./modrinth-icons/client.svg?raw"
import serverIcon from "./modrinth-icons/server.svg?raw"
import { IconX as LauncherCancelIcon } from "@tabler/icons-react"
import { useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { IconChevronDown, IconChevronRight, IconList, IconSearch, IconAdjustmentsHorizontal } from "@tabler/icons-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { ModalTitleIcon } from "@/components/ui/modal-title-icon"
import { Checkbox } from "@/components/ui/checkbox"
import { ProviderIcon } from "@/components/launcher/provider-icon"
import { cn } from "@/lib/utils"
import type { ModCategory } from "@xnlc/types"
import type { SelectedModCategory } from "./use-mod-search"

/** Категория с площадкой-источником: у Modrinth и CurseForge списки объединяются. */
export type CategoriesDialogCategory = ModCategory & { source?: "modrinth" | "curseforge" }

type ModSide = "all" | "client" | "server"
export type CategoriesDialogProps = {
  /** Категории, уже отфильтрованные по типу контента (mod / modpack / resourcepack / shader). */
  categories: CategoriesDialogCategory[]
  selected: SelectedModCategory[]
  side?: ModSide
  onApply: (value: SelectedModCategory[], side: ModSide) => void
  /**
   * Классы кнопки-триггера: у вкладки сборки и у тулбара браузера модпаков свои
   * размеры, поэтому база общая, а высота/скругление приходят снаружи.
   */
  triggerClassName?: string
}

/**
 * Модалка выбора категорий поиска. Одна на вкладку содержимого сборки и на браузеры
 * модпаков: список категорий приходит снаружи (он зависит от площадки и типа проекта),
 * наружу отдаётся выбранное при нажатии «Искать».
 */
export function CategoriesDialog({ categories, selected, side, onApply, triggerClassName }: CategoriesDialogProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<SelectedModCategory[]>(selected)
  /** Свёрнутые группы площадок, чтобы длинный список категорий не растягивался. */
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set())

  const [draftSide, setDraftSide] = useState<ModSide>(side ?? "all")
  const selectedCount = selected.length + Number(!!side && side !== "all")
  const Icon = side ? IconAdjustmentsHorizontal : IconList

  const groups = useMemo(() => {
    const map = new Map<string, CategoriesDialogCategory[]>()
    for (const category of categories) {
      const key = category.source ?? (category.header === "FTB" ? "ftb" : "both")
      const list = map.get(key)
      if (list) list.push(category)
      else map.set(key, [category])
    }
    return [...map.entries()]
  }, [categories])

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // При открытии начинаем с уже применённого набора: отмена не должна менять фильтр.
        if (next) {
          setDraft(selected)
          setDraftSide(side ?? "all")
        }
        setOpen(next)
      }}
    >
      <DialogTrigger asChild>
        <button data-ui="instance-categories-dialog-button-1" data-component="categories-dialog"
          type="button"
          className={cn(
            "flex items-center gap-1.5 font-medium transition-colors",
            // triggerClassName идёт первым: он задаёт размер и форму, но не фон —
            // иначе `bg-muted/50` из тулбара перебивал `bg-primary` у активного
            // фильтра, и подпись «1 кат.» становилась тёмной на тёмном.
            triggerClassName,
            selectedCount > 0
              ? "bg-primary text-primary-foreground hover:bg-primary/90"
              : "bg-muted text-foreground hover:bg-muted/80",
          )}
        >
          <Icon className="w-4 h-4" strokeWidth={1.75} />
          {side ? <>{t("mods.filters")}{selectedCount > 0 && ` (${selectedCount})`}</> : selectedCount > 0
            ? t("servers.addons.categoriesCount", { count: selectedCount })
            : t("servers.addons.categories")}
        </button>
      </DialogTrigger>
      <DialogContent data-window="instance-categories-dialog-window-1" className="max-w-md max-h-[70vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><ModalTitleIcon><Icon className="h-4 w-4" strokeWidth={1.75} /></ModalTitleIcon>{t(side ? "mods.filters" : "servers.addons.categoriesTitle")}</DialogTitle>
          <DialogDescription className={side ? "sr-only" : undefined}>{t("servers.addons.categoriesDesc")}</DialogDescription>
        </DialogHeader>
        {side && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">{t("mods.side.title")}</legend>
            <div className="grid w-full grid-cols-3 gap-0.5 rounded-xl border border-border/50 bg-muted/30 p-1">
              {(["all", "client", "server"] as const).map(value => (
                <button
                  key={value}
                  type="button"
                  data-active={draftSide === value}
                  aria-pressed={draftSide === value}
                  onClick={() => setDraftSide(value)}
                  className={cn(
                    "flex items-center justify-center gap-2 rounded-lg px-2 py-1.5 text-[13px] font-medium transition-none animate-none focus-visible:ring-2 focus-visible:ring-ring",
                    draftSide === value
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "text-muted-foreground hover:bg-muted/80 hover:text-foreground"
                  )}
                >
                  {value === "all" ? (
                    <svg aria-hidden className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="10" />
                      <path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10" />
                    </svg>
                  ) : (
                    <span aria-hidden className="size-4 [&_svg]:size-full" dangerouslySetInnerHTML={{ __html: value === "client" ? clientIcon : serverIcon }} />
                  )}
                  {t(`mods.side.${value}`)}
                </button>
              ))}
            </div>
          </fieldset>
        )}
        {side && <h3 className="text-sm font-semibold">{t("servers.addons.categories")}</h3>}
        <div data-ui="instance-categories-dialog-div-1" data-component="categories-dialog" className="flex flex-col gap-1 overflow-y-auto flex-1 min-h-0 pr-1">
          {categories.length === 0 && (
            <p data-ui="instance-categories-dialog-p-1" className="text-xs text-muted-foreground py-2">{t("servers.addons.noCategories")}</p>
          )}
          {groups.map(([key, cats]) => {
            const collapsed = collapsedGroups.has(key)
            const groupLabels: Record<string, string> = {
              modrinth: "Modrinth",
              curseforge: "CurseForge",
              ftb: "FTB",
              both: t("servers.addons.bothPlatforms"),
            }
            return (
              <div data-ui="instance-categories-dialog-div-2" key={key} className="flex flex-col gap-0.5">
                <button data-ui="instance-categories-dialog-button-2"
                  aria-expanded={!collapsed}
                  type="button"
                  onClick={() => setCollapsedGroups((prev) => {
                    const next = new Set(prev)
                    if (next.has(key)) next.delete(key)
                    else next.add(key)
                    return next
                  })}
                  className="flex w-full items-center gap-2 px-2 py-2 rounded-xl bg-muted/60 border border-border/70 hover:bg-muted/90 text-xs font-semibold text-foreground transition-colors"
                >
                  {collapsed
                    ? <IconChevronRight className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
                    : <IconChevronDown className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />}
                  {key === "both" ? (
                    <span data-ui="instance-categories-dialog-span-1" className="inline-flex items-center gap-1">
                      <ProviderIcon source="modrinth" />
                      <ProviderIcon source="curseforge" />
                    </span>
                  ) : (
                    <ProviderIcon source={key} />
                  )}
                  <span data-ui="instance-categories-dialog-span-2" className="min-w-0 flex-1 text-left truncate">{groupLabels[key] ?? key}</span>
                  <span data-ui="instance-categories-dialog-span-3" className="rounded-full bg-background border border-border px-2 py-0.5 text-[10px] font-normal text-muted-foreground">{cats.length}</span>
                </button>
                {!collapsed && cats.map((cat) => {
                  const checked = draft.some((c) => c.name === cat.name && c.source === cat.source)
                  const hasSvg = cat.icon && cat.icon.trimStart().startsWith("<svg")
                  const hasImg = cat.icon && !hasSvg && cat.icon.startsWith("http")
                  return (
                    <label data-ui="instance-categories-dialog-label-1"
                      key={`${key}:${cat.name}`}
                      className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-muted/50 cursor-pointer text-sm"
                    >
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(value) => {
                          if (value) setDraft((prev) => [...prev, { name: cat.name, source: cat.source }])
                          else setDraft((prev) => prev.filter((c) => c.name !== cat.name || c.source !== cat.source))
                        }}
                      />
                      {hasSvg && (
                        <span data-ui="instance-categories-dialog-span-4"
                          className="w-4 h-4 shrink-0 text-muted-foreground [&_svg]:w-full [&_svg]:h-full"
                          dangerouslySetInnerHTML={{ __html: cat.icon }}
                        />
                      )}
                      {hasImg && (
                        <img data-ui="instance-categories-dialog-img-1" src={cat.icon} alt="" className="w-4 h-4 shrink-0 rounded-sm object-contain" />
                      )}
                      <span data-ui="instance-categories-dialog-span-5" className="flex-1">{side && cat.source === "modrinth" ? cat.name.replace(/-/g, " ").replace(/\b\w/g, c => c.toUpperCase()) : cat.name}</span>
                      {cat.header !== "categories" && cat.header !== "FTB" && (
                        <span data-ui="instance-categories-dialog-span-6" className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded-full">{cat.header}</span>
                      )}
                    </label>
                  )
                })}
              </div>
            )
          })}
        </div>
        {(draft.length > 0 || draftSide !== "all") && (
          <button data-ui="instance-categories-dialog-button-3"
            type="button"
            onClick={() => { setDraft([]); setDraftSide("all") }}
            className="text-xs text-muted-foreground hover:text-foreground transition-colors mt-1"
          >
            {t("buildDetail.resetAll")}
          </button>
        )}
        <div data-ui="instance-categories-dialog-div-3" data-component="categories-dialog" className="flex justify-end gap-2 mt-3">
          <button data-ui="instance-categories-dialog-button-4"
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg border border-border bg-muted px-4 py-2 text-xs font-medium text-muted-foreground hover:bg-muted/80 hover:text-foreground transition-colors"
          >
            {<span className="inline-flex items-center justify-center gap-2"><LauncherCancelIcon className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />{t("common.cancel")}</span>}
          </button>
          <button data-ui="instance-categories-dialog-button-5"
            type="button"
            onClick={() => {
              onApply(draft, draftSide)
              setOpen(false)
            }}
            className="flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90 transition-colors"
          >
            <IconSearch className="h-3.5 w-3.5" strokeWidth={1.75} />
            {t("buildDetail.search.submit")}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
