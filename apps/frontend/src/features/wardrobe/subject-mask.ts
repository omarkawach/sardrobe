export function keepSubject(a: Uint8ClampedArray, n: number) {
  // Label confident 8-connected pixels. Weight components near the center more
  // heavily while keeping similarly sized paired items and their soft borders.
  const dst = new Uint8ClampedArray(a),
    labels = new Int32Array(a.length),
    q = new Int32Array(a.length)
  const scores = [0],
    areas = [0]
  let main = 0
  for (let i = 0; i < a.length; i++) {
    if (labels[i] || a[i] < 110) continue
    let score = 0,
      t = 1
    const id = scores.length
    q[0] = i
    labels[i] = id
    for (let h = 0; h < t; h++) {
      const p = q[h],
        x = p % n,
        y = (p / n) | 0,
        dx = x / n - 0.5,
        dy = y / n - 0.5
      score += a[p] * Math.max(0.05, 1 - 2.4 * dx * dx - 1.8 * dy * dy)
      for (let j = Math.max(0, y - 1); j <= Math.min(n - 1, y + 1); j++)
        for (let u = Math.max(0, x - 1); u <= Math.min(n - 1, x + 1); u++) {
          const s = j * n + u
          if (a[s] >= 110 && !labels[s]) {
            q[t++] = s
            labels[s] = id
          }
        }
    }
    areas[id] = t
    scores[id] = score
    if (score > scores[main]) main = id
  }
  if (main === 0) return dst
  // Protect multiple comparable pieces, such as a pair of shoes.
  const allowed = scores.map((v, i) => i === main || (v > scores[main] * 0.46 && areas[i] > areas[main] * 0.48))
  let t = 0
  for (let i = 0; i < a.length; i++) {
    if (allowed[labels[i]]) q[t++] = i
    else dst[i] = 0
  }
  // Restore two pixels of soft antialiasing around surviving components.
  for (let h = 0, stop = t, r = 0; r < 2; r++, stop = t) {
    for (; h < stop; h++) {
      const i = q[h]
      for (const p of [i - 1, i + 1, i - n, i + n]) {
        if (p < 0 || p >= a.length || dst[p] || !a[p] || a[p] >= 110 || Math.abs((i % n) - (p % n)) > 1) continue
        q[t++] = p
        dst[p] = a[p]
      }
    }
  }
  return dst
}
export function checkColors(rgb: Uint8ClampedArray, mask: Uint8ClampedArray, n: number, touchesFrame: boolean) {
  // Compare 5-bit RGB bins from confident garment and background samples.
  const a = mask.slice(),
    m = 32768,
    bg = new Int32Array(m),
    fg = new Int32Array(m),
    border = new Uint16Array(m)
  const keys = new Uint16Array(a.length)
  for (let i = 0; i < a.length; i++) {
    const key = ((rgb[4 * i] >> 3) << 10) + ((rgb[4 * i + 1] >> 3) << 5) + (rgb[4 * i + 2] >> 3)
    keys[i] = key
    if (mask[i] < 10) {
      bg[key]++
      if (i % n < n / 15 || i % n > (n * 14) / 15 || i < (n * n) / 15 || i > (n * n * 14) / 15) border[key]++
    }
    if (mask[i] > 224) fg[key]++
  }
  const policy = new Uint8Array(m)
  for (let k = 0; k < m; k++) {
    if (!bg[k] && !fg[k]) continue
    let b = bg[k] * 2,
      f = fg[k] * 2,
      e = border[k] * 2
    for (const shift of [1, 32, 1024])
      for (const d of [-shift, shift]) {
        const channel = Math.floor(k / shift) & 31
        if ((d < 0 && channel === 0) || (d > 0 && channel === 31)) continue
        const j = k + d
        if (j < 0 || j >= m) continue
        b += bg[j]
        f += fg[j]
        e += border[j]
      }
    if (b > 24 && b > 1.5 * f) policy[k] = 2
    if (b > 75 && b > 2.5 * f && e > 24) policy[k] = 1
    if (f > 75 && f > 5 * b && e < 8) policy[k] = 3
  }
  for (let i = 0; i < a.length; i++) {
    const v = mask[i],
      p = policy[keys[i]]
    if (p === 1 && v > 0 && v < (touchesFrame ? 200 : 250)) a[i] = Math.min(v, 25)
    else if (p === 2 && v < 186) a[i] = Math.min(v, 65)
    else if (p === 3 && v > 68) a[i] = Math.max(v, 210)
  }
  return a
}
// Score the support for each outline from image gradients at two distances.
// Favor a boundary that aligns with sharp changes over one that cuts fabric.
function support(src: Uint8ClampedArray, a: Uint8ClampedArray, n: number) {
  let total = 0,
    count = 0
  for (let y = 3; y < n - 3; y++)
    for (let x = 3; x < n - 3; x++) {
      const i = y * n + x
      if (a[i] < 128) continue
      if (a[i + 1] >= 128 && a[i - 1] >= 128 && a[i + n] >= 128 && a[i - n] >= 128) continue
      let strongest = 0
      for (const d of [-1, 1, -n, n])
        if (a[i + d] < 128) {
          let near = 0,
            far = 0
          for (let c = 0; c < 3; c++) {
            near += Math.abs(src[i * 4 + c] - src[(i + d) * 4 + c])
            far += Math.abs(src[(i - 2 * d) * 4 + c] - src[(i + 3 * d) * 4 + c])
          }
          strongest = Math.max(strongest, Math.min(1, near / 115) * 0.6 + Math.min(1, far / 175) * 0.4)
        }
      total += strongest
      count++
    }
  return total / Math.max(1, count)
}
export function supportsOutline(
  src: Uint8ClampedArray,
  mask: Uint8ClampedArray,
  after: Uint8ClampedArray,
  n: number,
) {
  const orig = support(src, mask, n),
    result = support(src, after, n)
  // Revert broad changes unless the candidate gains edge support.
  let changed = 0,
    area = 0
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] >= 128) area++
    if (mask[i] >= 128 !== after[i] >= 128) changed++
  }
  return result + (changed < 0.04 * area ? 0.03 : 0) >= orig
}
// For cropped subjects use only the component decisions at native resolution.
// Keep the original soft matte for an eight-pixel band around the survivor.
export function protectEdges(mask: Uint8ClampedArray, cleaned: Uint8ClampedArray, n: number) {
  const out = new Uint8ClampedArray(mask),
    radius = Math.max(2, Math.round(n * 0.016)),
    near = new Uint8Array(mask.length)
  for (let y = 0; y < n; y++) {
    let last = -n
    for (let x = 0; x < n; x++) {
      const i = y * n + x
      if (cleaned[i] >= 110) last = x
      if (x - last <= radius) near[i] = 1
    }
    last = 2 * n
    for (let x = n - 1; x >= 0; x--) {
      const i = y * n + x
      if (cleaned[i] >= 110) last = x
      if (last - x <= radius) near[i] = 1
    }
  }
  for (let x = 0; x < n; x++) {
    let last = -n
    for (let y = 0; y < n; y++) {
      const i = y * n + x
      if (near[i]) last = y
      if (y - last > radius) out[i] = 0
    }
    last = 2 * n
    for (let y = n - 1; y >= 0; y--) {
      const i = y * n + x
      if (near[i]) last = y
      if (last - y <= radius) out[i] = mask[i]
    }
  }
  return out
}
