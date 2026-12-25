import { filterRegions } from './mask-regions'

export type WearerEvidence = 'neck' | 'upper' | 'sides'

type Image = Pick<ImageData, 'data' | 'width' | 'height'>

// Transparent does not necessarily mean garment-only. Use the original
// alpha as an upper bound, including where the wearer model missed cloth.
export function precutPlan(image: Image, evidence?: WearerEvidence) {
  const { data, width, height } = image
  function band(start: number, end: number, left = 0, right = 1) {
    let count = 0,
      neutral = 0,
      warm = 0,
      light = 0,
      dark = 0,
      tint = 0
    const x0 = Math.floor(width * left),
      x1 = Math.floor(width * right)
    const y0 = Math.floor(height * start),
      y1 = Math.floor(height * end)
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const p = (y * width + x) * 4
        if (data[p + 3] < 128) continue
        const diff = data[p] - data[p + 2]
        tint += diff
        if (Math.abs(diff) < 6) neutral++
        if (diff > 8) warm++
        if (data[p + 1] > 135) light++
        if (data[p + 1] < 65) dark++
        count++
      }
    const total = Math.max(count, 1)
    return {
      area: count / ((x1 - x0) * (y1 - y0)),
      warm: warm / total,
      neutral: neutral / total,
      light: light / total,
      dark: dark / total,
      tint: tint / total,
    }
  }
  const body = band(0.32, 0.64)
  const top = band(0, 0.05)
  const hem = band(0.96, 1)
  const neck = band(0, 0.05, 0.39, 0.61)
  const apex = band(0, 0.245)
  const form =
    top.area > 0.06 &&
    top.area < 0.29 &&
    neck.area > 0.4 &&
    neck.neutral > 0.6 &&
    body.warm > 0.7 &&
    body.light > 0.8 &&
    hem.neutral > 0.4 &&
    hem.area > 0.42
  const hanger =
    body.dark > 0.9 &&
    band(0, 0.195).area < 0.06 &&
    apex.light > 0.2 &&
    apex.area > 0.006 &&
    band(0.265, 0.42).area > 0.3
  const sides = evidence === 'sides' && body.warm > 0.7 && top.neutral > 0.2 && top.area > 0.55
  const layered = evidence === 'upper' && body.warm > 0.7 && body.light > 0.7 && hem.neutral > 0.4
  const collar = evidence === 'neck' && body.warm > 0.8 && body.light < 0.2 && body.tint > 25
  if (!form && !hanger && !sides && !layered && !collar) return null

  return { form, hanger, sides, layered, collar }
}

export function trimPrecut(image: Image, evidence?: WearerEvidence) {
  const plan = precutPlan(image, evidence)
  if (!plan) return null
  const { width, height, data } = image
  const { form, hanger, sides, layered, collar } = plan
  const pixels = width * height
  const keep = new Uint8Array(pixels)
  let area = 0
  for (let i = 0; i < pixels; i++) {
    const p = i * 4
    if (data[p + 3] < 100) continue
    area++
    const x = (i % width) / width,
      y = i / pixels
    const r = data[p],
      g = data[p + 1],
      b = data[p + 2]
    const warmth = r - b,
      red = r - g
    if (form && ((y < 0.22 && Math.abs(x - 0.5) < 0.105 && warmth < 8) || (y > 0.86 && (warmth < 7 || g < 120))))
      continue
    if (hanger && y < 0.28 && g > 65) continue
    if (collar && y < 0.32 && Math.abs(x - 0.5) < 0.275) {
      if (g > 125 || g < 35 || red > 28 || g - b < 22) continue
      if (y < 0.065 && (red > 21 || g < 60)) continue
    }
    if (layered) {
      if ((y < 0.19 && g < 156) || (y < 0.25 && warmth > 42)) continue
      if (y > 0.76 && (warmth < 11 || red > 15 || g < 145)) continue
    }
    if (sides) {
      if (y < 0.41 && (warmth < 10 || g > 202 || red > 20 || g < 38 || x < 0.185 || x > 0.81)) continue
      if (y > 0.95 && (warmth > 34 || red > 17)) continue
    }
    keep[i] = 1
  }
  const queue = new Int32Array(pixels)
  const retained = filterRegions(keep, width, queue, area * 0.035, 1)
  if (retained < area * 0.61 || retained > area * 0.996) return null
  filterRegions(keep, width, queue, area * 0.015, 0)
  // Clip thin residual strands only in the bands being edited.
  for (let y = 0; y < height; y++) {
    if (hanger || (!sides && y >= height * 0.12 && y <= height * 0.8)) continue
    const row = y * width
    for (let x = 0; x < width;) {
      if (!keep[row + x]) {
        x++
        continue
      }
      const start = x
      while (x < width && keep[row + x]) x++
      if (x - start < width * (sides && y > height * 0.95 ? 0.095 : 0.036)) keep.fill(0, row + start, row + x)
    }
  }
  // Bridge only short interruptions, sampling the covered edge from
  // the same panel. Do not manufacture cloth beyond the source alpha.
  if (layered || sides || collar) {
    const across = !sides
    const length = across ? width : Math.floor(height * 0.6)
    const depth = across ? height : width
    const at = (u: number, v: number) => (across ? v * width + u : u * width + v)
    const edge = new Int32Array(length).fill(depth)
    for (let u = 0; u < length; u++) {
      for (let v = 0; v < depth; v++)
        if (keep[at(u, v)]) {
          edge[u] = v
          break
        }
    }
    // In the upper band, follow the line joining the last two visible
    // shoulder points. A deep V-neck is an opening, not a missing patch.
    const corrected = edge.slice()
    if (across) {
      const reach = Math.round(length * 0.2)
      for (let u = 1; u < length - 1; u++) {
        if (edge[u] > depth * 0.128) continue
        let l = u,
          r = u
        for (let j = 1; j <= reach; j++) {
          if (u >= j && edge[u - j] < edge[l]) l = u - j
          if (u + j < length && edge[u + j] < edge[r]) r = u + j
        }
        if (l === u || r === u || r - l > length * 0.36) continue
        const target = Math.round(edge[l] + ((edge[r] - edge[l]) * (u - l)) / (r - l))
        if (edge[u] - target < depth * 0.095) corrected[u] = target
      }
    } else {
      // Estimate the outer trouser seam from above and below the hand.
      const start = Math.round(height * 0.18),
        end = Math.round(height * 0.47)
      if (Math.abs(edge[start] - edge[end]) < depth * 0.11) {
        for (let y = start; y < end; y++) {
          const x = Math.round(edge[start] + ((edge[end] - edge[start]) * (y - start)) / (end - start))
          if (Math.abs(x - edge[y]) < depth * 0.09) corrected[y] = x
        }
      }
    }
    for (let u = 0; u < length; u++) {
      const start = edge[u]
      let goal = corrected[u]
      if (layered && start < depth * 0.13) {
        // Limit abrupt changes in the shoulder slope at the end of a strand.
        for (let j = 1; j <= width * 0.08; j++) {
          if (u >= j) goal = Math.min(goal, corrected[u - j] + j)
          if (u + j < length) goal = Math.min(goal, corrected[u + j] + j)
        }
      }
      for (let v = start; v < goal; v++) keep[at(u, v)] = 0
      const repairSeam = sides && u > height * 0.205 && u < height * 0.39 && goal < depth * 0.24
      const collarBlend = layered && start > goal && start < depth * 0.13
      const limit = repairSeam
        ? Math.max(start, goal + Math.round(depth * 0.058))
        : collarBlend
          ? start + Math.round(depth * 0.021)
          : start
      for (let v = goal; v < limit; v++) {
        const i = at(u, v),
          source = at(u, limit + Math.round((limit - v) * 0.4) + Math.ceil(depth * 0.016))
        if (!keep[source] || data[i * 4 + 3] < 100) continue
        const blend =
          repairSeam && keep[i]
            ? Math.min(
                1,
                (limit - v) / (depth * 0.023),
                (u - height * 0.205) / (height * 0.014),
                (height * 0.39 - u) / (height * 0.014),
              )
            : collarBlend && keep[i]
              ? Math.min(1, (limit - v) / (depth * 0.022))
              : 1
        for (let c = 0; c < 3; c++) data[i * 4 + c] = data[source * 4 + c] * blend + data[i * 4 + c] * (1 - blend)
        keep[i] = 1
      }
    }
  }
  for (let p = 0; p < pixels; p++) {
    if (!keep[p]) data[4 * p + 3] = 0
  }
  return hanger ? 'hanger' : form ? 'mannequin' : 'wearer'
}
