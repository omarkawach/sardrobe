import { fetchModelBytes } from './fetch-model'
import { getSession, ort } from './session'

const model = {
  schemaVersion: 1, modelId: 'migan-512-v1', modelFile: 'migan.onnx',
  inputName: 'image', outputName: 'result', resolution: 512,
  byteSize: 29546882, sha256: '593eba0b7e04730f1b61c0a3cbca68d97d8d6a7ff5c6a44a7b9d7fcd880fc5ae',
} as const

// This graph takes planar RGB and a keep mask (255 known, 0 to generate).
// It runs in a short-lived worker, independent of the upload queue.
export async function inpaintFabric(rgb: Uint8Array, keep: Uint8Array, wasmBaseUrl: string) {
  const size = model.resolution
  if (rgb.length !== size * size * 3 || keep.length !== size * size) throw new Error('Invalid repair input')
  const url = new URL(`/models/${model.modelId}/${model.modelFile}`, wasmBaseUrl)
  const bytes = await fetchModelBytes(model, url.href)
  ort.env.wasm.numThreads = 1
  const { session } = await getSession('wasm', bytes, url.href, wasmBaseUrl)
  const image = new ort.Tensor('uint8', rgb, [1, 3, size, size])
  const mask = new ort.Tensor('uint8', keep, [1, 1, size, size])
  try {
    const output = (await session.run({ image, mask }))[model.outputName]
    try {
      const data = output?.data
      if (!(data instanceof Uint8Array) || data.length !== rgb.length) throw new Error('Invalid repair output')
      return data.slice()
    } finally {
      output?.dispose()
    }
  } finally {
    image.dispose()
    mask.dispose()
  }
}
