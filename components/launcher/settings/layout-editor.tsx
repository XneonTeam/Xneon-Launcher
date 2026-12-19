import "./layout-editor.css"
import { ModalLayer } from "@/components/ui/modal-layer"
import { SettingsSwitch } from "./settings-switch"
import { IconStack, IconTrash } from "@tabler/icons-react"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { templateButtonStyle, type AndroidControlButton, type AndroidControlLayout, type ControlAction } from "@/lib/android-game-settings"

type ButtonPreset = { action: ControlAction, label: string, key?: number, slot?: number }

const allActions: ControlAction[] = ["ime", "gui", "look", "joystick", "key", "attack", "use", "pick", "jump", "sneak", "sprint", "inventory", "chat", "pause", "drop", "swap", "hotbar"]

export function LayoutEditor({ initial, themed, saving, error, closeEditor, onSave }: {
  initial: AndroidControlLayout
  themed: boolean
  saving: boolean
  error: string
  closeEditor: () => void
  onSave: (layout: AndroidControlLayout) => void
}) {
  const { t } = useTranslation()
  const [current, replaceLayout] = useState(initial)
  const [menus,setMenus] = useState(true)
  const [testing,setTesting] = useState(false)
  const [scenario,setScenario] = useState("game")
  const [snap,setSnap] = useState(false)
  const [activeLayer,setActiveLayer] = useState(initial.buttons[0]?.layer || "control")
  const [element, setElement] = useState<{ type: "button", id: string } | { type: "joystick" } | null>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const [preview, setPreview] = useState({ width: 640, height: 360 })
  const dragging = useRef<{ id: string | "joystick", offsetX: number, offsetY: number } | null>(null)

  useEffect(() => {
    const node = previewRef.current
    if (!node) return
    const measure = () => setPreview({ width: node.clientWidth || 640, height: node.clientHeight || 360 })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const editable = !current.builtin && !testing && !saving
  const layers = [...new Set(current.buttons.map(b=>b.layer || "control"))]
  function updateCurrent(patch: Partial<AndroidControlLayout>) {
    if (!editable) return
    replaceLayout({ ...current, ...patch })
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

  function previewStyle(button: AndroidControlLayout["buttons"][number]) {
    const style = button.template && templateButtonStyle(button.id)
    if (!style) return {}
    const height = minSide * button.size / 100 * buttonScale
    const width = height * style.ratio
    return {
      width, height, border: 0, backgroundColor: themed ? "var(--card)" : "rgba(0,0,0,0.5)",
      transform: "translate(-" + button.x + "%, -" + button.y + "%)",
      borderRadius: style.corners.map(radius => radius * Math.min(height,width) / 100 + "px").join(" "),
      fontSize: height * 0.42,
    }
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

  const selectedButton = element?.type === "button" ? current.buttons.find(button => button.id === element.id) : undefined
  const minSide = Math.min(preview.width, preview.height)
  const controlsOpacity = current.controlsOpacity / 100
  const buttonScale = current.buttonScale / 100

  return <ModalLayer windowId="android-layout-editor" onClose={closeEditor} className="p-2">
      <div role="dialog" aria-modal="true" aria-label={t("settings.androidLayouts.editor")}
        data-layout-editor="" data-editor-theme={themed ? "launcher" : "template"} className="relative flex h-full w-full overflow-hidden rounded-2xl border border-border bg-background text-sm text-foreground">
        <button type="button" className="absolute left-1/2 top-2 z-20 -translate-x-1/2 rounded-full border border-border bg-card px-4 py-2 shadow-lg"
          aria-label={t("settings.androidControls.menu_title")} aria-expanded={menus} onClick={() => setMenus(!menus)}>{menus ? "⤢" : t("settings.androidControls.menu_title")}</button>
        {menus && <aside className="flex w-[23%] min-w-[145px] shrink-0 flex-col gap-3 overflow-y-auto bg-card p-3">
          <h3 className="font-semibold">{t("settings.androidControls.menu_title")}</h3>
          <input aria-label={t("settings.androidLayouts.name")} className="min-w-0 rounded-lg bg-input p-2" value={current.name}
            onChange={event => updateCurrent({name:event.target.value.slice(0,48)})}/>
          <button type="button" className="rounded-xl bg-secondary p-3 text-left" disabled={!editable || current.buttons.length >= 64} onClick={() => addButton({action:"key",key:32,label:"Space"})}>＋ {t("settings.androidControls.menu_new_widget_button")}</button>
          <button type="button" disabled={!editable} className="rounded-xl bg-secondary p-3 text-left" onClick={() => {
            updateCurrent({joystick:{...current.joystick,visible:true}})
            setElement({type:"joystick"})
          }}>{t("settings.androidControls.menu_new_widget_joystick")}</button>
          <label className="flex items-center justify-between gap-2">{t("settings.androidControls.menu_preview_mode")}<SettingsSwitch label={t("settings.androidControls.menu_preview_mode")} checked={testing} onCheckedChange={value=>{setTesting(value);setElement(null)}}/></label>
          {testing && <Select value={scenario} onValueChange={setScenario}>
            <SelectTrigger className="w-full bg-input"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="game">{t("settings.androidControls.inGame")}</SelectItem>
              <SelectItem value="menu">{t("settings.androidControls.inMenu")}</SelectItem>
            </SelectContent>
          </Select>}
          <label className="flex items-center justify-between gap-2">{t("settings.androidControls.menu_widget_snap")}<SettingsSwitch label={t("settings.androidControls.menu_widget_snap")} checked={snap} onCheckedChange={setSnap}/></label>
                {editable && <div className="grid gap-2">
        <label className="grid gap-1"><span>{t("settings.androidControls.sensitivity")} <strong className="float-right">{current.lookSensitivity}%</strong></span>
          <input type="range" min={25} max={300} step={5} value={current.lookSensitivity} className="min-w-0 w-full accent-primary" onChange={event => updateCurrent({ lookSensitivity: event.target.valueAsNumber })} /></label>
        <label className="grid gap-1"><span>{t("settings.androidControls.buttonScale")} <strong className="float-right">{current.buttonScale}%</strong></span>
          <input type="range" min={50} max={200} step={5} value={current.buttonScale} className="min-w-0 w-full accent-primary" onChange={event => updateCurrent({ buttonScale: event.target.valueAsNumber })} /></label>
        <label className="grid gap-1"><span>{t("settings.androidControls.opacity")} <strong className="float-right">{current.controlsOpacity}%</strong></span>
          <input type="range" min={20} max={100} step={5} value={current.controlsOpacity} className="min-w-0 w-full accent-primary" onChange={event => updateCurrent({ controlsOpacity: event.target.valueAsNumber })} /></label>
      </div>}

          <div className="sticky bottom-0 mt-auto grid gap-1 bg-card py-1">
            {error && <p role="alert" className="text-destructive">{error}</p>}
            <button type="button" disabled={saving || !current.name.trim()} className="rounded-full bg-primary p-2 text-primary-foreground" onClick={() => onSave({...current, name: current.name.trim()})}>{t("settings.androidControls.menu_save_and_exit")}</button>
            <button type="button" className="p-2" onClick={closeEditor}>{t("common.cancel")}</button>
          </div>
        </aside>}
        <div data-layout-canvas="" className="flex min-w-0 flex-1 items-center justify-center bg-background">
      <div ref={previewRef}
        className="relative h-full w-full touch-none overflow-hidden rounded-xl border border-border bg-muted"
        style={snap && !testing ? {backgroundSize: "5% 5%", backgroundImage: "linear-gradient(to right, var(--border) 1px, transparent 1px),linear-gradient(var(--border) 1px, transparent 1px)"} : undefined}
        onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}
        onPointerDown={() => setElement(null)}>
        {current.joystick.visible && !(testing && scenario === "menu") && <div
          className="absolute flex items-center justify-center rounded-full border-2 border-foreground/80 bg-card text-[10px] text-foreground"
          style={{
            left: `${current.joystick.x}%`, top: `${current.joystick.y}%`,
            width: minSide * current.joystick.size / 100 * buttonScale,
            height: minSide * current.joystick.size / 100 * buttonScale,
            opacity: current.joystick.opacity / 100 * controlsOpacity,
            transform: current.template ? "translate(-" + current.joystick.x + "%, -" + current.joystick.y + "%)" : "translate(-50%, -50%)",
            touchAction: "none",
          }}
          onPointerDown={event => startDrag(event, "joystick")}
        >{element?.type === "joystick" && <span className="rounded bg-primary/80 px-1 text-primary-foreground">JS</span>}</div>}
        {current.buttons.map(button => button.visible && !(testing && scenario === "menu" && templateButtonStyle(button.id)?.inGame) && <div
          key={button.id}
          className={`absolute flex select-none items-center justify-center rounded-full border-2 border-foreground/80 bg-card p-1 text-center text-[10px] leading-none text-foreground ${element?.type === "button" && element.id === button.id ? "ring-2 ring-primary" : ""}`}
          style={{
            left: `${button.x}%`, top: `${button.y}%`,
            width: Math.max(16, minSide * button.size / 100 * buttonScale),
            height: Math.max(16, minSide * button.size / 100 * buttonScale),
            opacity: button.opacity / 100 * controlsOpacity,
            transform: "translate(-50%, -50%)",
            ...previewStyle(button),
            touchAction: "none",
          }}
          onPointerDown={event => startDrag(event, button.id)}
        >{button.label}</div>)}
      </div>

        </div>
        {menus && <aside className="flex w-[26%] min-w-[150px] shrink-0 flex-col gap-2 overflow-y-auto bg-card p-3">
          <h3 className="font-semibold">{t("settings.androidControls.layers_title")}</h3>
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
              <input type="range" min={-20} max={120} value={current.joystick.x} className="min-w-0 w-full accent-primary" onChange={event => updateCurrent({ joystick: { ...current.joystick, x: event.target.valueAsNumber } })} />
              <input type="range" min={-20} max={120} value={current.joystick.y} className="min-w-0 w-full accent-primary" onChange={event => updateCurrent({ joystick: { ...current.joystick, y: event.target.valueAsNumber } })} />
            </div></label>
          <label className="grid gap-1"><span>{t("settings.androidLayouts.size")} <strong className="float-right">{current.joystick.size}%</strong></span>
            <input type="range" min={8} max={50} value={current.joystick.size} className="min-w-0 w-full accent-primary" onChange={event => updateCurrent({ joystick: { ...current.joystick, size: event.target.valueAsNumber } })} /></label>
          <label className="grid gap-1"><span>{t("settings.androidLayouts.opacity")} <strong className="float-right">{current.joystick.opacity}%</strong></span>
            <input type="range" min={0} max={100} value={current.joystick.opacity} className="min-w-0 w-full accent-primary" onChange={event => updateCurrent({ joystick: { ...current.joystick, opacity: event.target.valueAsNumber } })} /></label>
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
              <input type="range" min={-20} max={120} value={selectedButton.x} className="min-w-0 w-full accent-primary" onChange={event => updateButton(selectedButton.id, { x: event.target.valueAsNumber })} />
              <input type="range" min={-20} max={120} value={selectedButton.y} className="min-w-0 w-full accent-primary" onChange={event => updateButton(selectedButton.id, { y: event.target.valueAsNumber })} />
            </div></label>
          <label className="grid gap-1"><span>{t("settings.androidLayouts.size")} <strong className="float-right">{selectedButton.size}%</strong></span>
            <input type="range" min={3} max={40} value={selectedButton.size} className="min-w-0 w-full accent-primary" onChange={event => updateButton(selectedButton.id, { size: event.target.valueAsNumber })} /></label>
          <label className="grid gap-1"><span>{t("settings.androidLayouts.opacity")} <strong className="float-right">{selectedButton.opacity}%</strong></span>
            <input type="range" min={0} max={100} value={selectedButton.opacity} className="min-w-0 w-full accent-primary" onChange={event => updateButton(selectedButton.id, { opacity: event.target.valueAsNumber })} /></label>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-primary" checked={selectedButton.visible} onChange={event => updateButton(selectedButton.id, { visible: event.target.checked })} />{t("settings.androidLayouts.visible")}</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-primary" checked={selectedButton.toggle} onChange={event => updateButton(selectedButton.id, { toggle: event.target.checked })} />{t("settings.androidLayouts.toggle")}</label>
          </div>
          <button type="button" className="inline-flex w-fit items-center gap-1 rounded-lg border border-destructive/50 px-3 py-2 text-xs text-destructive" onClick={() => removeButton(selectedButton.id)}>
            <IconTrash className="size-3.5" />{t("settings.androidLayouts.removeButton")}
          </button>
        </>}
      </div>}

        </aside>}
      </div>
    </ModalLayer>
}
