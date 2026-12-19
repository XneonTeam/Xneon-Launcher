import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'

export async function listLauncherFolder(root: string, parts: string[]) {
  if (!Array.isArray(parts)) throw new Error('Invalid folder')
  let dir = root
  for (const part of parts) {
    if (typeof part !== 'string' || !part || part === '.' || part === '..' || /[\\/\0]/.test(part)) throw new Error('Invalid folder')
    dir = join(dir, part)
    if (!(await lstat(dir)).isDirectory()) throw new Error('Not a directory')
  }
  const entries = await readdir(dir, { withFileTypes: true })
  return entries.filter(item => item.isDirectory() || item.isFile())
    .map(item => ({ name: item.name, directory: item.isDirectory() }))
    .sort((a,b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name))
}
