import { test, expect } from 'bun:test'
import { mkdtemp, rm, appendFile, readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { OutputRelay } from '@xnlc/core'
import { androidCloseInfo, openGameOutput } from '../../electrobun/main/android-game-output'

test('Android: только явная остановка исключает ошибку 143', () => {
  expect(androidCloseInfo({stage:'stopped', code:143})).toEqual({code:143, crashed:false, stoppedByLauncher:true})
  for (const stage of ['signal', 'exited']) {
    expect(androidCloseInfo({stage, code:143})).toEqual({code:143, crashed:true, stoppedByLauncher:false})
  }
  expect(androidCloseInfo({stage:'exited', code:0}).crashed).toBe(false)
  expect(androidCloseInfo({stage:'lost'}).crashed).toBe(true)
})

test('Android: ошибка до старта JVM попадает в журнал и интерфейс ровно один раз', async () => {
  const root = await mkdtemp(join(tmpdir(), 'xn-output-'))
  try {
    const events: string[] = []
    const output = await openGameOutput(root, root, OutputRelay, (channel, text) => events.push(channel + ':' + text))
    await appendFile(output.paths.stderr, '[JNI] loading\n[AWT] init')
    await output.read()
    await output.close('SDL load failed')
    expect(events).toEqual(['minecraft:debug:[JNI] loading\n', 'minecraft:debug:[AWT] init\n', 'minecraft:debug:SDL load failed\n'])
    expect(await readFile(join(root, 'logs/xnlc-launch.log'), 'utf8')).toBe('[JNI] loading\n[AWT] init\nSDL load failed\n')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('Android: дочитывает оба потока после выхода процесса за границей 64 КиБ', async () => {
  const root = await mkdtemp(join(tmpdir(), 'xn-output-'))
  try {
    const events: string[] = []
    const output = await openGameOutput(root, root, OutputRelay, (_, text) => events.push(text))
    const line = 'x'.repeat(65535) + '🎮'
    await appendFile(output.paths.stdout, line + '\n' + line + '\nend')
    await appendFile(output.paths.stderr, '[EGL] ready\n[Renderer] done')
    await output.close()
    expect(events).toEqual([line + '\n', line + '\n', 'end\n', '[EGL] ready\n', '[Renderer] done\n'])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('Android: два потока XNLC, UTF-8 на границе чтений и хвост перед close', async () => {
  const root = await mkdtemp(join(tmpdir(), 'xn-output-'))
  try {
    const events: string[] = []
    await mkdir(join(root, 'logs'))
    await writeFile(join(root, 'logs/latest.log'), 'log4j')
    const output = await openGameOutput(root, root, OutputRelay, (channel, text) => events.push(channel + ':' + text))
    const bytes = Buffer.from('Привет 🎮\r\n')
    await appendFile(output.paths.stdout, bytes.subarray(0, 3))
    await appendFile(output.paths.stderr, 'ошибка\n')
    await output.read()
    expect(events).toEqual(['minecraft:debug:ошибка\n'])
    await appendFile(output.paths.stdout, bytes.subarray(3))
    await appendFile(output.paths.stdout, 'Session ID is private\nпоследняя')
    await appendFile(output.paths.stderr, 'java.io.FileNotFoundException: http://s3.amazonaws.com/MinecraftResources/\n  at ignored\n')
    await output.close()
    expect(events).toEqual(['minecraft:debug:ошибка\n','minecraft:data:Привет 🎮\n','minecraft:data:последняя\n'])
    const log = await readFile(join(root,'logs/xnlc-launch.log'),'utf8')
    expect(log).toContain('Привет 🎮')
    expect(log).toContain('ошибка')
    expect(log).not.toContain('private')
    expect(await readFile(join(root,'logs/latest.log'),'utf8')).toBe('log4j')
  } finally { await rm(root,{recursive:true,force:true}) }
})
