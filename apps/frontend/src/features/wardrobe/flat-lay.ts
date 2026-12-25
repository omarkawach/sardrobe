// A front-on short-sleeved top has a stable torso and at least one cuff
// projecting beyond it. All landmarks use the clothing alpha, never skin.
type Pixels = Pick<ImageData, 'data' | 'width' | 'height'>
const median = (a: number[]) => a.sort((x, y) => x - y)[a.length >> 1]
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const unit = (n: number) => Math.max(0, Math.min(1, n))

export function shirtShape({ data, width, height }: Pixels) {
  if (Math.min(width, height) < 100) return null
  const rows: { left: number; right: number; y: number }[] = []
  for (let y = 0; y < height; y++) {
    let left = 0, right = width - 1
    const start = y * width * 4 + 3
    while (left < width && data[start + left * 4] < 128) left++
    while (right > left && data[start + right * 4] < 128) right--
    if (right - left > width * 0.06) rows.push({ left, right, y })
  }
  const h = rows.length
  if (h < height * 0.4 || rows[h - 1].y - rows[0].y > h * 1.02) return null
  const top = rows[0].y
  const torso = rows.slice(Math.floor(h * 0.57), Math.floor(h * 0.79))
  const left = median(torso.map(row => row.left))
  const right = median(torso.map(row => row.right))
  const span = right - left
  if (span < h * 0.37 || span > h * 0.85 ||
      torso.some(row => Math.abs(row.right - row.left - span) > span * 0.16)) return null

  const upper = rows.slice(Math.floor(h * 0.16), Math.floor(h * 0.36))
  const leftReach = left - median(upper.map(row => row.left))
  const rightReach = median(upper.map(row => row.right)) - right
  const side = leftReach > rightReach ? -1 : 1
  const reach = Math.max(leftReach, rightReach)
  if (reach < span * 0.21 || reach > span * 0.65 || Math.min(leftReach, rightReach) > reach * 0.72) return null

  const base = side === -1 ? left : right
  const cuff = rows.slice(0, Math.floor(h * 0.56)).findLastIndex(row =>
    (side === -1 ? base - row.left : row.right - base) > reach * 0.65)
  if (cuff < h * 0.28 || cuff > h * 0.51) return null
  const center = (left + right) / 2
  // Estimate tilt from the intact side. The other edge can disappear behind the phone.
  const chest = median(rows.slice(Math.floor(h * 0.49), Math.floor(h * 0.55))
    .map(row => side === -1 ? row.left + span / 2 : row.right - span / 2))
  const lean = Math.max(-0.105, Math.min(0.105, (center - chest) / (h * 0.16)))
  const axis = (y: number) => center + lean * (y - top - 0.68 * h)
  // Reject broken masks and central obstructions. Keep artwork out of the fill.
  for (let y = top + Math.floor(0.12 * h); y < top + h * 0.9; y += 4) {
    for (let x = Math.round(axis(y) - 0.27 * span); x < axis(y) + 0.27 * span; x += 4) {
      if (data[4 * (y * width + x) + 3] < 64) return null
    }
  }
  return { top, h, span, axis, lean, side, base, cuff, rows }
}

// Map the photographed panels into a front-facing, short-sleeved silhouette.
// Keep the front at source detail. Only the gaps and joins go through MI-GAN.
export function layOutShirt(source: Pixels) {
  const shape = shirtShape(source)
  if (!shape) return null
  const { top, h, span, axis, lean, side, base, cuff, rows } = shape
  const scale = Math.min(1536, h)
  const width = 2 * Math.ceil(scale * 0.56)
  const height = Math.ceil(scale * 1.02)
  const data = new Uint8ClampedArray(width * height * 4)
  const holes = new Uint8Array(width * height)
  const pixel = (x: number, y: number) =>
    4 * (Math.min(source.height - 1, Math.max(0, Math.round(y))) * source.width +
      Math.min(source.width - 1, Math.max(0, Math.round(x))))
  const alpha = (x: number, y: number) => source.data[pixel(x, y) + 3]

  // Follow the visible neckline and curved hem column by column.
  const bounds = (x: number, y: number, step: number, threshold = 96) => {
    while (y >= top && y < top + h && alpha(x, y) < threshold) y += step
    return y
  }
  const neck = axis(top)
  const hem = axis(top + h - 1)
  const sample = (to: number, x: number, y: number, shade = 1, seam = false) => {
    const from = pixel(x, y)
    for (let c = 0; c < 3; c++) data[to * 4 + c] = source.data[from + c] * shade
    data[to * 4 + 3] = 255
    holes[to] = seam || source.data[from + 3] < 24 ? 1 : 0
  }

  const half = Math.round(scale * 0.322)
  // Regularize the trim to follow a crew neck. Sample the visible ring at
  // several points so a broken edge cannot erase the stripe on one side.
  const trim = Array.from({ length: 16 }, (): number[] => [])
  for (let i = -10; i <= 10; i++) {
    const x = neck + span * 0.012 * i
    const edge = bounds(x, top, 1)
    for (let j = 0; j < 16; j++) {
      const p = pixel(x, edge + j * span * 0.002)
      if (source.data[p + 3] > 32) trim[j].push(p)
    }
  }
  const band = trim.map(points => [0, 1, 2].map(c => median(points.map(p => source.data[p + c]))))
  const trimContrast = trim.every(points => points.length >= 8) && band[12][1] - band[2][1] > 70
  for (let dx = -half; dx <= half; dx++) {
    const u = dx / half
    const q = Math.abs(u)
    const inset = Math.sqrt(Math.max(0, 1 - (q / 0.43) ** 2))
    const front = 0.017 + 0.088 * inset
    const back = 0.017 + 0.024 * inset
    const start = Math.max(back, 0.017 + 0.26 * (q - 0.43))
    const end = 0.996 - 0.016 * q * q - 0.005 * q ** 50
    const offset = u * span * 0.468
    const collar = Math.min(top + h * 0.10, bounds(neck + offset, top, 1))
    const bottom = Math.max(top + h * 0.9, bounds(hem + offset, top + h - 1, -1, 200) - 3)
    for (let y = Math.ceil(start * scale); y < end * scale; y++) {
      const v = y / scale
      const to = y * width + width / 2 + dx
      if (v < front) {
        // The inside of the collar was never visible on the wearer.
        const t = (v - back) / (front - back)
        sample(to, neck + offset, top + h * (0.15 + 0.06 * t), 0.98 - t * 0.18, t > 0.31 && t < 0.82)
        continue
      }
      // Fade out the curvature of the neckline above the printed chest.
      const reach = unit((v - 0.13) / 0.1) * unit((0.60 - v) / 0.10)
      const shift = (Math.sign(u) * Math.min(q * 0.118, (1 - q) * 0.238 + 0.026) + 0.34 * lean * unit((1 - q) / 0.32)) * span * reach
      const chest = top + h * 0.409 - lean * (offset + shift) * 0.48
      const at = top + 0.148 * h
      const sy = v < 0.205 ? mix(collar, at, (v - front) / (0.205 - front))
        : v < 0.435 ? mix(at, chest, (v - 0.205) / 0.23)
        : mix(chest, bottom, (v - 0.435) / (end - 0.435))
      const sx = axis(sy) + offset + shift
      const distance = (v - front) * (0.57 + 0.43 * inset)
      if (trimContrast && inset > 0 && distance < 0.032) {
        const j = Math.floor(unit((distance - 0.005) / 0.031) * 15)
        const rgb = band[distance < 0.005 ? 14 : j]
        for (let c = 0; c < 3; c++) data[to * 4 + c] = rgb[c]
        data[to * 4 + 3] = 255
        continue
      }
      sample(to, sx, sy)
    }
  }

  // Map the whole intact sleeve, including its actual cuff trim, to both
  // sides. The inside edge follows the armhole rather than crossing the chest.
  const edge = (i: number) => side === -1 ? rows[i].left : rows[i].right
  const outer = median(rows.slice(cuff - Math.floor(0.08 * h), cuff).map((_, i) => edge(cuff - i)))
  const inner = base + side * span * 0.097
  const cuffAt = Array.from({ length: 101 }, (_, i) => {
    const x = mix(inner, outer - side * span * 0.025, i / 100)
    const end = bounds(x, top + Math.floor(h * 0.51), -1)
    // Anchor to the existing cuff edge inside its semi-transparent fringe.
    return Math.min(end + Math.round(span * 0.009), top + h * 0.51)
  })
  const smooth = cuffAt.map((_, i) => {
    let sum = 0
    for (let k = -6; k <= 6; k++) sum += cuffAt[Math.min(100, Math.max(0, i + k))]
    return sum / 13
  })
  for (let y = Math.ceil(scale * 0.017); y < scale * 0.465; y++) {
    const v = y / scale
    const t = (v - 0.017) / 0.448
    const outside = Math.min(0.141 + 2.10 * (v - 0.017) - 2.67 * (v - 0.017) ** 2, 0.54 - (v - 0.31) * 1.40)
    const inside = Math.min(0.321, 0.138 + t * 0.265 - t * t * 0.069)
    for (let dx = Math.ceil(inside * scale); dx < outside * scale; dx++) {
      const x = dx / scale
      const along = unit((v - 0.017 + (x - 0.14) / 1.40) / 0.578)
      const across = unit((x - inside) / Math.max(0.001, 0.23 * Math.sqrt(along)))
      const position = across * 100
      const index = Math.min(99, Math.floor(position))
      const bottom = mix(smooth[index], smooth[index + 1], position - index)
      const sy = mix(top + 0.025 * h, bottom, along)
      const row = Math.min(cuff, Math.round(sy - top))
      const sx = mix(mix(neck + side * span * 0.30, inner, Math.sqrt(along)),
        mix(edge(row) - side * 0.022 * span, outer - side * 0.025 * span, along), across)
      for (const sign of [-1, 1]) {
        const to = y * width + width / 2 + sign * dx
        sample(to, sx, sy, 1, x - inside < 0.009 && v < 0.41)
      }
    }
  }
  balanceLighting(data, width, height, holes)
  continueTrim(data, holes, width, scale, half, side)
  // Slightly taper each side below the armholes, leaving the artwork alone.
  for (let y = Math.ceil(0.49 * scale); y < height; y++) {
    const inset = Math.round(scale * 0.007 * Math.sin(Math.PI * (y / scale - 0.49) / 0.51))
    if (inset <= 0) continue
    const mid = y * width + width / 2
    for (const sign of [-1, 1]) {
      for (let dx = half; dx > half - inset; dx--) {
        data[(mid + sign * dx) * 4 + 3] = 0
        holes[mid + sign * dx] = 0
      }
    }
  }
  return { data, width, height, holes }
}

// Estimate the illumination on pale, near-neutral fabric in small tiles.
// Retain fine variation and print contrast while softening large shadows.
function balanceLighting(data: Uint8ClampedArray, width: number, height: number, holes: Uint8Array) {
  const size = 18
  const field = new Float32Array(size * size)
  const count = new Uint32Array(field.length)
  let bright = 0, total = 0, pale = 0
  for (let y = 0; y < height; y += 3) {
    for (let x = 0; x < width; x += 3) {
      const i = y * width + x
      if (!data[4 * i + 3] || holes[i]) continue
      total++
      const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2]
      if (Math.min(r, g, b) < 135 || Math.max(r, g, b) - Math.min(r, g, b) > 44) continue
      const j = Math.floor(y * size / height) * size + Math.floor(x * size / width)
      field[j] += g
      count[j]++
      pale++
      if (g > 213) bright++
    }
  }
  if (bright < total * 0.16 || pale < total * 0.78) return
  for (let j = 0; j < field.length; j++) field[j] = count[j] ? field[j] / count[j] : 220
  for (let y = 0; y < height; y++) {
    const v = Math.max(0, y * size / height - 0.5)
    const row = Math.min(size - 2, Math.floor(v))
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      if (!data[i + 3]) continue
      const u = Math.max(0, x * size / width - 0.5)
      const col = Math.min(size - 2, Math.floor(u))
      const j = row * size + col
      const local = mix(mix(field[j], field[j + 1], u - col), mix(field[j + size], field[j + size + 1], u - col), v - row)
      const light = data[i + 1]
      const delta = light - local
      const weight = 0.76 - 0.45 * unit((y / height - 0.68) / 0.2)
      const value = 230 + (local - 225) * 0.16 + delta * (weight + unit((-delta - 7) / 45) * (y / height > 0.65 ? 0.45 : 1.2))
      for (let c = 0; c < 3; c++) data[i + c] = value + (data[i + c] - light) * 0.18
    }
  }
}

// Continue a horizontal trim only where both sides already contain a matching
// line. Blend back into the photographed panel above and below the trim.
function continueTrim(data: Uint8ClampedArray, holes: Uint8Array, width: number, scale: number, half: number, side: number) {
  const point = (y: number, x: number) => y * width + width / 2 + x * side
  const length = Math.round(half * 0.386)
  const first = Math.round(scale * 0.32), last = Math.round(scale * 0.51)
  const rows = new Float32Array(last + 1)
  for (let y = first; y <= last; y++) {
    let dark = 0, match = 0
    for (let dx = 0; dx < length; dx++) {
      const from = point(y, half - dx), to = point(y, dx - half)
      const light = data[4 * from + 1]
      if (light < 159) dark++
      if (light < 159 && !holes[to] && data[4 * to + 1] < 159) match++
    }
    if (dark > length * 0.45 && match > length * 0.08) rows[y] = 1
  }
  const feather = Math.max(2, Math.round(scale * 0.020))
  for (let y = first; y <= last; y++) {
    let strength = 0
    for (let dy = -feather; dy <= feather; dy++) {
      if (rows[y + dy]) strength = Math.max(strength, 1 - Math.abs(dy) / feather)
    }
    if (!strength) continue
    for (let dx = 0; dx < length; dx++) {
      const from = point(y, half - dx), to = point(y, dx - half)
      if (holes[from]) continue
      const t = unit((length - dx) / (length * 0.055)) * unit(strength * 2.3)
      if (t > 0.5) holes[to] = 0
      for (let c = 0; c < 3; c++) data[4 * to + c] = mix(data[4 * to + c], data[4 * from + c], t)
    }
  }
}
