type Pixels = Pick<ImageData, 'width' | 'height' | 'data'>

// Use a distinct, consistent fabric color as additional evidence near a
// cropped neckline. Neutral or multicolored garments keep the model matte.
export function refineNeckline(source: Pixels, cutout: Pixels, hair: Uint8Array) {
  const { width: w, height: h, data } = cutout
  if (Math.min(w, h) < 100 || !hair.length) return false
  const rgb = source.data
  const top = Math.floor(h * 0.22)
  let red = 0,
    blue = 0,
    count = 0
  for (let p = top * w; p < w * h * 0.8; p += 3) {
    const i = p * 4
    if (data[i + 3] < 245) continue
    red += rgb[i] - rgb[i + 1]
    blue += rgb[i + 2] - rgb[i + 1]
    count++
  }
  const length = Math.hypot(red, blue)
  if (!count || length / count < 15) return false
  red /= length
  blue /= length
  const threshold = Math.max(10, (length / count) * 0.42)
  function fabric(p: number) {
    const i = 4 * p
    const dr = rgb[i] - rgb[i + 1],
      db = rgb[i + 2] - rgb[i + 1]
    return (
      rgb[i + 3] > 128 &&
      dr * red + db * blue > threshold &&
      Math.abs(dr * blue - db * red) < (length / count) * 0.75
    )
  }
  let consistent = 0
  for (let p = top * w; p < w * h * 0.8; p += 3) if (data[p * 4 + 3] >= 245 && fabric(p)) consistent++
  if (consistent < count * 0.88) return false

  // Follow the photographed fabric near the model boundary. Leave
  // enclosed buttons and stitching alone.
  const radiusPx = Math.max(2, Math.round(h * 0.018))
  const visible = new Uint8Array(w * h)
  const line = new Int32Array(w).fill(top)
  const alpha = (x: number, y: number) => data[4 * (y * w + x) + 3]
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x
      if (!fabric(p)) continue
      if (
        alpha(x, y) < 128 &&
        !alpha(Math.max(0, x - radiusPx), y) &&
        !alpha(Math.min(w - 1, x + radiusPx), y) &&
        !alpha(x, Math.max(0, y - radiusPx)) &&
        !alpha(x, Math.min(h - 1, y + radiusPx))
      )
        continue
      visible[p] = 1
      if (y < top && line[x] === top && fabric(p + w)) line[x] = y
    }
  // Only remove colors connected to the exterior. A button or a
  // contrasting pocket surrounded by cloth stays part of the shirt.
  const queue = new Int32Array(w * h)
  let countOutside = 0
  function visit(p: number) {
    if (visible[p]) return
    visible[p] = 2
    queue[countOutside++] = p
  }
  for (let x = 0; x < w; x++) {
    visit(x)
    visit((h - 1) * w + x)
  }
  for (let y = 0; y < h; y++) {
    visit(y * w)
    visit(y * w + w - 1)
  }
  for (let j = 0; j < countOutside; j++) {
    const p = queue[j]
    if (p % w) visit(p - 1)
    if (p % w < w - 1) visit(p + 1)
    if (p >= w) visit(p - w)
    if (p < w * (h - 1)) visit(p + w)
  }
  let removed = 0
  for (let p = 0; p < visible.length; p++) if (visible[p] === 2 && data[p * 4 + 3] > 128) removed++
  if (removed > w * h * 0.07) return false
  for (let p = 0; p < visible.length; p++) {
    const i = 4 * p
    if (visible[p] === 2) data[i + 3] = 0
    if (visible[p] === 1) {
      data[i] = rgb[i]
      data[i + 1] = rgb[i + 1]
      data[i + 2] = rgb[i + 2]
      data[i + 3] = rgb[i + 3]
    }
  }
  const repaired = fillShoulder(cutout, line, hair, top)
  // Antialias the new edge without drawing background colors into it.
  for (let p = w + 1; p < visible.length - w - 1; p++) {
    const i = 4 * p + 3
    if (data[i] !== 255 || p % w === 0 || p % w === w - 1) continue
    let neighbors = 0
    for (const d of [-w, w, -1, 1]) if (!data[i + d * 4]) neighbors++
    if (neighbors) data[i] = 255 - neighbors * 42
  }
  return repaired
}

function fillShoulder(cutout: Pixels, line: Int32Array, hair: Uint8Array, top: number) {
  const { data, width: w, height: h } = cutout
  const side = Math.sqrt(hair.length)
  // A shallow dip with hair above it and continuous fabric on both
  // sides is repairable. Do not bridge a neck opening or an image edge.
  const radius = Math.floor(w * 0.14)
  let best = 0,
    left = 0,
    right = 0
  for (let x = 1; x < w - 1; x++) {
    const y = line[x]
    if (y >= top || y < h * 0.025) continue
    const row = Math.floor(((y - Math.round(h * 0.015)) * side) / h)
    const column = Math.floor((x * side) / w)
    if (!hair[row * side + column] && !hair[Math.max(0, row - 6) * side + column]) continue
    let l = x,
      r = x
    for (let j = 1; j <= radius; j++) {
      if (x >= j && line[x - j] < line[l]) l = x - j
      if (x + j < w && line[x + j] < line[r]) r = x + j
    }
    const depth = y - Math.max(line[l], line[r])
    if (depth <= best || depth < h * 0.018 || depth > h * 0.105 || r - l < w * 0.04 || r - l > w * 0.23) continue
    best = depth
    left = l
    right = r
  }
  if (!best) return false
  let total = 0,
    covered = 0
  for (let x = left + 1; x < right; x++) {
    const edge = Math.round(line[left] + ((line[right] - line[left]) * (x - left)) / (right - left))
    if (line[x] >= top || line[x] - edge > h * 0.12) return false
    for (let y = edge; y < line[x]; y++) {
      if (data[(y * w + x) * 4 + 3]) continue
      total++
      const row = Math.floor((y * side) / h)
      const column = Math.floor((x * side) / w)
      if (hair[row * side + column] || hair[Math.max(0, row - 4) * side + column]) covered++
    }
  }
  if (total < 10 || covered < total * 0.5) return false
  // Continue photographed folds into the small occluded region.
  // Sample just below the hair, following the tilt of the collar.
  let bottom = 0
  for (let x = left; x <= right; x++) bottom = Math.max(bottom, line[x])
  const base = bottom + Math.round(0.032 * h)
  const slope = (left + right > w ? 1 : -1) * 0.2
  // Only commit a complete repair. A missing donor leaves the isolated garment intact.
  const patch = data.slice(0, top * w * 4)
  for (let x = left + 1; x < right; x++) {
    const edge = Math.round(line[left] + ((line[right] - line[left]) * (x - left)) / (right - left))
    const end = Math.min(top, line[x] + Math.min(x - left, right - x, Math.round(0.031 * h)))
    for (let y = edge; y < end; y++) {
      const distance = end - y
      const sy = base + Math.floor(distance * 0.5)
      const sx = Math.round(x - (sy - y) * slope)
      const p = 4 * (y * w + x)
      const q = 4 * (sy * w + sx)
      const blend = Math.min(1, distance / (h * 0.018), (x - left) / 5, (right - x) / 5)
      if (sx < 0 || sx >= w || sy >= h || data[q + 3] < 240) return false
      for (let c = 0; c < 3; c++)
        patch[p + c] = data[p + 3] < 128 ? data[q + c] : data[q + c] * blend + data[p + c] * (1 - blend)
      patch[p + 3] = 255
    }
  }
  data.set(patch)
  return true
}
