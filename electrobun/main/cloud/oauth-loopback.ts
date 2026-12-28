// ============================================================
// XNLC — OAuth loopback-flow для облачных провайдеров
// ============================================================
//
// Четыре провайдера (Google Drive, OneDrive, Dropbox, Яндекс Диск) реализовали
// один и тот же сценарий: поднять локальный HTTP-сервер на своём порту,
// открыть в браузере URL авторизации, поймать `code` в колбэке, обменять его на
// токен, показать страницу успеха/ошибки и закрыть сервер. Различались только
// client_id, порт, scope и запрос обмена — то есть ~60 строк, скопированные
// четыре раза.
//
// Здесь остался общий каркас; провайдер передаёт свою конфигурацию и функцию
// обмена. Заодно централизованы таймер ожидания (снимается при завершении) и
// обработка ошибок.
//
// На Android используется тот же loopback-сервер и системный браузер через
// shell.openExternal (Intent.ACTION_VIEW). Нативный AuthBrowser остаётся только
// для входа Microsoft/Ely.by/XN Skins в auth.ts.

import http from "http"
import { randomBytes } from "node:crypto"
import { URL } from "url"
import { shell } from "../../platform/desktop"
import { callbackSuccessPage, callbackErrorPage, callbackTheme } from "./callback-page"
import { generatePkcePair } from "./pkce"
import { toErrorMessage } from "../errors"
import type { CloudAuthResult, CloudProviderId } from "./provider"

/** Сколько ждём колбэк от браузера, мс. */
const CALLBACK_TIMEOUT_MS = 120_000
const LOOPBACK_HOST = "127.0.0.1"
const activeLoopbacks = new Map<number, () => void>()

export type OAuthLoopbackConfig = {
  /** Как называть провайдера на странице, которую увидит пользователь. */
  providerLabel: string
  /** Значение provider в результате (id провайдера). */
  providerId: CloudProviderId
  /** Порт локального сервера; он же в redirect_uri. */
  port: number
  /** Таймаут ожидания callback, мс. */
  timeoutMs?: number
  /** Собирает URL авторизации по PKCE-challenge и state. */
  buildAuthUrl: (params: { challenge: string; state: string }) => string
  /**
   * Обменивает код на токен и сохраняет его. Бросить исключение = показать
   * пользователю страницу ошибки.
   */
  exchange: (code: string, verifier: string) => Promise<void>
}

/**
 * Запускает loopback-flow и резолвится результатом авторизации.
 * Никогда не бросает: ошибка приходит в `{ success: false, error }`.
 */
export function runOAuthLoopback(config: OAuthLoopbackConfig): Promise<CloudAuthResult> {
  const { verifier, challenge } = generatePkcePair()
  const state = randomBytes(16).toString("hex")
  const authUrl = config.buildAuthUrl({ challenge, state })
  const redirectUri = new URL(authUrl).searchParams.get("redirect_uri")
  const redirectPath = redirectUri ? new URL(redirectUri).pathname || "/" : "/"

  return new Promise((resolve) => {
    let timeoutTimer: NodeJS.Timeout | null = null
    let settled = false
    let server!: http.Server

    const cleanup = (): void => {
      if (timeoutTimer) clearTimeout(timeoutTimer)
      timeoutTimer = null
      if (activeLoopbacks.get(config.port) === cancel) activeLoopbacks.delete(config.port)
      if (!server) return
      try { server.close() } catch { /* сервер мог уже закрыться */ }
      try { server.closeIdleConnections?.() } catch { /* best effort */ }
      try { server.closeAllConnections?.() } catch { /* best effort */ }
    }

    /** Завершение: снимаем таймер, закрываем сервер, резолвим один раз. */
    const finish = (result: CloudAuthResult): void => {
      if (settled) return
      settled = true
      cleanup()
      resolve(result)
    }

    const cancel = (): void => {
      finish({ success: false, error: "Cancelled" })
    }

    activeLoopbacks.get(config.port)?.()
    activeLoopbacks.set(config.port, cancel)

    server = http.createServer(async (req, res) => {
      const url = new URL(req.url || "/", `http://${LOOPBACK_HOST}:${config.port}`)
      if (req.method !== "GET" || url.pathname !== redirectPath) {
        res.writeHead(404)
        res.end()
        return
      }

      const theme = await callbackTheme()
      if (url.searchParams.get("state") !== state) {
        res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" })
        res.end(callbackErrorPage(config.providerLabel, "Invalid OAuth state", theme))
        finish({ success: false, error: "Invalid OAuth state" })
        return
      }

      const oauthError = url.searchParams.get("error_description") || url.searchParams.get("error")
      if (oauthError) {
        res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" })
        res.end(callbackErrorPage(config.providerLabel, oauthError, theme))
        finish({ success: false, error: oauthError })
        return
      }

      const code = url.searchParams.get("code")
      if (!code) {
        res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" })
        res.end(callbackErrorPage(config.providerLabel, "No authorization code received", theme))
        finish({ success: false, error: "No code" })
        return
      }

      try {
        await config.exchange(code, verifier)
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
        res.end(callbackSuccessPage(config.providerLabel, theme))
        finish({ success: true, provider: config.providerId })
      } catch (error) {
        const message = toErrorMessage(error)
        res.writeHead(500, { "Content-Type": "text/html; charset=utf-8" })
        res.end(callbackErrorPage(config.providerLabel, message, theme))
        finish({ success: false, error: message })
      }
    })

    server.on("error", (error) => {
      // Порт занят или сервер не поднялся — сообщаем пользователю, а не висим.
      finish({ success: false, error: toErrorMessage(error) })
    })

    // Не привязываемся только к IPv4: браузер на Windows может открыть
    // redirect_uri `http://localhost:...` через ::1, и тогда callback не дойдёт.
    server.listen(config.port, () => {
      void shell.openExternal(authUrl.toString()).catch((error) => {
        finish({ success: false, error: toErrorMessage(error) })
      })
    })

    timeoutTimer = setTimeout(() => finish({ success: false, error: "Timeout" }), config.timeoutMs ?? CALLBACK_TIMEOUT_MS)
  })
}
