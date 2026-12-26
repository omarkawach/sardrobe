// Inspect the cutout before the language model's smaller JPEG conversion loses
// fine label text and replaces transparent pixels with white.
export async function photoDetails(image: Blob, signal: AbortSignal) {
  const bitmap = await createImageBitmap(image)
  try {
    signal.throwIfAborted()
    const canvas = document.createElement('canvas')
    const { width, height } = bitmap
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) return
    context.drawImage(bitmap, 0, 0)
    const { data } = context.getImageData(0, 0, width, height)
    const details = inspectCutout(data, width, height)
    if (!details) return
    const { left, right, top, bottom, color } = details
    const tagWidth = Math.round((right - left) * 0.32)
    const tagHeight = Math.round(Math.min((bottom - top) * 0.1, tagWidth * 0.5))
    if (tagWidth < 40 || tagHeight < 12) return details
    const tag = document.createElement('canvas')
    tag.width = Math.min(tagWidth * 5, 1200)
    tag.height = Math.round(tag.width * tagHeight / tagWidth)
    const ctx = tag.getContext('2d')
    if (!ctx) return details
    ctx.filter = color === 'Black' ? 'grayscale(1) invert(1)' : 'grayscale(1)'
    ctx.drawImage(bitmap, (left + right - tagWidth) / 2, top, tagWidth, tagHeight, 0, 0, tag.width, tag.height)
    const label = await readTag(tag, signal).catch(() => '')
    return { ...details, label }
  } finally {
    bitmap.close()
  }
}

async function readTag(tag: HTMLCanvasElement, signal: AbortSignal) {
  const [words] = await readWords([tag], signal)
  const candidates = words.filter(word => word.confidence >= 75 && /[A-Z].*[A-Z]/.test(word.text) && /^[a-z][a-z.&'-]{1,19}[a-z]\.?$/i.test(word.text))
  return candidates.length === 1 ? candidates[0].text.replace(/\.$/, '') : ''
}

// Reuse one local OCR worker when comparing two orientations.
export async function readWords(images: HTMLCanvasElement[], signal: AbortSignal) {
  const { createWorker, OEM, PSM } = await import('tesseract.js')
  signal.throwIfAborted()
  const worker = await createWorker('eng', OEM.LSTM_ONLY, {
    workerPath: '/vendor/ocr/worker.min.js',
    corePath: '/vendor/ocr/tesseract-core-lstm.wasm.js',
    langPath: '/vendor/ocr',
  })
  try {
    signal.throwIfAborted()
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT })
    const results = []
    for (const image of images) {
      signal.throwIfAborted()
      const { data } = await worker.recognize(image, {}, { blocks: true })
      results.push(data.blocks?.flatMap(block => block.paragraphs.flatMap(p => p.lines.flatMap(line =>
        line.words.map(({ text, confidence }) => ({ text, confidence }))))) ?? [])
    }
    return results
  } finally {
    await worker.terminate()
  }
}

// Estimate fabric color on opaque pixels, ignoring background and small logos.
// Trust the model for hues outside these high-confidence ranges.
function fabricColor(red: number, green: number, blue: number) {
  const high = Math.max(red, green, blue)
  const low = Math.min(red, green, blue)
  if (red > green * 1.3 && red > blue * 1.3 && green <= blue + 4 && red < 130) return 'Burgundy'
  if (blue - red >= 12 && blue > green) return blue < 75 ? 'Navy' : 'Blue'
  if (high - low < 12) {
    if (high < 50) return 'Black'
    if (low > 205) return 'White'
    return 'Gray'
  }
  if (red > 220 && green > 140 && red - green > 35 && green - blue > 35) return 'Orange'
  if (red > green && green > blue && red - blue <= 40) {
    if (blue >= 205) return 'White'
    return red < 135 ? 'Brown' : 'Beige'
  }
  return ''
}

export function inspectCutout(data: Uint8ClampedArray, width: number, height: number) {
  const widths = new Uint32Array(height)
  const lowerEdge = new Uint32Array(width)
  const upperEdge = new Uint32Array(width).fill(height)
  const channels = Array.from({ length: 3 }, () => new Uint32Array(256))
  let top = height, bottom = 0, left = width, right = 0
  let dark = 0, light = 0, vivid = 0, total = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      if (data[i + 3] < 200) continue
      widths[y]++
      lowerEdge[x] = y
      if (upperEdge[x] === height) upperEdge[x] = y
      top = Math.min(y, top)
      bottom = y
      left = Math.min(x, left)
      right = Math.max(x, right)
      const red = data[i], green = data[i + 1], blue = data[i + 2]
      channels[0][red]++
      channels[1][green]++
      channels[2][blue]++
      const high = Math.max(red, green, blue)
      const low = Math.min(red, green, blue)
      if (high - low > 65 && high > 140) vivid++
      if (high < 58 && high - low < 16) dark++
      if (low > 202 && high - low < 25) light++
      total++
    }
  }
  if (!total) return
  const [red, green, blue] = channels.map(channel => {
    let count = 0
    return channel.findIndex(n => (count += n) >= total / 2)
  })
  const color = dark > total * 0.25 && (light > total * 0.25 || vivid > total * 0.2) ? 'Multicolor'
    : dark > total * 0.7 ? 'Black' : light > total * 0.7 ? 'White' : fabricColor(red, green, blue)
  const span = right - left + 1
  const aspect = span / (bottom - top + 1)
  const row = (fraction: number) => Math.round(top + (bottom - top) * fraction)
  const waist = widths[row(0.05)]
  const hem = widths[row(0.9)]
  // A persistent central gap between two filled legs distinguishes wide
  // trousers from a skirt. Avoid the space between sleeves and a bodice.
  let splitRows = 0
  const start = row(0.55), end = row(0.93)
  if (aspect < 0.75 && waist > span * 0.55) {
    for (let y = start; y < end; y++) {
      const opaque = (x: number) => data[(y * width + left + Math.floor(span * x)) * 4 + 3] >= 128
      if (!opaque(0.28) || !opaque(0.72)) continue
      for (let x = Math.floor(span * 0.4); x < span * 0.6; x++) {
        if (data[(y * width + left + x) * 4 + 3] < 100) {
          splitRows++
          break
        }
      }
    }
  }
  const legs = splitRows > (end - start) / 2
  const wideLeg = legs && hem > waist * 1.08 && widths[row(0.85)] >= widths[row(0.25)] * 0.95
  // Require a broad waistband and an uninterrupted flare at several heights.
  const flared = !legs && widths[row(0.02)] > span * 0.5 && waist > span * 0.5
    && widths[row(0.25)] > waist && widths[row(0.6)] > widths[row(0.25)]
    && hem > widths[row(0.6)] && hem > span * 0.9 && widths[row(0.95)] > span * 0.9
  const strap = widths[row(0.1)] < span * 0.2 && widths[row(0.25)] < span * 0.2
    && widths[row(0.7)] > span * 0.7 && aspect > 0.4
  // Compare the middle and ends of the legs, not the waistband (which can
  // be elastic). Only pass a shape on to the captioner for separated legs.
  const thigh = widths[row(0.45)]
  const calf = widths[row(0.75)]
  const tapered = legs && thigh > calf && calf > hem && hem < thigh * 0.8
  const straight = legs && Math.max(thigh, calf, hem) <= Math.min(thigh, calf, hem) * 1.1
  const legShape = tapered ? 'tapered' : straight ? 'straight' : ''
  // Trace the middle of the lower edge, away from cuffs. Ignore opaque
  // backgrounds, holes and isolated pixels when estimating the hem.
  const edge = lowerEdge.slice(left + Math.floor(span / 4), left + Math.ceil(3 * span / 4)).sort()
  const level = (q: number) => edge[Math.floor(q * edge.length)]
  const straightHem = span >= 32 && bottom - top >= 32 && total < width * height * 0.95
    && level(0.1) > row(0.7) && level(0.9) - level(0.1) <= (bottom - top) * 0.025
  // A draped top can resemble folded fabric. Require a shallow centered
  // neckline, an unbroken upper body and a sustained drop on just one side.
  const edgeAt = (values: Uint32Array, start: number, end: number, q = 0.5) => {
    const part = values.slice(left + Math.floor(span * start), left + Math.ceil(span * end)).sort()
    return part[Math.floor(part.length * q)]
  }
  const shoulder = Math.max(edgeAt(upperEdge, 0.08, 0.38, 0.15), edgeAt(upperEdge, 0.62, 0.92, 0.15))
  const neck = edgeAt(upperEdge, 0.42, 0.58)
  const lowLeft = edgeAt(lowerEdge, 0.14, 0.29)
  const lowRight = edgeAt(lowerEdge, 0.71, 0.86)
  const asymmetricTop = !legs && !flared && !strap && span >= 48 && aspect > 0.5 && aspect < 1.2
    && shoulder < row(0.04) && neck > shoulder + (bottom - top) * 0.018 && neck < row(0.14)
    && widths[row(0.25)] > span * 0.68 && widths[row(0.55)] > span * 0.75
    && Math.min(lowLeft, lowRight) > row(0.55) && Math.max(lowLeft, lowRight) > row(0.88)
    && Math.abs(lowLeft - lowRight) > (bottom - top) * 0.15
  const contrast = dark > total * 0.25 && light > total * 0.25
  return { top, bottom, left, right, color, legs, wideLeg, aspect, flared, strap, legShape, straightHem, contrast, asymmetricTop }
}
