// Foreground-удержание основного процесса Android для XN-Connect.
//
// Relay живёт в основном процессе Bun. Когда лаунчер уходит в фон, Android
// (особенно ColorOS/Realme) переводит процесс в cached и замораживает его,
// и хотя JVM-сервер в :server продолжает работать, relay перестаёт отвечать.
// Пока удерживается хотя бы один владелец, основной процесс держит
// foreground-сервис RelayService (и PARTIAL_WAKE_LOCK), поэтому туннель
// остаётся активным в фоне и при выключенном экране.

import { isAndroidPlatform } from '../platform/android'

type AndroidHost = {
  Android: {
    invoke<T>(plugin: string, command: string, args: object, options: { capability: string; timeoutMs?: number }): Promise<T>
  }
}

const holds = new Set<string>()
let queued: boolean | null = null
let queue: Promise<void> = Promise.resolve()
let reportError: (error: unknown) => void = (error) => {
  console.error('[Android] XN-Connect foreground service:', error)
}

export function setAndroidRelayServiceErrorHandler(handler: (error: unknown) => void): void {
  reportError = handler
}

async function invoke(command: string): Promise<boolean> {
  // Импорт lazy: модуль подключается и на десктопе, где electrobun/main
  // (нативный FFI) не должен грузиться ради неиспользуемой Android-функции.
  const { default: Electrobun } = await import('electrobun/main')
  return (Electrobun as unknown as AndroidHost).Android.invoke<boolean>('game-runtime', command, {}, {
    capability: 'minecraft',
    timeoutMs: 10000,
  })
}

function sync(): void {
  if (!isAndroidPlatform) return
  const want = holds.size > 0
  if (want === queued) return
  queued = want
  queue = queue.then(async () => {
    try {
      await invoke(want ? 'relay-service-start' : 'relay-service-stop')
    } catch (error) {
      // Разрешаем повторную попытку при следующем переходе состояния.
      if (queued === want) queued = null
      reportError(error)
    }
  })
}

/** Удерживать основной процесс живым (идентификатор владельца идемпотентен). */
export function holdAndroidRelayForeground(owner: string): void {
  if (!isAndroidPlatform) return
  if (holds.has(owner)) return
  holds.add(owner)
  sync()
}

/** Снять удержание; foreground-сервис останавливается, когда владельцев не осталось. */
export function releaseAndroidRelayForeground(owner: string): void {
  if (!isAndroidPlatform) return
  if (!holds.delete(owner)) return
  sync()
}

export function androidRelayForegroundHolds(): string[] {
  return [...holds]
}
