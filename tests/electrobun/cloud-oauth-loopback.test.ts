import { describe, expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import net from "node:net"
import { loadReactModule } from "../helpers/react-module.mjs"

const moduleUrl = new URL("../../electrobun/main/cloud/oauth-loopback.ts", import.meta.url)

async function freePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      const port = typeof address === "object" && address ? address.port : 0
      server.close(error => error ? reject(error) : resolve(port))
    })
  })
}

function loadLoopback(platform: string, openExternal: (url: string) => Promise<void>) {
  return loadReactModule(moduleUrl, {
    "../../platform/desktop": { shell: { openExternal } },
    "../../platform/android": { detectAppPlatform: () => platform },
  }, {
    URL,
    Buffer,
    process,
    setTimeout,
    clearTimeout,
    fetch,
    AbortController,
    queueMicrotask,
    console,
  })
}

async function scenario(options: {
  platform?: string
  callback: (redirect: URL, state: string) => void
  exchangeError?: Error
}) {
  const port = await freePort()
  let openedUrl = ""
  let callbackStatus = 0
  let callbackHtml = ""
  const exchanged: Array<[string, string]> = []
  const captured: { challenge?: string; state?: string } = {}
  let browserDone!: () => void
  const browserFinished = new Promise<void>(resolve => { browserDone = resolve })
  const module = loadLoopback(options.platform ?? "android", async (value) => {
    try {
      openedUrl = value
      const authUrl = new URL(value)
      const redirect = new URL(authUrl.searchParams.get("redirect_uri")!)
      redirect.hostname = "127.0.0.1"
      options.callback(redirect, authUrl.searchParams.get("state") ?? "")
      const response = await fetch(redirect)
      callbackStatus = response.status
      callbackHtml = await response.text()
    } finally {
      browserDone()
    }
  })

  const result = await module.runOAuthLoopback({
    providerLabel: "Google Drive",
    providerId: "google-drive",
    port,
    buildAuthUrl: ({ challenge, state }: { challenge: string; state: string }) => {
      captured.challenge = challenge
      captured.state = state
      const url = new URL("https://accounts.example/authorize")
      url.searchParams.set("redirect_uri", `http://localhost:${port}/callback`)
      url.searchParams.set("state", state)
      return url.href
    },
    exchange: async (code: string, verifier: string) => {
      exchanged.push([code, verifier])
      if (options.exchangeError) throw options.exchangeError
    },
  })
  await browserFinished

  return { result, openedUrl, callbackStatus, callbackHtml, exchanged, captured }
}

describe("cloud OAuth loopback", () => {
  test("использует системный браузер и loopback-сервер на Android и desktop", async () => {
    for (const platform of ["android", "windows"]) {
      const run = await scenario({
        platform,
        callback: (redirect, state) => {
          redirect.searchParams.set("code", "auth-code")
          redirect.searchParams.set("state", state)
        },
      })

      expect(run.result).toEqual({ success: true, provider: "google-drive" })
      expect(run.openedUrl).toContain("https://accounts.example/authorize")
      expect(run.captured.challenge?.length).toBeGreaterThan(20)
      expect(run.captured.state?.length).toBe(32)
      expect(run.exchanged).toHaveLength(1)
      expect(run.exchanged[0][0]).toBe("auth-code")
      expect(run.callbackStatus).toBe(200)
      expect(run.callbackHtml).toContain("Авторизация завершена")
      expect(run.callbackHtml).toContain("вернуться в лаунчер")
      expect(run.callbackHtml).toContain("Закрыть вкладку")
    }
  })

  test("отклоняет callback с неверным state и не обменивает code", async () => {
    const run = await scenario({
      callback: (redirect) => {
        redirect.searchParams.set("code", "auth-code")
        redirect.searchParams.set("state", "wrong-state")
      },
    })

    expect(run.result).toEqual({ success: false, error: "Invalid OAuth state" })
    expect(run.exchanged).toHaveLength(0)
    expect(run.callbackStatus).toBe(400)
    expect(run.callbackHtml).toContain("Не удалось завершить авторизацию")
  })

  test("показывает ошибку провайдера и не обменивает code", async () => {
    const run = await scenario({
      callback: (redirect, state) => {
        redirect.searchParams.set("error", "access_denied")
        redirect.searchParams.set("error_description", "User denied access")
        redirect.searchParams.set("state", state)
      },
    })

    expect(run.result).toEqual({ success: false, error: "User denied access" })
    expect(run.exchanged).toHaveLength(0)
    expect(run.callbackStatus).toBe(400)
    expect(run.callbackHtml).toContain("User denied access")
  })

  test("показывает ошибку обмена кода", async () => {
    const run = await scenario({
      callback: (redirect, state) => {
        redirect.searchParams.set("code", "auth-code")
        redirect.searchParams.set("state", state)
      },
      exchangeError: new Error("Token exchange failed"),
    })

    expect(run.result).toEqual({ success: false, error: "Token exchange failed" })
    expect(run.exchanged).toHaveLength(1)
    expect(run.callbackStatus).toBe(500)
    expect(run.callbackHtml).toContain("Token exchange failed")
  })

  test("cloud OAuth больше не использует встроенный AuthBrowser", async () => {
    const source = await readFile(moduleUrl, "utf8")
    expect(source).not.toContain("openAndroidAuthBrowser")
    expect(source).not.toContain("runAndroidOAuth")
    expect(source).not.toContain("android-game")
  })

  test("timeout closes loopback server and allows retry on the same port", async () => {
    const port = await freePort()
    let calls = 0
    const module = loadLoopback("windows", async (value) => {
      calls++
      if (calls === 1) return
      const auth = new URL(value)
      const redirect = new URL(auth.searchParams.get("redirect_uri")!)
      redirect.hostname = "localhost"
      redirect.searchParams.set("code", "retry-code")
      redirect.searchParams.set("state", auth.searchParams.get("state") ?? "")
      const response = await fetch(redirect)
      expect(response.status).toBe(200)
    })
    const config = {
      providerLabel: "Yandex Disk",
      providerId: "yandex-disk" as const,
      port,
      buildAuthUrl: ({ challenge, state }: { challenge: string; state: string }) => {
        const url = new URL("https://oauth.example/authorize")
        url.searchParams.set("redirect_uri", `http://localhost:${port}/callback`)
        url.searchParams.set("state", state)
        url.searchParams.set("code_challenge", challenge)
        return url.href
      },
      exchange: async () => {},
    }
    const first = await module.runOAuthLoopback({ ...config, timeoutMs: 40 })
    expect(first).toEqual({ success: false, error: "Timeout" })
    const second = await module.runOAuthLoopback({ ...config, timeoutMs: 2_000 })
    expect(second).toEqual({ success: true, provider: "yandex-disk" })
    expect(calls).toBe(2)
  })
})
