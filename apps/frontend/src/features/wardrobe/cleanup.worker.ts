import { createClothingSegmenter } from '@sardrobe/background-remover'

const wasm = new URL(`/vendor/onnxruntime/${__BACKGROUND_ONNX_RUNTIME_VERSION__}/`, self.location.origin)
// Start loading as soon as an eligible upload starts background removal.
const ready = createClothingSegmenter(wasm.href).catch(() => null)

self.onmessage = async ({ data }: MessageEvent<ImageData | 'prepare'>) => {
  try {
    const segmenter = await ready
    if (!segmenter) throw new Error('Model unavailable')
    if (data === 'prepare') {
      self.postMessage({ ready: true })
      return
    }
    const result = await segmenter(data)
    self.postMessage(result, { transfer: result ? [result.alpha.buffer] : [] })
  } catch {
    self.postMessage({ error: true })
  }
}
