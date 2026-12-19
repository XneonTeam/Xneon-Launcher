import { expect, test } from 'bun:test';
import { androidArtifacts } from '../src/install/android-artifacts';

test('прямой Vulkan с Turnip не зависит от OpenGL wrapper', () => {
  for (const id of ['opengles2','opengles3_mobileglues','gallium_virgl']) {
    const files = androidArtifacts(25, '3.4.1', id, [], true);
    expect(files.some(f => f.source.endsWith('/libvulkan_freedreno.so'))).toBe(true);
    expect(files.flatMap(f => f.outputs).some(o => o.entry.endsWith('/libcutils.so'))).toBe(true);
    expect(files.flatMap(f => f.outputs).some(o => o.entry.endsWith('/libzink_dri.so'))).toBe(false);
  }
});
