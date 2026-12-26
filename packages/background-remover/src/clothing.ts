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
  // Workers need shared memory for WASM threads. Leave CPU capacity for the
  // editor and the separate background removal session.
  const cores = globalThis.navigator?.hardwareConcurrency || 1
  ort.env.wasm.numThreads = globalThis.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined'
    ? Math.max(1, Math.min(3, Math.floor(cores / 2)))
    : 1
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
    let output: ort.Tensor | undefined
    try {
      const result = await session.run({ [model.inputName]: tensor }, [model.outputName])
      output = result[model.outputName]
      const logits = output?.data
      if (!(logits instanceof Float32Array) || logits.length !== size * size * 6) {
        throw new Error('Unexpected clothing mask')
      }
      return clothingMask(logits)
    } finally {
      tensor.dispose()
      output?.dispose()
    }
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
  let middle = 0
  let upperSkin = 0
  let lowerSkin = 0
  let leftSkin = 0
  let rightSkin = 0
  let neck = 0
  let hair = 0
  let hairAtTop = 0
  let hem = 0
  const hairMask = new Uint8Array(alpha.length)
  const weights = new Float64Array(6)
  for (let i = 0; i < alpha.length; i++) {
    const p = i * 6
    let sum = 0
    let max = -Infinity
    for (let k = 0; k < 6; k++) max = Math.max(max, logits[p + k]!)
    for (let k = 0; k < 6; k++) {
      const weight = Math.exp(logits[p + k]! - max)
      weights[k] = weight
      sum += weight
    }
    const probability = weights[4]! / sum
    if (probability > 0.75) {
      clothing++
      if (i >= alpha.length - side * 3) hem++
      if (i < side || i >= alpha.length - side || i % side === 0 || i % side === side - 1) clipped++
    }
    if (i < alpha.length * 0.22 && weights[1]! > sum * 0.7) {
      hairMask[i] = 1
      hair++
      if (i < side * 3) hairAtTop++
    }
    const body = weights[2]! + weights[3]! > sum * 0.75
    const accessory = weights[5]! > sum * 0.75
    if (body) {
      skin++
      if (i % side < side * 0.22) leftSkin++
      if (i % side >= side * 0.78) rightSkin++
      if (i < alpha.length * 0.22) neck++
      if (i < alpha.length * 0.4) upperSkin++
      if (i > alpha.length * 0.75) lowerSkin++
    }
    if (accessory) accessories++
    if ((body || accessory) && Math.abs(i % side - side / 2) < side / 6 &&
        i > alpha.length * 0.2 && i < alpha.length * 0.7) middle++
    alpha[i] = 255 * (probability - 0.82) / 0.11
  }
  // In a tight product photo, hair and a small patch of neck may be
  // the only evidence of a wearer. Require both in the upper crop and
  // substantial clothing continuing to the lower edge.
  const portrait = clothing > alpha.length * 0.25 && hem > side * 0.1 &&
    hairAtTop > side * 0.1 && hair > alpha.length * 0.004 &&
    neck > alpha.length * 0.002 && neck >= skin * 0.9
  if ((!portrait && skin < alpha.length * 0.005) || clothing < alpha.length * 0.025) return null
  // One clothing class cannot separate layers. A covered figure with skin at
  // both ends, or an obstruction across the center, needs the owner's review.
  const fullLength = skin < clothing * 0.12 && Math.min(upperSkin, lowerSkin) > alpha.length * 0.005
  const blocked = accessories > clothing * 0.02 && middle > clothing * 0.08
  // Small accents on a flat garment can resemble skin. Require more evidence
  // for an automatic edit than a manually requested comparison.
  // These low-coverage detections are only supporting evidence for
  // transparent inputs. They never trigger full person isolation alone.
  const evidence = Math.min(leftSkin, rightSkin) > alpha.length * 0.004 ? 'sides'
    : hair > alpha.length * 0.006 && neck > alpha.length * 0.005 && lowerSkin > alpha.length * 0.001 ? 'upper'
    : neck > alpha.length * 0.013 && neck > skin * 0.85 ? 'neck' : undefined
  return {
    alpha,
    evidence,
    upperHair: portrait ? hairMask : undefined,
    issue: fullLength ? 'outfit' : blocked ? 'blocked' : undefined,
    worn: portrait || (skin >= alpha.length * 0.01 && skin >= clothing * 0.12),
    cropped: clipped > side * 0.05,
    obstructed: accessories > clothing * 0.02,
  }
}
