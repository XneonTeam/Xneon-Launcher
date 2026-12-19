import { createHash } from "node:crypto"
import fs from "node:fs/promises"
import { dialog } from "../platform/desktop"
import { detectAppPlatform } from "../platform/android"
import { sanitizeControlLayout, type AndroidControlLayout } from "../../lib/android-game-settings"
import { getMainWindow } from "./runtime"

const LIMIT = 128 * 1024
const HEADER_SIZE = 44
const MAX_DOCUMENT_BYTES = LIMIT + HEADER_SIZE
const SIGNATURE = Buffer.from("XNKEYS")
const INVALID_MESSAGE = "Invalid layout document"

const legacyOptional = new Set([
  "toggle", "visible", "key", "slot", "opacity",
  "lookSensitivity", "buttonScale", "controlsOpacity",
])
const layoutRequired = ["lookSensitivity", "buttonScale", "controlsOpacity"]
const geometry = ["x", "y", "size", "opacity", "visible"]
const joystickRequired = geometry
const buttonRequired = [...geometry, "label", "toggle", "key", "slot"]

function invalid(): Error {
  return new Error(INVALID_MESSAGE)
}

function checkFields(
  source: Record<string, unknown>,
  normalized: object,
  required: string[],
  legacy: boolean,
): void {
  for (const [key, value] of Object.entries(normalized)) {
    if (value === null || typeof value === "object" || value === undefined) continue
    if (!Object.hasOwn(source, key) && (!required.includes(key) || legacy && legacyOptional.has(key))) continue
    if (source[key] !== value) throw invalid()
  }
}

/**
 * Проверяет раскладку и возвращает её нормализованный вид.
 * `legacy` разрешает старый JSON без необязательных полей.
 */
export function validateLayoutDocument(text: string, legacy = false): AndroidControlLayout {
  try {
    if (typeof text !== "string" || Buffer.byteLength(text) > LIMIT) throw invalid()
    const raw: unknown = JSON.parse(text)
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalid()
    const source = raw as Record<string, unknown>
    const layout = sanitizeControlLayout(raw)
    const joystick = source.joystick
    const buttons = source.buttons
    if (!layout || !Array.isArray(buttons) || buttons.length !== layout.buttons.length ||
        !joystick || typeof joystick !== "object" || Array.isArray(joystick) ||
        typeof source.name !== "string" || !source.name.trim() || !layout.id.trim()) {
      throw invalid()
    }
    checkFields(source, layout, layoutRequired, legacy)
    checkFields(joystick as Record<string, unknown>, layout.joystick, joystickRequired, false)
    const ids = new Set(["joystick"])
    layout.buttons.forEach((button, index) => {
      const input = buttons[index]
      if (!input || typeof input !== "object" || Array.isArray(input)) throw invalid()
      const fields = input as Record<string, unknown>
      if (!button.id.trim() || ids.has(button.id) || !fields.action ||
          button.key !== undefined && !Number.isInteger(button.key) ||
          button.slot !== undefined && !Number.isInteger(button.slot)) {
        throw invalid()
      }
      ids.add(button.id)
      checkFields(fields, button, buttonRequired, legacy)
    })
    return layout
  } catch (error) {
    if (error instanceof Error && error.message === INVALID_MESSAGE) throw error
    throw invalid()
  }
}

/** Собирает бинарный контейнер `.xnkeys` версии 1 из JSON раскладки. */
export function encodeLayout(text: string): Buffer {
  const layout = validateLayoutDocument(text, true)
  const body = Buffer.from(JSON.stringify(layout))
  if (body.length > LIMIT) throw invalid()
  const header = Buffer.alloc(HEADER_SIZE)
  SIGNATURE.copy(header)
  header.writeUInt16BE(1, 6)
  header.writeUInt32BE(body.length, 8)
  createHash("sha256").update(body).digest().copy(header, 12)
  return Buffer.concat([header, body])
}

/** Разбирает `.xnkeys` или legacy JSON и возвращает нормализованную раскладку. */
export function decodeLayout(bytes: Uint8Array): AndroidControlLayout {
  try {
    if (!(bytes instanceof Uint8Array)) throw invalid()
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const legacy = !buffer.subarray(0, 6).equals(SIGNATURE)
    const body = legacy ? buffer : buffer.subarray(HEADER_SIZE)
    if (body.length > LIMIT) throw invalid()
    if (!legacy) {
      if (buffer.length < HEADER_SIZE ||
          buffer.readUInt16BE(6) !== 1 ||
          buffer.readUInt32BE(8) !== body.length ||
          !createHash("sha256").update(body).digest().equals(buffer.subarray(12, HEADER_SIZE))) {
        throw invalid()
      }
    }
    return validateLayoutDocument(new TextDecoder("utf-8", { fatal: true }).decode(body), legacy)
  } catch (error) {
    if (error instanceof Error && error.message === INVALID_MESSAGE) throw error
    throw invalid()
  }
}

import Electrobun from 'electrobun/main'

export const grant = { capability: 'layouts' }
type Documents = {
  pick(args: object, options: typeof grant): Promise<{uri:string}[] | null>
  read(uri:string, options: typeof grant): Promise<ReadableStream<Uint8Array>>
  write(uri:string, options: typeof grant): Promise<WritableStream<Uint8Array>>
}
export function documents() {
  return (Electrobun as unknown as {Android:{fs:Documents}}).Android.fs
}

/** Импорт раскладки через системный диалог. */
export async function importLayoutDocument(): Promise<string | null> {
  if (detectAppPlatform() === "android") {
    const saf = documents()
    const uri = (await saf.pick({mode:'open'}, grant))?.[0]?.uri
    if (!uri) return null
    const reader = (await saf.read(uri, grant)).getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    try {
      while (true) {
        const {done,value} = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > MAX_DOCUMENT_BYTES) throw invalid()
        chunks.push(value)
      }
    } finally { await reader.cancel() }
    return JSON.stringify(decodeLayout(Buffer.concat(chunks)))
  }
  const win = getMainWindow()
  if (!win) return null
  const result = await dialog.showOpenDialog(win, {
    properties: ["openFile"],
    filters: [{ name: "Xneon Launcher Layout", extensions: ["xnkeys", "json", "*"] }],
  })
  if (result.canceled || !result.filePaths?.[0]) return null
  const file = result.filePaths[0]
  const info = await fs.stat(file)
  if (info.size > MAX_DOCUMENT_BYTES) throw invalid()
  const bytes = await fs.readFile(file)
  if (bytes.length > MAX_DOCUMENT_BYTES) throw invalid()
  return JSON.stringify(decodeLayout(bytes))
}

/** Экспорт раскладки в `.xnkeys` через системный диалог. */
export async function exportLayoutDocument(text: string): Promise<boolean> {
  const bytes = encodeLayout(text)
  const name = decodeLayout(bytes).name.replace(/[^\p{L}\p{N} _-]/gu, "_").trim()
  if (detectAppPlatform() === "android") {
    const saf = documents()
    const uri = (await saf.pick({mode:'create', name:name+'.xnkeys', mimeType:'application/octet-stream'}, grant))?.[0]?.uri
    if (!uri) return false
    const writer = (await saf.write(uri, grant)).getWriter()
    try { await writer.write(bytes); await writer.close() }
    catch (error) { await writer.abort(); throw error }
    return true
  }
  const win = getMainWindow()
  if (!win) return false
  const result = await dialog.showSaveDialog(win, {
    defaultPath: name + ".xnkeys",
    filters: [{ name: "Xneon Launcher Layout", extensions: ["xnkeys"] }],
  })
  if (result.canceled || !result.filePath) return false
  await fs.writeFile(result.filePath, bytes)
  return true
}
