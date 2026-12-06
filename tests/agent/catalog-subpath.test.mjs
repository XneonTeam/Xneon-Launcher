import test from "node:test"
import assert from "node:assert/strict"
import { LAUNCHER_CAPABILITIES, IPC_CHANNELS, IPC_EVENTS, UNBRIDGED_IPC_CHANNELS } from "@xnlc/agent/catalog"

// Каталог вынесен из корневого индекса в подпуть, чтобы агент не тянул
// 6 тысяч строк IPC-описаний при обычном импорте `@xnlc/agent`.
test("каталог IPC доступен через подпуть @xnlc/agent/catalog", () => {
  assert.ok(LAUNCHER_CAPABILITIES.length > 0)
  assert.ok(IPC_CHANNELS.includes("mc-server:history"))
  assert.ok(IPC_EVENTS.length > 0)
  assert.equal(UNBRIDGED_IPC_CHANNELS.length, 0)
})
