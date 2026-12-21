import { expect, test } from "bun:test"
import { appendFile, mkdtemp, readdir, rm } from "node:fs/promises"
import { existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import { openServerOutput } from "../../electrobun/main/android-server-output"

async function fixture(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "xn-server-output-"))
  try { await run(root) } finally { await rm(root, { recursive: true, force: true }) }
}

test("Android server output: читает stdout/stderr инкрементально и дочитывает в close", () => fixture(async root => {
  const events: string[] = []
  const output = await openServerOutput(root, (kind, text) => events.push(`${kind}:${text}`))
  expect(basename(dirname(output.paths.stdout))).toStartWith("server-output-")

  const text = "привет"
  const bytes = Buffer.from(text, "utf8")
  await appendFile(output.paths.stdout, bytes.subarray(0, 1))
  await output.read()
  expect(events).toEqual([])

  await appendFile(output.paths.stdout, bytes.subarray(1))
  await appendFile(output.paths.stderr, "err\n")
  await output.read()
  expect(events).toEqual([`stdout:${text}`, "stderr:err\n"])

  events.length = 0
  await appendFile(output.paths.stdout, "\nхвост без перевода")
  const closing = Promise.all([output.close(), output.close()])
  await closing
  expect(events).toEqual(["stdout:\nхвост без перевода"])
  expect(existsSync(output.paths.stdout)).toBe(false)
  expect(await readdir(root)).toEqual([])
}))

test("Android server output: файлы создаются заранее для :server и пишутся с wx+", () => fixture(async root => {
  const output = await openServerOutput(root, () => {})
  const dir = dirname(output.paths.stdout)
  expect(existsSync(output.paths.stdout)).toBe(true)
  expect(existsSync(output.paths.stderr)).toBe(true)
  expect(dirname(output.paths.stderr)).toBe(dir)
  await output.close()
}))
