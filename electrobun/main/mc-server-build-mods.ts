import { detectModSide } from "@xnlc/archives"
import { copyFile, mkdir, readdir, lstat } from "node:fs/promises"
import { join } from "node:path"

export async function copyBuildMods(root: string, stage: string, includeClient: boolean) {
  const dir = join(root, "mods")
  const stat = await lstat(dir).catch(error => {
    if (error.code !== "ENOENT") throw error
  })
  if (!stat) return
  if (!stat.isDirectory()) throw new Error("Invalid mods directory")
  let names = (await readdir(dir, { withFileTypes: true }))
    .filter(entry => entry.isFile() && /\.jar$/i.test(entry.name)).map(entry => entry.name)
  if (!names.length) return
  if (!includeClient) {
    const selected: string[] = []
    for (const name of names) {
      const result = await detectModSide(join(dir, name))
      if (result.verdict === "SERVER_ONLY" || result.verdict === "BOTH") selected.push(name)
      if (result.verdict === "ERROR") throw new Error("Cannot inspect mod: " + name)
    }
    names = selected
  }
  await mkdir(join(stage, "mods"), { recursive: true })
  for (const name of names) await copyFile(join(dir, name), join(stage, "mods", name))
}
