type Image = Pick<ImageData, 'data' | 'width' | 'height'>

function ease(t: number) {
  const x = Math.max(0, Math.min(1, t))
  return x * x * (3 - 2 * x)
}

// Track each outside seam independently. Sample along the leg rather than
// across a pleat, fading into the original at both ends of the obstruction.
export function mendSides({ width: w, height: h, data }: Image, keep: Uint8Array) {
  const start = Math.round(h * 0.15)
  const end = Math.round(h * 0.46)
  const depth = Math.round(w * 0.12)
  if (depth < 5 || end - start < 10) return
  for (const side of [1, -1]) {
    const at = (x: number, y: number) => (side === 1 ? y * w + x : (y + 1) * w - 1 - x)
    const edge = (y: number) => {
      let x = 0
      while (x < w && !keep[at(x, y)]) x++
      return x
    }
    const a = edge(start),
      b = edge(end)
    if (Math.max(a, b) > w * 0.26 || Math.abs(a - b) > w * 0.11) continue
    for (let y = start; y < end; y++) {
      const t = (y - start) / (end - start)
      const x = Math.round(a + t * (b - a) * ease(t / 0.2))
      const current = edge(y)
      if (Math.abs(current - x) > w * 0.09) continue
      const donorY = end + Math.round((y - start) * 0.61)
      const donorX = edge(donorY)
      if (Math.abs(donorX - b) > w * 0.09) continue
      for (let j = current; j < x; j++) keep[at(j, y)] = 0
      const weight = ease(t / 0.18) * ease((1 - t) / 0.22)
      for (let j = 0; j < depth; j++) {
        const p = at(x + j, y),
          q = at(donorX + j + 2, donorY)
        if (!keep[q] || data[p * 4 + 3] < 100) continue
        const blend = keep[p] ? weight * ease((1 - j / depth) / 0.5) : 1
        for (let c = 0; c < 3; c++) data[4 * p + c] += blend * (data[4 * q + c] - data[4 * p + c])
        keep[p] = 1
      }
    }
  }
}

// Look for two substantial panels either side of a tapering opening.
// Extrapolate the inside edges only where both measurements agree.
export function shapeNeck({ width: w, height: h, data }: Image, keep: Uint8Array, zip: boolean) {
  function opening(y: number) {
    let left = 0
    for (let x = 0; x < w;) {
      if (!keep[y * w + x]) {
        x++
        continue
      }
      const start = x
      while (x < w && keep[y * w + x]) x++
      if (x - start < w * 0.09) continue
      if (left > w * 0.28 && start < w * 0.74 && start - left < w * 0.3) return [left, start]
      left = x
    }
    return null
  }
  const top = Math.round(h * 0.135),
    bottom = Math.round(h * 0.185)
  const a = opening(top),
    b = opening(bottom)
  if (!a || !b || bottom - top < 5 || b[0] < a[0] || b[1] > a[1] || b[1] - b[0] >= a[1] - a[0]) return
  const slope = a.map((x, i) => (b[i] - x) / (bottom - top))
  if (slope.some((x) => Math.abs(x) > 1)) return
  const margin = Math.round(w * 0.055)
  for (let y = top - 1; y >= 0; y--) {
    const left = Math.round(a[0] + slope[0] * (y - top))
    const right = Math.round(a[1] + slope[1] * (y - top))
    if (left < margin || right > w - margin) continue
    const row = y * w
    keep.fill(0, row + left, row + right)
    // Retain the zipper teeth alongside the opening. The fabric threshold
    // alone rejects the metal and can leave the two sides uneven.
    if (zip && y >= h * 0.054) {
      for (const side of [-1, 1]) {
        const x = side === -1 ? left - 1 : right
        const depth = Math.round(h * 0.083)
        const reach = Math.min(margin * 2, Math.floor((y - h * 0.054) * 1.75))
        for (let offset = 0; offset < reach; offset++) {
          const j = x + offset * side
          if (j < 0 || j >= w || keep[row + j]) continue
          const p = (row + j) * 4
          if (data[p + 3] < 100) continue
          if (offset >= Math.ceil(w * 0.012) || data[p] - data[p + 1] > 25 || data[p + 1] < 120) {
            const source = row + j + depth * w
            if (!keep[source] || offset < 2) continue
            for (let c = 0; c < 3; c++) data[p + c] = data[4 * source + c]
          }
          keep[row + j] = 1
        }
      }
    }
  }
}

// Feather inwards. Never expose RGB from a rejected pixel or increase
// the opacity of a translucent edge.
export function softenTrim({ width: w, height: h, data }: Image, keep: Uint8Array, limit: number) {
  for (let y = 1; y < Math.min(h - 1, h * limit); y++)
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x
      if (!keep[p]) continue
      const neighbors = keep[p - 1] + keep[p + 1] + keep[p - w] + keep[p + w]
      if (neighbors === 4) continue
      const diagonal = keep[p - w - 1] + keep[p - w + 1] + keep[p + w - 1] + keep[p + w + 1]
      data[p * 4 + 3] = Math.min(data[p * 4 + 3], Math.max(0, (neighbors * 2 + diagonal - 4) * 50))
    }
}
