import { expect, test } from 'bun:test'
import { validateGraphics, androidProfile } from '../../lib/android-game-settings'
import { androidOptions } from '../../electrobun/main/android-launch-settings'

test('26.4.1: явный выбор backend сохраняет остальные split-настройки', () => {
  const raw = 'graphicsPreset:custom\npreferredGraphicsBackend:"opengl"\n'
  expect(androidOptions(raw,'26.4.1','VULKAN',0)).toBe(raw.replace('opengl','vulkan'))
})

const gpu = { gles: 0x30000, gpu: 'Adreno (TM) 619', vulkan: true, libraries: ['libgl4es_114.so'] }
test('запуск проверяет GPU, библиотеки и API независимо от фильтра UI', () => {
  const profile = androidProfile()
  expect(() => validateGraphics(gpu, profile, '1.7.10', false)).not.toThrow()
  expect(() => validateGraphics(gpu, profile, '1.21.5', false)).toThrow('1.21.4')
  expect(() => validateGraphics(gpu, profile, '26.4.1', true)).not.toThrow()
  expect(() => validateGraphics({...gpu,vulkan:false}, profile, '26.4.1', true)).toThrow('Vulkan')
  expect(() => validateGraphics(gpu, {...profile,renderer:'gallium_panfrost'}, '1.16.5', false)).toThrow('mali')
  expect(() => validateGraphics(gpu, {...profile,renderer:'gallium_virgl'}, '1.16.5', false)).toThrow('libvirgl_test_server.so')
  expect(() => validateGraphics({...gpu,gles:0x20000}, {...profile,renderer:'opengles3'}, '1.16.5', false)).toThrow('GLES')
})
