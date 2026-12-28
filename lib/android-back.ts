/**
 * Закрытие открытых модалок/поповеров системной кнопкой «Назад» на Android.
 *
 * В приложении все окна и всплывающие панели уже закрываются по Escape
 * (ModalLayer, Radix Dialog/Select и собственные поповеры). Поэтому кнопка
 * «Назад» сначала отправляет синтетический Escape, а если ничего не открыто —
 * отдаёт управление нативному хосту (сворачивание/тройное нажатие).
 */

const OVERLAY_SELECTOR = [
  ".launcher-modal-overlay",
  '[data-slot="modal-overlay"]',
  '[data-slot="dialog-overlay"]',
  '[data-slot="dialog-content"]',
  '[data-slot="floating-context-menu"]',
  '[data-slot="context-menu"]',
  '[data-slot="context-menu-overlay"]',
  '[data-slot="select-content"]',
  '[data-slot="popover-content"]',
  '[data-radix-popper-content-wrapper]',
  ".agent-composer-popover",
  '[role="dialog"]',
].join(",")

function visibleOverlay(): HTMLElement | null {
  if (typeof document === "undefined") return null
  for (const element of document.querySelectorAll<HTMLElement>(OVERLAY_SELECTOR)) {
    if (element.getClientRects().length === 0) continue
    if (element.getAttribute("data-state") === "closed" || element.getAttribute("aria-hidden") === "true") continue
    const style = window.getComputedStyle(element)
    if (style.display === "none" || style.visibility === "hidden" || style.pointerEvents === "none") continue
    return element
  }
  return null
}

export function hasOpenOverlay(): boolean {
  return visibleOverlay() !== null
}

/** Закрывает верхний открытый слой через Escape. Возвращает true, если слой был. */
export function dismissOpenOverlay(): boolean {
  if (!visibleOverlay()) return false
  const active = document.activeElement
  const target = active instanceof HTMLElement && active.isConnected ? active : document.body
  target.dispatchEvent(new KeyboardEvent("keydown", {
    key: "Escape",
    code: "Escape",
    bubbles: true,
    cancelable: true,
  }))
  return true
}
