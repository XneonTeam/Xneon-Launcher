import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

test('прямой Vulkan использует TextureView и сообщает SDL об изменении размера', () => {
  const source = readFileSync('android/runtime/java/org/xneon/launcher/GameActivity.kt', 'utf8')
  expect(source).toContain('optBoolean("textureSurface")')
  expect(source).toContain('TextureView(this)')
  expect(source).toContain('setDefaultBufferSize')
  expect(source).toContain('onSurfaceTextureDestroyed')
  expect(source).toContain('nativeResize')
})
