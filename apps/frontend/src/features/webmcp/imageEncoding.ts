type ImageFormat = 'image/webp' | 'image/jpeg' | 'image/png'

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
export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const chunkSize = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}
