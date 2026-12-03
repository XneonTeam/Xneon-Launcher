import * as React from "react"
import { IconLoader2, IconTrash } from "@tabler/icons-react"
import { useTranslation } from "react-i18next"

import { cn } from "@/lib/utils"

/**
 * Единая кнопка удаления лаунчера.
 *
 * Внешний вид: обычная тихая поверхность `muted` с рамкой — та же, что у
 * соседних второстепенных кнопок. Цвет `destructive` в Core равен акценту
 * лаунчера (оранжевому), поэтому кнопка удаления намеренно не подсвечивается
 * им: действие и так подписано, а тон остаётся нейтральным в любом месте.
 */
export type DeleteButtonSize = "xs" | "sm" | "md"
export type DeleteButtonVariant = "outline" | "solid"

const GEOMETRY: Record<
  DeleteButtonSize,
  { button: string; labeled: string; icon: string }
> = {
  xs: { button: "size-7", labeled: "h-7 gap-1 px-2 text-[11px]", icon: "size-3.5" },
  sm: { button: "size-8", labeled: "h-8 gap-1.5 px-3 text-xs", icon: "size-4" },
  md: { button: "size-9", labeled: "h-9 gap-2 px-3.5 text-sm", icon: "size-[18px]" },
}

const VARIANT: Record<DeleteButtonVariant, string> = {
  outline:
    "border border-border bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground",
  /** Чуть плотнее обычной — для подтверждения в диалоге, но тем же нейтральным тоном. */
  solid:
    "border border-border bg-muted text-foreground hover:bg-muted/70",
}

const BASE =
  "inline-flex shrink-0 items-center justify-center rounded-lg font-medium transition-colors outline-none " +
  "disabled:pointer-events-none disabled:opacity-50 " +
  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"

export interface DeleteButtonStyleOptions {
  size?: DeleteButtonSize
  /** Кнопка с подписью вместо квадратной иконки. */
  labeled?: boolean
  variant?: DeleteButtonVariant
  className?: string
}

/** Классы кнопки. Не экспортируются: файл должен отдавать только компонент, иначе Vite не сможет делать Fast Refresh. */
function deleteButtonClass({
  size = "sm",
  labeled = false,
  variant = "outline",
  className,
}: DeleteButtonStyleOptions = {}) {
  const geometry = GEOMETRY[size]
  return cn(BASE, VARIANT[variant], labeled ? geometry.labeled : geometry.button, className)
}

/** Классы иконки под размер кнопки. */
function deleteButtonIconClass(size: DeleteButtonSize = "sm") {
  return cn(GEOMETRY[size].icon, "shrink-0")
}

export interface DeleteButtonProps
  extends Omit<React.ComponentProps<"button">, "children">,
    DeleteButtonStyleOptions {
  /** Подпись; без неё кнопка становится квадратной иконкой. */
  label?: React.ReactNode
  /** Показывает спиннер и блокирует повторное нажатие. */
  busy?: boolean
  children?: never
  [dataAttribute: `data-${string}`]: unknown
}

export function DeleteButton({
  size = "sm",
  variant = "outline",
  className,
  labeled: _labeled,
  label,
  busy = false,
  disabled,
  type = "button",
  title,
  children: _children,
  ...props
}: DeleteButtonProps) {
  const { t } = useTranslation()
  const hasLabel = Boolean(label)
  const fallbackLabel = hasLabel ? undefined : t("common.delete")

  return (
    <button
      {...props}
      type={type}
      disabled={disabled || busy}
      title={title ?? (typeof label === "string" ? label : fallbackLabel)}
      aria-label={props["aria-label"] ?? (typeof label === "string" ? label : fallbackLabel)}
      className={deleteButtonClass({ size, labeled: hasLabel, variant, className })}
    >
      {busy ? (
        <IconLoader2 className={cn(deleteButtonIconClass(size), "animate-spin")} strokeWidth={1.75} aria-hidden="true" />
      ) : (
        <IconTrash className={deleteButtonIconClass(size)} strokeWidth={1.75} aria-hidden="true" />
      )}
      {hasLabel ? <span className="truncate">{label}</span> : null}
    </button>
  )
}
