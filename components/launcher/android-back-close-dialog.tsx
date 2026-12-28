import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { ActionConfirmDialog } from "@/components/launcher/instance/action-confirm-dialog"
import { isAndroidRenderer } from "@/lib/app-platform"
import { dismissOpenOverlay } from "@/lib/android-back"

type MobileBridge = {
  on(name: string, handler: (detail: unknown, eventName?: string) => void): () => void
  invoke(channel: string, payload?: unknown): Promise<unknown>
}

function androidMobileBridge(): MobileBridge | null {
  if (typeof window === "undefined") return null
  const candidates = [
    (window as Window & { __electrobunMobile?: Partial<MobileBridge> }).__electrobunMobile,
    (window as Window & { electrobun?: { mobile?: Partial<MobileBridge> } }).electrobun?.mobile,
  ]
  for (const candidate of candidates) {
    if (candidate && typeof candidate.on === "function" && typeof candidate.invoke === "function") {
      return candidate as MobileBridge
    }
  }
  return null
}

/**
 * Системная кнопка «Назад» на Android.
 *
 * Третий быстрый клик «Назад» не показывает системный Material-диалог:
 * Kotlin присылает `lifecycle.close-request`, а подтверждение рисуется здесь —
 * тем же Xneon-диалогом, что и остальные действия лаунчера.
 */
export function AndroidBackCloseDialog() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const openRef = useRef(false)
  const closingRef = useRef(false)

  const syncNative = useCallback((visible: boolean) => {
    void androidMobileBridge()?.invoke("app.setBackDialogOpen", { open: visible }).catch(() => {})
  }, [])

  const hide = useCallback(() => {
    openRef.current = false
    setOpen(false)
    syncNative(false)
  }, [syncNative])

  useEffect(() => {
    if (!isAndroidRenderer()) return
    const mobile = androidMobileBridge()
    const offRequest = mobile?.on("lifecycle.close-request", () => {
      if (openRef.current) return
      openRef.current = true
      setOpen(true)
      syncNative(true)
    })
    const androidBack = () => {
      if (openRef.current) {
        hide()
        return true
      }
      // Сначала закрываем открытую модалку/поповер (как Escape), и только
      // если ничего не открыто — отдаём «Назад» нативному хосту.
      return dismissOpenOverlay()
    }
    const target = window as Window & { __xneonHandleAndroidBack?: () => boolean }
    target.__xneonHandleAndroidBack = androidBack
    return () => {
      offRequest?.()
      if (target.__xneonHandleAndroidBack === androidBack) delete target.__xneonHandleAndroidBack
      if (openRef.current) {
        openRef.current = false
        syncNative(false)
      }
    }
  }, [hide, syncNative])

  if (!isAndroidRenderer()) return null

  return (
    <ActionConfirmDialog
      open={open}
      onClose={hide}
      onConfirm={() => {
        if (closingRef.current) return
        closingRef.current = true
        // Закрытие идёт штатным путём Bun/DesktopWindow: в Android-хосте он
        // завершает Activity и удаляет задачу (`finishAndRemoveTask`).
        window.electrobunAPI?.close()
        window.setTimeout(() => { closingRef.current = false }, 2000)
      }}
      title={t("common.closeAppTitle")}
      description={t("common.closeAppDescription")}
      confirmText={t("common.close")}
      cancelText={t("common.cancel")}
      variant="danger"
      icon="warning"
    />
  )
}
