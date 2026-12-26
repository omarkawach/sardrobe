import { fillFabric } from './fill-fabric'
import { mendPinholes } from './repair'
const median = (a: number[]) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)]

function sleevePlan(alpha: Uint8ClampedArray, n: number) {
  const rows: { l: number; r: number; y: number }[] = []
  for (let y = 0; y < n; y++) {
    let l = 0,
      r = n - 1
    while (l < n && alpha[y * n + l] < 128) l++
    while (r > l && alpha[y * n + r] < 128) r--
    if (r - l > n * 0.06) rows.push({ l, r, y })
  }
  const h = rows.length
  if (h < n * 0.36 || rows[h - 1].y - rows[0].y > 1.04 * h) return
  const group = (a: number, b: number) => rows.slice(Math.floor(h * a), Math.floor(h * b))
  const lower = group(0.6, 0.8),
    left = median(lower.map((r) => r.l)),
    right = median(lower.map((r) => r.r))
  const span = right - left,
    axis = left + right
  if (span < h * 0.36 || span > h * 0.94 || lower.some((row) => Math.abs(row.r - row.l - span) > span * 0.14))
    return
  // A pair of legs or separated objects is not a sleeve donor.
  for (const { y } of group(0.19, 0.81))
    for (let x = Math.round(axis / 2 - span * 0.18); x < axis / 2 + span * 0.18; x += 4)
      if (alpha[y * n + x] < 96) return
  const shoulders = group(0.03, 0.13)
  if (median(shoulders.map((row) => Math.abs(row.l + row.r - axis))) > span * 0.13) return
  const upper = group(0.06, 0.56)
  const reaches = (sign: number) => upper.map((row) => (sign < 0 ? left - row.l : row.r - right))
  const leftReach = reaches(-1),
    rightReach = reaches(1)
  const peak = (a: number[]) => a.slice().sort((x, y) => y - x)[Math.round(h * 0.03)]
  const side = peak(leftReach) > peak(rightReach) ? 1 : -1
  const donor = side === 1 ? leftReach : rightReach,
    other = side === 1 ? rightReach : leftReach
  if (peak(donor) < span * 0.16 || peak(donor) > span * 0.63 || peak(donor) - peak(other) < 0.094 * span) return
  const last = donor.findLastIndex((v) => v > span * 0.13)
  if (last < 0.1 * h || last >= upper.length - 2) return
  // Only complete a sustained clipped edge, not simply an unequal width.
  const clipped = other.filter((v, i) => donor[i] > v + span * 0.055 && donor[i] > span * 0.12)
  if (clipped.length < h * 0.05) return
  const boundary = median(clipped)
  const abrupt = clipped.filter((x) => Math.abs(x - boundary) < 0.025 * span).length >= 0.63 * clipped.length
  const inner = clipped.slice(clipped.length * 0.25, clipped.length * 0.75)
  const indented = median(inner) < 0.075 * span && peak(other) < peak(donor) * 0.65 && clipped.length > h * 0.11
  if (!abrupt && !indented) return
  return { side, axis, span, rows: upper.slice(0, Math.min(last + Math.round(h * 0.07), upper.length)) }
}

export function restoreFabric(
  rgb: Uint8ClampedArray,
  alpha: Uint8ClampedArray,
  n: number,
  outline: Uint8ClampedArray | null,
) {
  const plan = outline ? sleevePlan(outline, n) : null
  const data = new Uint8ClampedArray(rgb)
  for (let i = 0; i < alpha.length; i++) data[4 * i + 3] = alpha[i]
  let copied = 0
  if (plan) {
    const { side, axis, span, rows } = plan
    const holes = new Uint8Array(alpha.length)
    for (const { l, r, y } of rows) {
      const edge = side > 0 ? r : l,
        limit = axis - (side > 0 ? l : r)
      if ((edge - axis / 2) * side < span * 0.4 || (limit - edge) * side < 3) continue
      for (let x = edge + side; x >= 0 && x < n && (limit - x) * side >= 0; x += side) {
        const donor = axis - x
        if (donor < 0 || donor >= n) break
        const p = y * n + x,
          q = y * n + donor
        if (alpha[q] < 128 || alpha[p] >= 128) continue
        data[4 * p] = rgb[4 * q]
        data[4 * p + 1] = rgb[4 * q + 1]
        data[4 * p + 2] = rgb[4 * q + 2]
        data[4 * p + 3] = alpha[q]
        if (Math.abs(x - edge) <= 2) holes[p] = 1
        copied++
      }
    }
    // The seam already has donor pixels if an isolated edge cannot blend.
    if (copied) fillFabric({ data, holes, width: n, height: n })
  }
  const filled = mendPinholes({ data, width: n, height: n })
  if (!copied && !filled) return null
  // Transfer only newly restored pixels. Keep all existing color at the
  // original photo resolution, including lettering and garment labels.
  for (let i = 0; i < alpha.length; i++) if (data[4 * i + 3] === alpha[i]) data[4 * i + 3] = 0
  return { data, copied, filled }
}
