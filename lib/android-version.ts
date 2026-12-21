/** Код APK: 100 позиций на патч, включая pre, beta и стабильный выпуск. */
export function androidVersionCode(version: string): number {
  const match = /^(0|[1-9]\d?)\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})(?:-(pre|beta)([1-9]\d?))?$/.exec(version)
  if (!match) throw new Error(`Unsupported Android release version: ${version}`)
  const [, major, minor, patch, channel, number] = match
  const sequence = Number(number)
  const code = 10_000_000 + (Number(major) * 1_000_000 + Number(minor) * 1000 + Number(patch)) * 100
  const slot = channel === 'pre' ? sequence : channel === 'beta' ? 49 + sequence : 99
  if ((channel && sequence > 49) || code + slot > 2_100_000_000) {
    throw new Error(`Android release version is out of range: ${version}`)
  }
  return code + slot
}
