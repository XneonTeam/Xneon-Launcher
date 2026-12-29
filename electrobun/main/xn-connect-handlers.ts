// ============================================================
// XNLC — XN-Connect IPC (relay-туннели серверов)
// ============================================================
//
// Каналы `xn-connect:*` жили внутри `mc-server-handlers.ts` (файл про серверы
// целиком): чужой домен в чужом модуле. Вынесены в отдельный файл без изменения
// поведения — регистрация вызывается из `main/index.ts` рядом с остальными.

import { rpcRegistry } from "../platform/desktop"
import { dbHelpers } from "../db"
import { serverManager } from "@xnlc/servers"
import { apiLoadToken, apiGetNodes, DEFAULT_API_URL } from "./xn-connect/api"
import { availableNodes, measureNodePing } from "./xn-connect/nodes"
import { xnConnectManager } from "./xn-connect-manager"
import { logRuntime, sendToRenderer } from "./runtime"
import type { XnConnectState } from "@xnlc/types" with { "resolution-mode": "import" }

export function registerXnConnectHandlers(): void {

rpcRegistry.handle("xn-connect:authorize", async () => {
  return xnConnectManager.authorize((state) => {
    sendToRenderer("xn-connect:auth-state", { state })
  })
})

// XN Connect живёт по жизненному циклу сервера: туннель поднимается только
// тогда, когда запущен сам Minecraft-сервер. Без этой проверки relay dial'ит
// закрытый локальный порт и висит в бесконечных реконнектах, а игроки видят
// публичный адрес, который никуда не ведёт.
rpcRegistry.handle("xn-connect:start", async (_event, serverId: string) => {
  const row = await dbHelpers.getMcServer(serverId)
  if (!row) throw new Error("Server not found")

  const state = serverManager.getState(serverId)
  if (state.status !== "running" && state.status !== "starting") {
    logRuntime(`[XN-Connect] Relay start skipped for "${row.name}": server is ${state.status}`)
    return { status: "stopped" } satisfies XnConnectState
  }

  return xnConnectManager.start(serverId, row.name, row.port)
})

rpcRegistry.handle("xn-connect:stop", async (_event, serverId: string) => {
  await xnConnectManager.stop(serverId)
})

rpcRegistry.handle("xn-connect:status", async (_event, serverId: string) => {
  return xnConnectManager.getState(serverId)
})

rpcRegistry.handle("xn-connect:nodes", async (_event, nodeId?: string) => {
  const token = await apiLoadToken()
  if (!token) return null
  const nodes = availableNodes(await apiGetNodes(token, DEFAULT_API_URL, true))
    .filter(node => nodeId === undefined || node.id === nodeId)
  return Promise.all(nodes.map(async node => ({
    id: node.id, name: node.name, location: node.location, flag: node.flag,
    pingMs: await measureNodePing(node),
  })))
})

rpcRegistry.handle("xn-connect:usage", async () => {
  // Always fetch fresh data from the API so limit checks are accurate;
  // fall back to cache when the API is unreachable
  try {
    return await xnConnectManager.refreshUsage()
  } catch {
    return xnConnectManager.getUsage()
  }
})
}
