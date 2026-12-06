// ============================================================
// @xnlc/mods — общий HTTP-слой
// Единая политика повторов, таймаута и User-Agent для всех
// каталогов (Modrinth, CurseForge, FTB). Раньше каждый клиент
// держал собственную копию цикла повторов.
// ============================================================

declare const XNLC_APPLICATION_USER_AGENT: string | undefined

/** Лаунчер обязан представляться каталогам: иначе часть API отвечает отказом. */
export const MODS_USER_AGENT = typeof XNLC_APPLICATION_USER_AGENT === "string" ? XNLC_APPLICATION_USER_AGENT : "xnlc-mods"

const DEFAULT_TIMEOUT_MS = 15_000
const DEFAULT_RETRIES = 2
const RETRY_DELAY_MS = 500

export interface JsonRequestOptions {
  headers?: Record<string, string>
  timeoutMs?: number
  retries?: number
  /** Человекочитаемое имя API для текста ошибки, например `Modrinth API`. */
  label: string
  /**
   * Обрабатывать 429 отдельно: подождать `retry-after` (не дольше 8 с)
   * и повторить запрос, не считая это обычной паузой между попытками.
   */
  honorRetryAfter?: boolean
  /** Переопределить общий лимит для этого запроса (тесты, точечные вызовы). */
  rateLimit?: { intervalMs?: number; concurrency?: number }
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/**
 * Один лимитер на origin: каталоги считают запросы на ключ/адрес, а не на
 * функцию. Раньше параллельность задавалась только пулами вызывающих, поэтому
 * обновление сборки и каталог FTB могли одновременно открыть десятки
 * соединений и получить 429.
 */
class RequestLimiter {
  private queue: Array<() => void> = []
  private active = 0
  private nextStart = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  constructor(private readonly intervalMs: number, private readonly concurrency: number) {}

  run<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push(() => {
        this.active += 1
        this.nextStart = Math.max(this.nextStart, Date.now()) + this.intervalMs
        void Promise.resolve().then(task).then(resolve, reject).finally(() => {
          this.active -= 1
          this.pump()
        })
      })
      this.pump()
    })
  }

  private pump(): void {
    if (this.timer) return
    while (this.active < this.concurrency && this.queue.length > 0) {
      const wait = this.nextStart - Date.now()
      if (wait > 0) {
        this.timer = setTimeout(() => {
          this.timer = null
          this.pump()
        }, wait)
        return
      }
      this.queue.shift()!()
    }
  }
}

/**
 * Политика по умолчанию. CurseForge ограничивает ключ заметно жёстче
 * Modrinth, а FTB отдаёт манифесты медленно — для него важнее не открывать
 * много соединений сразу.
 */
const DEFAULT_RATE_LIMITS: Record<string, { intervalMs: number; concurrency: number }> = {
  "api.curseforge.com": { intervalMs: 200, concurrency: 4 },
  "api.modrinth.com": { intervalMs: 60, concurrency: 8 },
  "api.modpacks.ch": { intervalMs: 100, concurrency: 4 },
}
const FALLBACK_RATE_LIMIT = { intervalMs: 0, concurrency: 8 }

const limiters = new Map<string, RequestLimiter>()

function limiterFor(url: string, options: JsonRequestOptions): RequestLimiter {
  let origin = ""
  try {
    origin = new URL(url).origin
  } catch {
    return new RequestLimiter(0, FALLBACK_RATE_LIMIT.concurrency)
  }
  const override = options.rateLimit
  if (override) {
    const key = `${origin}|${override.intervalMs ?? 0}|${override.concurrency ?? FALLBACK_RATE_LIMIT.concurrency}`
    let limiter = limiters.get(key)
    if (!limiter) {
      limiter = new RequestLimiter(override.intervalMs ?? 0, Math.max(1, override.concurrency ?? FALLBACK_RATE_LIMIT.concurrency))
      limiters.set(key, limiter)
    }
    return limiter
  }
  let limiter = limiters.get(origin)
  if (!limiter) {
    const config = DEFAULT_RATE_LIMITS[new URL(url).hostname] ?? FALLBACK_RATE_LIMIT
    limiter = new RequestLimiter(config.intervalMs, config.concurrency)
    limiters.set(origin, limiter)
  }
  return limiter
}

/** GET JSON с повтором на таймаутах/сетевых ошибках и снятием таймера. */
export async function fetchJsonWithRetry(url: string, options: JsonRequestOptions): Promise<unknown> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxRetries = options.retries ?? DEFAULT_RETRIES
  const limiter = limiterFor(url, options)
  let lastError: Error | null = null
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (attempt > 0) await sleep(RETRY_DELAY_MS * attempt)
    try {
      // Таймер взводится внутри лимитера: ожидание в очереди не должно
      // выглядеть как таймаут самого запроса.
      const res = await limiter.run(async () => {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        try {
          return await fetch(url, {
            headers: { "User-Agent": MODS_USER_AGENT, ...(options.headers ?? {}) },
            signal: controller.signal,
          })
        } finally {
          clearTimeout(timer)
        }
      })
      if (options.honorRetryAfter && res.status === 429) {
        const retryAfter = Math.min(Number(res.headers.get("retry-after") ?? "3") || 3, 8)
        await sleep(retryAfter * 1000)
        continue
      }
      if (!res.ok) throw new Error(`${options.label} ${res.status}: ${res.statusText}`)
      return await res.json()
    } catch (err: any) {
      lastError = err
      if (err?.name === "AbortError") continue
      if (attempt >= maxRetries) throw err
    }
  }
  throw lastError ?? new Error(`${options.label} request failed`)
}
