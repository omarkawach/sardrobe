type Pixels = Pick<ImageData, 'data' | 'width' | 'height'>

export async function cutoutPixels(file: Blob) {
  const bitmap = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx || bitmap.width < 80 || bitmap.height < 80) return null
    ctx.drawImage(bitmap, 0, 0)
    return ctx.getImageData(0, 0, bitmap.width, bitmap.height)
  } finally {
    bitmap.close()
  }
}

// Measure the silhouette relative to its own torso. The two images may
// have different padding, scales, lighting, or horizontal orientations.
function measure({ data, width, height }: Pixels) {
  const rows: { left: number; right: number; area: number; red: number; green: number; blue: number }[] = []
  for (let y = 0; y < height; y++) {
    let left = width, right = -1, area = 0, red = 0, green = 0, blue = 0
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      if (data[i + 3] < 180) continue
      left = Math.min(left, x)
      right = x
      area++
      red += data[i]
      green += data[i + 1]
      blue += data[i + 2]
    }
    if (area > width * 0.05) rows.push({ left, right, area, red, green, blue })
  }
  if (rows.length < 80) return
  const band = (a: number, b: number) => rows.slice(rows.length * a, rows.length * b)
  const middle = band(0.55, 0.76)
  const median = (region: typeof rows, edge: 'left' | 'right') =>
    region.map(row => row[edge]).sort((a, b) => a - b)[Math.floor(region.length / 2)]
  const left = median(middle, 'left'), right = median(middle, 'right')
  const span = right - left
  if (span < rows.length * 0.35 || span > rows.length * 1.05) return
  if (middle.some(row => row.area < span * 0.8)) return
  function color(region: typeof rows) {
    const area = region.reduce((n, row) => n + row.area, 0)
    return (['red', 'green', 'blue'] as const).map(key => region.reduce((n, row) => n + row[key], 0) / area)
  }
  const body = color(middle)
  const neck = band(0, 0.12)
  const collar = color(neck)
  const sleeves = band(0.135, 0.33)
  const reaches = [(left - median(sleeves, 'left')) / span, (median(sleeves, 'right') - right) / span]
  const low = Math.min(...reaches), high = Math.max(...reaches)
  return {
    body,
    span: span / rows.length,
    area: rows.reduce((n, row) => n + row.area, 0) / (width * height),
    collarCoverage: neck.reduce((n, row) => n + row.area, 0) / (span * neck.length),
    collarDifference: Math.max(...body.map((v, i) => Math.abs(collar[i] - v))),
    clipped: high > 0.21 && high < 0.68 && low < 0.05 && low > -0.19,
    complete: low > 0.15 && high < 0.65 && high - low < 0.08,
  }
}

// Return a preference only when a clear defect disappears and the main
// panel survives. Ordinary asymmetry or a contrasting collar alone is weak.
export function compareShape(current: Pixels, alternate: Pixels) {
  const a = measure(current), b = measure(alternate)
  if (!a || !b) return null
  const colorChange = Math.max(...a.body.map((v, i) => Math.abs(v - b.body[i])))
  const areaRatio = Math.min(a.area, b.area) / Math.max(a.area, b.area)
  if (areaRatio < 0.62 || colorChange > 65) return null
  if (a.clipped && b.complete) return 'alternate'
  if (b.clipped && a.complete) return 'current'
  if (colorChange > 12 || Math.abs(a.span - b.span) > 0.09 || areaRatio < 0.85) return null
  if (a.collarDifference > 48 && b.collarDifference < 20 && a.collarCoverage > b.collarCoverage + 0.07) return 'alternate'
  if (b.collarDifference > 48 && a.collarDifference < 20 && b.collarCoverage > a.collarCoverage + 0.07) return 'current'
  return null
}
