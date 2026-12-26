import { memoize } from 'lodash-es'
import { parseOptions } from './config'
import { fetchManifest, fetchModelBytes, type FetchedModel } from './fetch-model'
import { decodeBlob, encodeWebp, rasterizeFull, rasterizeToSquare } from './image-io'
import { resolveModelUrl, type ModelManifest } from './manifest'
import { buildInputTensor, composeAlpha, inferWithFallback, type SessionProvider } from './pipeline'
import { getSession as getOrtSession, isWebGpuAvailable, type SessionHandle } from './session'
import { runInference } from './inference'
import {
  BackgroundRemovalError,
  type BackgroundRemovalProgress,
  type BackgroundRemovalStage,
  type NormalizedOptions,
  type RemoveBackgroundOptions,
  type ResolvedBackend,
} from './types'

async function loadModelUncached(
  manifestUrl: string,
  onDownloadProgress?: (received: number, total: number) => void,
): Promise<FetchedModel> {
  try {
    const manifest = new URL(manifestUrl).pathname === u2netpPath
      ? u2netp
      : await fetchManifest(manifestUrl)
    const bytes = await fetchModelBytes(manifest, manifestUrl, onDownloadProgress)
    return { manifest, modelUrl: resolveModelUrl(manifest, manifestUrl), bytes }
  } catch (error) {
    // Evict so a failed download can be retried on the next call.
    loadModel.cache.delete(manifestUrl)
    throw error
  }
}

const loadModel = memoize(loadModelUncached)

/** Reset the module-level model cache. Test-only. */
export function resetModelCache(): void {
  loadModel.cache.clear?.()
}

export async function removeBackground(
  input: Blob,
  options: RemoveBackgroundOptions,
): Promise<Blob> {
  const config = parseOptions(options)
  const progress = createProgressReporter(config)

  progress('decode', 0.01)
  const bitmap = await decodeBlob(input)
  try {
    const { mask, resolution, backend } = await predictForeground(bitmap, config, progress)
    const full = rasterizeFull(bitmap)
    composeAlpha(full.data, mask, resolution, full.width, full.height)
    progress('encode', 0.92, backend)
    const webp = await encodeWebp(full, config.quality)
    progress('done', 1, backend)
    return webp
  } finally {
    bitmap.close()
  }
}

// The compact graph and its normalization are pinned together. See NOTICE.
const u2netp: ModelManifest = {
  schemaVersion: 1, modelId: 'u2netp-320-v1', modelFile: 'u2netp.onnx',
  inputName: 'input.1', outputName: '1959', resolution: 320, byteSize: 4574861,
  sha256: '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8',
}

export const u2netpPath = `/models/${u2netp.modelId}/${u2netp.modelFile}`

export function u2netpTensor(data: Uint8ClampedArray) {
  const count = data.length / 4
  const input = new Float32Array(count * 3)
  let peak = 1
  for (let i = 0; i < data.length; i += 4) peak = Math.max(peak, data[i]!, data[i + 1]!, data[i + 2]!)
  for (let i = 0; i < count; i++) {
    input[i] = (data[i * 4]! / peak - 0.485) / 0.229
    input[i + count] = (data[i * 4 + 1]! / peak - 0.456) / 0.224
    input[i + count * 2] = (data[i * 4 + 2]! / peak - 0.406) / 0.225
  }
  return input
}

export async function foregroundMask(bitmap: ImageBitmap, options: RemoveBackgroundOptions) {
  const config = parseOptions(options)
  return predictForeground(bitmap, config, createProgressReporter(config))
}

async function predictForeground(
  bitmap: ImageBitmap,
  config: NormalizedOptions,
  progress: ReturnType<typeof createProgressReporter>,
) {
  progress('fetch-manifest', 0.02)
  const { manifest, modelUrl, bytes } = await loadModel(
    config.manifestUrl,
    (received, total) => received === total
      ? progress('verify-model', 0.36)
      : progress('fetch-model', 0.02 + (received / total) * 0.33),
  )
  progress('preprocess', 0.45)
  const square = rasterizeToSquare(bitmap, manifest.resolution)
  const tensor = manifest.modelId === u2netp.modelId
    ? u2netpTensor(square.data)
    : buildInputTensor(square.data, manifest.resolution)

  progress('init-session', 0.5)
  const provider = createSessionProvider(bytes, modelUrl, config)

  const { mask, backend } = await inferWithFallback(
    tensor,
    manifest,
    config.backend,
    provider,
    runInference,
    {
      onInference: backend => progress('inference', 0.6, backend),
      onFallback: (from, to, error) => {
        if (config.debug) {
          console.warn(`[background-remover] ${from} failed, falling back to ${to}`, error)
        }
      },
    },
  )
  progress('postprocess', 0.85, backend)

  return { mask, resolution: manifest.resolution, backend }
}

function createSessionProvider(
  bytes: ArrayBuffer,
  modelUrl: string,
  config: NormalizedOptions,
): SessionProvider<SessionHandle> {
  return {
    isWebGpuAvailable,
    getSession: (backend) => getOrtSession(backend, bytes, modelUrl, config.wasmBaseUrl),
  }
}

function createProgressReporter(config: NormalizedOptions) {
  let lastRatio = 0
  let lastReportedRatio = -1
  let lastStage: BackgroundRemovalStage | null = null

  return (stage: BackgroundRemovalStage, ratio: number, backend?: ResolvedBackend) => {
    // Keep the reported ratio monotonic so a UI bar never jumps backwards.
    lastRatio = Math.max(lastRatio, ratio)
    const shouldReport =
      stage !== lastStage ||
      lastRatio === 1 ||
      lastRatio - lastReportedRatio >= 0.01

    if (!shouldReport) {
      return
    }

    const event: BackgroundRemovalProgress = { stage, ratio: lastRatio }
    if (backend) {
      event.backend = backend
    }
    if (config.debug) {
      console.debug(`[background-remover] ${stage} ${Math.round(lastRatio * 100)}%`)
    }
    config.onProgress?.(event)
    lastStage = stage
    lastReportedRatio = lastRatio
  }
}

export { BackgroundRemovalError }
