import { useEffect, useState } from "react"
import {
  controlDefaultLayoutKey, controlLayoutsKey, readControlLayouts, defaultControlLayoutId, builtinControlLayouts,
  type AndroidControlLayout,
} from "@/lib/android-game-settings"

export function layoutSnapshot(raw?: string) {
  const entries = JSON.parse(raw || "[]")
  const layouts = readControlLayouts(raw)
  const builtinCount = builtinControlLayouts().length
  if (!Array.isArray(entries) || entries.length !== layouts.length - builtinCount ||
      layouts.slice(builtinCount).some((layout, i) => layout.id !== entries[i].id ||
        !Array.isArray(entries[i].buttons) || layout.buttons.length !== entries[i].buttons.length)) {
    throw new Error("Cannot safely update layout collection")
  }
  return { raw, layouts, entries: entries as AndroidControlLayout[] }
}

export function useLayoutRegistry() {
  const [snapshot, setSnapshot] = useState<ReturnType<typeof layoutSnapshot>>()
  const [selected, setSelected] = useState(defaultControlLayoutId)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const api = window.electrobunAPI!

  useEffect(() => {
    let active = true
    async function load() {
      const values = await api.getSettings([controlLayoutsKey, controlDefaultLayoutKey])
      if (!active) return
      setSnapshot(layoutSnapshot(values[controlLayoutsKey]))
      setSelected(values[controlDefaultLayoutKey] || defaultControlLayoutId)
    }
    void load().catch(() => { if (active) setError("loadError") })
    return () => { active = false }
  }, [api])

  async function run(action: () => Promise<unknown>, failure = "saveError") {
    if (busy) return
    setBusy(true)
    setError("")
    try { await action() }
    catch { setError(failure) }
    finally { setBusy(false) }
  }

  async function select(id: string) {
    await api.setSetting(controlDefaultLayoutKey, id)
    setSelected(id)
  }

  async function commit(layout: AndroidControlLayout, remove = false) {
    if (!snapshot || layout.builtin || builtinControlLayouts().some(item => item.id === layout.id) ||
        (await api.getSetting(controlLayoutsKey) ?? "") !== (snapshot.raw ?? "")) throw new Error("Layout collection changed")
    // Сохраняем исходные записи остальных раскладок, включая незнакомые поля.
    const entries = snapshot.entries.slice()
    const index = entries.findIndex(item => item.id === layout.id)
    if (remove) {
      if (index < 0) throw new Error("Missing layout")
      entries.splice(index, 1)
    } else if (index < 0) entries.push(layout)
    else entries[index] = { ...entries[index], ...layout }
    const next = layoutSnapshot(JSON.stringify(entries))
    await api.setSetting(controlLayoutsKey, next.raw!)
    setSnapshot(next)
    if (remove && selected === layout.id) await select(defaultControlLayoutId)
  }

  const layouts = snapshot?.layouts ?? []
  const defaultId = layouts.some(item => item.id === selected) ? selected : defaultControlLayoutId
  return { layouts, defaultId, error, busy, run, commit, select, clearError: () => setError("") }
}
