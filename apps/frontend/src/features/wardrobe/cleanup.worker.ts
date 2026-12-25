import { createClothingSegmenter } from '@sardrobe/background-remover'

const wasm = new URL(`/vendor/onnxruntime/${__BACKGROUND_ONNX_RUNTIME_VERSION__}/`, self.location.origin)
let segmenter: Awaited<ReturnType<typeof createClothingSegmenter>>

self.onmessage = async ({ data }: MessageEvent<ImageData>) => {
  try {
    segmenter ??= await createClothingSegmenter(wasm.href)
    self.postMessage({ alpha: await segmenter(data) })
  } catch {
    self.postMessage({ error: true })
  }
}
