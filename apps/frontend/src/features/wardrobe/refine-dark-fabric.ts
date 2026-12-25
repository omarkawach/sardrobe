// Low-contrast cutouts need different evidence on an unbroken backdrop
// and in a room. These passes refine coverage only, never the source RGB.
type Pixels = Uint8ClampedArray
type Scene = { rgb: Pixels; alpha: Pixels; n: number; area: number }

export function refineDarkFabric(rgb: Pixels, alpha: Pixels, n: number, plain: boolean) {
  const bins = new Uint32Array(65 * 65)
  let area = 0,
    dark = 0,
    gray = 0,
    bottom = 0,
    uncertain = 0
  for (let i = 0; i < alpha.length; i++) {
    if (alpha[i] < 128) continue
    const r = rgb[i * 4],
      g = rgb[i * 4 + 1],
      b = rgb[i * 4 + 2]
    area++
    if (i >= alpha.length - n) bottom++
    if (alpha[i] < 234) uncertain++
    if (Math.max(r, g, b) < 130) dark++
    if (r === g && g === b) gray++
    // Group similar hues across shadows and folds.
    bins[(Math.round((r - g) / 8) + 32) * 65 + Math.round((b - g) / 8) + 32]++
  }
  if (area < alpha.length * 0.05 || dark < area * 0.75) return alpha
  const peak = bins.indexOf(Math.max(...bins))
  const red = (Math.floor(peak / 65) - 32) * 8
  const blue = ((peak % 65) - 32) * 8
  const scene = { rgb, alpha, n, area }
  let result: Pixels | undefined
  if (plain) {
    if (dark > 0.9 * area && rgb[1] < 110) result = clearDarkBackdrop(scene, gray)
  } else if (
    bins[peak] >= area * 0.35 &&
    (bottom >= n * 0.025 || (!bottom && uncertain > 0.09 * area && (red || blue)))
  ) {
    result = separateClutter(scene, red, blue, gray, bottom > 0)
  } else if (!bottom && dark > 0.91 * area && gray > 0.35 * area) {
    result = recoverInset(scene)
  }
  if (!result) return alpha
  soften(result, n)
  if (plain || (!bottom && uncertain > 0.09 * area)) smoothSides(result, alpha, n)
  return result
}

// For a digitally uniform backdrop, follow exact matches in from the
// outside. This opens gaps between legs without punching holes in labels.
function clearDarkBackdrop({ rgb, alpha, n, area }: Scene, gray: number) {
  const bg = rgb[1]
  const matches = (i: number) => rgb[4 * i] === rgb[0] && rgb[4 * i + 1] === bg && rgb[4 * i + 2] === rgb[2]
  for (let x = 0; x < n; x += 3) {
    if (!matches(x) || !matches(n * x) || !matches(n * x + n - 1) || !matches(alpha.length - n + x)) return
  }
  const queue = new Int32Array(alpha.length)
  const seen = new Uint8Array(alpha.length)
  const out = alpha.slice()
  let tail = 0,
    removed = 0
  function clear(i: number) {
    seen[i] = 1
    queue[tail++] = i
    if (out[i] >= 128) removed++
    out[i] = 0
  }
  function visit(i: number) {
    if (!seen[i] && matches(i)) clear(i)
  }
  clear(0)
  for (let j = 0; j < tail; j++) {
    const p = queue[j]
    if (p % n) visit(p - 1)
    if (p % n < n - 1) visit(p + 1)
    if (p >= n) visit(p - n)
    if (p < alpha.length - n) visit(p + n)
  }
  // Only trim a light fringe on a predominantly gray, dark subject.
  // Similar foreground and background values require a much narrower band.
  if (gray > 0.6 * area) {
    let darker = 0,
      lighter = 0,
      similar = 0
    for (let i = 0; i < alpha.length; i++)
      if (alpha[i] >= 128) {
        const delta = rgb[i * 4 + 1] - bg
        if (Math.abs(delta) < 12) similar++
        if (out[i] > 200 && delta < -5) darker++
        if (out[i] > 200 && delta > 5) lighter++
      }
    const close = similar > area * 0.5
    if (close || (darker > area * 0.83 && lighter < area * 0.13)) {
      let head = 0
      function extend(p: number) {
        if (!seen[p] && rgb[4 * p + 1] >= bg + (close ? 4 : -3)) clear(p)
      }
      for (let step = 0; step < (close ? 3 : 9); step++) {
        const stop = tail
        while (head < stop) {
          const p = queue[head++]
          if (p % n) extend(p - 1)
          if (p % n < n - 1) extend(p + 1)
          if (p >= n) extend(p - n)
          if (p < alpha.length - n) extend(p + n)
        }
      }
      for (let i = 0; i < alpha.length; i++) {
        if (!seen[i] && alpha[i] && Math.max(rgb[i * 4], rgb[i * 4 + 1], rgb[i * 4 + 2]) < bg + 8) out[i] = 255
      }
    }
  }
  if (removed > area * 0.01 && removed < area * 0.22) return out
}

// A contrasting inset (e.g. a heel) can disappear even though its dark
// top and lower rim survive. Recover compact, bounded runs from the photo.
function recoverInset({ rgb, alpha, n, area }: Scene) {
  const fill = new Uint8Array(alpha.length)
  let count = 0
  const light = (i: number) => Math.max(rgb[4 * i], rgb[4 * i + 1], rgb[4 * i + 2])
  for (let x = 1; x < n - 1; x++) {
    let last = -1
    for (let i = x; i < alpha.length; i += n) {
      if (alpha[i] < 128) continue
      const gap = (i - last) / n
      if (last >= 0 && gap < n * 0.13 && gap > 8) {
        let colorful = 0
        for (let j = last + n; j < i; j += n) {
          if (light(j) >= 200) {
            colorful = 0
            break
          }
          if (light(j) - Math.min(rgb[4 * j], rgb[4 * j + 1], rgb[4 * j + 2]) > 32) colorful++
        }
        if (colorful > 6)
          for (let j = last + n; j < i; j += n) {
            fill[j] = 1
            count++
          }
      }
      last = i
    }
  }
  if (count <= alpha.length * 0.002 || count >= area * 0.06) return
  const out = alpha.slice()
  for (let i = 0; i < alpha.length; i++)
    if (fill[i]) {
      out[i] = 255
      for (const step of [-1, 1]) {
        if (fill[i + step]) continue
        for (let j = i + step; Math.abs(j - i) <= 12 && Math.floor(j / n) === Math.floor(i / n); j += step) {
          if (light(j) > 188) break
          out[j] = 255
        }
      }
    }
  return out
}

// Remove tiny islands, or fill small enclosed holes (prints and trim).
function filterRegions(
  mask: Uint8Array,
  n: number,
  queue: Int32Array,
  limit: number,
  value: 0 | 1,
  original?: Pixels,
) {
  const seen = new Uint8Array(mask.length)
  let total = 0,
    tail = 0
  function visit(i: number) {
    if (!seen[i] && mask[i] === value) {
      queue[tail++] = i
      seen[i] = 1
    }
  }
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] !== value || seen[i]) continue
    tail = 0
    visit(i)
    let edge = false
    let opaque = Boolean(original)
    for (let j = 0; j < tail; j++) {
      const p = queue[j],
        x = p % n
      if (x === 0 || x === n - 1 || p < n || p >= mask.length - n) edge = true
      if (opaque && original && original[p] < 192) opaque = false
      if (x) visit(p - 1)
      if (x < n - 1) visit(p + 1)
      if (p >= n) visit(p - n)
      if (p < mask.length - n) visit(p + n)
    }
    // Preserve enclosed artwork, even a large print, when the original
    // prediction supports every pixel. Never close an open garment gap.
    if ((tail < limit || opaque) && (value || !edge)) {
      for (let j = 0; j < tail; j++) mask[queue[j]] = 1 - value
    } else total += tail
  }
  return total
}

function separateClutter(scene: Scene, red: number, blue: number, gray: number, atEdge: boolean) {
  const { rgb, alpha, n, area } = scene
  const queue = new Int32Array(alpha.length)
  const colored = Boolean(red || blue)
  const tolerance = colored ? 10 : gray > area * 0.5 ? 2 : 4
  const match = new Uint8Array(alpha.length)
  const difference = (i: number) =>
    Math.max(Math.abs(rgb[4 * i] - rgb[4 * i + 1] - red), Math.abs(rgb[4 * i + 2] - rgb[4 * i + 1] - blue))
  let sum = 0,
    count = 0
  for (let i = 0; i < alpha.length; i++)
    if (alpha[i] >= 128 && difference(i) <= 4) {
      sum += rgb[4 * i + 1]
      count++
    }
  const level = sum / count
  for (let i = 0; i < alpha.length; i++) {
    if (
      alpha[i] > 30 &&
      difference(i) <= tolerance &&
      Math.abs(rgb[4 * i + 1] - level) < Math.max(level * 0.8, 26)
    )
      match[i] = 1
  }
  const kept = filterRegions(match, n, queue, area * 0.005, 1)
  if (kept < area * 0.36) return
  // Estimate the axis from actual fabric. A low agreement can indicate
  // asymmetric clothing, a pair of shoes, or a tilted garment.
  const axes: number[] = []
  for (let y = 0; y < n; y++) {
    let left = 0,
      right = n - 1
    while (left < n && !match[y * n + left]) left++
    while (right > left && !match[y * n + right]) right--
    if (right - left > n * 0.06) axes.push(left + right)
  }
  if (axes.length < n * 0.2) return
  const axis = axes.sort((a, b) => a - b)[axes.length >> 1]
  let overlap = 0
  for (let p = 0; p < match.length; p++)
    if (match[p]) {
      const x = p % n
      if (axis >= x && axis - x < n && match[p + axis - 2 * x]) overlap++
    }
  if (overlap < kept * (atEdge ? 0.92 : 0.78)) return
  // Retain a narrow band of the original soft model boundary.
  let head = 0,
    tail = 0
  for (let i = 0; i < match.length; i++) if (match[i]) queue[tail++] = i
  function include(i: number) {
    if (!match[i] && alpha[i]) {
      queue[tail++] = i
      match[i] = 1
    }
  }
  const radius = colored ? 2 : gray > area * 0.65 ? 3 : 1
  for (let s = 0; s < radius; s++) {
    const stop = tail
    while (head < stop) {
      const p = queue[head++]
      if (p % n) include(p - 1)
      if (p % n < n - 1) include(p + 1)
      if (p >= n) include(p - n)
      if (p < match.length - n) include(p + n)
    }
  }
  filterRegions(match, n, queue, area * 0.04, 0, alpha)
  if (!atEdge) {
    // Avoid applying a handle correction to a solid item or a pair.
    let opening = 0,
      body = 0
    const center = axis >> 1
    for (let y = 0; y < n; y++) {
      const p = y * n + center
      if (match[p]) body++
      else if (
        body < n * 0.1 &&
        match.subarray(y * n, p).includes(1) &&
        match.subarray(p, (y + 1) * n).includes(1)
      )
        opening++
    }
    if (opening < n * 0.15 || body < n * 0.15) return
    bridgeStraps(scene, match, center, red, blue, level)
  }
  const out = alpha.slice()
  let removed = 0
  for (let p = 0; p < out.length; p++)
    if (out[p]) {
      const x = p % n,
        opposite = axis - x,
        q = p + opposite - x
      const supported = atEdge
        ? opposite >= 0 &&
          opposite < n &&
          (match[q] ||
            (opposite >= 4 && match[q - 4]) ||
            (opposite < n - 4 && match[q + 4]) ||
            (opposite >= 8 && match[q - 8]) ||
            (opposite < n - 8 && match[q + 8]))
        : (rgb[4 * p] - rgb[4 * p + 1]) * red + (rgb[4 * p + 2] - rgb[4 * p + 1]) * blue >= -120
      if (!match[p] || !supported) {
        if (out[p] >= 128) removed++
        out[p] = 0
      }
    }
  if (removed > area * 0.012 && removed < area * 0.48) {
    if (!atEdge) refineTrim(scene, out, red, blue, level)
    return out
  }
}

// A handle can change color at metal fittings. Connect short breaks
// between aligned strips, but never add anything outside the model mask.
function bridgeStraps(
  { rgb, alpha, n }: Scene,
  match: Uint8Array,
  center: number,
  red: number,
  blue: number,
  level: number,
) {
  const source = match.slice()
  const magnitude = Math.hypot(red, blue)
  for (let p = 0; p < match.length; p++)
    if (alpha[p] >= 180 && !source[p]) {
      const g = rgb[4 * p + 1],
        dr = rgb[4 * p] - g,
        db = rgb[4 * p + 2] - g
      const projection = dr * red + db * blue
      const shade =
        projection > 0 &&
        projection <= 1.5 * magnitude * magnitude &&
        Math.abs(dr * blue - db * red) < 10 * magnitude
      let left = 0,
        right = 0,
        above = 0,
        below = 0
      for (let j = 1; j <= 18; j++) {
        if (p % n >= j && source[p - j]) left++
        if ((p % n) + j < n && source[p + j]) right++
        if (source[p - j * n]) above++
        if (source[p + j * n]) below++
      }
      if (
        shade &&
        g < level * 1.65 &&
        alpha[p] > 236 &&
        left + right + above + below >= 10 &&
        (left + right >= 5 || below >= 10)
      )
        match[p] = 1
      if ((left && right && left + right > 14) || (above && below && above + below >= 12)) match[p] = 1
    }
  for (const [lo, hi] of [
    [0, center],
    [center, n],
  ]) {
    let last = -1,
      prevL = 0,
      prevR = 0
    for (let y = 0; y < n; y++) {
      let start = 0,
        end = -1
      for (let x = lo; x < hi;) {
        if (!match[y * n + x]) {
          x++
          continue
        }
        const l = x
        while (x < hi && match[y * n + x]) x++
        if (x - l > end - start + 1) {
          start = l
          end = x - 1
        }
      }
      if (end - start < 11) continue
      match.fill(0, y * n + lo, y * n + start)
      match.fill(0, y * n + end + 1, y * n + hi)
      if (
        last >= 0 &&
        y - last > 1 &&
        y - last <= n * 0.13 &&
        Math.abs(prevL - start) + Math.abs(prevR - end) < n * 0.14
      ) {
        for (let k = last + 1; k < y; k++) {
          const f = (k - last) / (y - last)
          const l = Math.round(prevL + f * (start - prevL)),
            r = Math.round(prevR + f * (end - prevR))
          match.fill(0, k * n + lo, k * n + hi)
          match.fill(1, k * n + l, k * n + r + 1)
        }
      }
      last = y
      prevL = start
      prevR = end
    }
  }
}

function soften(alpha: Pixels, n: number) {
  const raw = alpha.slice()
  for (let pass = 0; pass < 3; pass++) {
    if (pass) raw.set(alpha)
    for (let i = n + 1; i < alpha.length - n - 1; i++) {
      if (i % n === 0 || i % n === n - 1) continue
      const v = raw[i]
      if ((v === 255 || v === 0) && raw[i + 1] === v && raw[i - 1] === v && raw[i + n] === v && raw[i - n] === v)
        continue
      let sum = 0
      for (let j = i - n; j <= i + n; j += n) sum += raw[j - 1] + raw[j] + raw[j + 1]
      alpha[i] = sum / 6 - 64
    }
  }
}

// Compare trim against the dominant hue, allowing luminance changes.
// A similar-colored object can touch the outside of a narrow strap.
function refineTrim({ rgb, alpha, n }: Scene, out: Pixels, red: number, blue: number, level: number) {
  const original = out.slice()
  const magnitude = Math.hypot(red, blue)
  for (let i = 0; i < out.length; i++) {
    if (alpha[i] < 128 || i % n < 16 || i % n >= n - 16) continue
    const g = rgb[i * 4 + 1],
      dr = rgb[i * 4] - g,
      db = rgb[i * 4 + 2] - g
    const along = (dr * red + db * blue) / magnitude
    const across = Math.abs(dr * blue - db * red) / magnitude
    if (original[i]) {
      if (original[i - 14] && original[i + 14]) continue
      if (
        (along > 1.12 * magnitude && across > 7 && g < level * 1.45) ||
        (along > magnitude * 0.65 && g < level * 0.17)
      )
        out[i] = 0
    } else if (alpha[i] > 248 && along > 3 && along < 1.25 * magnitude && across < 7 && g < level * 1.35) {
      let nearby = 0
      for (let d = 1; d <= 16; d++) if (original[i - d] > 127 || original[i + d] > 127) nearby++
      if (nearby >= 9) out[i] = 255
    }
  }
}

// Average small steps on sustained vertical edges. Skip corners, thin
// straps and unsupported boundaries, and never grow outside the input.
function smoothSides(out: Pixels, alpha: Pixels, n: number) {
  const src = out.slice()
  const radius = 12
  for (let y = radius; y < n - radius; y++)
    for (let x = 12; x < n - 12; x++) {
      const p = y * n + x
      if (src[p] < 128) continue
      const side = src[p - 1] < 128 ? -1 : src[p + 1] < 128 ? 1 : 0
      if (!side || src[p - side * 5] < 128) continue
      let sum = 0,
        count = 0
      for (let j = -radius; j <= radius; j++) {
        const k = p + j * n
        for (let d = 0; d <= 10; d++) {
          if (src[k - d] >= 128 && src[k - d + side] < 128) {
            sum -= d
            count++
            break
          }
          if (src[k + d] >= 128 && src[k + d + side] < 128) {
            sum += d
            count++
            break
          }
        }
      }
      if (count < 20) continue
      const shift = (side * sum) / count
      if (shift < 0) for (let d = 0; d <= -shift; d++) out[p - side * d] = 255 * Math.max(0, 1 + shift + d)
      else
        for (let d = 1; d <= shift + 1; d++) {
          const i = p + side * d
          out[i] = Math.min(alpha[i], 255 * (1 + shift - d))
        }
    }
}
