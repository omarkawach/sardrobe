import { createClothingSegmenter } from '@sardrobe/background-remover'

const wasm = new URL(`/vendor/onnxruntime/${__BACKGROUND_ONNX_RUNTIME_VERSION__}/`, self.location.origin)
// One segmenter per worker. A failed request discards the worker.
const ready = createClothingSegmenter(wasm.href).catch(() => null)

self.onmessage = async ({ data }: MessageEvent<ImageData>) => {
  try {
    const segmenter = await ready
    if (!segmenter) throw new Error('Model unavailable')
    const result = await segmenter(data)
    self.postMessage(result, { transfer: result ? [result.alpha.buffer] : [] })
  } catch {
    self.postMessage({ error: true })
  }
}
