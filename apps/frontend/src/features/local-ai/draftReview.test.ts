import { afterEach, expect, it, vi } from 'vitest'
import { reviewChoice, reviewDraftCutout } from './draftReview'

const repaired = { id: 'one', status: 'ready', canUndoRepair: true, canRedoRepair: false, canFlip: true, cutoutRevision: 7 }
const clean = { ...repaired, canUndoRepair: false }
const undone = { ...clean, canRedoRepair: true }

afterEach(() => vi.unstubAllGlobals())

it('requires opposite answers for the same choice with the images reversed', () => {
  expect(reviewChoice('[0,0,0,4,-3]', repaired)).toBe('undo_repair')
  expect(reviewChoice('[0,0,0,4,-3]', repaired, true)).toBeNull()
  expect(reviewChoice('[0,0,0,-4,3]', undone, true)).toBe('redo_repair')
  expect(reviewChoice('[5,4,-4]', clean)).toBe('flip')
  expect(reviewChoice('[5,-4,4]', clean, true)).toBe('flip')
})

it('ignores weak, conflicting, unrecognized or unavailable choices', () => {
  for (const reply of ['submit', '{"action":"discard"}', '[3,4,-4,4,-4]', '[3,4,3,0,0]', '[0,4,-4,0,0]',
    '[0,0,0,0.5,-1]', '[0,0,0,9,8]', '[0,0,0,"5",-3]', '[]']) {
    expect(reviewChoice(reply, repaired)).toBeNull()
  }
  expect(reviewChoice('[0,0,0,4,-4]', clean)).toBeNull()
  expect(reviewChoice('[5,4,-4]', { ...clean, canFlip: false })).toBeNull()
})

function setup(draft = repaired) {
  const source = {}
  const read = { name: 'import_drafts', source, annotations: { readOnlyHint: true } }
  const edit = { name: 'import_draft_mutate', source }
  const tools = [{ ...edit, source: {} }, { ...edit, name: 'wardrobe_item_mutate' }, read, edit]
  const executeTool = vi.fn(async (tool, input) => {
    if (tool === edit) return '{}'
    expect(tool).toBe(read)
    if (input.action === 'get') return JSON.stringify({ draft })
    return JSON.stringify({ content: [{ type: 'image', mimeType: 'image/png', data: 'AQI=' }] })
  })
  vi.stubGlobal('window', source)
  vi.stubGlobal('document', {
    modelContext: { getTools: async () => tools, executeTool },
    createElement: () => ({
      getContext: () => ({ fillRect() {}, drawImage() {}, scale() {}, translate() {} }),
      toBlob: (resolve: (blob: Blob) => void) => resolve(new Blob()),
    }),
  })
  vi.stubGlobal('createImageBitmap', async () => ({ width: 10, height: 10, close() {} }))
  return { executeTool, edit }
}

it.each([
  [repaired, 'undo_repair', '[0,0,0,4,-3]', '[0,0,0,-3,4]'],
  [undone, 'redo_repair', '[0,0,0,4,-3]', '[0,0,0,-3,4]'],
  [clean, 'flip', '[4,4,-3]', '[4,-3,4]'],
  [repaired, 'flip', '[4,4,-3,0,0]', '[4,-3,4]'],
] as const)('limits the model to one checked change on the requested draft %s %s', async (draft, action, first, second) => {
  const { executeTool, edit } = setup(draft)
  const { signal } = new AbortController()
  const score = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second)
  expect(await reviewDraftCutout('one', signal, score)).toBe(action)
  expect(executeTool.mock.calls.filter(([t]) => t === edit)).toEqual([
    [edit, { action, draftId: 'one', expectedRevision: 7 }, { signal }],
  ])
})

it('leaves the draft alone when the focused check disagrees', async () => {
  const { executeTool, edit } = setup()
  expect(await reviewDraftCutout('one', new AbortController().signal, async () => '[0,0,0,4,-3]')).toBeNull()
  expect(executeTool.mock.calls.some(([t]) => t === edit)).toBe(false)
})

it('avoids reading images from blocked drafts or a different draft', async () => {
  const { executeTool } = setup({ ...repaired, canFlip: false })
  await reviewDraftCutout('one', new AbortController().signal, vi.fn())
  await reviewDraftCutout('two', new AbortController().signal, vi.fn())
  expect(executeTool.mock.calls.map(([, args]) => args.action)).toEqual(['get', 'get'])
})
