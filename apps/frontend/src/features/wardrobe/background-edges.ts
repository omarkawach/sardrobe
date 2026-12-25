// Estimate the background from the border, then reclassify only pixels
// supported by the observed colors. Never use a flat backdrop assumption
// for textured rooms or garments with little contrast against the backdrop.
export function backgroundColor(rgb: Uint8ClampedArray, n: number) {
  const border: number[] = []
  for (let i = 0; i < n; i += 3) border.push(i, n * (n - 1) + i, n * i, n * i + n - 1)
  const background = [0, 1, 2].map(
    (c) => border.map((i) => rgb[i * 4 + c]).sort((a, b) => a - b)[border.length >> 1],
  )
  const distance = (i: number) =>
    Math.max(
      Math.abs(rgb[i * 4] - background[0]),
      Math.abs(rgb[i * 4 + 1] - background[1]),
      Math.abs(rgb[i * 4 + 2] - background[2]),
    )
  return border.filter((i) => distance(i) < 8).length >= 0.95 * border.length ? distance : null
}
export function refineEdges(
  rgb: Uint8ClampedArray,
  alpha: Uint8ClampedArray,
  n: number,
  distance: ReturnType<typeof backgroundColor>,
) {
  if (!distance) {
    localRegions(rgb, alpha, n)
    return null
  }
  const dist = Uint8Array.from(alpha, (_, i) => distance(i))
  const on = alpha.map((x) => (x >= 128 ? 1 : 0))
  const reach = 5
  for (let y = reach; y < n - reach; y++)
    for (let x = reach; x < n - reach; x++) {
      const i = y * n + x,
        v = alpha[i]
      if (
        (v === 0 || v === 255) &&
        on[i] === on[i - reach] &&
        on[i] === on[i + reach] &&
        on[i] === on[i + reach * n] &&
        on[i] === on[i - reach * n]
      )
        continue
      const d = dist[i]
      if (v < 240 && d <= 5) alpha[i] = Math.min(v, d * 15)
      if (v >= 16 && v < 220 && d >= 32) alpha[i] = Math.max(v, Math.min(255, (d - 12) * 6))
    }

  // Measure the shirt before color expansion changes the clipped edge.
  const outline = alpha.slice()
  let solid = 0,
    low = 0
  for (let i = 0; i < alpha.length; i += 7)
    if (alpha[i] >= 235) {
      solid++
      if (dist[i] < 12) low++
    }
  if (!solid || low > solid * 0.06) {
    localRegions(rgb, alpha, n)
    return outline
  }
  const seen = new Uint8Array(alpha.length),
    queue = new Int32Array(alpha.length)
  function grow(foreground: boolean) {
    let count = 0
    for (let p = 0; p < alpha.length; p++) {
      if (foreground ? alpha[p] > 192 && dist[p] > 20 : alpha[p] < 32 && dist[p] <= 2) {
        seen[p] = 1
        queue[count++] = p
      }
    }
    for (let i = 0; i < count; i++) {
      const p = queue[i]
      if (p % n) visit(p - 1)
      if (p % n !== n - 1) visit(p + 1)
      if (p >= n) visit(p - n)
      if (p + n < alpha.length) visit(p + n)
    }
    function visit(p: number) {
      if (seen[p]) return
      if (foreground ? dist[p] < 14 : dist[p] > 2) return
      seen[p] = 1
      queue[count++] = p
      alpha[p] = foreground ? 255 : 0
    }
  }
  grow(false)
  grow(true)
  // Recover fractional coverage from nearby opaque fabric. This avoids
  // growing an opaque outline from faint antialiased color at the boundary.
  const region = alpha.slice()
  for (let y = 4; y < n - 4; y++)
    for (let x = 4; x < n - 4; x++) {
      const p = y * n + x,
        d = dist[p]
      if (d < 2 || d >= 128) continue
      if (dist[p - 2] > 4 && dist[p + 2] > 4 && dist[p - 2 * n] > 4 && dist[p + 2 * n] > 4) continue
      let signal = d
      for (let j = p - 3 * n; j <= p + 3 * n; j += n)
        for (let i = j - 3; i <= j + 3; i++) if (region[i] > 200) signal = Math.max(signal, dist[i])
      if (signal >= 14) alpha[p] = Math.min(255, Math.round((282 * d) / signal))
    }

  return outline
}

// In a non-uniform scene, infer uncertain membership only if local seeds
// strongly agree. Never extrapolate the color at the image border.
function localRegions(rgb: Uint8ClampedArray, alpha: Uint8ClampedArray, n: number) {
  const src = alpha.slice(),
    offsets: number[] = []
  for (const r of [3, 6, 10])
    for (const step of [-n - 1, -n, -n + 1, -1, 1, n - 1, n, n + 1]) offsets.push(r * step)
  for (let y = 10; y < n - 10; y++)
    for (let x = 10; x < n - 10; x++) {
      const p = y * n + x,
        a = src[p]
      if (
        (a === 0 || a === 255) &&
        src[p - 3] === a &&
        src[p + 3] === a &&
        src[p - 3 * n] === a &&
        src[p + 3 * n] === a
      )
        continue
      let fg = 1e8,
        bg = 1e8
      const i = 4 * p
      for (const k of offsets) {
        const q = p + k
        if (src[q] > 12 && src[q] < 243) continue
        const j = 4 * q
        const diff = (rgb[i] - rgb[j]) ** 2 + (rgb[i + 1] - rgb[j + 1]) ** 2 + (rgb[i + 2] - rgb[j + 2]) ** 2
        if (src[q] >= 243) fg = Math.min(fg, diff)
        else bg = Math.min(bg, diff)
      }
      if (fg === 1e8 || bg === 1e8 || Math.abs(fg - bg) < 320) continue
      if (fg < bg * 0.2) alpha[p] = Math.max(a, Math.round((255 * bg) / (fg + bg)))
      if (bg < fg * 0.2) alpha[p] = Math.min(a, Math.round((255 * bg) / (fg + bg)))
    }
}

// Store screenshots often contain a solid studio backdrop surrounded by
// unrelated UI. Look for a dominant neutral shade inside the frame.
export function studioShade(rgb: Uint8ClampedArray) {
  const counts = new Uint32Array(256)
  for (let i = rgb.length / 4; i < (rgb.length * 3) / 4; i += 4) {
    const shade = rgb[i]
    if (shade >= 232 && shade === rgb[i + 1] && shade === rgb[i + 2]) counts[shade]++
  }
  const peak = Math.max(...counts)
  return peak > (rgb.length / 8) * 0.2 ? counts.indexOf(peak) : null
}

// Remove contiguous backdrop even in narrow sleeve gaps, while preserving
// enclosed white lettering and trim. Detached controls are filtered later.
export function studioMask(rgb: Uint8ClampedArray, mask: Uint8ClampedArray, n: number, shade: number) {
  const distances = new Uint8Array(mask.length)
  const queue = new Int32Array(mask.length)
  const seen = new Uint8Array(mask.length)
  for (let i = 0; i < mask.length; i++) {
    const d = Math.max(
      Math.abs(rgb[4 * i] - shade),
      Math.abs(rgb[4 * i + 1] - shade),
      Math.abs(rgb[4 * i + 2] - shade),
    )
    distances[i] = d
    if (mask[i] >= 65 && d >= 14) mask[i] = 255
  }
  // Restore low-confidence stripes enclosed by the subject. Use actual
  // photo color and never bridge a run of the studio backdrop.
  for (let x = 0; x < n; x++) {
    let last = -1
    for (let y = 0; y < n; y++) {
      const i = y * n + x
      if (distances[i] <= 8) {
        last = -1
        continue
      }
      if (mask[i] < 192) continue
      if (last >= 0 && y - last <= n * 0.07) {
        for (let j = last + 1; j < y; j++) mask[j * n + x] = 255
      }
      last = y
    }
  }
  // Trace each region of the exact studio color. Where the prediction
  // seals a gap, require a long, narrow channel so a white logo survives.
  for (let start = 0; start < mask.length; start++) {
    if (seen[start] || distances[start] > 2) continue
    let count = 0
    let top = n,
      bottom = 0,
      left = n,
      right = 0,
      background = false
    const visit = (i: number) => {
      if (seen[i] || distances[i] > 5) return
      seen[i] = 1
      queue[count++] = i
    }
    visit(start)
    for (let j = 0; j < count; j++) {
      const i = queue[j],
        x = i % n,
        y = Math.floor(i / n)
      if (mask[i] < 32) background = true
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
      if (x) visit(i - 1)
      if (x < n - 1) visit(i + 1)
      if (y) visit(i - n)
      if (y < n - 1) visit(i + n)
    }
    const channel = bottom - top > Math.max(n * 0.12, 2 * (right - left))
    if (!background && !channel) continue
    for (let j = 0; j < count; j++) {
      const i = queue[j]
      mask[i] = Math.min(mask[i], Math.max(0, distances[i] - 2) * 24)
    }
  }
}

// A studio shadow can attach to the subject at the center while floating
// below it at either end. Require a broad, level base and visible gaps at
// both ends before fading the neutral gradient back to transparency.
export function softenShadow(pixels: Uint8ClampedArray, matte: ImageData, shade: number) {
  const { data, width, height } = matte
  const stride = width * 4
  let bottom = data.length - 1
  while (bottom > 0 && data[bottom] < 128) bottom -= 4
  const row = Math.floor(bottom / stride)
  const depth = Math.round(width * 0.03)
  if (depth < 3 || row < depth * 2 || row >= height - 1) return
  const bottomRun = new Int32Array(width).fill(-1)
  let base = 0,
    left = 0,
    right = 0
  for (let x = 0; x < width; x++) {
    let y = row
    const a = 4 * x + 3
    while (y > row - depth && data[y * stride + a] < 128) y--
    if (y <= row - depth) continue
    base++
    bottomRun[x] = y
    while (y > row - depth && data[y * stride + a] >= 128) y--
    if (y <= row - depth) continue
    while (y > row - depth * 2 && data[y * stride + a] < 128) y--
    if (y <= row - depth * 2) continue
    if (x < width * 0.33) left++
    if (x > width * 0.67) right++
  }
  if (base < width * 0.55 || Math.min(left, right) < width * 0.025) return
  for (let x = 0; x < width; x++) {
    const end = bottomRun[x]
    if (end < 0) continue
    // Include antialiased pixels just below the detected shadow.
    for (let y = Math.min(height - 1, end + 3); y > row - depth; y--) {
      const p = y * stride + x * 4
      if (!data[p + 3]) {
        if (y > end) continue
        break
      }
      const r = pixels[p],
        g = pixels[p + 1],
        b = pixels[p + 2]
      if (Math.max(r, g, b) - Math.min(r, g, b) > 5 || r < shade * 0.25) break
      data[p + 3] = Math.min(data[p + 3], Math.max(0, shade - r) * 0.45)
    }
  }
}
