import { trimFragments } from './trim-fragments'
import { filterRegions } from './mask-regions'

type Pixels = Uint8ClampedArray

// The network identifies the subject. Use the most common 5-bit RGB bin
// inside it to distinguish a consistent surface from a multicolored one.
function profile(rgb: Pixels, alpha: Pixels, n: number) {
  const bins = new Uint32Array(32768)
  let area = 0,
    edge = 0,
    light = 0,
    dark = 0,
    gray = 0,
    warm = 0,
    neutralBackdrop = 0,
    shaded = 0,
    exact = 0,
    peak = 0
  for (let p = 0; p < alpha.length; p++) {
    const i = 4 * p,
      r = rgb[i],
      g = rgb[i + 1],
      b = rgb[i + 2]
    if (alpha[p] < 128) {
      if (!alpha[p] && g > 218 && Math.abs(r - b) < 16) neutralBackdrop++
      continue
    }
    area++
    const bin = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)
    bins[bin]++
    if (bins[bin] > bins[peak] || (bins[bin] === bins[peak] && bin < peak)) peak = bin
    if (p < n || p >= alpha.length - n || p % n === 0 || p % n === n - 1) edge++
    if (g < 96) dark++
    if (g < 150) shaded++
    if (g > 165) light++
    if (r - b > 55 || g - b > 50) warm++
    if (Math.max(r, g, b) - Math.min(r, g, b) < 12) gray++
    if (r === rgb[0] && g === rgb[1] && b === rgb[2]) exact++
  }
  const red = (peak >> 10) * 8 + 4,
    green = ((peak >> 5) & 31) * 8 + 4,
    blue = (peak & 31) * 8 + 4
  let similar = 0
  for (let p = 0; p < alpha.length; p++)
    if (alpha[p] >= 128) {
      const i = 4 * p
      if (Math.max(Math.abs(rgb[i] - red), Math.abs(rgb[i + 1] - green), Math.abs(rgb[i + 2] - blue)) < 42)
        similar++
    }
  return {
    red,
    green,
    blue,
    area,
    edge,
    similar: similar / area,
    dark: dark / area,
    light: light / area,
    gray: gray / area,
    warm: warm / area,
    shaded: shaded / area,
    exact: exact / area,
    neutralBackdrop: neutralBackdrop / alpha.length,
  }
}
type Scene = { rgb: Pixels; alpha: Pixels; n: number; stats: ReturnType<typeof profile>; queue: Int32Array }

// A studio shadow can be significantly darker than the background.
// Trace it only from outside the garment so buttons and prints survive.
function clearShadow({ rgb, alpha, n, stats, queue }: Scene) {
  const seen = new Uint8Array(alpha.length)
  const threshold = Math.max(120, stats.green + 42)
  let count = 0,
    removed = 0
  function visit(p: number) {
    if (seen[p]) return
    if (alpha[p] >= 32 && (rgb[4 * p + 1] <= threshold || Math.abs(rgb[4 * p] - rgb[4 * p + 2]) >= 24)) return
    seen[p] = 1
    queue[count++] = p
    if (alpha[p] > 50) removed++
  }
  visit(0)
  for (let j = 0; j < count; j++) {
    const p = queue[j]
    if (p % n) visit(p - 1)
    if (p % n < n - 1) visit(p + 1)
    if (p >= n) visit(p - n)
    if (p < alpha.length - n) visit(p + n)
  }
  if (removed < stats.area * 0.018 || removed > stats.area * 0.2) return alpha
  const result = alpha.slice()
  for (let j = 0; j < count; j++) result[queue[j]] = 0
  return result
}

// A long gap between legs or under a sweater can be sealed by a few
// misclassified pixels. Preserve small details and enclosed artwork.
function onSolid({ rgb, alpha, n, stats, queue }: Scene) {
  const bg = rgb[1]
  const { green, area, similar, exact } = stats
  const pale = bg > 220 && green > 210 && similar > 0.94
  if (!pale && exact <= 0.025) return alpha
  const result = alpha.slice()
  const gap = new Uint8Array(alpha.length)
  const distance = (p: number) =>
    Math.max(Math.abs(rgb[4 * p] - rgb[0]), Math.abs(rgb[4 * p + 1] - bg), Math.abs(rgb[4 * p + 2] - rgb[2]))
  // White-on-white folds can be numerically identical to the background.
  // A large ambiguous region is insufficient evidence for cutting a gap.
  if (pale) {
    let ambiguous = 0
    for (let p = 0; p < alpha.length; p++) if (alpha[p] >= 128 && distance(p) < 3) ambiguous++
    if (ambiguous > area * 0.12) return alpha
  }
  if (exact > 0.025) {
    const tolerance = Math.max(1, Math.abs(bg - green) * 0.45)
    for (let p = 0; p < alpha.length; p++) if (alpha[p] && distance(p) <= tolerance) gap[p] = 1
    filterRegions(gap, n, queue, area * 0.01, 1)
    let removed = 0
    for (let p = 0; p < alpha.length; p++)
      if (gap[p]) {
        if (alpha[p] >= 128) removed++
        result[p] = 0
      }
    if (removed > area * 0.25) return alpha
  }
  if (pale) {
    const support = new Uint8Array(alpha.length)
    for (let i = 0; i < alpha.length; i++) if (distance(i) >= 3) support[i] = 1
    filterRegions(support, n, queue, area * 0.01, 1)
    // Demand missing interior fabric, not just a continuous thin rim.
    let added = 0,
      interior = 0
    const radius = Math.max(1, Math.round(n * 0.012))
    for (let i = 0; i < alpha.length; i++) {
      if (!support[i] || gap[i] || alpha[i] >= 128) continue
      added++
      if (
        alpha[i - radius] < 128 &&
        alpha[i + radius] < 128 &&
        alpha[i - radius * n] < 128 &&
        alpha[i + radius * n] < 128
      )
        interior++
    }
    if (added > area * 0.03 && added < area * 0.15 && interior > added * 0.04) {
      for (let i = 0; i < alpha.length; i++) if (support[i] && !gap[i] && alpha[i] < 128) result[i] = 255
    }
  }
  return result
}

// Recover a dark shoe lining, a light panel, or a low-contrast hem.
// Only grow connected pixels from the existing prediction. Reject growth
// that reaches a frame edge or changes too much of the subject.
function recoverPanel({ rgb, alpha, n, stats, queue }: Scene) {
  const { red, green, blue, area, similar, dark, warm, light, gray } = stats
  const lining = similar < 0.44 && dark > 0.2 && warm > 0.35
  const highlight = similar < 0.44 && light > 0.24 && warm > 0.32 && dark < 0.05 && red < blue
  const deep = similar > 0.975 && green < 32
  const cream = green > 175 && similar > 0.89 && light < 0.98 && gray < 0.5 && red > blue && red - blue <= 24
  if (!lining && !highlight && !deep && !cream) return alpha
  const candidates = new Uint8Array(alpha.length)
  for (let i = 0; i < alpha.length; i++) {
    const tint = rgb[4 * i] - rgb[4 * i + 2],
      shade = rgb[4 * i + 1]
    const drift = Math.abs(tint - red + blue)
    const match = lining
      ? shade < 65
      : highlight
        ? shade > 170 && tint < 8
        : deep
          ? shade < green + 32 && drift < 7
          : drift < 17 && Math.abs(shade - green) < 61
    if (match) candidates[i] = 1
  }
  filterRegions(candidates, n, queue, area * 0.02, 1)
  let tail = 0,
    head = 0
  for (let i = 0; i < alpha.length; i++)
    if (candidates[i] && alpha[i] >= 128) {
      candidates[i] = 2
      queue[tail++] = i
    }
  const seeds = tail
  let upper = false,
    edge = false
  function include(p: number) {
    if (candidates[p] !== 1) return
    if (p < n || p >= alpha.length - n || !(p % n) || p % n === n - 1) edge = true
    if (p < alpha.length * 0.35) upper = true
    candidates[p] = 2
    queue[tail++] = p
  }
  const radius = lining ? 70 : highlight ? 60 : 25
  for (let step = 0; step < radius && head < tail && !edge; step++) {
    const stop = tail
    while (head < stop) {
      const p = queue[head++]
      if (p % n) include(p - 1)
      if (p % n < n - 1) include(p + 1)
      if (p >= n) include(p - n)
      if (p < alpha.length - n) include(p + n)
    }
  }
  const growth = (tail - seeds) / area
  if (
    edge ||
    (deep && (!upper || growth < 0.018)) ||
    growth <= 0.012 ||
    growth >= (lining || highlight ? 0.22 : 0.052)
  )
    return alpha
  const out = alpha.slice()
  for (let j = 0; j < tail; j++) out[queue[j]] = 255
  return out
}

function trimFoot({ rgb, alpha, n, stats, queue }: Scene) {
  const seen = new Uint8Array(alpha.length)
  let count = 0
  for (let i = alpha.length - n; i < alpha.length; i++)
    if (alpha[i] > 100) {
      seen[i] = 1
      queue[count++] = i
    }
  function visit(p: number) {
    if (!seen[p] && alpha[p] && Math.abs(rgb[4 * p + 1] - stats.green) > stats.green * 0.45) {
      queue[count++] = p
      seen[p] = 1
    }
  }
  for (let j = 0; j < count; j++) {
    const p = queue[j]
    if (p % n) visit(p - 1)
    if (p % n < n - 1) visit(p + 1)
    if (p >= n) visit(p - n)
  }
  if (count < stats.area * 0.003 || count > stats.area * 0.12) return alpha
  const out = alpha.slice()
  for (let i = 0; i < count; i++) out[queue[i]] = 0
  return out
}

function onTexture(scene: Scene) {
  const { rgb, alpha, n, stats, queue } = scene
  const { red, green, blue, area, edge, similar, dark, light, gray, warm } = stats
  // Require clear evidence of a dominant fabric and a contrasting
  // intrusion. Avoid recoloring or rebuilding a patterned garment.
  const pale =
    green > 170 &&
    similar > 0.61 &&
    light > 0.65 &&
    (green - blue > -30 || edge > 8) &&
    ((dark > 0.025 && similar > 0.73) || (warm > 0.06 && similar < 0.9) || edge > 8)
  const neutral = gray > 0.75 && green < 145 && similar > 0.56 && warm > 0.004 && (green > 38 || edge > 8)
  const slate = green < 90 && green > 30 && similar > 0.91 && blue > red && gray > 0.9
  const collar = similar > 0.97 && green < 86 && green > 38 && gray > 0.95 && red === blue
  if (!pale && !neutral && !slate && !collar) {
    if (edge > 10 && similar > 0.83 && green < 160) return trimFoot(scene)
    return recoverPanel(scene)
  }
  const match = new Uint8Array(alpha.length)
  for (let p = 0; p < alpha.length; p++)
    if (alpha[p]) {
      const r = rgb[4 * p],
        g = rgb[4 * p + 1],
        b = rgb[4 * p + 2]
      const drift = Math.abs(r - b - red + blue)
      if (collar) {
        if (p > alpha.length * 0.25 || drift < 12) match[p] = 1
        continue
      }
      if (alpha[p] <= 15) continue
      const keep = pale
        ? drift < (Math.abs(red - blue) > 32 ? 47 : 15) && g > green - 57 && g < green + 60
        : slate
          ? drift < 6 && Math.abs(g - green) < 25
          : Math.max(r, g, b) - Math.min(r, g, b) <= 11 && (g < green + 86 || (green < 60 && g < 165))
      if (keep) match[p] = 1
    }
  filterRegions(match, n, queue, area * 0.012, 1)
  filterRegions(match, n, queue, area * (collar ? 0.05 : 0.14), 0)
  const out = alpha.slice()
  let removed = 0
  for (let p = 0; p < alpha.length; p++)
    if (!match[p]) {
      if (!collar && (match[p - 1] || match[p + 1] || match[p - n] || match[p + n])) continue
      if (out[p] >= 128) removed++
      out[p] = 0
    }
  if (removed < area * (collar ? 0.0025 : 0.007) || removed > area * (collar ? 0.03 : 0.39)) return alpha
  if (edge) {
    const widths = new Uint16Array(n)
    for (let i = 0; i < out.length; i++) if (out[i] >= 128) widths[Math.floor(i / n)]++
    for (let y = n - 1; y > n * 0.75; y--) {
      if (widths[y] > n * 0.14) break
      if (widths[y] && widths[y - 2] > n * 0.2 && widths[y - 2] > widths[y] * 1.9) {
        out.fill(0, n * y)
        break
      }
    }
  }
  return out
}

export function refineScene(rgb: Pixels, alpha: Pixels, n: number, uniform: boolean, studio = false) {
  const stats = profile(rgb, alpha, n)
  if (stats.area < n * n * 0.045 || stats.area > n * n * 0.85) return alpha
  const scene = { rgb, alpha, n, stats, queue: new Int32Array(alpha.length) }
  // Dense solid-color evidence is only valid for a genuinely flat border.
  let exactBorder = uniform
  for (let x = 0; x < n; x += 3)
    for (const p of [x, n * x, n * x + n - 1, alpha.length - n + x]) {
      if (rgb[p * 4] !== rgb[0] || rgb[p * 4 + 1] !== rgb[1] || rgb[p * 4 + 2] !== rgb[2]) exactBorder = false
    }
  if (exactBorder && !studio) return onSolid(scene)
  if (
    stats.neutralBackdrop > 0.24 &&
    stats.shaded > 0.78 &&
    stats.area > alpha.length * 0.25 &&
    Math.max(stats.red, stats.green, stats.blue) - Math.min(stats.red, stats.green, stats.blue) > 12
  )
    return clearShadow(scene)
  return uniform ? alpha : trimFragments(rgb, onTexture(scene), n)
}
