// The upload pipeline already decodes a thumbnail to detect transparency.
// Reuse it for inexpensive hints, even when segmentation is unavailable.
export function photoHint({ data, width, height }: Pick<ImageData, 'width' | 'height' | 'data'>): string {
  if (Math.max(width, height) < 128) return 'A larger photo will show more detail.'
  const light = new Uint8Array(width * height)
  let visible = 0
  let dark = 0
  let bright = 0
  let edges = 0
  for (let i = 0; i < light.length; i++) {
    const p = i * 4
    if (data[p + 3] < 240) continue
    visible++
    light[i] = (data[p] + 2 * data[p + 1] + data[p + 2]) / 4
    if (light[i] < 16) dark++
    if (light[i] > 248) bright++
    if (i > width && i % width && data[p - 1] >= 240 && data[p - width * 4 + 3] >= 240) {
      const contrast = 2 * light[i] - light[i - 1] - light[i - width]
      if (Math.abs(contrast) > 24) edges++
    }
  }
  if (!visible) return 'Check that the whole item is visible.'
  if (dark / visible > 0.95) return 'Try more light to show the fabric.'
  if (bright / visible > 0.97) return 'Try softer light to show the fabric.'
  if (visible > light.length * 0.9 && edges / visible < 0.001) return 'Check the focus before saving.'
  return ''
}

export function canCheckClothing(device: Navigator) {
  const { connection, deviceMemory } = device as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string }
    deviceMemory?: number
  }
  return typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined'
    && !connection?.saveData && !connection?.effectiveType?.includes('2g')
    && (deviceMemory ?? 4) >= 4 && (device.hardwareConcurrency || 4) >= 4
}
