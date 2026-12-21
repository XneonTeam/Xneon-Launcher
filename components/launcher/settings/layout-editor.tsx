import "./layout-editor.css"
import { SettingsSwitch } from "./settings-switch"
import { IconCheck, IconDeviceGamepad2, IconStack, IconTrash, IconX } from "@tabler/icons-react"
import { useEffect, useRef, useState, type CSSProperties } from "react"
import { useTranslation } from "react-i18next"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ModalLayer } from "@/components/ui/modal-layer"
import { templateButtonStyle, type AndroidControlButton, type AndroidControlLayout, type ControlAction } from "@/lib/android-game-settings"
import { previewButtonVisible, previewJoystickVisible, type ControlPreviewScenario } from "@/lib/android-layout-preview"

type ButtonPreset = { action: ControlAction, label: string, key?: number, slot?: number }

const allActions: ControlAction[] = ["ime", "gui", "look", "joystick", "key", "attack", "use", "pick", "jump", "sneak", "sprint", "inventory", "chat", "pause", "drop", "swap", "hotbar"]

function layoutContentKey(layout: AndroidControlLayout) {
  return JSON.stringify([layout.lookSensitivity, layout.buttonScale, layout.controlsOpacity, layout.joystick, layout.buttons])
}

/** Слайдер в оформлении темы лаунчера: `.launcher-range` красит дорожку и бегунок через переменные темы. */
function ThemedRange({ min, max, step, value, onChange, className = "" }: {
  min: number
  max: number
  step?: number
  value: number
  onChange: (value: number) => void
  className?: string
}) {
  return <input
    type="range"
    min={min}
    max={max}
    step={step}
    value={value}
    onChange={event => onChange(event.target.valueAsNumber)}
    className={`launcher-range relative h-1 w-full min-w-0 cursor-pointer appearance-none rounded-sm p-0 align-middle shadow-none outline-none ${className}`}
    style={{ "--current-value": value, "--min-value": min, "--max-value": max } as CSSProperties}
  />
}

/** Пропорции экрана, как у полноэкранного игрового поля. */
function screenAspectRatio() {
  if (typeof window === "undefined") return 16 / 9
  const longSide = Math.max(window.screen.width || 0, window.screen.height || 0)
  const shortSide = Math.min(window.screen.width || 0, window.screen.height || 0)
  return longSide > 0 && shortSide > 0 ? longSide / shortSide : 16 / 9
}

export function LayoutEditor({ initial, layouts, themed, saving, error, closeEditor, onSave }: {
  initial: AndroidControlLayout
  layouts: AndroidControlLayout[]
  themed: boolean
  saving: boolean
  error: string
  closeEditor: () => void
  onSave: (layout: AndroidControlLayout) => void
}) {
  const { t } = useTranslation()
  const [current, replaceLayout] = useState(initial)
  const [baseId, setBaseId] = useState(() =>
    layouts.some(layout => layout.id === initial.id)
      ? initial.id
      : layouts.find(layout => layoutContentKey(layout) === layoutContentKey(initial))?.id ?? layouts[0]?.id ?? ""
  )
  const layoutLabel = (layout: AndroidControlLayout) => layout.builtin && layout.id === "xneon-left-handed" ? t("settings.androidLayouts.leftHanded")
    : layout.builtin && layout.id === "xneon-compact" ? t("settings.androidLayouts.compact") : layout.name
  const [testing,setTesting] = useState(false)
  const [scenario,setScenario] = useState<ControlPreviewScenario>("game")
  const [snap,setSnap] = useState(false)
  const [activeLayer,setActiveLayer] = useState(initial.buttons[0]?.layer || "control")
  const [element, setElement] = useState<{ type: "button", id: string } | { type: "joystick" } | null>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const [canvasAspect, setCanvasAspect] = useState(screenAspectRatio)
  const [preview, setPreview] = useState({ width: 640, height: 360 })
  const dragging = useRef<{ id: string | "joystick", offsetX: number, offsetY: number } | null>(null)
  const [pressedButtons, setPressedButtons] = useState<Set<string>>(() => new Set())
  const [toggledButtons, setToggledButtons] = useState<Set<string>>(() => new Set())
  const [guiHidden, setGuiHidden] = useState(false)
  const [stickOffset, setStickOffset] = useState({ x: 0, y: 0 })
  const [stickActive, setStickActive] = useState(false)
  const [cursor, setCursor] = useState({ x: 50, y: 50 })
  const [cursorDown, setCursorDown] = useState(false)
  const previewPointers = useRef(new Map<number, string>())
  const previewStick = useRef<{ pointerId: number, centerX: number, centerY: number, limit: number } | null>(null)

  useEffect(() => {
    previewPointers.current.clear()
    previewStick.current = null
    dragging.current = null
    setPressedButtons(new Set())
    setToggledButtons(new Set())
    setGuiHidden(false)
    setStickOffset({ x: 0, y: 0 })
    setStickActive(false)
    setCursor({ x: 50, y: 50 })
    setCursorDown(false)
  }, [testing, scenario, current.id])

  useEffect(() => {
    const updateAspect = () => setCanvasAspect(screenAspectRatio())
    window.addEventListener("resize", updateAspect)
    window.addEventListener("orientationchange", updateAspect)
    return () => {
      window.removeEventListener("resize", updateAspect)
      window.removeEventListener("orientationchange", updateAspect)
    }
  }, [])

  useEffect(() => {
    const node = stageRef.current
    if (!node) return
    const measure = () => {
      const availableWidth = node.clientWidth - 16
      const availableHeight = node.clientHeight - 16
      if (availableWidth <= 0 || availableHeight <= 0) return
      let width = availableWidth
      let height = width / canvasAspect
      if (height > availableHeight) {
        height = availableHeight
        width = height * canvasAspect
      }
      setPreview(current => current.width === width && current.height === height ? current : { width, height })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [canvasAspect])

  const editable = !current.builtin && !testing && !saving
  const layers = [...new Set(current.buttons.map(b=>b.layer || "control"))]
  function updateCurrent(patch: Partial<AndroidControlLayout>) {
    if (!editable) return
    replaceLayout({ ...current, ...patch })
  }

  function applyBase(id: string) {
    if (!editable) return
    const source = layouts.find(layout => layout.id === id)
    if (!source) return
    replaceLayout(current => ({
      ...current,
      template: source.template,
      lookSensitivity: source.lookSensitivity,
      buttonScale: source.buttonScale,
      controlsOpacity: source.controlsOpacity,
      joystick: { ...source.joystick },
      buttons: source.buttons.map(button => ({ ...button })),
    }))
    setBaseId(id)
    setActiveLayer(source.buttons[0]?.layer || "control")
    setElement(null)
  }

  function updateButton(id: string, patch: Partial<AndroidControlButton>) {
    if (!editable) return
    replaceLayout({ ...current, buttons: current.buttons.map(button => button.id === id ? { ...button, ...patch } : button) })
  }

  function addButton(preset: ButtonPreset, layer = activeLayer) {
    if (!editable || current.buttons.length >= 64) return
    const button: AndroidControlButton = {
      id: `button-${Date.now().toString(36)}`,
      layer,
      label: preset.label,
      action: preset.action,
      key: preset.key,
      slot: preset.slot,
      x: 50,
      y: 50,
      size: 9,
      opacity: 100,
      visible: true,
      toggle: false,
    }
    replaceLayout({ ...current, buttons: [...current.buttons, button] })
    setElement({ type: "button", id: button.id })
  }

  function removeButton(id: string) {
    if (!editable) return
    replaceLayout({ ...current, buttons: current.buttons.filter(button => button.id !== id) })
    setElement(null)
  }

  function pointPercent(event: React.PointerEvent) {
    const rect = previewRef.current!.getBoundingClientRect()
    return {
      x: ((event.clientX - rect.left) / rect.width) * 100,
      y: ((event.clientY - rect.top) / rect.height) * 100,
    }
  }

  function updateCursor(event: React.PointerEvent) {
    const point = pointPercent(event)
    setCursor({ x: Math.max(0, Math.min(100, point.x)), y: Math.max(0, Math.min(100, point.y)) })
  }

  function startDrag(event: React.PointerEvent, id: string | "joystick") {
    if (!editable) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    const point = pointPercent(event)
    const target = id === "joystick" ? current.joystick : current.buttons.find(button => button.id === id)
    if (!target) return
    dragging.current = { id, offsetX: target.x - point.x, offsetY: target.y - point.y }
    if (id !== "joystick") setActiveLayer(current.buttons.find(b=>b.id===id)?.layer || "control")
    setElement(id === "joystick" ? { type: "joystick" } : { type: "button", id })
  }

  function moveDrag(event: React.PointerEvent) {
    if (!dragging.current || !editable) return
    const point = pointPercent(event)
    let x = Math.round(Math.min(120, Math.max(-20, point.x + dragging.current.offsetX)) * 10) / 10
    let y = Math.round(Math.min(120, Math.max(-20, point.y + dragging.current.offsetY)) * 10) / 10
    if (snap) { x = Math.round(x / 5) * 5; y = Math.round(y / 5) * 5 }
    if (dragging.current.id === "joystick") updateCurrent({ joystick: { ...current.joystick, x, y } })
    else updateButton(dragging.current.id, { x, y })
  }

  function endDrag() { dragging.current = null }

  function startButtonPress(event: React.PointerEvent, button: AndroidControlButton) {
    if (!testing) return startDrag(event, button.id)
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    previewPointers.current.set(event.pointerId, button.id)
    setPressedButtons(previous => {
      const next = new Set(previous)
      next.add(button.id)
      return next
    })
    if (button.toggle) {
      setToggledButtons(previous => {
        const next = new Set(previous)
        if (next.has(button.id)) next.delete(button.id)
        else next.add(button.id)
        return next
      })
    }
    if (scenario === "menu") updateCursor(event)
  }

  function endButtonPress(event: React.PointerEvent, button: AndroidControlButton, cancelled: boolean) {
    if (!testing) return
    if (previewPointers.current.get(event.pointerId) !== button.id) return
    previewPointers.current.delete(event.pointerId)
    const stillHeld = Array.from(previewPointers.current.values()).includes(button.id)
    if (!stillHeld) {
      setPressedButtons(previous => {
        const next = new Set(previous)
        next.delete(button.id)
        return next
      })
    }
    if (!cancelled && button.action === "gui") setGuiHidden(hidden => !hidden)
  }

  function startJoystick(event: React.PointerEvent) {
    if (!testing) return startDrag(event, "joystick")
    if (scenario !== "game") return
    event.stopPropagation()
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const rect = event.currentTarget.getBoundingClientRect()
    previewStick.current = {
      pointerId: event.pointerId,
      centerX: rect.left + rect.width / 2,
      centerY: rect.top + rect.height / 2,
      limit: rect.width * 0.31,
    }
    setStickActive(true)
    moveJoystick(event)
  }

  function moveJoystick(event: React.PointerEvent) {
    const stick = previewStick.current
    if (!stick || stick.pointerId !== event.pointerId) return
    event.stopPropagation()
    const dx = event.clientX - stick.centerX
    const dy = event.clientY - stick.centerY
    const distance = Math.hypot(dx, dy)
    const scale = distance > stick.limit ? stick.limit / distance : 1
    setStickOffset({ x: dx * scale, y: dy * scale })
  }

  function endJoystick(event: React.PointerEvent) {
    const stick = previewStick.current
    if (!stick || stick.pointerId !== event.pointerId) return
    previewStick.current = null
    setStickActive(false)
    setStickOffset({ x: 0, y: 0 })
  }

  function moveWithKeyboard(event: React.KeyboardEvent, id: string | "joystick") {
    if (!editable) return
    const directions: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
    const direction = directions[event.key]
    if (!direction) return
    const target = id === "joystick" ? current.joystick : current.buttons.find(button => button.id === id)
    if (!target) return
    event.preventDefault()
    const step = snap || event.shiftKey ? 5 : 1
    const x = Math.min(120, Math.max(-20, target.x + direction[0] * step))
    const y = Math.min(120, Math.max(-20, target.y + direction[1] * step))
    if (id === "joystick") { setElement({ type: "joystick" }); updateCurrent({ joystick: { ...current.joystick, x, y } }) }
    else { setElement({ type: "button", id }); updateButton(id, { x, y }) }
  }

  const selectedButton = element?.type === "button" ? current.buttons.find(button => button.id === element.id) : undefined
  const minSide = Math.min(preview.width, preview.height)
  const controlsOpacity = current.controlsOpacity / 100
  const buttonScale = current.buttonScale / 100
  const previewState = { testing, scenario, guiHidden }
  const joystickShown = previewJoystickVisible(current, previewState)
  const joystickSize = minSide * current.joystick.size / 100 * buttonScale

  return <ModalLayer windowId="settings-layout-editor-window-1" onClose={closeEditor} className="animate-in fade-in-0 px-3 pb-3 pt-10">
    <section aria-label={t("settings.androidLayouts.editor")} data-layout-editor="" data-editor-theme={themed ? "launcher" : "template"}
      className="flex h-[min(760px,calc(100dvh-3.25rem))] max-h-full w-full max-w-7xl flex-col overflow-hidden rounded-2xl border border-border bg-card text-sm text-foreground shadow-2xl animate-in zoom-in-95 slide-in-from-bottom-4">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <IconDeviceGamepad2 className="h-5 w-5" strokeWidth={1.75}/>
          </span>
          <div className="min-w-0">
            <h3 className="truncate text-base font-semibold text-foreground">{t("settings.androidLayouts.editor")}</h3>
            <p className="truncate text-xs text-muted-foreground">{current.name}</p>
          </div>
        </div>
        <button data-modal-close type="button" disabled={saving} onClick={closeEditor} aria-label={t("themeEditor.cancel")}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted/50 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:opacity-50">
          <IconX className="h-4 w-4" strokeWidth={1.75}/>
        </button>
      </div>
      {error && <p role="alert" className="mx-4 mt-3 rounded-xl border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">{error}</p>}
      <div className="layout-editor-workspace">
        <aside className="flex min-w-0 flex-col gap-2.5 overflow-y-auto bg-card/60 p-3 text-xs">
          <h3 className="text-sm font-semibold">{t("settings.androidControls.menu_title")}</h3>
          <input aria-label={t("settings.androidLayouts.name")} className="min-w-0 rounded-lg bg-input px-2.5 py-2 text-xs" value={current.name}
            onChange={event => updateCurrent({name:event.target.value.slice(0,48)})}/>
          <label className="grid gap-1">
            <span className="font-medium text-muted-foreground">{t("themeEditor.base")}</span>
            <Select value={baseId} onValueChange={applyBase} disabled={!editable}>
              <SelectTrigger aria-label={t("themeEditor.base")} className="h-9 w-full rounded-lg border-border bg-input text-xs text-foreground"><SelectValue/></SelectTrigger>
              <SelectContent>{layouts.map(layout => <SelectItem key={layout.id} value={layout.id}>{layoutLabel(layout)}</SelectItem>)}</SelectContent>
            </Select>
          </label>
          <button type="button" className="rounded-xl bg-secondary px-3 py-2.5 text-left" disabled={!editable || current.buttons.length >= 64} onClick={() => addButton({action:"key",key:32,label:"Space"})}>＋ {t("settings.androidControls.menu_new_widget_button")}</button>
          <button type="button" disabled={!editable} className="rounded-xl bg-secondary px-3 py-2.5 text-left" onClick={() => {
            updateCurrent({joystick:{...current.joystick,visible:true}})
            setElement({type:"joystick"})
          }}>{t("settings.androidControls.menu_new_widget_joystick")}</button>
          <div className="grid gap-2 rounded-xl border border-border bg-muted/20 p-2.5">
            <label className="flex items-center justify-between gap-2"><span className="min-w-0">{t("settings.androidControls.menu_preview_mode")}</span><SettingsSwitch label={t("settings.androidControls.menu_preview_mode")} checked={testing} onCheckedChange={value=>{setTesting(value);setElement(null)}}/></label>
            {testing && <>
              <label className="grid gap-1">
                <span className="text-[11px] font-medium text-muted-foreground">{t("settings.androidControls.menu_preview_scenario")}</span>
                <Select value={scenario} onValueChange={value => setScenario(value as ControlPreviewScenario)}>
                  <SelectTrigger aria-label={t("settings.androidControls.menu_preview_scenario")} className="h-9 w-full rounded-lg border-border bg-input text-xs text-foreground"><SelectValue/></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="game">{t("settings.androidControls.inGame")}</SelectItem>
                    <SelectItem value="menu">{t("settings.androidControls.inMenu")}</SelectItem>
                  </SelectContent>
                </Select>
              </label>
              <p className="text-[11px] leading-relaxed text-muted-foreground">{t("settings.androidControls.menu_preview_hint")}</p>
            </>}
          </div>
          <label className="flex items-center justify-between gap-2"><span>{t("settings.androidControls.menu_widget_snap")}</span><SettingsSwitch label={t("settings.androidControls.menu_widget_snap")} checked={snap} onCheckedChange={setSnap}/></label>
                {editable && <div className="grid gap-2">
        <label className="grid gap-1"><span>{t("settings.androidControls.sensitivity")} <strong className="float-right">{current.lookSensitivity}%</strong></span>
          <ThemedRange min={25} max={300} step={5} value={current.lookSensitivity} onChange={value => updateCurrent({ lookSensitivity: value })} /></label>
        <label className="grid gap-1"><span>{t("settings.androidControls.buttonScale")} <strong className="float-right">{current.buttonScale}%</strong></span>
          <ThemedRange min={50} max={200} step={5} value={current.buttonScale} onChange={value => updateCurrent({ buttonScale: value })} /></label>
        <label className="grid gap-1"><span>{t("settings.androidControls.opacity")} <strong className="float-right">{current.controlsOpacity}%</strong></span>
          <ThemedRange min={20} max={100} step={5} value={current.controlsOpacity} onChange={value => updateCurrent({ controlsOpacity: value })} /></label>
      </div>}

        </aside>
        <div ref={stageRef} data-layout-canvas="" className="flex min-w-0 flex-1 items-center justify-center overflow-hidden bg-background p-2">
      <div ref={previewRef}
        data-layout-preview={testing ? scenario : "edit"}
        className={`relative shrink-0 touch-none overflow-hidden rounded-xl border bg-muted ${testing ? "border-primary/60 ring-2 ring-primary/25" : "border-border"}`}
        style={{
          width: preview.width,
          height: preview.height,
          ...(snap && !testing ? {backgroundSize: "5% 5%", backgroundImage: "linear-gradient(to right, var(--border) 1px, transparent 1px),linear-gradient(var(--border) 1px, transparent 1px)"} : {}),
        }}
        onPointerMove={event => {
          moveDrag(event)
          if (testing && scenario === "menu") updateCursor(event)
        }}
        onPointerUp={() => { endDrag(); if (testing) setCursorDown(false) }}
        onPointerCancel={() => { endDrag(); if (testing) setCursorDown(false) }}
        onLostPointerCapture={() => { endDrag(); if (testing) setCursorDown(false) }}
        onPointerDown={event => {
          setElement(null)
          if (testing && scenario === "menu") {
            event.currentTarget.setPointerCapture(event.pointerId)
            updateCursor(event)
            setCursorDown(true)
          }
        }}>
        {joystickShown && <div
          role="button" tabIndex={editable ? 0 : -1} aria-label={t("settings.androidLayouts.joystick")} data-control="joystick" data-active={testing ? stickActive : undefined}
          className={`absolute flex select-none items-center justify-center rounded-full border-2 focus-visible:ring-2 focus-visible:ring-primary ${stickActive && testing ? "border-primary bg-primary/15" : "border-foreground/70 bg-card"}`}
          style={{
            left: `${current.joystick.x}%`, top: `${current.joystick.y}%`,
            width: joystickSize,
            height: joystickSize,
            opacity: current.joystick.opacity / 100 * controlsOpacity,
            transform: (current.template ? "translate(-" + current.joystick.x + "%, -" + current.joystick.y + "%)" : "translate(-50%, -50%)") + (stickActive && testing ? " scale(1.03)" : ""),
            transition: "border-color 120ms, background-color 120ms, transform 120ms",
            touchAction: "none",
          }}
          onPointerDown={startJoystick}
          onPointerMove={moveJoystick}
          onPointerUp={endJoystick}
          onPointerCancel={endJoystick}
          onLostPointerCapture={endJoystick}
          onFocus={() => { if (editable) setElement({ type: "joystick" }) }}
          onKeyDown={event => moveWithKeyboard(event, "joystick")}
        >
          <span aria-hidden="true" className="pointer-events-none absolute rounded-full border border-foreground/25" style={{ width: "62%", height: "62%" }}/>
          <span aria-hidden="true" className="pointer-events-none absolute rounded-full bg-foreground/80 shadow-sm" style={{
            left: "29%", top: "29%", width: "42%", height: "42%",
            transform: `translate(${stickOffset.x}px, ${stickOffset.y}px)`,
            transition: stickActive && testing ? "none" : "transform 160ms ease-out",
            backgroundColor: stickActive && testing ? "var(--primary)" : undefined,
          }}/>
          {element?.type === "joystick" && editable && <span className="relative rounded bg-primary/80 px-1 text-primary-foreground">JS</span>}
        </div>}
        {current.buttons.map(button => {
          if (!previewButtonVisible(button, previewState)) return null
          const template = button.template ? templateButtonStyle(button.id) : undefined
          const pressed = testing && (pressedButtons.has(button.id) || toggledButtons.has(button.id))
          const selected = !testing && element?.type === "button" && element.id === button.id
          const height = template ? minSide * button.size / 100 * buttonScale : Math.max(16, minSide * button.size / 100 * buttonScale)
          const width = template ? height * template.ratio : height
          const transform = (template ? `translate(-${button.x}%, -${button.y}%)` : "translate(-50%, -50%)") + (pressed ? " scale(0.93)" : "")
          const borderRadius = template ? template.corners.map(radius => radius * Math.min(height, width) / 100 + "px").join(" ") : undefined
          const backgroundColor = pressed
            ? "color-mix(in srgb, var(--primary) 82%, var(--card))"
            : template ? (themed ? "var(--card)" : "rgba(0,0,0,0.5)") : undefined
          const color = pressed
            ? "var(--primary-foreground)"
            : template ? (themed ? "var(--foreground)" : "#fff") : undefined
          return <div
            key={button.id}
            role="button" tabIndex={editable ? 0 : -1} aria-label={button.label || button.action}
            aria-pressed={button.toggle ? (testing ? toggledButtons.has(button.id) : false) : undefined}
            data-control="button" data-action={button.action} data-layer={button.layer || ""} data-pressed={testing ? pressed : undefined}
            className={`absolute flex select-none touch-none items-center justify-center overflow-hidden rounded-full border-2 p-0.5 text-center text-[10px] leading-none focus-visible:ring-2 focus-visible:ring-primary ${selected ? "ring-2 ring-primary" : ""} ${template ? "" : pressed ? "border-primary" : "border-foreground/80 bg-card text-foreground"}`}
            style={{
              left: `${button.x}%`, top: `${button.y}%`,
              width, height,
              opacity: button.opacity / 100 * controlsOpacity,
              transform,
              ...(template ? { border: 0, backgroundColor, color, borderRadius, fontSize: height * 0.42 } : backgroundColor ? { backgroundColor, color, borderColor: "var(--primary)" } : {}),
              boxShadow: pressed ? "0 0 0 2px color-mix(in srgb, var(--primary) 55%, transparent), 0 0 16px color-mix(in srgb, var(--primary) 45%, transparent)" : undefined,
              transition: testing ? "transform 80ms ease-out, background-color 80ms, color 80ms, box-shadow 80ms" : undefined,
              touchAction: "none",
            }}
            onPointerDown={event => startButtonPress(event, button)}
            onPointerUp={event => endButtonPress(event, button, false)}
            onPointerCancel={event => endButtonPress(event, button, true)}
            onLostPointerCapture={event => endButtonPress(event, button, true)}
            onFocus={() => { if (editable) { setElement({ type: "button", id: button.id }); setActiveLayer(button.layer || "control") } }}
            onKeyDown={event => moveWithKeyboard(event, button.id)}
          ><span className="pointer-events-none min-w-0 max-w-full truncate">{button.label}</span></div>
        })}
        {testing && scenario === "menu" && <div aria-hidden="true" data-preview-cursor=""
          className="pointer-events-none absolute z-30"
          style={{
            left: `${cursor.x}%`, top: `${cursor.y}%`,
            transform: `translate(-2px, -2px) scale(${cursorDown ? 0.86 : 1})`,
            transformOrigin: "2px 2px",
            transition: cursorDown ? "none" : "transform 120ms ease-out",
          }}>
          <svg width="20" height="26" viewBox="0 0 20 26" className="drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]">
            <path d="M2 1.5 L2 20.5 L7.2 15.8 L10.4 23 L13.3 21.6 L10.1 14.6 L17 14.6 Z" fill="var(--foreground)" stroke="var(--background)" strokeWidth="1.4" strokeLinejoin="round"/>
          </svg>
        </div>}
      </div>

        </div>
        <aside className="flex min-w-0 flex-col gap-2 overflow-y-auto bg-card/60 p-3 text-xs">
          <h3 className="text-sm font-semibold">{t("settings.androidControls.layers_title")}</h3>
          <button type="button" className="rounded-xl bg-primary/10 p-2 text-primary" disabled={!editable || current.buttons.length >= 64} onClick={()=>{
            let index = layers.length + 1
            while (layers.includes("Layer " + index)) index++
            const layer = "Layer " + index
            setActiveLayer(layer)
            addButton({action:"key",label:"Space",key:32},layer)
          }}>＋ {t("settings.androidControls.layers_title")}</button>
          {layers.map(layer => <div key={layer} className="rounded-xl bg-secondary p-1">
            <div className="flex items-center"><button type="button" className="flex min-w-0 flex-1 items-center gap-2 rounded-lg p-2 text-left aria-pressed:text-primary" aria-pressed={activeLayer === layer} onClick={()=>setActiveLayer(layer)}>
              <IconStack className="size-4"/>{layer}
            </button>
            <SettingsSwitch label={layer} checked={current.buttons.some(b=>(b.layer || "control") === layer && b.visible)} disabled={!editable}
              onCheckedChange={visible=>updateCurrent({buttons:current.buttons.map(b=>(b.layer || "control") === layer ? {...b,visible} : b)})}/>
            </div>
            {activeLayer === layer && current.buttons.filter(b=>(b.layer || "control") === layer).map(b=>
              <button type="button" key={b.id} className="rounded-lg px-2 py-1 aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                aria-pressed={selectedButton?.id === b.id} onClick={()=>setElement({type:"button",id:b.id})}>{b.label || b.action}</button>)}
          </div>)}
          <button type="button" className="rounded-xl bg-secondary p-2 text-left" onClick={()=>setElement({type:"joystick"})}>◉ {t("settings.androidLayouts.joystick")}</button>
                {element && editable && <div className="order-first grid min-w-0 gap-3 rounded-xl border border-border bg-muted/20 p-2 [&_input]:min-w-0 [&_input]:max-w-full">
        {element.type === "joystick" ? <>
          <div className="font-medium">{t("settings.androidLayouts.joystick")}</div>
          <label className="grid gap-1"><span>X / Y <strong className="float-right">{Math.round(current.joystick.x)}, {Math.round(current.joystick.y)}%</strong></span>
            <div className="grid grid-cols-2 gap-3">
              <ThemedRange min={-20} max={120} value={current.joystick.x} onChange={value => updateCurrent({ joystick: { ...current.joystick, x: value } })} />
              <ThemedRange min={-20} max={120} value={current.joystick.y} onChange={value => updateCurrent({ joystick: { ...current.joystick, y: value } })} />
            </div></label>
          <label className="grid gap-1"><span>{t("settings.androidLayouts.size")} <strong className="float-right">{current.joystick.size}%</strong></span>
            <ThemedRange min={8} max={50} value={current.joystick.size} onChange={value => updateCurrent({ joystick: { ...current.joystick, size: value } })} /></label>
          <label className="grid gap-1"><span>{t("settings.androidLayouts.opacity")} <strong className="float-right">{current.joystick.opacity}%</strong></span>
            <ThemedRange min={0} max={100} value={current.joystick.opacity} onChange={value => updateCurrent({ joystick: { ...current.joystick, opacity: value } })} /></label>
          <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-primary" checked={current.joystick.visible} onChange={event => updateCurrent({ joystick: { ...current.joystick, visible: event.target.checked } })} />{t("settings.androidLayouts.visible")}</label>
        </> : selectedButton && <>
          <div className="truncate font-medium">{t("settings.androidLayouts.button")}: {selectedButton.label || selectedButton.action}</div>
          <div className="grid gap-3">
            <label className="grid gap-1"><span>{t("settings.androidLayouts.label")}</span>
              <input value={selectedButton.label} className="rounded-lg border border-border bg-input px-3 py-2 text-foreground" onChange={event => updateButton(selectedButton.id, { label: event.target.value.slice(0, 24) })} /></label>
            <label className="grid gap-1"><span>{t("settings.androidLayouts.action")}</span>
              <Select value={selectedButton.action} onValueChange={value => updateButton(selectedButton.id, { action: value as ControlAction, key: value === "key" ? 32 : undefined, slot: value === "hotbar" ? 1 : undefined })}>
                <SelectTrigger className="w-full rounded-lg border-border bg-input text-foreground"><SelectValue /></SelectTrigger>
                <SelectContent>{allActions.map(action => <SelectItem key={action} value={action}>{action === "ime" || action === "gui" ? action.toUpperCase() : t(`settings.androidLayouts.actions.${action}`)}</SelectItem>)}</SelectContent>
              </Select></label>
          </div>
          {layers.length > 1 && <label className="grid gap-1">
            {t("settings.androidControls.layers_title")}
            <Select value={selectedButton.layer || "control"} onValueChange={layer => {
              updateButton(selectedButton.id, { layer })
              setActiveLayer(layer)
            }}>
              <SelectTrigger className="w-full bg-input"><SelectValue /></SelectTrigger>
              <SelectContent>{layers.map(layer => <SelectItem key={layer} value={layer}>{layer}</SelectItem>)}</SelectContent>
            </Select>
          </label>}
          {selectedButton.action === "key" && <label className="grid gap-1"><span>GLFW key</span>
            <input type="number" min={0} max={512} value={selectedButton.key ?? 32} className="rounded-lg border border-border bg-input px-3 py-2 text-foreground"
              onChange={event => updateButton(selectedButton.id, { key: Math.max(0, Math.min(512, Number.parseInt(event.target.value, 10) || 0)) })} /></label>}
          {selectedButton.action === "hotbar" && <label className="grid gap-1"><span>{t("settings.androidLayouts.hotbarSlot")}</span>
            <input type="number" min={1} max={9} value={selectedButton.slot ?? 1} className="rounded-lg border border-border bg-input px-3 py-2 text-foreground"
              onChange={event => updateButton(selectedButton.id, { slot: Math.max(1, Math.min(9, Number.parseInt(event.target.value, 10) || 1)) })} /></label>}
          <label className="grid gap-1"><span>X / Y <strong className="float-right">{Math.round(selectedButton.x)}, {Math.round(selectedButton.y)}%</strong></span>
            <div className="grid grid-cols-2 gap-3">
              <ThemedRange min={-20} max={120} value={selectedButton.x} onChange={value => updateButton(selectedButton.id, { x: value })} />
              <ThemedRange min={-20} max={120} value={selectedButton.y} onChange={value => updateButton(selectedButton.id, { y: value })} />
            </div></label>
          <label className="grid gap-1"><span>{t("settings.androidLayouts.size")} <strong className="float-right">{selectedButton.size}%</strong></span>
            <ThemedRange min={3} max={40} value={selectedButton.size} onChange={value => updateButton(selectedButton.id, { size: value })} /></label>
          <label className="grid gap-1"><span>{t("settings.androidLayouts.opacity")} <strong className="float-right">{selectedButton.opacity}%</strong></span>
            <ThemedRange min={0} max={100} value={selectedButton.opacity} onChange={value => updateButton(selectedButton.id, { opacity: value })} /></label>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-primary" checked={selectedButton.visible} onChange={event => updateButton(selectedButton.id, { visible: event.target.checked })} />{t("settings.androidLayouts.visible")}</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-primary" checked={selectedButton.toggle} onChange={event => updateButton(selectedButton.id, { toggle: event.target.checked })} />{t("settings.androidLayouts.toggle")}</label>
          </div>
          <button type="button" className="inline-flex w-fit items-center gap-1 rounded-lg border border-destructive/50 px-3 py-2 text-xs text-destructive" onClick={() => removeButton(selectedButton.id)}>
            <IconTrash className="size-3.5" />{t("settings.androidLayouts.removeButton")}
          </button>
        </>}
      </div>}

        </aside>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-3">
        <button type="button" disabled={saving} onClick={closeEditor}
          className="flex items-center justify-center gap-1.5 rounded-xl border border-border px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:opacity-50">
          <IconX className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true"/>
          {t("themeEditor.cancel")}
        </button>
        <button type="button" disabled={saving || !current.name.trim()} onClick={() => onSave({...current, name: current.name.trim()})}
          className="flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-primary">
          <IconCheck className="h-4 w-4" strokeWidth={2.25} aria-hidden="true"/>
          {t("themeEditor.save")}
        </button>
      </div>
    </section>
  </ModalLayer>
}
