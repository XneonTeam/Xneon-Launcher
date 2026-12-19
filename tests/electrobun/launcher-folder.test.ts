import { expect, test } from 'bun:test'
import { listLauncherFolder } from '../../electrobun/main/launcher-folder'
import { documentId, saveDocument } from '../../electrobun/platform/android-documents'
import { readFile, writeFile } from 'node:fs/promises'

test('Android открывает вложенный каталог и конкретный снимок, но не базу и не соседний профиль', () => {
  const base = '/data/files/xneonlauncher'
  expect(documentId(base,base)).toBe('root')
  expect(documentId(base,base+'/intents/Мир 1/saves')).toBe('root/intents/Мир 1/saves')
  expect(documentId(base,base+'/minecraft/screenshots/a.png')).toBe('root/minecraft/screenshots/a.png')
  expect(documentId(base,base+'/mc-servers/1')).toBe('root/mc-servers/1')
  for (const path of ['-2/intents','/data.db','/minecraft/../data.db','/intents/../../files']) {
    expect(() => documentId(base,base+path)).toThrow()
  }
})

test('Экспорт передаёт готовый файл, удаляет временный и не скрывает ошибку записи', async () => {
  let staged = ''
  await expect(saveDocument(import.meta.dir,'pack.zip',async file => {
    staged = file
    await writeFile(file,'abc')
  }, async file => {
    expect(await readFile(file,'utf8')).toBe('abc')
    throw new Error('no space')
  })).rejects.toThrow('no space')
  expect(await Bun.file(staged).exists()).toBe(false)
})

test('Просмотр папки лаунчера ограничен её подкаталогами', async () => {
  const root = import.meta.dir
  const entries = await listLauncherFolder(root, [])
  expect(entries).toContainEqual({name:'launcher-folder.test.ts', directory:false})
  await expect(listLauncherFolder(root, ['..'])).rejects.toThrow()
  await expect(listLauncherFolder(root, ['../..'])).rejects.toThrow()
  await expect(listLauncherFolder(root, [root])).rejects.toThrow()
})
