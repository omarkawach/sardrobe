import { backgroundColor, refineEdges, studioShade, studioMask } from './background-edges'
import { keepSubject, checkColors, protectEdges, supportsOutline } from './subject-mask'
import { refineScene } from './refine-scene'
import { refineDarkFabric } from './refine-dark-fabric'
import { restoreFabric } from './restore-fabric'

export const analysisSize = 512

function measure(alpha: Uint8ClampedArray, n: number) {
  let mass = 0,
    uncertain = 0,
    core = 0,
    border = 0,
    top = 0
  for (let i = 0; i < alpha.length; i++) {
    const value = alpha[i]
    mass += value
    if (value > 32 && value < 223) uncertain++
    if (value <= 128) continue
    const x = i % n,
      y = Math.floor(i / n)
    if (!y) top++
    if (!x || !y || x === n - 1 || y === n - 1) border++
    if (Math.abs(x - n / 2) < n / 4 && Math.abs(y - n / 2) < n / 4) core++
  }
  return {
    area: mass / (alpha.length * 255),
    uncertain: uncertain / alpha.length,
    core: (core * 4) / alpha.length,
    touchesFrame: border > n * 0.04,
    cropped: top >= n * 0.12,
  }
}

// Retry with the same model only when the mask is tiny or ambiguous. A
// second view may recover an entire subject when only a detail was isolated.
export async function refineCutout(
  rgb: Uint8ClampedArray,
  original: Uint8ClampedArray,
  retry: () => Promise<Uint8ClampedArray>,
) {
  const n = analysisSize
  const info = measure(original, n)
  const backdrop = backgroundColor(rgb, n)
  if (info.cropped && !backdrop) {
    return { alpha: protectEdges(original, keepSubject(original, n), n), preserve: true, patch: null }
  }

  const studio = backdrop ? null : studioShade(rgb)
  const mask = original.slice()
  let alternate: Uint8ClampedArray | undefined
  let replaced = false
  let consistent = false
  if (!backdrop && (info.area < 0.12 || info.uncertain > Math.min(0.03, 0.085 * info.area))) {
    // A failed optional pass should never discard a usable first result.
    alternate = await retry().catch(() => undefined)
    if (alternate) {
      const next = measure(alternate, n)
      if (studio !== null && next.core >= info.core * 0.8 && next.area < info.area * 1.5) {
        if (next.uncertain < info.uncertain * 0.5) mask.set(alternate)
        else for (let i = 0; i < mask.length; i++) mask[i] = Math.max(original[i], alternate[i])
      } else if (
        info.area < 0.12 &&
        next.area >= 0.12 &&
        next.area < 0.83 &&
        next.core > info.core + 0.2 &&
        next.uncertain < 0.16
      ) {
        mask.set(alternate)
        replaced = true
      } else if (
        next.area > 0.5 * info.area &&
        next.area < 1.28 * info.area &&
        next.uncertain < 1.25 * info.uncertain
      ) {
        consistent =
          Math.abs(next.area - info.area) < info.area * 0.08 && next.uncertain < 0.05 && info.uncertain < 0.05
        const weight = next.area < info.area ? 0.65 : 0.25
        for (let i = 0; i < mask.length; i++) mask[i] = mask[i] * (1 - weight) + alternate[i] * weight
      }
    }
  }

  if (studio !== null) {
    studioMask(rgb, mask, n, studio)
    return { alpha: refineScene(rgb, keepSubject(mask, n), n, true, true), preserve: false, patch: null, studio }
  }
  const outline = refineEdges(rgb, mask, n, backdrop)
  let alpha: Uint8ClampedArray = mask
  if (!backdrop) {
    if (!replaced) alpha = checkColors(rgb, mask, n, info.touchesFrame)
    // Preserve dark labels and trim if both passes support them even
    // when their colors are also common in the background.
    if (alternate && consistent) {
      for (let i = 0; i < mask.length; i++) {
        if (
          alternate[i] > 215 &&
          original[i] > 5 &&
          (original[i] > 96 || alternate[i] > 235) &&
          Math.max(rgb[4 * i], rgb[4 * i + 1], rgb[4 * i + 2]) < 120
        )
          alpha[i] = Math.max(alpha[i], alternate[i])
      }
    }
  }
  alpha = keepSubject(alpha, n)
  if (!backdrop && !replaced && !supportsOutline(rgb, original, alpha, n)) alpha = keepSubject(original, n)
  if (!info.cropped) {
    alpha = refineDarkFabric(rgb, alpha, n, !!backdrop)
    alpha = refineScene(rgb, alpha, n, !!backdrop)
  }
  const patch = restoreFabric(rgb, alpha, n, info.cropped ? null : outline)
  return { alpha, preserve: false, patch }
}
