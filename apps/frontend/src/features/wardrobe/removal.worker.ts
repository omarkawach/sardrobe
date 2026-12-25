import { foregroundMask, normalizeMask } from '@sardrobe/background-remover'

const wasmBaseUrl = new URL(`/vendor/onnxruntime/${__BACKGROUND_ONNX_RUNTIME_VERSION__}/`, self.location.origin).href

self.onmessage = async ({ data }: MessageEvent<{ bitmap: ImageBitmap; manifestUrl: string; compact: boolean }>) => {
  const { bitmap, manifestUrl, compact } = data
  try {
    const result = await foregroundMask(bitmap, {
      manifestUrl, wasmBaseUrl, backend: compact ? 'wasm' : 'auto',
      onProgress: progress => self.postMessage({ progress }),
    })
    const mask = normalizeMask(result.mask)
    const matte = new ImageData(result.resolution, result.resolution)
    for (let i = 0; i < mask.length; i++) matte.data[4 * i + 3] = mask[i] * 255
    self.postMessage({ bitmap, matte }, { transfer: [bitmap, matte.data.buffer] })
  } catch {
    bitmap.close()
    self.postMessage({ error: true })
  }
}
