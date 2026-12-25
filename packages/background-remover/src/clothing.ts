import { fetchModelBytes, sha256Hex } from './fetch-model'
import { getSession, ort } from './session'

// MediaPipe Selfie Multiclass, Apache-2.0. Only the fixed weights are fetched.
// https://huggingface.co/senty-au/selfie_multiclass_256x256-ONNX
const modelUrl = 'https://huggingface.co/senty-au/selfie_multiclass_256x256-ONNX/resolve/6db8421a7150ac20558f2c24675078eb3a1a04d0/onnx/model.onnx'
const size = 256
const model = {
  schemaVersion: 1, modelId: 'selfie-multiclass', modelFile: modelUrl,
  inputName: 'input_29', outputName: 'Identity', resolution: size,
  byteSize: 16454560, sha256: '35ec1ecd9ee7f85073c99c00020b7f6751b69506eeacf683bc8665f6117f85b0',
} as const

// Store only the verified weights, never the input or output images.
async function loadWeights() {
  const cache = await globalThis.caches?.open('sardrobe-clothing-v1').catch(() => undefined)
  const cached = await cache?.match(modelUrl).catch(() => undefined)
  const bytes = await cached?.arrayBuffer().catch(() => undefined)
  if (bytes?.byteLength === model.byteSize && await sha256Hex(bytes) === model.sha256) return bytes
  const fresh = await fetchModelBytes(model, modelUrl)
  await cache?.put(modelUrl, new Response(fresh)).catch(() => undefined)
  return fresh
}

export async function createClothingSegmenter(wasmBaseUrl: string) {
  const bytes = await loadWeights()
  ort.env.wasm.numThreads = 1
  const { session } = await getSession('wasm', bytes, modelUrl, wasmBaseUrl)
  return async (image: ImageData) => {
    const input = new Float32Array(size * size * 3)
    for (let i = 0; i < size * size; i++) {
      for (let channel = 0; channel < 3; channel++) {
        input[i * 3 + channel] = image.data[i * 4 + channel]! / 255
      }
    }
    const tensor = new ort.Tensor('float32', input, [1, size, size, 3])
    const result = await session.run({ [model.inputName]: tensor })
    const logits = result[model.outputName]?.data
    if (!(logits instanceof Float32Array) || logits.length !== size * size * 6) {
      throw new Error('Unexpected clothing mask')
    }
    return clothingMask(logits)
  }
}

// NHWC logits in order: background, hair, body, face, clothing, accessories.
// Keep a soft transition at garment edges. Decline empty and unworn inputs.
export function clothingMask(logits: Float32Array) {
  const alpha = new Uint8ClampedArray(logits.length / 6)
  let skin = 0
  let clothing = 0
  for (let i = 0; i < alpha.length; i++) {
    const p = i * 6
    let sum = 0
    let body = 0
    for (let k = 0; k < 6; k++) {
      const weight = Math.exp(logits[p + k]! - logits[p + 4]!)
      sum += weight
      if (k === 2 || k === 3) body += weight
    }
    const probability = 1 / sum
    if (probability > 0.75) clothing++
    if (body / sum > 0.75) skin++
    alpha[i] = 255 * (probability - 0.82) / 0.11
  }
  if (skin < alpha.length * 0.005 || clothing < alpha.length * 0.025) return null
  return alpha
}
