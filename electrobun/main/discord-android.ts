import { safeStorage } from "../platform/desktop"
import { dbHelpers } from "../db"
import { registerShutdownTask, SHUTDOWN_PRIORITY } from "../platform/shutdown"
import { isAndroidPlatform } from "../platform/android"
import { presenceSmallImage, type DiscordActivity } from "./discord-presence"
import { getMainTranslator } from "./i18n"

// Протокол Gateway основан на KizzyRPC (Apache-2.0):
// https://github.com/dead8309/KizzyRPC
const KEY = "discord.android.token"
const CLIENT = "1279183673660538972"
let socket: WebSocket | undefined
let heartbeat: ReturnType<typeof setInterval> | undefined
let retry: ReturnType<typeof setTimeout> | undefined
let token = ""
let sequence: number | null = null
let ready = false
let stopped = false
let current: DiscordActivity = {}

function clearTimers() {
  if (heartbeat) clearInterval(heartbeat)
  if (retry) clearTimeout(retry)
  heartbeat = undefined
  retry = undefined
}
function stop() {
  stopped = true
  clearTimers()
  ready = false
  const old = socket
  socket = undefined
  if (old) { try { old.close() } catch {} }
}
function send(op: number, d: unknown) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ op, d }))
}
function publish() {
  if (!ready) return
  const small = presenceSmallImage(current)
  const activity = {
    application_id: CLIENT, name: "Xneon Launcher", type: 0,
    state: current.state,
    ...(current.startTimestamp ? {timestamps:{start:current.startTimestamp * 1000}} : {}),
    assets: {
      large_image: current.largeImageKey || "logo",
      large_text: current.largeImageText || "Xneon Launcher",
      ...(small.key ? {small_image:small.key, small_text:small.text} : {}),
    },
  }
  send(3, {since:null, activities:[activity], status:"online", afk:false})
}
function connect() {
  if (!isAndroidPlatform || !token || stopped || socket) return
  sequence = null
  let ws: WebSocket
  try { ws = new WebSocket("wss://gateway.discord.gg/?v=10&encoding=json") }
  catch {
    retry = setTimeout(() => { retry = undefined; connect() }, 15_000)
    return
  }
  socket = ws
  ws.onmessage = event => {
    if (socket !== ws || typeof event.data !== "string") return
    try {
      const msg = JSON.parse(event.data)
      if (typeof msg.s === "number") sequence = msg.s
      if (msg.op === 10) {
        const interval = Number(msg.d?.heartbeat_interval)
        if (!Number.isFinite(interval) || interval < 1000 || interval > 300000) { ws.close(); return }
        send(2, {token, capabilities:65, compress:false, large_threshold:100,
          properties:{os:"Android", browser:"Discord Client", device:"Xneon Launcher"}})
        send(1, sequence)
        heartbeat = setInterval(() => send(1, sequence), interval)
      } else if (msg.op === 0 && msg.t === "READY") {
        ready = true
        publish()
      } else if (msg.op === 1) send(1, sequence)
      else if (msg.op === 7 || msg.op === 9) ws.close()
    } catch { /* Неверный пакет не должен попадать в журнал вместе с токеном. */ }
  }
  ws.onerror = () => { try { ws.close() } catch {} }
  ws.onclose = event => {
    if (socket !== ws) return
    socket = undefined
    ready = false
    if (heartbeat) clearInterval(heartbeat)
    heartbeat = undefined
    // Ошибочный токен не повторяем бесконечно.
    if (!stopped && token && event.code !== 4004) {
      retry = setTimeout(() => { retry = undefined; connect() }, 15_000)
    }
  }
}

export async function androidDiscordStatus() {
  if (!isAndroidPlatform) return {configured:false, connected:false}
  return {configured:!!await dbHelpers.getSetting(KEY), connected:ready}
}
export async function configureAndroidDiscord(value: string) {
  if (!isAndroidPlatform) throw new Error("Android host required")
  if (typeof value !== "string" || value.length > 4096 || /[\r\n\0]/.test(value)) throw new Error("Invalid Discord token")
  const next = value.trim()
  if (next && !safeStorage.isEncryptionAvailable()) throw new Error("Secure storage unavailable")
  const encrypted = next ? `encrypted:${safeStorage.encryptString(next).toString("base64")}` : ""
  await dbHelpers.setSetting(KEY, encrypted)
  stop()
  token = next
  stopped = false
  if (token) connect()
}
export async function startAndroidDiscord() {
  if (!isAndroidPlatform) return
  try { current = {state:(await getMainTranslator())("runtime.presence.menu")} } catch {}
  const stored = await dbHelpers.getSetting(KEY)
  if (!stored?.startsWith("encrypted:")) return
  try { token = safeStorage.decryptString(Buffer.from(stored.slice(10), "base64")) }
  catch { return }
  stopped = false
  connect()
}
export function setAndroidDiscordActivity(activity: DiscordActivity) {
  current = activity
  publish()
}
registerShutdownTask("android-discord", () => { stop(); token = "" }, {priority:SHUTDOWN_PRIORITY.network, timeoutMs:1500})
