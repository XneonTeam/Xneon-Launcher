import { expect, test } from 'bun:test'
import { androidVersionCode } from '../../lib/android-version'

test('Android upgrades progress from previews to stable and to the next patch', () => {
  const versions = ['1.0.9-pre1', '1.0.9-pre2', '1.0.9-beta1', '1.0.9-beta2', '1.0.9', '1.0.10-pre1']
  const codes = versions.map(androidVersionCode)
  expect(codes[0]).toBeGreaterThan(10009)
  expect(codes.every((code, index) => index === 0 || code > codes[index - 1])).toBe(true)
})

test('Android version codes reject invalid versions and slot overflow', () => {
  for (const version of ['1.0.9-rc1', '1.0.9-pre0', '1.0.9-pre50', '1.0.1000', '21.0.0']) {
    expect(() => androidVersionCode(version)).toThrow()
  }
})
