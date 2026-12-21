import { expect, test } from 'bun:test'
import { androidInstanceProfile, androidProfileDefault as defaults } from '../../lib/android-game-settings'
import { gameControls } from '../../lib/android-controls'
import { defaultControlLayout } from '../../lib/android-game-settings'
import { androidAgentArgs, androidJvm, androidOptions, disableFmlEarlyWindow, fmlConfigWithEarlyWindowDisabled, retroAssetArgs } from '../../electrobun/main/android-launch-settings'

test('RetroAuth получает индекс и хешированные объекты, а не распакованные файлы ресурсов', () => {
  const args = ['player', 'session', '--assetsDir', '/game/resources']
  expect(retroAssetArgs(args, '/game', '/cache')).toEqual([
    'player', 'session', '--assetsDir', '/cache/assets', '--assetIndex', 'pre-1.6',
  ])
  for (const dir of ['/cache/assets/virtual/legacy', '/cache/assets', '/custom/resources']) {
    const other = ['--assetsDir', dir]
    expect(retroAssetArgs(other, '/game', '/cache')).toEqual(other)
  }
})

test('профиль после повторного чтения определяет границы памяти, аргументы и CPU', () => {
  const p = androidInstanceProfile('{"memoryMode":"manual","memoryMax":"3G"}', '{"cores":2,"memoryMin":"768M"}')
  expect(androidJvm(p, '-Dtest="hello world"')).toMatchObject({memoryMin:'768M',memoryMax:'3G',jvmArgs:['-Dtest=hello world','-XX:ActiveProcessorCount=2']})
  expect(androidJvm({...p,memoryMode:'slider',memory:1536}).memoryMax).toBe('1536M')
  expect(() => androidJvm({...p,memoryMin:'4G'})).toThrow()
})

test('настройки не затирают посторонние строки, старые форматы и выбранный backend', () => {
  const raw = 'lang:ru_ru\nmaxFps:100\nguiScale:3\nenableVsync:false\nrenderDistance:12\nmipmapLevels:4\npreferredGraphicsBackend:"vulkan"\n'
  for (const version of ['1.21.4', '1.5.2']) expect(androidOptions(raw, version, defaults.graphicsApi)).toBe(raw)
  expect(androidOptions(raw, '1.21.4', 'OPENGL')).toBe(raw.replace('vulkan', 'opengl'))
  expect(androidOptions(raw, '1.21.4', undefined, 0)).toBe(raw.replace('mipmapLevels:4', 'mipmapLevels:0'))
  expect(androidOptions(raw, '1.5.2', undefined, 2)).toBe(raw)
})

test('FML early window отключается для 26.2+ без явного OpenGL', () => {
  expect(disableFmlEarlyWindow('26.4.1', 'VULKAN')).toBe(true)
  expect(disableFmlEarlyWindow('26.4.1', defaults.graphicsApi)).toBe(true)
  expect(disableFmlEarlyWindow('26.2', undefined)).toBe(true)
  expect(disableFmlEarlyWindow('26.4.1', 'OPENGL')).toBe(false)
  expect(disableFmlEarlyWindow('1.21.11', 'VULKAN')).toBe(false)
  expect(fmlConfigWithEarlyWindowDisabled('')).toBe('earlyWindowControl = false\n')
  expect(fmlConfigWithEarlyWindowDisabled('earlyWindowControl = true\nmaxThreads = -1\n')).toBe('earlyWindowControl = false\nmaxThreads = -1\n')
  expect(fmlConfigWithEarlyWindowDisabled('# c\nearlyWindowControl = false\n')).toBe('# c\nearlyWindowControl = false\n')
  expect(fmlConfigWithEarlyWindowDisabled('# c\nmaxThreads = -1\n')).toBe('earlyWindowControl = false\n# c\nmaxThreads = -1\n')
})

test('ввод из профиля попадает в игровую раскладку', () => {
  expect(gameControls(defaultControlLayout(), {...defaults,gyroscopeControl:true,slide:false,gestureControl:true})).toMatchObject({gyroscopeControl:true,slide:false,gestureControl:true})
})
test('границы аргументов: агент, свойства, парные опции и экранирование', () => {
  const raw = '-javaagent:"/data/a b.jar"="key=a b&c=d" -Dtitle="тест \\"A\\"" --add-opens java.base/java.lang=ALL-UNNAMED -Xint -ea'
  expect(androidJvm(defaults,raw).jvmArgs.slice(0,6)).toEqual(['-javaagent:/data/a b.jar=key=a b&c=d','-Dtitle=тест "A"','--add-opens','java.base/java.lang=ALL-UNNAMED','-Xint','-ea'])
  expect(() => androidJvm(defaults,'-Dtitle="oops')).toThrow()
})
for (const java of [8,17,21,25]) test(`Android Java ${java}: агенты и параметры`, () => {
  const args = androidAgentArgs(java, {path:'/a b/retro.jar',server:'ely.by'})
  expect(args.at(-1)).toBe('-javaagent:/a b/retro.jar=ely.by')
  expect(args.filter(a=>a.startsWith('--add-opens='))).toHaveLength(java===8?0:4)
  const auth = androidAgentArgs(java, undefined, {injectorPath:'/a b/auth.jar',serverUrl:'https://example.org/api/',prefetchedMetadata:'abc=='})
  expect(JSON.parse(JSON.stringify(auth))).toEqual(['-javaagent:/a b/auth.jar=https://example.org/api/','-Dauthlibinjector.side=client','-Dauthlibinjector.yggdrasil.prefetched=abc=='])
})
