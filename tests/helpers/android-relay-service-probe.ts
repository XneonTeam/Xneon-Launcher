import assert from "node:assert/strict"
import { mock } from "bun:test"

process.env.ELECTROBUN_HOST_BRIDGE = "1"

type InvokeCall = { command: string; args: any; options: any }

let invocations: InvokeCall[] = []
let handler: (command: string, args: any, options: any) => any = () => true

mock.module("electrobun/main", () => ({
  default: {
    Android: {
      invoke: async (_plugin: string, command: string, args: any, options: any) => {
        invocations.push({ command, args, options })
        return await handler(command, args, options)
      },
    },
  },
}))

const relay = await import("../../electrobun/main/android-relay-service.ts")

async function waitFor(check: () => boolean, timeout = 2000) {
  const deadline = Date.now() + timeout
  while (!check()) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for relay service invoke")
    await Bun.sleep(5)
  }
}

// 1. Владельцы идемпотентны, пока есть хотя бы один владелец сервис не останавливается.
{
  invocations = []
  handler = () => true
  relay.holdAndroidRelayForeground("relay:s1")
  await waitFor(() => invocations.length === 1)
  assert.equal(invocations[0].command, "relay-service-start")
  assert.equal(invocations[0].options.capability, "minecraft")
  assert.equal(invocations[0].options.timeoutMs, 10000)
  assert.deepEqual(relay.androidRelayForegroundHolds(), ["relay:s1"])

  relay.holdAndroidRelayForeground("relay:s1")
  relay.holdAndroidRelayForeground("server:s1:abc")
  await Bun.sleep(20)
  assert.equal(invocations.length, 1)
  assert.deepEqual(relay.androidRelayForegroundHolds().sort(), ["relay:s1", "server:s1:abc"])

  relay.releaseAndroidRelayForeground("relay:s1")
  relay.releaseAndroidRelayForeground("unknown")
  await Bun.sleep(20)
  assert.equal(invocations.length, 1)

  relay.releaseAndroidRelayForeground("server:s1:abc")
  await waitFor(() => invocations.length === 2)
  assert.equal(invocations[1].command, "relay-service-stop")
  assert.deepEqual(relay.androidRelayForegroundHolds(), [])
}

// 2. Быстрый hold+release выстраивает команды в очередь: stop идёт после start.
{
  invocations = []
  const pending: Array<() => void> = []
  handler = command => new Promise<boolean>(resolve => {
    pending.push(() => resolve(true))
  })
  relay.holdAndroidRelayForeground("relay:s2")
  await waitFor(() => invocations.length === 1)
  assert.equal(invocations[0].command, "relay-service-start")
  relay.releaseAndroidRelayForeground("relay:s2")
  await Bun.sleep(10)
  assert.equal(invocations.length, 1, "stop must wait for the pending start")
  pending.shift()!()
  await waitFor(() => invocations.length === 2)
  assert.equal(invocations[1].command, "relay-service-stop")
  pending.shift()!()
  await Bun.sleep(10)
  assert.deepEqual(relay.androidRelayForegroundHolds(), [])
}

// 3. Ошибка start сообщается обработчику и при новом владельце команда повторяется.
{
  invocations = []
  const errors: string[] = []
  relay.setAndroidRelayServiceErrorHandler(error => {
    errors.push(error instanceof Error ? error.message : String(error))
  })
  let fail = true
  handler = command => {
    if (command === "relay-service-start" && fail) {
      fail = false
      throw new Error("foreground service denied")
    }
    return true
  }
  relay.holdAndroidRelayForeground("relay:s3")
  await waitFor(() => errors.length === 1)
  assert.deepEqual(errors, ["foreground service denied"])
  assert.equal(invocations.length, 1)

  relay.holdAndroidRelayForeground("server:s3:def")
  await waitFor(() => invocations.length === 2)
  assert.equal(invocations[1].command, "relay-service-start")

  relay.releaseAndroidRelayForeground("relay:s3")
  relay.releaseAndroidRelayForeground("server:s3:def")
  await waitFor(() => invocations.length === 3)
  assert.equal(invocations[2].command, "relay-service-stop")
}

console.log("android-relay-service-probe ok")
