// Обратная совместимость: `@xnlc/core/retry` остаётся рабочим импортом,
// но реализация теперь живёт в листовом `@xnlc/urls/retry`.
export { withRetry, fetchWithRetry, fetchWithTimeout, isRetryableError } from "@xnlc/urls/retry"
export type { RetryOptions } from "@xnlc/urls/retry"
