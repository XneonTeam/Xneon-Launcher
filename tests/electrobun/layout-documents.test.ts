import { describe, expect, test } from "bun:test"
import * as nodeCrypto from "node:crypto"
import { defaultControlLayout, sanitizeControlLayout } from "../../lib/android-game-settings"
import { previewButtonVisible, previewJoystickVisible } from "../../lib/android-layout-preview"
import * as liveopsRefs from "../../lib/liveops-theme-refs.ts"
import { loadReactModule } from "../helpers/react-module.mjs"

const INVALID = "Invalid layout document"

function sampleLayout() {
  return {
    id: "custom-pvp",
    name: "PvP арена",
    template: false,
    lookSensitivity: 120,
    buttonScale: 90,
    controlsOpacity: 80,
    joystick: { x: 20, y: 65, size: 30, opacity: 70, visible: true },
    buttons: [
      { id: "jump-1", label: "Прыжок", action: "jump", x: 10, y: 80, size: 12, opacity: 90, visible: true, toggle: false, template: false },
      { id: "slot-5", label: "Слот 5", action: "hotbar", slot: 5, x: 50, y: 95, size: 10, opacity: 100, visible: true, toggle: false },
      { id: "chat-key", label: "Чат", action: "key", key: 256, x: 80, y: 10, size: 10, opacity: 50, visible: false, toggle: true, layer: "in_game" },
    ],
  }
}

function legacyLayout() {
  return {
    id: "legacy-one",
    name: "Старая раскладка",
    joystick: { x: 15, y: 70, size: 25, opacity: 100, visible: true },
    buttons: [{ id: "legacy-jump", label: "A", action: "jump", x: 10, y: 10, size: 10 }],
  }
}

function normalized(layout: unknown) {
  return JSON.parse(JSON.stringify(sanitizeControlLayout(layout)))
}

function loadDocuments({
  platform = "windows",
  dialog,
  fs,
  getMainWindow = () => ({ id: 1 }),
  saf = { pick: async () => null } as object,
}: {
  platform?: string
  dialog: { showOpenDialog: Function; showSaveDialog: Function }
  fs: { stat: Function; readFile: Function; writeFile: Function }
  getMainWindow?: Function
  saf?: object
}) {
  return loadReactModule(new URL("../../electrobun/main/layout-documents.ts", import.meta.url), {
    "node:crypto": { createHash: nodeCrypto.createHash },
    "electrobun/main": { default: {Android:{fs:saf}}, Android:{fs:saf} },
    "node:fs/promises": fs,
    "../platform/desktop": { dialog },
    "../platform/android": { detectAppPlatform: () => platform },
    "../../lib/android-game-settings": { sanitizeControlLayout },
    "./runtime": { getMainWindow },
  }, { Buffer, TextDecoder, Uint8Array })
}

function transportFixture(options: {
  platform?: string
  statSize?: number
  fileBytes?: Buffer
  openResult?: { canceled: boolean; filePaths?: string[] }
  saveResult?: { canceled: boolean; filePath?: string }
  win?: { id: number } | null
} = {}) {
  const calls = {
    open: [] as Array<{ win: unknown; options: any }>,
    save: [] as Array<{ win: unknown; options: any }>,
    stat: [] as string[],
    read: [] as string[],
    write: [] as Array<{ file: string; data: Buffer }>,
    window: 0,
  }
  const dialog = {
    async showOpenDialog(win: unknown, dialogOptions: unknown) {
      calls.open.push({ win, options: dialogOptions })
      return options.openResult ?? { canceled: true, filePaths: [] }
    },
    async showSaveDialog(win: unknown, dialogOptions: unknown) {
      calls.save.push({ win, options: dialogOptions })
      return options.saveResult ?? { canceled: true }
    },
  }
  const fs = {
    async stat(file: string) {
      calls.stat.push(file)
      return { size: options.statSize ?? 0 }
    },
    async readFile(file: string) {
      calls.read.push(file)
      return options.fileBytes ?? Buffer.alloc(0)
    },
    async writeFile(file: string, data: Uint8Array) {
      calls.write.push({ file, data: Buffer.from(data) })
    },
  }
  const win = options.win === undefined ? { id: 1 } : options.win
  const docs = loadDocuments({
    platform: options.platform,
    dialog,
    fs,
    getMainWindow: () => { calls.window++; return win },
  })
  return { docs, calls }
}

describe(".xnkeys codec", () => {
  test("экспорт→импорт сохраняет все поля и собирает корректный заголовок", () => {
    const layout = sampleLayout()
    const bytes = loadDocuments({ dialog: {} as any, fs: {} as any }).encodeLayout(JSON.stringify(layout))
    const body = bytes.subarray(44)
    expect(bytes.subarray(0, 6).toString("utf8")).toBe("XNKEYS")
    expect(bytes.readUInt16BE(6)).toBe(1)
    expect(bytes.readUInt32BE(8)).toBe(body.length)
    expect(bytes.subarray(12, 44).toString("hex")).toBe(nodeCrypto.createHash("sha256").update(body).digest("hex"))

    const decoded = loadDocuments({ dialog: {} as any, fs: {} as any }).decodeLayout(bytes)
    expect(JSON.parse(JSON.stringify(decoded))).toEqual(normalized(layout))
    expect(decoded).toMatchObject({
      id: "custom-pvp",
      name: "PvP арена",
      template: false,
      lookSensitivity: 120,
      buttonScale: 90,
      controlsOpacity: 80,
      joystick: { x: 20, y: 65, size: 30, opacity: 70, visible: true },
    })
    expect(decoded.buttons.map(button => button.id)).toEqual(["jump-1", "slot-5", "chat-key"])
    expect(decoded.buttons[1]).toMatchObject({ action: "hotbar", slot: 5 })
    expect(decoded.buttons[2]).toMatchObject({ action: "key", key: 256, toggle: true, visible: false, layer: "in_game" })

    // Uint8Array без Buffer-методов тоже принимается.
    const plain = new Uint8Array(bytes)
    expect(JSON.parse(JSON.stringify(loadDocuments({ dialog: {} as any, fs: {} as any }).decodeLayout(plain)))).toEqual(normalized(layout))
  })

  test("legacy JSON принимается с недостающими необязательными полями и нормализуется", () => {
    const text = JSON.stringify(legacyLayout())
    const { validateLayoutDocument, encodeLayout, decodeLayout } = loadDocuments({ dialog: {} as any, fs: {} as any })
    expect(() => validateLayoutDocument(text, false)).toThrow(INVALID)
    const normalizedLegacy = validateLayoutDocument(text, true)
    expect(normalizedLegacy).toMatchObject({
      id: "legacy-one",
      name: "Старая раскладка",
      lookSensitivity: 100,
      buttonScale: 100,
      controlsOpacity: 100,
    })
    expect(normalizedLegacy.buttons[0]).toMatchObject({ opacity: 100, visible: true, toggle: false })
    expect(JSON.parse(JSON.stringify(decodeLayout(Buffer.from(text))))).toEqual(JSON.parse(JSON.stringify(normalizedLegacy)))
    expect(JSON.parse(JSON.stringify(decodeLayout(encodeLayout(text))))).toEqual(JSON.parse(JSON.stringify(normalizedLegacy)))
  })

  test("некорректные документы отклоняются с Invalid layout document", () => {
    const { validateLayoutDocument, encodeLayout, decodeLayout } = loadDocuments({ dialog: {} as any, fs: {} as any })
    const base = sampleLayout()
    const withButton = (patch: Record<string, unknown>) => {
      const layout = sampleLayout()
      layout.buttons[0] = { ...layout.buttons[0], ...patch } as any
      return JSON.stringify(layout)
    }
    const cases: Array<[string, string]> = [
      ["не JSON", "{oops"],
      ["JSON null", "null"],
      ["JSON массив", "[]"],
      ["пустой объект", "{}"],
      ["без name", JSON.stringify({ ...base, name: "" })],
      ["name из пробелов", JSON.stringify({ ...base, name: "   " })],
      ["слишком длинный name", JSON.stringify({ ...base, name: "x".repeat(49) })],
      ["id из пробелов", JSON.stringify({ ...base, id: "   " })],
      ["слишком длинный id", JSON.stringify({ ...base, id: "x".repeat(65) })],
      ["без joystick", JSON.stringify({ ...base, joystick: undefined })],
      ["joystick-массив", JSON.stringify({ ...base, joystick: [] })],
      ["joystick без x", JSON.stringify({ ...base, joystick: { y: 65, size: 30, opacity: 70, visible: true } })],
      ["joystick без opacity", JSON.stringify({ ...base, joystick: { x: 20, y: 65, size: 30, visible: true } })],
      ["без buttons", JSON.stringify({ ...base, buttons: undefined })],
      ["неизвестный action", withButton({ action: "fly" })],
      ["пустой action", withButton({ action: "" })],
      ["без action", JSON.stringify({ ...base, buttons: [{ ...base.buttons[0], action: undefined }] })],
      ["без label", JSON.stringify({ ...base, buttons: [{ ...base.buttons[0], label: undefined }] })],
      ["без x", JSON.stringify({ ...base, buttons: [{ ...base.buttons[0], x: undefined }] })],
      ["выходящий x", withButton({ x: 999 })],
      ["дубль id кнопок", JSON.stringify({ ...base, buttons: [base.buttons[0], { ...base.buttons[1], id: base.buttons[0].id }] })],
      ["зарезервированный joystick", withButton({ id: "joystick" })],
      ["нецелый key", withButton({ action: "key", key: 256.5 })],
      ["key вне диапазона", withButton({ action: "key", key: 999 })],
      ["нецелый slot", withButton({ action: "hotbar", slot: 2.5 })],
      ["slot вне диапазона", withButton({ action: "hotbar", slot: 10 })],
    ]
    for (const [name, text] of cases) {
      expect(() => validateLayoutDocument(text, true), name).toThrow(INVALID)
      expect(() => validateLayoutDocument(text, false), name).toThrow(INVALID)
    }
    // Слишком большой вход и тело.
    expect(() => validateLayoutDocument("x".repeat(128 * 1024 + 1), true)).toThrow(INVALID)
    expect(() => encodeLayout("x".repeat(128 * 1024 + 1))).toThrow(INVALID)
    expect(() => decodeLayout(Buffer.concat([Buffer.alloc(44), Buffer.alloc(128 * 1024 + 1)]))).toThrow(INVALID)
  })

  test("повреждённый контейнер: сигнатура, версия, длина, SHA-256, UTF-8 и хвост", () => {
    const { encodeLayout, decodeLayout } = loadDocuments({ dialog: {} as any, fs: {} as any })
    const valid = encodeLayout(JSON.stringify(sampleLayout()))
    const build = (body: Buffer, version = 1, declared = body.length, mutate?: (b: Buffer) => void) => {
      const header = Buffer.alloc(44)
      header.write("XNKEYS", 0, "ascii")
      header.writeUInt16BE(version, 6)
      header.writeUInt32BE(declared, 8)
      nodeCrypto.createHash("sha256").update(body).digest().copy(header, 12)
      const result = Buffer.concat([header, body])
      mutate?.(result)
      return result
    }

    expect(() => decodeLayout(valid.subarray(0, 6))).toThrow(INVALID)
    const badVersion = Buffer.from(valid)
    badVersion.writeUInt16BE(2, 6)
    expect(() => decodeLayout(badVersion)).toThrow(INVALID)
    const badLength = Buffer.from(valid)
    badLength.writeUInt32BE(valid.readUInt32BE(8) + 1, 8)
    expect(() => decodeLayout(badLength)).toThrow(INVALID)
    const badHash = Buffer.from(valid)
    badHash[12] ^= 0xff
    expect(() => decodeLayout(badHash)).toThrow(INVALID)
    const badBody = Buffer.from(valid)
    badBody[badBody.length - 1] ^= 0x01
    expect(() => decodeLayout(badBody)).toThrow(INVALID)
    expect(() => decodeLayout(Buffer.concat([valid, Buffer.from([0])]))).toThrow(INVALID)
    expect(() => decodeLayout(build(Buffer.from([0xff, 0xfe, 0x00])))).toThrow(INVALID)
    // Сигнатура повреждена — файл уходит в legacy-ветку и не является JSON.
    const badSignature = Buffer.from(valid)
    badSignature[0] = 0x59
    expect(() => decodeLayout(badSignature)).toThrow(INVALID)
  })
})

describe("импорт/экспорт .xnkeys через desktop-диалоги", () => {
  test("импорт читает .xnkeys и legacy JSON, сохраняя фильтры диалога", async () => {
    const layout = sampleLayout()
    const encoded = loadDocuments({ dialog: {} as any, fs: {} as any }).encodeLayout(JSON.stringify(layout))
    const openResult = { canceled: false, filePaths: ["C:\\layouts\\custom.xnkeys"] }
    const fixture = transportFixture({ statSize: encoded.length, fileBytes: encoded, openResult })
    const imported = await fixture.docs.importLayoutDocument()
    expect(imported).not.toBeNull()
    expect(JSON.parse(imported!)).toEqual(normalized(layout))
    expect(fixture.calls.open.length).toBe(1)
    expect(fixture.calls.open[0].options.properties).toEqual(["openFile"])
    expect(fixture.calls.open[0].options.filters[0].extensions).toEqual(["xnkeys", "json", "*"])
    expect(fixture.calls.stat).toEqual(["C:\\layouts\\custom.xnkeys"])
    expect(fixture.calls.read).toEqual(["C:\\layouts\\custom.xnkeys"])

    const legacyBytes = Buffer.from(JSON.stringify(legacyLayout()))
    const legacyFixture = transportFixture({
      statSize: legacyBytes.length,
      fileBytes: legacyBytes,
      openResult: { canceled: false, filePaths: ["old.json"] },
    })
    const importedLegacy = await legacyFixture.docs.importLayoutDocument()
    expect(JSON.parse(importedLegacy!)).toEqual(normalized(legacyLayout()))
  })

  test("отмена импорта возвращает null, а битые и огромные файлы отклоняются", async () => {
    const cancel = transportFixture()
    expect(await cancel.docs.importLayoutDocument()).toBeNull()
    expect(cancel.calls.stat.length).toBe(0)
    expect(cancel.calls.read.length).toBe(0)

    const base = { canceled: false, filePaths: ["layout.xnkeys"] }
    const broken = transportFixture({ openResult: base, statSize: 2, fileBytes: Buffer.from("{}") })
    await expect(broken.docs.importLayoutDocument()).rejects.toThrow(INVALID)

    const byStat = transportFixture({ openResult: base, statSize: 128 * 1024 + 45, fileBytes: Buffer.alloc(0) })
    await expect(byStat.docs.importLayoutDocument()).rejects.toThrow(INVALID)
    expect(byStat.calls.read.length).toBe(0)

    const byRead = transportFixture({ openResult: base, statSize: 10, fileBytes: Buffer.alloc(128 * 1024 + 45) })
    await expect(byRead.docs.importLayoutDocument()).rejects.toThrow(INVALID)
    expect(byRead.calls.read.length).toBe(1)
  })

  test("экспорт пишет контейнер с безопасным именем файла и учитывает отмену", async () => {
    const layout = { ...sampleLayout(), name: "  PvP: арена/тест?  " }
    const success = transportFixture({ saveResult: { canceled: false, filePath: "C:\\out\\layout.xnkeys" } })
    expect(await success.docs.exportLayoutDocument(JSON.stringify(layout))).toBe(true)
    expect(success.calls.save.length).toBe(1)
    expect(success.calls.save[0].options.defaultPath).toBe("PvP_ арена_тест_.xnkeys")
    expect(success.calls.save[0].options.filters[0].extensions).toEqual(["xnkeys"])
    expect(success.calls.write.length).toBe(1)
    expect(success.calls.write[0].file).toBe("C:\\out\\layout.xnkeys")
    expect(JSON.parse(JSON.stringify(success.docs.decodeLayout(success.calls.write[0].data)))).toEqual(normalized(layout))

    const cancel = transportFixture()
    expect(await cancel.docs.exportLayoutDocument(JSON.stringify(layout))).toBe(false)
    expect(cancel.calls.save.length).toBe(1)
    expect(cancel.calls.write.length).toBe(0)

    const invalid = transportFixture()
    await expect(invalid.docs.exportLayoutDocument("{}")).rejects.toThrow(INVALID)
    expect(invalid.calls.save.length).toBe(0)
    expect(invalid.calls.write.length).toBe(0)
  })

  test("Android: экспорт и повторный импорт через поток SAF", async () => {
    let bytes = new Uint8Array()
    const docs = loadDocuments({ platform:'android', dialog: {} as any, fs: {} as any, saf: {
      pick: async () => [{uri:'content://test/layout'}],
      write: async () => new WritableStream({write(chunk) { bytes = chunk }}),
      read: async () => new ReadableStream({start(controller) {
        controller.enqueue(bytes.slice(0, 8))
        controller.enqueue(bytes.slice(8))
        controller.close()
      }}),
    }})
    expect(await docs.exportLayoutDocument(JSON.stringify(sampleLayout()))).toBe(true)
    expect(JSON.parse(await docs.importLayoutDocument())).toEqual(JSON.parse(JSON.stringify(sanitizeControlLayout(sampleLayout()))))
  })

  test("Android: отмена SAF возвращает null/false", async () => {
    const fixture = transportFixture({ platform: "android" })
    expect(await fixture.docs.importLayoutDocument()).toBeNull()
    expect(await fixture.docs.exportLayoutDocument(JSON.stringify(sampleLayout()))).toBe(false)
    expect(fixture.calls.window).toBe(0)
    expect(fixture.calls.open.length).toBe(0)
    expect(fixture.calls.save.length).toBe(0)
    expect(fixture.calls.stat.length).toBe(0)
    expect(fixture.calls.write.length).toBe(0)
  })
})

describe("IPC обработчики раскладок", () => {
  function loadHandlers(platform: string) {
    const handlers = new Map<string, Function>()
    const calls: unknown[] = []
    const module = loadReactModule(new URL("../../electrobun/main/settings-handlers.ts", import.meta.url), {
      "../platform/ipc": { rpcRegistry: { handle: (key: string, handler: Function) => handlers.set(key, handler) } },
      "../db": { dbHelpers: {} },
      "../db/settings": { setSettings() {} },
      "./startup-theme": { writeStartupTheme() {} },
      "./runtime": { sendToRenderer() {} },
      "./liveops": { selectLiveopsTheme: async () => {} },
      "../../lib/liveops-theme-refs": liveopsRefs,
      "./jumplist": { refreshJumpList: async () => {} },
      "../platform/android": { detectAppPlatform: () => platform },
      "./layout-documents": {
        importLayoutDocument: async () => { calls.push("import"); return '{"id":"x"}' },
        exportLayoutDocument: async (text: string) => { calls.push(["export", text]); return true },
      },
    })
    module.registerSettingsHandlers()
    return { handlers, calls }
  }

  test("layouts:import/export вызывают транспорт документов на Android и desktop", async () => {
    const android = loadHandlers("android")
    expect(android.handlers.has("layouts:import")).toBe(true)
    expect(android.handlers.has("layouts:export")).toBe(true)
    expect(await android.handlers.get("layouts:import")!({}, [])).toBe('{"id":"x"}')
    expect(await android.handlers.get("layouts:export")!({}, '{"id":"x"}')).toBe(true)
    expect(android.calls).toEqual(["import", ["export", '{"id":"x"}']])

    const desktop = loadHandlers("windows")
    expect(await desktop.handlers.get("layouts:import")!({}, [])).toBe('{"id":"x"}')
    expect(await desktop.handlers.get("layouts:export")!({}, '{"id":"x"}')).toBe(true)
    expect(desktop.calls).toEqual(["import", ["export", '{"id":"x"}']])
  })
})

describe("UI раскладок: импорт, экспорт и редактор", () => {
  function createUi(options: {
    layouts: any[]
    api: { importLayout: Function; exportLayout: Function }
    busy?: boolean
  }) {
    const stateQueue: any[][] = []
    const setDraftCalls: unknown[] = []
    const commitCalls: any[][] = []
    const selectCalls: string[] = []
    const runCalls: string[] = []
    const failures: string[] = []
    const LayoutEditor = () => null
    const registry = {
      layouts: options.layouts,
      defaultId: options.layouts[0]?.id ?? "xneon-default",
      error: "",
      busy: options.busy ?? false,
      run: async (action: Function, failure = "saveError") => {
        runCalls.push(failure)
        try { await action() } catch { failures.push(failure) }
      },
      commit: async (layout: any, remove?: boolean) => { commitCalls.push([layout, remove]) },
      select: async (id: string) => { selectCalls.push(id) },
      clearError: () => {},
    }
    const { SettingsAndroidLayouts } = loadReactModule(
      new URL("../../components/launcher/settings/settings-android-layouts.tsx", import.meta.url),
      {
        react: {
          useState: (initial: unknown) => {
            const next = stateQueue.shift()
            return next ?? [initial, () => {}]
          },
        },
        "react-i18next": { useTranslation: () => ({ t: (key: string) => key === "settings.androidLayouts.copySuffix" ? "(copy)" : key }) },
        "@tabler/icons-react": {
          IconCheck: "IconCheck", IconCopy: "IconCopy", IconDownload: "IconDownload", IconFolder: "IconFolder",
          IconLayoutGrid: "IconLayoutGrid", IconPalette: "IconPalette", IconPencil: "IconPencil", IconPlus: "IconPlus",
          IconSparkles: "IconSparkles", IconTrash: "IconTrash", IconUpload: "IconUpload",
        },
        "@/lib/utils": { cn: (...values: Array<string | false | undefined>) => values.filter(Boolean).join(" ") },
        "@/components/launcher/instance/action-confirm-dialog": { ActionConfirmDialog: () => null },
        "@/lib/android-game-settings": {
          androidProfileKey: (id: string) => "android.game." + id,
          defaultControlLayout: () => ({ id: "xneon-default", name: "Xneon Launcher", builtin: true, buttons: [], joystick: {} }),
        },
        "./android-settings-sections": {
          Panel: () => null,
          ToggleRow: () => null,
          useAndroidProfile: () => ({ profile: {}, update: async () => {}, error: "" }),
        },
        "./layout-editor": { LayoutEditor },
        "./layout-preview": { LayoutPreview: () => null },
        "./layout-store": { useLayoutRegistry: () => registry },
        "./settings-switch": { SettingsSwitch: () => null },
        "./settings-motion": { SETTINGS_CONTENT_ENTER_DELAYED: "" },
      },
      { window: { electrobunAPI: options.api }, crypto: globalThis.crypto },
    )

    function elements(node: any): any[] {
      const result: any[] = []
      const visit = (value: any) => {
        if (Array.isArray(value)) { value.forEach(visit); return }
        if (!value || typeof value !== "object") return
        if ("type" in value && "props" in value) {
          result.push(value)
          for (const child of Object.values(value.props ?? {})) visit(child)
        }
      }
      visit(node)
      return result
    }

    function text(value: any): string {
      if (Array.isArray(value)) return value.map(text).join("")
      if (typeof value === "string" || typeof value === "number") return String(value)
      if (value && typeof value === "object" && value.props) return text(value.props.children)
      return ""
    }

    function render(states: any[][] = []) {
      stateQueue.push(...states)
      const tree = SettingsAndroidLayouts()
      const nodes = elements(tree)
      const buttons = nodes.filter(node => node.type === "button")
      return {
        tree,
        nodes,
        buttons,
        button: (label: string, index = 0) => {
          const matches = buttons.filter(button => text(button.props.children).includes(label))
          expect(matches.length, `кнопка ${label} #${index}`).toBeGreaterThan(index)
          return matches[index]
        },
        editor: () => nodes.find(node => node.type === LayoutEditor),
      }
    }

    return { render, setDraftCalls, commitCalls, selectCalls, runCalls, failures }
  }

  test("импорт раскладки создаёт копию, сохраняет и выбирает её", async () => {
    const existing = { ...sampleLayout(), id: "custom-existing", name: "PvP арена" }
    const builtin = { id: "xneon-default", name: "Xneon Launcher", builtin: true, template: true, lookSensitivity: 100, buttonScale: 100, controlsOpacity: 100, joystick: { x: 16, y: 72, size: 24, opacity: 100, visible: true }, buttons: [] }
    const imported = { ...sampleLayout(), id: "custom-existing", name: "PvP арена", builtin: true, lookSensitivity: 125, buttonScale: 85, controlsOpacity: 75 }
    const apiCalls = { import: 0, export: 0, exported: [] as string[] }
    const ui = createUi({
      layouts: [builtin, existing],
      api: {
        importLayout: async () => { apiCalls.import++; return JSON.stringify(imported) },
        exportLayout: async (text: string) => { apiCalls.export++; apiCalls.exported.push(text); return true },
      },
    })
    const setDraft = (value: unknown) => { ui.setDraftCalls.push(value) }
    const view = ui.render([[null, setDraft], [null, () => {}]])
    const importButton = view.button("settings.androidLayouts.import")
    expect(importButton.props.disabled).toBe(false)
    await importButton.props.onClick()
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(apiCalls.import).toBe(1)
    expect(ui.setDraftCalls.length).toBe(0)
    expect(ui.commitCalls.length).toBe(1)
    const [copied] = ui.commitCalls[0]
    expect(copied.id).not.toBe(imported.id)
    expect(copied.id).not.toBe(existing.id)
    expect(copied.name).toBe("PvP арена (copy)")
    expect(copied.builtin).toBe(false)
    expect(copied.lookSensitivity).toBe(125)
    expect(copied.buttonScale).toBe(85)
    expect(copied.controlsOpacity).toBe(75)
    expect(copied.joystick).toEqual(imported.joystick)
    expect(copied.buttons).toEqual(imported.buttons)
    expect(ui.selectCalls).toEqual([copied.id])
    expect(ui.runCalls).toEqual(["importError"])
    expect(existing.id).toBe("custom-existing")
    expect(existing.name).toBe("PvP арена")

    // Редактор получает переданную раскладку и сохраняет её только по onSave.
    const setDraftAfterSave: unknown[] = []
    const editorView = ui.render([[copied, (value: unknown) => setDraftAfterSave.push(value)], [null, () => {}]])
    const editor = editorView.editor()
    expect(editor).toBeTruthy()
    expect(editor.props.initial).toBe(copied)
    expect(editor.props.saving).toBe(false)
    const edited = { ...copied, name: "Edited" }
    await editor.props.onSave(edited)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(ui.commitCalls.length).toBe(2)
    expect(ui.commitCalls[1][0]).toBe(edited)
    expect(setDraftAfterSave).toEqual([null])
    expect(ui.runCalls.at(-1)).toBe("saveError")
  })

  test("отмена импорта и битый JSON не открывают редактор", async () => {
    const layouts = [{ ...sampleLayout(), id: "custom-1", name: "One" }]
    const cancelUi = createUi({
      layouts,
      api: { importLayout: async () => null, exportLayout: async () => true },
    })
    let cancelDraft = 0
    const cancelView = cancelUi.render([[null, () => { cancelDraft++ }], [null, () => {}]])
    await cancelView.button("settings.androidLayouts.import").props.onClick()
    expect(cancelDraft).toBe(0)
    expect(cancelUi.failures).toEqual([])

    const brokenUi = createUi({
      layouts,
      api: { importLayout: async () => "{broken", exportLayout: async () => true },
    })
    let brokenDraft = 0
    const brokenView = brokenUi.render([[null, () => { brokenDraft++ }], [null, () => {}]])
    await brokenView.button("settings.androidLayouts.import").props.onClick()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(brokenDraft).toBe(0)
    expect(brokenUi.failures).toEqual(["importError"])
  })

  test("экспорт доступен только на своих раскладках и передаёт всю раскладку", async () => {
    const builtin = { id: "xneon-default", name: "Xneon Launcher", builtin: true, template: true, lookSensitivity: 100, buttonScale: 100, controlsOpacity: 100, joystick: { x: 16, y: 72, size: 24, opacity: 100, visible: true }, buttons: [] }
    const custom = { ...sampleLayout(), id: "custom-export", name: "Export me" }
    const exported: string[] = []
    const ui = createUi({
      layouts: [builtin, custom],
      api: { importLayout: async () => null, exportLayout: async (text: string) => { exported.push(text); return true } },
    })
    const view = ui.render([[null, () => {}], [null, () => {}]])
    const exportButtons = view.buttons.filter(button => JSON.stringify(button.props.children).includes("settings.androidLayouts.export"))
    expect(exportButtons.length).toBe(1)
    const actionButtons = view.buttons.filter(button => {
      const children = JSON.stringify(button.props.children)
      return children.includes("settings.themes.edit") || children.includes("settings.themes.duplicate") || children.includes("settings.themes.delete")
    })
    expect(actionButtons.length).toBe(3)
    await exportButtons[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(exported).toEqual([JSON.stringify(custom)])
    expect(ui.runCalls).toEqual(["exportError"])
  })

  test("во время сохранения кнопки импорта/экспорта/создания заблокированы", () => {
    const ui = createUi({
      layouts: [{ ...sampleLayout(), id: "custom-1", name: "One" }],
      api: { importLayout: async () => null, exportLayout: async () => true },
      busy: true,
    })
    const view = ui.render([[null, () => {}], [null, () => {}]])
    expect(view.button("settings.androidLayouts.import").props.disabled).toBe(true)
    expect(view.button("settings.androidLayouts.newName").props.disabled).toBe(true)
    const exports = view.buttons.filter(button => JSON.stringify(button.props.children).includes("settings.androidLayouts.export"))
    expect(exports.length).toBeGreaterThan(0)
    for (const button of exports) expect(button.props.disabled).toBe(true)
  })
})

describe("интерактивный предпросмотр раскладки", () => {
  const layout = defaultControlLayout()
  const ctrl = layout.buttons.find(button => button.label === "Ctrl")!
  const gui = layout.buttons.find(button => button.action === "gui")!
  const esc = layout.buttons.find(button => button.label === "Esc")!
  const options = (scenario: "game" | "menu", guiHidden = false, testing = true) => ({ testing, scenario, guiHidden })

  test("в игре видны in_game-слои и джойстик, в меню они скрыты", () => {
    expect(previewButtonVisible(ctrl, options("game"))).toBe(true)
    expect(previewButtonVisible(ctrl, options("menu"))).toBe(false)
    expect(previewButtonVisible(gui, options("game"))).toBe(true)
    expect(previewButtonVisible(gui, options("menu"))).toBe(true)
    expect(previewButtonVisible(esc, options("menu"))).toBe(true)
    expect(previewJoystickVisible(layout, options("game"))).toBe(true)
    expect(previewJoystickVisible(layout, options("menu"))).toBe(false)
  })

  test("GUI в предпросмотре скрывает остальные слои и джойстик, а повторное нажатие возвращает", () => {
    expect(previewButtonVisible(gui, options("game", true))).toBe(true)
    expect(previewButtonVisible(ctrl, options("game", true))).toBe(false)
    expect(previewButtonVisible(esc, options("game", true))).toBe(false)
    expect(previewJoystickVisible(layout, options("game", true))).toBe(false)
    expect(previewButtonVisible(esc, options("game", false))).toBe(true)
    expect(previewJoystickVisible(layout, options("game", false))).toBe(true)
  })

  test("свои кнопки без template учитывают имя слоя, visible и выключенный предпросмотр", () => {
    const custom = { ...sampleLayout().buttons[0], layer: "control" }
    expect(previewButtonVisible(custom as any, options("menu"))).toBe(false)
    expect(previewButtonVisible(custom as any, options("game"))).toBe(true)
    expect(previewButtonVisible({ ...custom, layer: "Layer 1" } as any, options("menu"))).toBe(true)
    expect(previewButtonVisible({ ...custom, layer: "in_game" } as any, options("menu"))).toBe(false)
    expect(previewButtonVisible({ ...custom, visible: false } as any, options("game"))).toBe(false)
    expect(previewButtonVisible(custom as any, options("menu", true, false))).toBe(true)
    expect(previewJoystickVisible({ ...layout, joystick: { ...layout.joystick, visible: false } }, options("game"))).toBe(false)
    expect(previewJoystickVisible(layout, options("menu", true, false))).toBe(true)
  })
})
