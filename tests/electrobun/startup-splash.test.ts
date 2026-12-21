import { expect, test } from 'bun:test'
import { startupSplashWait } from '../../src/startup-splash'

test('Android показывает анимацию до конца, не задерживая уже готовую заставку', () => {
  expect(startupSplashWait('android', false, 100, 1100)).toBe(1800)
  expect(startupSplashWait('android', false, 100, 3000)).toBe(0)
  expect(startupSplashWait('android', false, undefined, 100)).toBe(2800)
})

test('desktop и уменьшенная анимация не задерживают запуск', () => {
  expect(startupSplashWait('desktop', false, 100, 100)).toBe(0)
  expect(startupSplashWait('android', true, 100, 100)).toBe(0)
})
