// Remove tiny islands, or fill small enclosed holes (prints and trim).
export function filterRegions(
  mask: Uint8Array,
  n: number,
  queue: Int32Array,
  limit: number,
  value: 0 | 1,
  original?: Uint8ClampedArray,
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
