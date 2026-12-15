import i18n from "@/src/i18n"
import { IconColorSwatch } from "@tabler/icons-react"
import { cn, inheritSvgColor } from "@/lib/utils"
import { LOADER_DISPLAY_NAMES, LOADER_ICON_ALIASES, LOADER_SVG_ICONS } from "./loader-icons"

interface LoaderIconProps {
  loaderId: string
  className?: string
}

export function loaderLabel(loaderId?: string | null): string {
  const id = String(loaderId ?? "").toLowerCase().trim()
  if (!id) return "Vanilla"
  // `instance` — режим главной страницы («запустить сборку»), а не загрузчик,
  // поэтому подпись берём из локали, а не из таблицы имён.
  if (id === "instance") return i18n.t("home.modLoader.instance")
  return LOADER_DISPLAY_NAMES[id] ?? id.charAt(0).toUpperCase() + id.slice(1)
}

/** Иконка загрузчика: цвет темы, если вызывающий код не задал свой text-*. */
export function LoaderIcon({ loaderId, className = "w-4 h-4" }: LoaderIconProps) {
  const id = String(loaderId ?? "").toLowerCase().trim()
  const key = LOADER_ICON_ALIASES[id] ?? id
  if (key === "instance") {
    return <IconColorSwatch strokeWidth={1.75} className={cn(
      "shrink-0",
      !/(^|\s)text-/.test(className) && "text-primary group-focus/item:text-accent-foreground",
      className,
    )} />
  }
  const svg = LOADER_SVG_ICONS[key]
  if (!svg) return null

  const hasOwnColor = /(^|\s)text-/.test(className)

  return (
    <span data-ui="instance-loader-icon-span-1" data-component="loader-icon"
      className={cn(
        "inline-flex items-center justify-center [&>svg]:w-full [&>svg]:h-full",
        !hasOwnColor && "text-primary group-focus/item:text-accent-foreground",
        className,
      )}
      dangerouslySetInnerHTML={{ __html: inheritSvgColor(svg) }}
    />
  )
}
