import { mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'

export function documentId(base: string, target: string) {
  if (!target || !path.posix.isAbsolute(target)) throw new Error('Invalid document path')
  const relative = path.posix.relative(base, target)
  if (!relative) return 'root'
  if (!['minecraft','intents','skins','themes','mc-servers','theme-media'].includes(relative.split('/')[0])) {
    throw new Error('Outside launcher documents')
  }
  return `root/${relative}`
}

export async function saveDocument(cache: string, name: string, produce: (file:string) => Promise<unknown>, publish: (file:string) => Promise<unknown>) {
  const dir = await mkdtemp(path.join(cache, 'xneon-export-'))
  try {
    const file = path.join(dir, path.basename(name))
    if (path.dirname(file) !== dir) throw new Error('Invalid export name')
    await produce(file)
    await publish(file)
  } finally {
    await rm(dir, {recursive:true, force:true})
  }
}
