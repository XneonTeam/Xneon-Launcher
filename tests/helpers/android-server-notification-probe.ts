import assert from "node:assert/strict"
import { mock } from "bun:test"

process.env.ELECTROBUN_HOST_BRIDGE = "1"

type InvokeCall = { plugin: string; command: string; args: any; options: any }

let invocations: InvokeCall[] = []
let handler: (args: any) => any = () => true

mock.module("electrobun/main", () => ({
  default: {
    Android: {
      invoke: async (plugin: string, command: string, args: any, options: any) => {
        invocations.push({ plugin, command, args, options })
        return await handler(args)
      },
    },
  },
}))

const notification = await import("../../electrobun/main/android-server-notification.ts")

async function waitFor(check: () => boolean, timeout = 2000) {
  const deadline = Date.now() + timeout
  while (!check()) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for server notification invoke")
    await Bun.sleep(5)
  }
}

// 1. Каждый переход состояния отправляет актуальный адрес XN Connect (или пустую строку).
{
  invocations = []
  handler = () => true
  notification.syncAndroidServerNotification("srv-1", { status: "running", publicAddress: "connect.xneon.org:22329", tunnelId: "t1" })
  notification.syncAndroidServerNotification("srv-1", { status: "stopped" })
  await notification.flushAndroidServerNotifications()
  assert.equal(invocations.length, 2)
  assert.deepEqual(invocations.map(call => call.command), ["server-notify", "server-notify"])
  assert.equal(invocations[0].plugin, "game-runtime")
  assert.equal(invocations[0].options.capability, "minecraft")
  assert.equal(invocations[0].options.timeoutMs, 5000)
  assert.deepEqual(invocations[0].args, { serverId: "srv-1", xnConnectAddress: "connect.xneon.org:22329" })
  assert.deepEqual(invocations[1].args, { serverId: "srv-1", xnConnectAddress: "" })
}

// 2. Состояния без publicAddress (auth_required, starting, limit_reached) очищают адрес.
{
  invocations = []
  handler = () => true
  notification.syncAndroidServerNotification("srv-2", { status: "auth_required", authUrl: "https://example.invalid" })
  notification.syncAndroidServerNotification("srv-2", { status: "starting" })
  notification.syncAndroidServerNotification("srv-2", { status: "limit_reached", used: 1, max: 1, plan: "free" })
  await notification.flushAndroidServerNotifications()
  assert.equal(invocations.length, 3)
  assert.ok(invocations.every(call => call.args.serverId === "srv-2" && call.args.xnConnectAddress === ""))
}

// 3. Быстрые обновления идут строго по очереди, ошибка не ломает следующие.
{
  invocations = []
  const pending: Array<(value: boolean) => void> = []
  handler = () => new Promise<boolean>(resolve => pending.push(resolve))
  notification.syncAndroidServerNotification("srv-3", { status: "starting" })
  notification.syncAndroidServerNotification("srv-3", { status: "running", publicAddress: "a.example:1", tunnelId: "t" })
  notification.syncAndroidServerNotification("srv-3", { status: "stopped" })
  await waitFor(() => invocations.length === 1)
  assert.equal(invocations[0].args.xnConnectAddress, "")
  pending.shift()!(true)
  await waitFor(() => invocations.length === 2)
  assert.equal(invocations[1].args.xnConnectAddress, "a.example:1")
  pending.shift()!(true)
  await waitFor(() => invocations.length === 3)
  assert.equal(invocations[2].args.xnConnectAddress, "")
  pending.shift()!(true)
  await notification.flushAndroidServerNotifications()

  const originalError = console.error
  const errors: string[] = []
  console.error = (...args: unknown[]) => errors.push(args.join(" "))
  try {
    handler = () => { throw new Error("bridge unavailable") }
    notification.syncAndroidServerNotification("srv-3", { status: "running", publicAddress: "b.example:2", tunnelId: "t" })
    await waitFor(() => errors.length === 1)
    handler = () => true
    notification.syncAndroidServerNotification("srv-3", { status: "stopped" })
    await notification.flushAndroidServerNotifications()
    assert.match(errors[0], /bridge unavailable/)
    assert.equal(invocations[4].args.xnConnectAddress, "")
  } finally {
    console.error = originalError
  }
}

console.log("android-server-notification-probe ok")
