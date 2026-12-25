import { fetchModelBytes } from './fetch-model'
import { getSession, ort } from './session'

// MediaPipe Selfie Multiclass. See NOTICE and tooling/README.md for provenance.
const model = {
  schemaVersion: 1, modelId: 'selfie-multiclass-256-v1', modelFile: 'clothing.onnx',
  inputName: 'input_29', outputName: 'Identity', resolution: 256,
  byteSize: 16454560, sha256: '35ec1ecd9ee7f85073c99c00020b7f6751b69506eeacf683bc8665f6117f85b0',
} as const

export async function createClothingSegmenter(wasmBaseUrl: string) {
  const url = new URL(`/models/${model.modelId}/${model.modelFile}`, wasmBaseUrl)
  const bytes = await fetchModelBytes(model, url.href)
  ort.env.wasm.numThreads = 1
  const { session } = await getSession('wasm', bytes, url.href, wasmBaseUrl)
  const size = model.resolution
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
export function clothingMask(logits: Float32Array) {
  const alpha = new Uint8ClampedArray(logits.length / 6)
  const side = Math.sqrt(alpha.length)
  let skin = 0
  let clothing = 0
  let accessories = 0
  let clipped = 0
  for (let i = 0; i < alpha.length; i++) {
    const p = i * 6
    let sum = 0
    let max = -Infinity
    for (let k = 0; k < 6; k++) max = Math.max(max, logits[p + k]!)
    for (let k = 0; k < 6; k++) sum += Math.exp(logits[p + k]! - max)
    const probability = Math.exp(logits[p + 4]! - max) / sum
    if (probability > 0.75) {
      clothing++
      if (i < side || i >= alpha.length - side || i % side === 0 || i % side === side - 1) clipped++
    }
    if ((Math.exp(logits[p + 2]! - max) + Math.exp(logits[p + 3]! - max)) / sum > 0.75) skin++
    if (Math.exp(logits[p + 5]! - max) / sum > 0.75) accessories++
    alpha[i] = 255 * (probability - 0.82) / 0.11
  }
  if (skin < alpha.length * 0.005 || clothing < alpha.length * 0.025) return null
  // Small accents on a flat garment can resemble skin. Require more evidence
  // for an automatic edit than a manually requested comparison.
  return {
    alpha,
    worn: skin >= alpha.length * 0.01 && skin >= clothing * 0.12,
    cropped: clipped > side * 0.05,
    obstructed: accessories > clothing * 0.02,
  }
}
