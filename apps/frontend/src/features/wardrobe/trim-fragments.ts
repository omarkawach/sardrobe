type Pixels = Uint8ClampedArray

// Find narrow projections along an otherwise continuous edge. Require
// support on both sides, and a change of material at the proposed cut.
export function trimFragments(rgb: Pixels, alpha: Pixels, n: number) {
  // Only act on predominantly dark neutral or pale fabric. On patterned
  // pieces a strong color change can just be part of the design.
  let area = 0,
    dark = 0,
    pale = 0
  for (let i = 0; i < alpha.length; i++) {
    if (alpha[i] < 128) continue
    area++
    const r = rgb[4 * i],
      g = rgb[4 * i + 1],
      b = rgb[4 * i + 2]
    if (Math.max(r, g, b) - Math.min(r, g, b) > 28) continue
    if (g < 95 && Math.abs(r - b) < 14) dark++
    if (g > 160 && g < 235 && r - b > 8) pale++
  }
  if (area < n * n * 0.06 || Math.max(dark, pale) < area * 0.65) return alpha
  const out = alpha.slice()
  const span = Math.round(n * 0.13),
    pad = Math.round(n * 0.02)
  if (pad < 6) return alpha
  const lines = new Int32Array(n)
  let removed = 0
  for (const step of [1, -1, n, -n]) {
    const at = (u: number, v: number) =>
      (step < 0 ? n - 1 : 0) * Math.abs(step) + (Math.abs(step) === 1 ? u * n : u) + step * v
    for (let u = 0; u < n; u++) {
      let v = 0
      while (v < n && alpha[at(u, v)] < 90) v++
      lines[u] = v
    }
    for (let a = pad; a < n - pad; a++) {
      const left = lines[a]
      if (left >= n - pad || Math.abs(left - lines[a - pad]) > pad) continue
      if (lines[a + 2] > left - 2 && lines[a + 4] > left - 3) continue
      for (let b = a + 5; b < Math.min(n - pad, a + span); b++) {
        const right = lines[b]
        if (
          right >= n - pad ||
          Math.abs(right - left) > (b - a) * 0.55 ||
          Math.abs(right - lines[b + pad]) > pad
        )
          continue
        if (lines[b - 2] > right - 2 && lines[b - 4] > right - 3) continue
        const slope = (right - left) / (b - a)
        if (
          Math.abs(left - lines[a - pad] - slope * pad) > 4 ||
          Math.abs(lines[b + pad] - right - slope * pad) > 4
        )
          continue
        let support = 0,
          peak = 0,
          bad = false
        for (let u = a + 1; u < b; u++) {
          const v = Math.round(left + slope * (u - a)),
            depth = v - lines[u]
          if (lines[u] === 0 || depth < -1 || depth > span * 0.6) {
            bad = true
            break
          }
          peak = Math.max(peak, depth)
          if (depth < 2) continue
          const p = at(u, v + 5),
            q = at(u, v - 2)
          if (alpha[p] < 160) {
            bad = true
            break
          }
          const delta = Math.abs(rgb[4 * p + 1] - rgb[4 * q + 1])
          const tint = Math.abs(rgb[4 * p] - rgb[4 * p + 2] - rgb[4 * q] + rgb[4 * q + 2])
          if (delta > 15 || tint > 7 || alpha[q] < 120) support++
        }
        if (bad || peak < Math.max(5, (b - a) * 0.27) || support < (b - a) * 0.51) continue
        for (let u = a + 1; u < b; u++) {
          const v = Math.round(left + slope * (u - a))
          for (let k = v - 1; k >= Math.max(0, lines[u] - pad); k--) {
            const p = at(u, k)
            if (out[p] >= 128) removed++
            out[p] = 0
          }
        }
        a = b - 1
        break
      }
    }
  }
  // A narrow tail after a broad hem may reach the bottom of the photo.
  const widths = new Int32Array(n)
  for (let i = n * Math.floor(n * 0.7); i < alpha.length; i++) if (alpha[i] > 40) widths[Math.floor(i / n)]++
  for (let y = n - 1; y > n * 0.78; y--) {
    if (widths[y] > n * 0.12) break
    if (
      !widths[y] ||
      widths[y - 1] <= widths[y] * 1.12 ||
      widths[y - pad] < Math.max(n * 0.23, widths[y] * 3)
    )
      continue
    let count = 0
    for (let p = (y + 1) * n; p < alpha.length; p++) if (alpha[p] > 40) count++
    if (count > n * 0.15 && y < n - pad && (widths[n - 1] || widths[y] < n * 0.04)) {
      out.fill(0, (y + 1) * n)
      removed += count
    }
    break
  }
  return removed && removed < Math.min(n * n * 0.025, area * 0.045) ? out : alpha
}
