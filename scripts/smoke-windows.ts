import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { mkdtemp, readFile } from "node:fs/promises"
import { Database } from "bun:sqlite"
import { spawn } from "node:child_process"
import os from "node:os"
import path from "node:path"

assert.equal(process.platform, "win32")
const bundle = path.resolve(Bun.argv[2] || "build-electrobun/windows-staging/app")
const bin = path.join(bundle, "bin")
const profile = await mkdtemp(path.join(os.tmpdir(), "xneon-win-smoke-"))
const nonce = randomBytes(16).toString("hex")
let report: { status: string, ipc?: boolean, rendered?: boolean, settingsNavigation?: boolean, error?: string } | undefined
const server = Bun.serve({
  hostname: "127.0.0.1", port: 0, maxRequestBodySize: 8192,
  async fetch(request) {
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "POST,OPTIONS" }
    if (new URL(request.url).pathname !== "/" + nonce) return new Response(null, { status: 404 })
    if (request.method === "OPTIONS") return new Response(null, { headers })
    if (request.method !== "POST") return new Response(null, { status: 405 })
    const value = await request.json() as { nonce: string, status: string }
    if (value.nonce !== nonce) return new Response(null, { status: 403 })
    report = value
    return new Response("ok", { headers })
  },
})
console.log({ profile })
const start = performance.now()
const launcher = Bun.spawn([path.join(bin, "launcher.exe")], {
  cwd: bin, stdout: "inherit", stderr: "inherit",
  env: { ...process.env, XNEON_BUN_DATA_DIR: profile, XNLC_LIVEOPS_URL: "",
    WEBVIEW2_USER_DATA_FOLDER: path.join(profile, "WebView2"),
    XNLC_E2E_SETTINGS: nonce, XNLC_NATIVE_E2E_NONCE: nonce, XNLC_NATIVE_E2E_ENDPOINT: "http://127.0.0.1:" + server.port + "/" + nonce },
})
try {
  while (!report && performance.now() - start < 60000 && launcher.exitCode === null) await Bun.sleep(25)
  const readyMs = Math.round(performance.now() - start)
  const log = await readFile(path.join(profile, "system-cache/runtime/launcher-main.log"), "utf8")
  const runtime = log.match(/\[Runtime\] bootstrap .*?bun=([^ ]+)/)?.[1]
  console.log({ readyMs, runtime, report })
  assert.equal(runtime, "1.5.0")
  assert.ok(report?.status === "PASS" && report.ipc && report.rendered && report.settingsNavigation)
} finally {
  server.stop(true)
  // Только дочерний процесс текущей проверки, с проверкой пути и родителя.
  const cleanup = Bun.spawnSync(["powershell.exe", "-NoProfile", "-Command", [
    '$child = Get-CimInstance Win32_Process -Filter ("ParentProcessId=" + $env:PROBE_PID) | Where-Object { $_.ExecutablePath -eq $env:PROBE_EXE }',
    'foreach ($item in $child) { $p = Get-Process -Id $item.ProcessId -ErrorAction SilentlyContinue',
    'if ($p -and $p.Path -eq $env:PROBE_EXE) { Write-Output ("BunWorkingSetBytes=" + $p.WorkingSet64)',
    'if (!$p.CloseMainWindow() -or !$p.WaitForExit(5000)) { $p.Kill() } } }',
  ].join("\n")], { env: { ...process.env, PROBE_PID: String(launcher.pid), PROBE_EXE: path.join(bin, "bun.exe") }, stdout: "inherit", stderr: "inherit" })
  assert.equal(cleanup.exitCode, 0)
}

assert.equal(await launcher.exited, 0)
const db = new Database(path.join(profile, "data.db"), { readonly: true })
try {
  assert.equal((db.query("SELECT value FROM settings WHERE key = '_nativeSmoke'").get() as {value?: string} | null)?.value, nonce)
} finally { db.close() }

// Не посылаем launch. Проверяем двусторонний IPC штатного игрового процесса.
const metadata = JSON.parse(await readFile(path.join(bundle, "Resources/build.json"), "utf8"))
const entry = metadata.mainProcess === "bun_executable"
  ? "--electrobun-worker" : path.join(bundle, "Resources/app/bun/workers/minecraft-launch-worker.js")
const worker = spawn(path.join(bin, "bun.exe"), [entry], {
  cwd: bin, stdio: ["pipe", "pipe", "pipe", "ipc"], windowsHide: true,
  env: { ...process.env, XNEON_BUN_DATA_DIR: profile },
})
let acknowledged = false
worker.on("message", (value: unknown) => {
  const result = value as { type?: string, code?: number }
  if (result.type === "close" && result.code === -1) acknowledged = true
})
const timer = setTimeout(() => worker.kill(), 10000)
try {
  const exit = new Promise(resolve => worker.once("exit", resolve))
  worker.send({ type: "stop" })
  assert.equal(await exit, 0)
  assert.ok(acknowledged)
} finally { clearTimeout(timer) }
console.log("SQLite persistence and Minecraft worker IPC: PASS")
