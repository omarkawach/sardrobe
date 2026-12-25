// Optional repair uses the existing pixels only. Never infer the neckline,
// torso graphics or the shape of a missing sleeve from a single straight edge.
type Pixels = Pick<ImageData, 'width' | 'height' | 'data'>

export function mendPinholes({ data, width, height }: Pixels) {
  // Fill enclosed, narrow transparent runs only when both axes agree on color.
  const reach = Math.min(12, Math.floor(Math.min(width, height) / 100))
  let filled = 0
  const opaque = (i: number) => data[i + 3] > 245
  for (let y = reach; y < height - reach; y++) {
    let left = -1
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      if (!opaque(i)) continue
      if (left >= 0 && x - left > 1 && x - left <= reach) {
        for (let column = left + 1; column < x; column++) {
          const pixel = (y * width + column) * 4
          if (data[pixel + 3] > 12) continue
          let up = pixel
          let down = pixel
          const stride = width * 4
          while (pixel - up < reach * stride && !opaque(up)) up -= stride
          while (down - pixel < reach * stride && !opaque(down)) down += stride
          if (down - up > reach * stride || !opaque(up) || !opaque(down)) continue
          const start = i - (x - left) * 4
          const colors = [0, 1, 2].map(channel => [
            data[start + channel], data[i + channel], data[up + channel], data[down + channel],
          ])
          if (colors.some(values => Math.max(...values) - Math.min(...values) > 24)) continue
          colors.forEach(([l, r, t, b], channel) => {
            const h = l + (r - l) * (column - left) / (x - left)
            const v = t + (b - t) * (pixel - up) / (down - up)
            data[pixel + channel] = (h + v) / 2
          })
          data[pixel + 3] = 255
          filled++
        }
      }
      left = x
    }
  }
  return filled
}

export function mendSleeve({ width, height, data }: Pixels) {
  const pixel = (x: number, y: number) => (y * width + x) * 4
  const solid = (x: number, y: number) => x >= 0 && x < width && data[pixel(x, y) + 3] > 160
  const rows = Array.from({ length: height }, (_, y) => {
    let l = 0, r = width - 1
    while (l < width && !solid(l, y)) l++
    while (r > l && !solid(r, y)) r--
    return { l, r }
  })
  const torso = rows.slice(Math.floor(height * 0.55), Math.floor(height * 0.75))
  const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]
  const left = median(torso.map(row => row.l))
  const right = median(torso.map(row => row.r))
  const span = right - left
  if (span < width * 0.32 || span > width * 0.8) return false

  // Both cuffs must extend beyond a stable torso. Only repair the space
  // above a visible cuff, leaving a truly asymmetric garment alone.
  const upper = rows.slice(0, Math.floor(height / 2))
  const reach = span * 0.2
  const leftCuff = upper.findLastIndex(row => row.l < left - reach)
  const rightCuff = upper.findLastIndex(row => row.r > right + reach)
  if (Math.min(leftCuff, rightCuff) < height * 0.28 ||
      Math.max(leftCuff, rightCuff) >= upper.length - 1 ||
      Math.abs(leftCuff - rightCuff) > height * 0.12) return false
  const missing = upper.filter(({ l, r }) => l < left - reach && r > right - span * 0.12 && r < right + reach / 2).length
  const reverse = upper.filter(({ l, r }) => r > right + reach && l < left + span * 0.12 && l > left - reach / 2).length
  if (Math.max(missing, reverse) < height * 0.06) return false
  const rightGap = missing > reverse
  const cuff = rightGap ? rightCuff : leftCuff
  const opposite = rightGap ? leftCuff : rightCuff
  const neck = upper.findIndex(row => row.r - row.l > span * 0.5)
  if (neck < 0) return false
  const collar = rows[neck]!.l + rows[neck]!.r
  const centerAt = (y: number) => Math.round(collar + (left + right - collar) * (y - neck) / (cuff - neck))
  if (neck >= cuff * 0.6) return false
  const side = rightGap ? 1 : -1
  const shoulder = rightGap ? right : left
  // Estimate the lighting difference across the visible shoulders so a
  // brighter sleeve doesn't leave a sharp seam on the shaded side.
  let count = 0
  let offset = 0
  for (let y = neck; y < cuff; y += 3) {
    const center = centerAt(y)
    for (let dx = 0; dx < span * 0.18; dx += 3) {
      const x = shoulder - side * dx
      if (!solid(x, y) || !solid(center - x, y)) continue
      offset += data[pixel(x, y) + 1] - data[pixel(center - x, y) + 1]
      count++
    }
  }
  if (!count || Math.abs(offset / count) > 80) return false
  const delta = offset / count
  let added = 0
  for (let y = neck; y < cuff; y++) {
    const center = centerAt(y)
    const sourceY = Math.round(y + (opposite - cuff) * (y / cuff) ** 2)
    const edge = rightGap ? rows[y]!.r : rows[y]!.l
    if (side * (edge - center / 2) < span * 0.24) continue
    for (let x = edge + side; x >= 0 && x < width; x += side) {
      const donor = center - x
      if (donor < 0 || donor >= width || !solid(donor, sourceY)) break
      const from = pixel(donor, sourceY)
      const to = pixel(x, y)
      for (let c = 0; c < 3; c++) data[to + c] = Math.max(0, Math.min(255, data[from + c] + delta))
      data[to + 3] = data[from + 3]
      added++
    }
  }
  return added > 0
}
