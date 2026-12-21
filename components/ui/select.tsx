'use client'

import * as React from 'react'
import * as SelectPrimitive from '@radix-ui/react-select'
import { IconCheck, IconChevronDown, IconChevronUp } from '@tabler/icons-react'

import { cn } from '@/lib/utils'

function Select({
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Root>) {
  return <SelectPrimitive.Root data-slot="select" {...props} />
}

function SelectGroup({
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Group>) {
  return <SelectPrimitive.Group data-slot="select-group" {...props} />
}

function SelectValue({
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Value>) {
  return <SelectPrimitive.Value data-slot="select-value" {...props} />
}

function SelectTrigger({
  className,
  size = 'default',
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Trigger> & {
  size?: 'sm' | 'default'
}) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      className={cn(
        "border-input data-[-placeholder]:text-muted-foreground [&_svg:not([class*='text-'])]:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:bg-input/30 dark:hover:bg-input/50 flex w-fit items-center justify-between gap-2 rounded-md border bg-transparent px-3 py-2 text-sm whitespace-nowrap shadow-xs transition-[color,box-shadow] outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 data-[size=default]:h-9 data-[size=sm]:h-8 *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-2 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <IconChevronDown className="size-4 opacity-50" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  )
}

function findSelectItemAtPoint(
  content: HTMLElement | null,
  clientX: number,
  clientY: number,
): HTMLElement | null {
  if (!content) return null
  const target = document.elementFromPoint(clientX, clientY)
  const item = target?.closest?.('[data-slot="select-item"]') as HTMLElement | null
  if (!item || !content.contains(item)) return null
  if (item.hasAttribute('data-disabled') || item.getAttribute('aria-disabled') === 'true') {
    return null
  }
  return item
}

function SelectContent({
  className,
  children,
  position = 'popper',
  onPointerDownCapture,
  onPointerMoveCapture,
  onPointerUpCapture,
  onPointerCancelCapture,
  onClickCapture,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Content>) {
  const contentRef = React.useRef<HTMLDivElement>(null)
  const viewportRef = React.useRef<HTMLDivElement>(null)
  const touchPointerIdRef = React.useRef<number | null>(null)
  const internalClickRef = React.useRef(false)
  const suppressTouchClickUntilRef = React.useRef(0)

  // Android/WebView: touch-события приходят на элемент, получивший pointerdown
  // (implicit pointer capture), а Radix подсвечивает и выбирает пункты только
  // для мыши/клавиатуры. Поэтому следим за пальцем по координатам: подсветка —
  // переводом фокуса на пункт под пальцем (Radix выставляет data-highlighted),
  // выбор — синтетическим click по пункту при отпускании, с подавлением
  // последующего нативного touch-click, чтобы выбор не сработал дважды.
  const clearItemFocus = React.useCallback(() => {
    const active = document.activeElement as HTMLElement | null
    const content = contentRef.current
    if (!content || !active || !content.contains(active)) return
    if (active.getAttribute('data-slot') === 'select-item') {
      viewportRef.current?.focus({ preventScroll: true })
    }
  }, [])

  const handlePointerDownCapture: React.PointerEventHandler<HTMLDivElement> = (event) => {
    onPointerDownCapture?.(event)
    if (event.pointerType !== 'touch') return
    suppressTouchClickUntilRef.current = 0
    touchPointerIdRef.current = event.pointerId
    const item = findSelectItemAtPoint(contentRef.current, event.clientX, event.clientY)
    if (item) {
      if (document.activeElement !== item) item.focus({ preventScroll: true })
    } else {
      clearItemFocus()
    }
  }

  const handlePointerMoveCapture: React.PointerEventHandler<HTMLDivElement> = (event) => {
    onPointerMoveCapture?.(event)
    if (touchPointerIdRef.current !== event.pointerId) return
    const item = findSelectItemAtPoint(contentRef.current, event.clientX, event.clientY)
    if (item) {
      if (document.activeElement !== item) item.focus({ preventScroll: true })
    } else {
      clearItemFocus()
    }
  }

  const handlePointerUpCapture: React.PointerEventHandler<HTMLDivElement> = (event) => {
    onPointerUpCapture?.(event)
    if (touchPointerIdRef.current !== event.pointerId) return
    touchPointerIdRef.current = null
    suppressTouchClickUntilRef.current = performance.now() + 600
    const item = findSelectItemAtPoint(contentRef.current, event.clientX, event.clientY)
    if (!item) return
    internalClickRef.current = true
    try {
      item.click()
    } finally {
      internalClickRef.current = false
    }
  }

  const handlePointerCancelCapture: React.PointerEventHandler<HTMLDivElement> = (event) => {
    onPointerCancelCapture?.(event)
    if (touchPointerIdRef.current !== event.pointerId) return
    touchPointerIdRef.current = null
    suppressTouchClickUntilRef.current = performance.now() + 600
    clearItemFocus()
  }

  const handleClickCapture: React.MouseEventHandler<HTMLDivElement> = (event) => {
    onClickCapture?.(event)
    if (internalClickRef.current) return
    if (suppressTouchClickUntilRef.current <= performance.now()) return
    const pointerType = (event.nativeEvent as PointerEvent).pointerType
    if (pointerType === '' || pointerType === 'touch') {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        ref={contentRef}
        data-slot="select-content"
        className={cn(
          'bg-popover text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 relative z-50 max-h-(--radix-select-content-available-height) min-w-[8rem] origin-(--radix-select-content-transform-origin) rounded-md border shadow-md',
          position === 'popper' &&
            'data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1',
          className,
        )}
        position={position}
        onPointerDownCapture={handlePointerDownCapture}
        onPointerMoveCapture={handlePointerMoveCapture}
        onPointerUpCapture={handlePointerUpCapture}
        onPointerCancelCapture={handlePointerCancelCapture}
        onClickCapture={handleClickCapture}
        {...props}
      >
        <SelectPrimitive.Viewport
          ref={viewportRef}
          tabIndex={-1}
          className={cn(
            'p-1 outline-hidden',
            position === 'popper' &&
              'w-full min-w-[var(--radix-select-trigger-width)] scroll-my-1',
          )}
          style={{ 
            maxHeight: '192px', 
            overflowY: 'auto',
            scrollbarWidth: 'thin',
            scrollbarColor: 'var(--border) transparent'
          }}
        >
          {children}
        </SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  )
}

function SelectLabel({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Label>) {
  return (
    <SelectPrimitive.Label
      data-slot="select-label"
      className={cn('text-muted-foreground px-2 py-1.5 text-xs', className)}
      {...props}
    />
  )
}

function SelectItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        "group/item text-popover-foreground focus:bg-muted focus:text-foreground hover:bg-muted hover:text-foreground data-[highlighted]:bg-muted data-[highlighted]:text-foreground data-[state=checked]:bg-primary/10 data-[state=checked]:text-foreground [&_svg:not([class*='text-'])]:text-muted-foreground relative flex w-full cursor-default items-center gap-2 rounded-sm py-1.5 pr-8 pl-2 text-sm outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2",
        className,
      )}
      onPointerUp={(e) => {
        // Выбор только по ЛКМ (button 0); ПКМ не должен выбирать элемент.
        if (e.button !== 0) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}
      {...props}
    >
      <span data-ui="ui-select-span-1" className="absolute right-2 flex size-3.5 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <IconCheck className="size-4" />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  )
}

function SelectSeparator({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Separator>) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn('bg-border pointer-events-none -mx-1 my-1 h-px', className)}
      {...props}
    />
  )
}

function SelectScrollUpButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollUpButton>) {
  return (
    <SelectPrimitive.ScrollUpButton
      data-slot="select-scroll-up-button"
      className={cn(
        'flex cursor-default items-center justify-center py-1',
        className,
      )}
      {...props}
    >
      <IconChevronUp className="size-4" />
    </SelectPrimitive.ScrollUpButton>
  )
}

function SelectScrollDownButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollDownButton>) {
  return (
    <SelectPrimitive.ScrollDownButton
      data-slot="select-scroll-down-button"
      className={cn(
        'flex cursor-default items-center justify-center py-1',
        className,
      )}
      {...props}
    >
      <IconChevronDown className="size-4" />
    </SelectPrimitive.ScrollDownButton>
  )
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
}
