// Адрес XN Connect для foreground-уведомления ServerService (:server).
//
// Сервис живёт в отдельном процессе :server и не знает состояние relay из main,
// поэтому каждый переход XnConnectState отправляется через плагин game-runtime.
// GameRuntimePlugin хранит последнее значение до появления канала commands и
// игнорирует события от уже заменённого сервера.

import type { XnConnectState } from "@xnlc/types"
import { isAndroidPlatform } from "../platform/android"

type AndroidHost = {
  Android: {
    invoke<T>(plugin: string, command: string, args: object, options: { capability: string; timeoutMs?: number }): Promise<T>
  }
}

let queue: Promise<void> = Promise.resolve()

async function invoke(serverId: string, xnConnectAddress: string | null): Promise<void> {
  // Lazy import: модуль подключается и на десктопе, где electrobun/main не нужен.
  const { default: Electrobun } = await import("electrobun/main")
  await (Electrobun as unknown as AndroidHost).Android.invoke<boolean>("game-runtime", "server-notify", {
    serverId,
    xnConnectAddress: xnConnectAddress ?? "",
  }, {
    capability: "minecraft",
    timeoutMs: 5000,
  })
}

/** Передать в ServerService актуальный адрес XN Connect (или пустую строку, если relay не активен). */
export function syncAndroidServerNotification(serverId: string, state: XnConnectState): void {
  if (!isAndroidPlatform) return
  const address = state.status === "running" ? state.publicAddress : null
  queue = queue.then(async () => {
    try {
      await invoke(serverId, address)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error("[Android] Server notification update failed:", message)
    }
  })
}

/** Дождаться отправленных обновлений (тесты). */
export function flushAndroidServerNotifications(): Promise<void> {
  return queue
}
