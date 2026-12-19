type ImageFormat = 'image/webp' | 'image/jpeg' | 'image/png'

// JPEG has no alpha. A transparent cutout would otherwise disappear into
// black around the edges of dark garments.
export function prepareBackground(ctx: CanvasRenderingContext2D, format: ImageFormat) {
  if (format !== 'image/jpeg') return
  ctx.fillStyle = '#f5f5f5'
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
}

// Decode, optionally downscale (longest edge to maxWidth, never upscale), and
// re-encode an image so tool results stay light. The source is same-origin, so
// the canvas is not tainted and toBlob succeeds.
export async function downscaleImage(source: Blob, maxWidth: number, format: ImageFormat): Promise<{ blob: Blob; width: number; height: number }> {
  const bitmap = await createImageBitmap(source)
  try {
    const scale = Math.min(1, maxWidth / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height

    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Could not get a 2D canvas context to encode the image.')
    prepareBackground(ctx, format)
    ctx.drawImage(bitmap, 0, 0, width, height)

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, format, 0.86))
    if (!blob) throw new Error('Could not encode the resized image.')

    return { blob, width, height }
  } finally {
    bitmap.close()
  }
}

// Base64-encode in chunks to avoid String.fromCharCode stack overflow on large
// byte arrays.
async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const chunkSize = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

export async function inlineImage(blob: Blob, details: object) {
  return {
    content: [
      { type: 'text', text: JSON.stringify({ ...details, mimeType: blob.type }) },
      { type: 'image', mimeType: blob.type, data: await blobToBase64(blob) },
    ],
  }
}

// Validate the entire selection before fetching. Each caller supplies its
// own scoped media resolver. Decode pieces shared between looks only once.
export async function compareCutouts<T>(
  rows: string[][], media: Map<string, T>, width: number, format: ImageFormat, signal: AbortSignal,
  load: (source: T, signal: AbortSignal) => Promise<Response>,
) {
  const ids = [...new Set(rows.flat())]
  if (ids.some(id => !media.get(id))) throw new Error('Every comparison item needs a saved cutout.')
  const canvas = document.createElement('canvas')
  const columns = Math.max(...rows.map(row => row.length))
  const label = Math.round(width * 0.055)
  const cell = Math.floor((width - label) / Math.max(columns, rows.length))
  if (cell < 16) throw new Error('Use a larger comparison width.')
  canvas.width = label + cell * columns
  canvas.height = cell * rows.length
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Image comparison unavailable.')
  ctx.fillStyle = '#efefec'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#292923'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = Math.floor(label * 0.7) + 'px sans-serif'
  rows.forEach((_, i) => {
    ctx.fillText(String(i + 1), label / 2, cell * (i + 0.5))
    if (i) ctx.fillRect(0, i * cell, canvas.width, 1)
  })

  for (let offset = 0; offset < ids.length; offset += 4) {
    signal.throwIfAborted()
    await Promise.all(ids.slice(offset, offset + 4).map(async id => {
      const response = await load(media.get(id)!, signal)
      if (!response.ok) throw new Error('Could not load a comparison image.')
      const bitmap = await createImageBitmap(await response.blob())
      try {
        const scale = (cell * 0.92) / Math.max(bitmap.width, bitmap.height)
        const w = bitmap.width * scale, h = bitmap.height * scale
        rows.forEach((row, y) => row.forEach((piece, x) => {
          if (id === piece) ctx.drawImage(bitmap, label + cell * (x + 0.5) - w / 2, cell * (y + 0.5) - h / 2, w, h)
        }))
      } finally {
        bitmap.close()
      }
    }))
  }
  signal.throwIfAborted()
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, format, 0.88))
  if (!blob) throw new Error('Could not encode comparison.')
  return inlineImage(blob, { kind: 'wardrobe.comparison', rows, width: canvas.width, height: canvas.height })
}
