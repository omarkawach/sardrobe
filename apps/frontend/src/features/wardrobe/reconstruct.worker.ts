import { inpaintFabric } from '@sardrobe/background-remover'
import { layOutShirt } from './flat-lay'

const wasm = new URL(`/vendor/onnxruntime/${__BACKGROUND_ONNX_RUNTIME_VERSION__}/`, self.location.origin)

// Only the missing pixels are replaced. Keep fine print, texture and alpha at
// working resolution even though the generator sees a 512 px guide.
self.onmessage = async ({ data: source }: MessageEvent<ImageData>) => {
  try {
    const layout = layOutShirt(source)
    if (!layout) {
      self.postMessage({ error: 'shape' })
      return
    }
    const { width, height, data, holes } = layout
    const size = 512
    const area = size * size
    const rgb = new Uint8Array(area * 3).fill(215)
    const keep = new Uint8Array(area).fill(255)
    const index = (x: number, y: number) => Math.floor(y * size / height) * size + Math.floor(x * size / width)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x
        if (!data[i * 4 + 3]) continue
        const j = index(x, y)
        if (holes[i]) keep[j] = 0
        for (let c = 0; c < 3; c++) rgb[c * area + j] = data[i * 4 + c]
      }
    }
    const generated = await inpaintFabric(rgb, keep, wasm.href)
    for (let i = 0; i < holes.length; i++) {
      if (!holes[i]) continue
      const j = index(i % width, Math.floor(i / width))
      for (let c = 0; c < 3; c++) data[i * 4 + c] = generated[c * area + j]
    }
    self.postMessage(new ImageData(data, width, height), { transfer: [data.buffer] })
  } catch {
    self.postMessage({ error: 'model' })
  }
}
