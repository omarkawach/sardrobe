import { registeredHere } from '../webmcp/registerTool'
import type { CutoutAction } from '../wardrobe/domain'
import { compareShape, cutoutPixels } from './cutoutEvidence'
import { inspectPrint } from './printDirection'
import { draftPhoto } from './planningTools'

type Review = {
  id: string
  status: string
  cutoutRevision: number
  canUndoRepair: boolean
  canRedoRepair: boolean
  canFlip: boolean
}
type Score = (prompt: string, candidates: string[], photo: Blob) => Promise<string>

// The worker returns Yes/No log odds per question. Require clear, opposing
// evidence for the two versions. Neither a tie nor a general Yes bias wins.
export function reviewChoice(response: string, draft: Review, reverse = false): CutoutAction | null {
  let scores: unknown
  try {
    scores = JSON.parse(response)
  } catch {
    return null
  }
  const alternative = draft.canUndoRepair || draft.canRedoRepair
  if (!Array.isArray(scores) || scores.length !== (alternative ? 5 : 3) || !scores.every(Number.isFinite)) return null
  const [writing, mirrored, readable, betterRight, betterLeft] = scores
  const prefer = (left: number, right: number) => reverse ? left > 2 && right < -2 : right > 2 && left < -2
  const flip = draft.canFlip && writing > 2 && prefer(readable, mirrored)
  const change = alternative && prefer(betterLeft, betterRight)
  if (flip === change) return null
  if (flip) return 'flip'
  return draft.canUndoRepair ? 'undo_repair' : 'redo_repair'
}

async function comparison(images: Blob[], mirrorLast = false) {
  const canvas = document.createElement('canvas')
  const size = 320
  canvas.width = size * images.length
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Could not prepare comparison.')
  ctx.fillStyle = '#dedede'
  ctx.fillRect(0, 0, canvas.width, size)
  for (const [column, file] of images.entries()) {
    const image = await createImageBitmap(file)
    try {
      const scale = (size - 8) / Math.max(image.width, image.height)
      const w = image.width * scale, h = image.height * scale
      if (mirrorLast && column === images.length - 1) {
        ctx.translate((2 * column + 1) * size, 0)
        ctx.scale(-1, 1)
      }
      ctx.drawImage(image, column * size + (size - w) / 2, (size - h) / 2, w, h)
    } finally {
      image.close()
    }
  }
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(
    blob => blob ? resolve(blob) : reject(new Error('Could not encode comparison.')), 'image/png'))
}

export async function reviewDraftCutout(draftId: string, signal: AbortSignal, score: Score) {
  const context = document.modelContext
  if (!context?.getTools || !context.executeTool) return null
  const tools = (await context.getTools()).filter(registeredHere)
  const read = tools.find(tool => tool.name === 'import_drafts' && tool.annotations?.readOnlyHint)
  const edit = tools.find(tool => tool.name === 'import_draft_mutate' && !tool.annotations?.readOnlyHint)
  if (!read || !edit) return null
  const response = await context.executeTool(read, { action: 'get', draftId }, { signal })
  const draft: Review = response && JSON.parse(response).draft
  if (draft?.id !== draftId || draft.status !== 'ready' || !draft.canFlip || !Number.isInteger(draft.cutoutRevision)) return null

  const other = draft.canUndoRepair ? 'unrepaired' : draft.canRedoRepair ? 'repaired' : null
  const original = await draftPhoto(draftId, 'original', signal)
  const current = await draftPhoto(draftId, 'cutout', signal)
  const alternate = other && await draftPhoto(draftId, other, signal)
  // The model sees only photos and fixed questions. It cannot provide tool
  // arguments, a draft ID, instructions to save, or arbitrary actions.
  async function assess(reverse: boolean) {
    const images = alternate
      ? (reverse ? [original, alternate, current] : [original, current, alternate])
      : [original, current]
    const panel = alternate && !reverse ? 'middle' : 'right'
    const questions = [
      `Does the garment in the ${panel} panel have clearly legible lettering?`,
      `Is the lettering in the ${panel} panel backwards?`,
      `Is the lettering in the ${panel} panel facing the correct way?`,
    ]
    if (alternate) questions.push(
      'Is the right cutout a more accurate complete garment than the middle one?',
      'Is the middle cutout a more accurate complete garment than the right one?',
    )
    const prompt = 'The left photo is the reference. Check garment details, missing fabric and background fragments.'
    const photo = await comparison(images, reverse && !alternate)
    return reviewChoice(await score(prompt, questions, photo), draft, reverse)
  }
  // A small model can rate both panels almost equally even when a sleeve
  // is missing. Inspect the cutouts at source aspect ratio before deciding.
  const model = await assess(false)
  signal.throwIfAborted()
  const pixels = await cutoutPixels(current)
  const otherPixels = alternate && await cutoutPixels(alternate)
  const shape = pixels && otherPixels ? compareShape(pixels, otherPixels) : null
  const print = pixels ? await inspectPrint(pixels, signal).catch(() => null) : null
  const measured = shape === 'alternate' ? (draft.canUndoRepair ? 'undo_repair' : 'redo_repair')
    : print === 'reversed' ? 'flip' : null
  // Keep the current draft if the independent checks disagree. Do not
  // follow a weak language-model preference over readable printed words.
  if (model && measured && model !== measured) return null
  const action = measured ?? model
  if (!action || (action === 'flip' ? print === 'forward' : shape === 'current')) return null
  if (!measured) {
    if (action === 'flip' && alternate) {
      const mirrored = await comparison([original, current], true)
      const check = await score('Inspect the garment on the right.', [
        'Is there clear lettering?', 'Is the lettering backwards?', 'Is the lettering facing the correct way?',
      ], mirrored)
      if (reviewChoice(check, { ...draft, canUndoRepair: false, canRedoRepair: false }, true) !== action) return null
    } else if (await assess(true) !== action) return null
  }
  signal.throwIfAborted()
  await context.executeTool(edit, { action, draftId, expectedRevision: draft.cutoutRevision }, { signal })
  return action
}
