import type { Node } from "./api"
import { createConnection } from "node:net"

/** Время установки TCP-соединения с портом реле, без авторизации и создания туннеля. */
export function measureNodePing({ host, port }: Pick<Node, "host" | "port">): Promise<number | null> {
  return new Promise<number | null>(resolve => {
    const start = performance.now()
    const socket = createConnection({ host, port })
    const timer = setTimeout(() => finish(null), 2000)
    function finish(ms: number | null) {
      clearTimeout(timer)
      socket.destroy()
      resolve(ms)
    }
    socket.on("error", () => finish(null))
    socket.once("connect", () => finish(Math.max(1, Math.round(performance.now() - start))))
  }).catch(() => null)
}

export function availableNodes(nodes: Node[]) {
  return nodes.filter(node => node.status === "online" && node.id && node.host && node.port > 0 && node.port <= 65535)
}

export function selectRelayNodes(nodes: Node[], id?: string | null) {
  const online = availableNodes(nodes)
  if (!id) return online
  const selected = online.find(node => node.id === id)
  if (!selected) throw new Error("Selected XN Connect node is offline")
  return [selected]
}
