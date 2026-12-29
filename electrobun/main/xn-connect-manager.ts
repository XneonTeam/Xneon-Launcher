import { dbHelpers } from "../db"
import { selectRelayNodes } from "./xn-connect/nodes"
import {
  apiValidToken,
  apiLoadToken,
  apiStartDeviceAuth,
  apiPollDeviceAuth,
  apiGetAccount,
  apiGetTunnels,
  apiGetNodes,
  apiCreateTunnel,
  apiDeleteTunnel,
  apiFindServerTunnel,
  apiIsTunnelBlocked,
  DEFAULT_API_URL,
  type Tunnel,
  type Node,
} from "./xn-connect/api"
import { runTunnel, type RelayCallbacks } from "./xn-connect/relay"
import { logRuntime } from "./runtime"
import type { XnConnectState, XnConnectUsage } from "@xnlc/types"
import { sendToRenderer } from "./runtime"
import { launcherOperations } from "../platform/operation-gate"
import { holdAndroidRelayForeground, releaseAndroidRelayForeground } from "./android-relay-service"
import { syncAndroidServerNotification } from "./android-server-notification"

type RunningRelay = {
  state: XnConnectState
  stopFn: (() => void) | null
  stop: boolean
}

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms))
}

export class XnConnectManager {
  private running = new Map<string, RunningRelay>()
  private usageCache: XnConnectUsage | null = null

  getUsage(): XnConnectUsage | null {
    return this.usageCache
  }

  // Refresh tunnel usage (used/max/plan) from the API. Returns null when
  // unauthorized or the API is unreachable. Result is cached for the UI counter.
  async refreshUsage(): Promise<XnConnectUsage | null> {
    const apiUrl = DEFAULT_API_URL
    const token = await apiLoadToken()
    if (!token) {
      this.usageCache = null
      return null
    }

    const account = await apiGetAccount(token, apiUrl)
    if (!account || account.maxTunnels <= 0) {
      this.usageCache = null
      return null
    }

    const tunnels = await apiGetTunnels(token, apiUrl)
    const usage: XnConnectUsage = {
      used: tunnels.length,
      max: account.maxTunnels,
      plan: account.plan,
    }
    this.usageCache = usage
    sendToRenderer("xn-connect:usage-updated", usage)
    return usage
  }

  getState(serverId: string): XnConnectState {
    return this.running.get(serverId)?.state ?? { status: "stopped" }
  }

  private publish(serverId: string, relay: RunningRelay, state: XnConnectState): XnConnectState {
    relay.state = state
    sendToRenderer("xn-connect:state", { serverId, state })
    syncAndroidServerNotification(serverId, state)
    return state
  }

  start(serverId: string, serverName: string, port: number, ip = "127.0.0.1"): Promise<XnConnectState> {
    if (launcherOperations.blocked) return Promise.resolve({ status: "stopped" })
    return launcherOperations.run(() => this.startRelay(serverId, serverName, port, ip))
  }

  private async startRelay(
    serverId: string,
    serverName: string,
    port: number,
    ip: string = "127.0.0.1",
  ): Promise<XnConnectState> {
    if (this.running.has(serverId)) {
      return this.running.get(serverId)!.state
    }

    logRuntime(`[XN-Connect] Starting relay for server ${serverName} on port ${port}`)

    const relay: RunningRelay = {
      state: { status: "starting" },
      stopFn: null,
      stop: false,
    }
    this.running.set(serverId, relay)
    // На Android держим основной процесс в foreground, пока relay жив (включая
    // авторизацию и прогрев туннеля), иначе фоновая заморозка оборвёт сокеты.
    holdAndroidRelayForeground(relayKeepAliveOwner(serverId))

    try {
      // 1. Authenticate
      const apiUrl = DEFAULT_API_URL
      let token: string | null = await apiLoadToken()

      if (!token || !await apiValidToken(token, apiUrl)) {
        logRuntime(`[XN-Connect] No valid token, starting auth flow...`)

        let authSession
        try {
          authSession = await apiStartDeviceAuth(apiUrl)
        } catch (err: any) {
          logRuntime(`[XN-Connect] Failed to start auth: ${err.message}`)
          this.cleanup(serverId)
          return this.publish(serverId, relay, { status: "stopped" })
        }

        // Show auth URL in UI
        this.publish(serverId, relay, { status: "auth_required", authUrl: authSession.authUrl })
        logRuntime(`[XN-Connect] Auth required: ${authSession.authUrl}`)

        // Poll for auth completion
        let authComplete = false
        for (let i = 0; i < Math.ceil(authSession.expiresIn / authSession.interval); i++) {
          if (relay.stop) break
          await sleep(authSession.interval * 1000)
          if (relay.stop) break

          try {
            const t = await apiPollDeviceAuth(apiUrl, authSession.deviceCode)
            if (t) {
              token = t
              authComplete = true
              logRuntime(`[XN-Connect] Authorization successful`)
              break
            }
          } catch (err: any) {
            logRuntime(`[XN-Connect] Auth poll error: ${err.message}`)
            break
          }
        }

        if (!authComplete) {
          logRuntime(`[XN-Connect] Auth timeout or cancelled`)
          this.cleanup(serverId)
          return this.publish(serverId, relay, { status: "stopped" })
        }
      } else {
        logRuntime(`[XN-Connect] Using saved token`)
      }

      if (!token) {
        logRuntime(`[XN-Connect] No token available`)
        this.cleanup(serverId)
        return this.publish(serverId, relay, { status: "stopped" })
      }

      // The user may stop the server while the tunnel is being prepared.
      // Bail out instead of leaving an orphan relay running.
      if (relay.stop) {
        logRuntime(`[XN-Connect] Cancelled before relay start`)
        this.cleanup(serverId)
        return this.publish(serverId, relay, { status: "stopped" })
      }

      // 2. Load tunnels
      logRuntime(`[XN-Connect] Loading tunnels...`)
      const tunnels = await apiGetTunnels(token, apiUrl)

      // Find existing tunnel for this server by name
      let tunnel: Tunnel | null = null
      for (const t of tunnels) {
        if (t.name === serverName &&
            t.local_port === port &&
            !apiIsTunnelBlocked(t)) {
          tunnel = t
          logRuntime(`[XN-Connect] Using existing tunnel: ${t.id}`)
          break
        }
      }

      // 3. Load relay nodes
      logRuntime(`[XN-Connect] Loading relay nodes...`)
      const available = await apiGetNodes(token, apiUrl)
      const selectedNode = (await dbHelpers.getMcServer(serverId))?.relayNodeId
      let nodes = selectRelayNodes(available, selectedNode)
      if (nodes.length === 0) {
        logRuntime(`[XN-Connect] No relay nodes from API, using fallback`)
        nodes = [{
          id: "fallback",
          name: "Fallback",
          location: "Global",
          flag: "",
          host: "connect.xneon.org",
          public_host: "connect.xneon.org",
          status: "online",
          port: 5000,
        }]
      }

      logRuntime(`[XN-Connect] Found ${nodes.length} relay nodes`)

      // 4. Create tunnel if needed
      if (!tunnel) {
        // Enforce the account tunnel limit — max_tunnels comes from /api/auth/me
        // and is fully account-specific (admin-settable). No local fallback: if the
        // API gives no limit we let the server decide (it returns 403 "tunnel limit reached").
        const account = await apiGetAccount(token, apiUrl)
        if (account && account.maxTunnels > 0) {
          this.usageCache = { used: tunnels.length, max: account.maxTunnels, plan: account.plan }
          sendToRenderer("xn-connect:usage-updated", this.usageCache)

          if (tunnels.length >= account.maxTunnels) {
            logRuntime(`[XN-Connect] Tunnel limit reached: ${tunnels.length}/${account.maxTunnels} (plan: ${account.plan})`)
            this.cleanup(serverId)
            return this.publish(serverId, relay, { status: "limit_reached", used: tunnels.length, max: account.maxTunnels, plan: account.plan })
          }
        }

        logRuntime(`[XN-Connect] Creating tunnel...`)
        tunnel = await apiCreateTunnel(token, apiUrl, serverName, ip, port, nodes)
        if (!tunnel) {
          logRuntime(`[XN-Connect] Failed to create tunnel`)
          this.cleanup(serverId)
          return this.publish(serverId, relay, { status: "stopped" })
        }
        logRuntime(`[XN-Connect] Tunnel created: ${tunnel.id}`)
      }

      // 5. Attach nodes to tunnel
      tunnel.nodes = nodes
      tunnel.node_count = nodes.length

      // 6. Start relay
      this.publish(serverId, relay, { status: "starting" })

      const callbacks: RelayCallbacks = {
        onLog: (line) => sendToRenderer("xn-connect:log", { serverId, line }),
        onStateChange: (state) => {
          if (state === "running") {
            this.publish(serverId, relay, {
              status: "running",
              publicAddress: `${tunnel!.public_host}:${tunnel!.public_port}`,
              tunnelId: tunnel!.id,
            })
            logRuntime(`[XN-Connect] Relay running: ${tunnel!.public_host}:${tunnel!.public_port}`)
          }
        },
      }

      const { stop } = await runTunnel(tunnel, callbacks)
      relay.stopFn = stop

      // Stopped while the relay was starting up: tear the runner down now,
      // otherwise it keeps a relay session alive that nothing can reach.
      if (relay.stop) {
        logRuntime(`[XN-Connect] Cancelled during relay start`)
        stop()
        this.cleanup(serverId)
        return this.publish(serverId, relay, { status: "stopped" })
      }

      return relay.state
    } catch (err: any) {
      logRuntime(`[XN-Connect] Error: ${err.message}`)
      this.cleanup(serverId)
      return this.publish(serverId, relay, { status: "stopped" })
    }
  }

  // Public address of the tunnel that belongs to a launcher server, resolved
  // from the API without starting anything. Lets the UI show the XN Connect
  // address while the server is still stopped. Returns null when there is no
  // token, the API is unreachable, or the tunnel has not been created yet.
  async getTunnelAddress(serverName: string, port: number): Promise<string | null> {
    try {
      const token = await apiLoadToken()
      if (!token) return null

      const tunnels = await apiGetTunnels(token, DEFAULT_API_URL)
      const tunnel = apiFindServerTunnel(tunnels, serverName, port)
      if (!tunnel || apiIsTunnelBlocked(tunnel) || !tunnel.public_host) return null

      return `${tunnel.public_host}:${tunnel.public_port}`
    } catch {
      return null
    }
  }

  async stop(serverId: string): Promise<void> {
    const relay = this.running.get(serverId)
    if (!relay) return

    logRuntime(`[XN-Connect] Stopping relay for server ${serverId}`)
    relay.stop = true
    relay.stopFn?.()
    this.cleanup(serverId)
    this.publish(serverId, relay, { status: "stopped" })
  }

  async stopAll(): Promise<void> {
    const results = await Promise.allSettled([...this.running.keys()].map(id => this.stop(id)))
    for (const result of results) if (result.status === "rejected") throw result.reason
  }

  // Best-effort removal of the XN Connect tunnel that belongs to a launcher
  // server (matched by name + local port). Never throws: returns false when
  // the tunnel was not found or could not be deleted (no token, offline, ...).
  async deleteTunnelForServer(serverName: string, port: number): Promise<boolean> {
    try {
      const apiUrl = DEFAULT_API_URL
      const token = await apiLoadToken()
      if (!token) return false

      const tunnels = await apiGetTunnels(token, apiUrl)
      const tunnel = apiFindServerTunnel(tunnels, serverName, port)
      if (!tunnel) return false

      const ok = await apiDeleteTunnel(token, apiUrl, tunnel.id)
      if (ok) {
        logRuntime(`[XN-Connect] Tunnel deleted: ${tunnel.id} (server "${serverName}", port ${port})`)
        // Counter changed — refresh and notify the UI
        this.refreshUsage().catch(() => {})
      }
      return ok
    } catch (err: any) {
      logRuntime(`[XN-Connect] Failed to delete tunnel for "${serverName}": ${err.message}`)
      return false
    }
  }

  isRunning(serverId: string): boolean {
    const relay = this.running.get(serverId)
    return relay?.state.status === "running"
  }

  // Performs XN-Connect device-flow authorization and saves the token, without
  // creating/running a tunnel. Used to authorize up front (e.g. at server creation)
  // so that starting a server later doesn't re-prompt for login.
  async authorize(
    onState: (state: XnConnectState) => void = () => {},
  ): Promise<boolean> {
    const apiUrl = DEFAULT_API_URL

    let token: string | null = await apiLoadToken()
    if (token && await apiValidToken(token, apiUrl)) {
      logRuntime(`[XN-Connect] Already authorized`)
      return true
    }

    logRuntime(`[XN-Connect] Authorizing...`)
    onState({ status: "starting" })

    let authSession
    try {
      authSession = await apiStartDeviceAuth(apiUrl)
    } catch (err: any) {
      logRuntime(`[XN-Connect] Authorize: failed to start auth: ${err.message}`)
      onState({ status: "stopped" })
      return false
    }

    onState({ status: "auth_required", authUrl: authSession.authUrl })
    logRuntime(`[XN-Connect] Authorize: auth required: ${authSession.authUrl}`)

    let authComplete = false
    for (let i = 0; i < Math.ceil(authSession.expiresIn / authSession.interval); i++) {
      await sleep(authSession.interval * 1000)
      try {
        const t = await apiPollDeviceAuth(apiUrl, authSession.deviceCode)
        if (t) {
          authComplete = true
          logRuntime(`[XN-Connect] Authorize: success`)
          break
        }
      } catch (err: any) {
        logRuntime(`[XN-Connect] Authorize: poll error: ${err.message}`)
        break
      }
    }

    if (!authComplete) {
      logRuntime(`[XN-Connect] Authorize: timeout or cancelled`)
      onState({ status: "stopped" })
      return false
    }

    // Publish fresh tunnel usage so the UI counter is up to date right after login
    this.refreshUsage().catch(() => {})

    return true
  }

  private cleanup(serverId: string): void {
    this.running.delete(serverId)
    releaseAndroidRelayForeground(relayKeepAliveOwner(serverId))
  }
}

function relayKeepAliveOwner(serverId: string): string {
  return `relay:${serverId}`
}

export const xnConnectManager = new XnConnectManager()
