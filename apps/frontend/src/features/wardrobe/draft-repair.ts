import { reconstructShirt, repairCutout } from './cleanup'
import type { CutoutState } from './domain'

type Cutout = Omit<CutoutState, 'url'>
export const repairMessage = 'Cutout repaired.'

type RepairInput = {
  base: Cutout
  isolated?: Cutout & { canReconstruct?: boolean }
  overlay?: Cutout
  mirror?: boolean
  allowFill: boolean
  message: string
}

// Return one final image and at most one undo point. The queue creates
// object URLs only after confirming the owner still has this draft open.
export async function finishDraftRepair(
  { base, isolated, overlay, mirror, allowFill, message }: RepairInput,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  let repair = overlay
  if (isolated?.canReconstruct) {
    try {
      const shirt = await reconstructShirt(isolated.file, signal, mirror)
      repair = { ...shirt, sleeveRepaired: true }
    } catch {
      signal.throwIfAborted()
      // Do not try a second, less specific repair on a failed reconstruction.
      return {
        result: isolated,
        previous: base,
        message: 'Part of a sleeve may be missing. Check the cutout before saving.',
      }
    }
  }
  signal.throwIfAborted()
  if (allowFill) {
    const candidate = repair ?? isolated ?? base
    try {
      const filled = await repairCutout(candidate.file)
      if (filled) {
        repair = { ...candidate, ...filled.result, sleeveRepaired: candidate.sleeveRepaired || filled.sleeve }
      }
    } catch {
      // Optional gap filling must not lose a usable cutout.
    }
  }
  signal.throwIfAborted()
  const result = repair ?? isolated ?? base
  // Keep the isolated garment when undoing a sleeve or gap repair. Shoulder
  // repairs are already present in the isolated image and need the base.
  const previous = repair && isolated && !isolated.shoulderRepaired
    ? isolated
    : repair || isolated ? base : undefined
  return { result, previous, message: repair || result.shoulderRepaired ? repairMessage : message }
}
