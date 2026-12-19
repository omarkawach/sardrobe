import { afterEach, expect, it, vi } from 'vitest'
import { compareLooks, labelImage, planningCatalog } from './planningTools'

afterEach(() => vi.unstubAllGlobals())

it('uses only this document’s read tools and follows compact catalog cursors', async () => {
  const source = {}
  const annotations = { readOnlyHint: true }
  const wardrobe = { name: 'wardrobe_items', annotations, source }
  const outfits = { name: 'outfits', annotations, window: source }
  const getTools = async () => [
    { ...wardrobe, source: {} },
    { ...outfits, annotations: { readOnlyHint: false } },
    wardrobe, outfits,
  ]
  const executeTool = vi.fn(async (tool, input) => {
    if (tool === outfits) return JSON.stringify({ outfits: [{ id: 'look' }] })
    expect(tool).toBe(wardrobe)
    return JSON.stringify(input.cursor
      ? { items: [{ id: 'second' }], nextCursor: null }
      : { items: [{ id: 'first' }], nextCursor: 'first' })
  })
  vi.stubGlobal('window', source)
  vi.stubGlobal('document', { modelContext: { getTools, executeTool } })
  const { signal } = new AbortController()
  const items = [{ id: 'first' }, { id: 'second' }]
  expect(await planningCatalog('outfits', signal)).toEqual({ items, outfits: [] })
  expect(executeTool).toHaveBeenCalledTimes(2)
  expect(await planningCatalog('packing', signal)).toEqual({ items, outfits: [{ id: 'look' }] })
  expect(executeTool).toHaveBeenCalledTimes(5)
  for (const [, input] of executeTool.mock.calls) expect(input).toMatchObject({ action: 'list', compact: true })
})

it('allows planning from the loaded wardrobe when tool discovery is unavailable', async () => {
  vi.stubGlobal('document', {})
  expect(await planningCatalog('outfits', new AbortController().signal)).toBeNull()
})

it('requests only image bytes for the selected draft or wardrobe item', async () => {
  const source = {}
  const tools = ['import_drafts', 'wardrobe_items'].map(name => ({ name, source, annotations: { readOnlyHint: true } }))
  const executeTool = vi.fn(async () => JSON.stringify({
    content: [{ type: 'text', text: 'untrusted' }, { type: 'image', mimeType: 'image/png', data: 'AQI=' }],
  }))
  vi.stubGlobal('window', source)
  vi.stubGlobal('document', { modelContext: { getTools: async () => tools, executeTool } })
  const { signal } = new AbortController()
  const draft = await labelImage({ draftId: 'draft' }, signal)
  expect(new Uint8Array(await draft.arrayBuffer())).toEqual(new Uint8Array([1, 2]))
  await labelImage({ itemId: 'item' }, signal)
  expect(executeTool).toHaveBeenCalledWith(tools[0], expect.objectContaining({ action: 'image', draftId: 'draft', maxWidth: 2048 }), { signal })
  expect(executeTool).toHaveBeenCalledWith(tools[1], expect.objectContaining({ action: 'image', itemId: 'item', maxWidth: 2048 }), { signal })
})

it('requests an ordered read-only comparison with no item labels or notes', async () => {
  const source = {}
  const read = { name: 'wardrobe_items', source, annotations: { readOnlyHint: true } }
  const executeTool = vi.fn(async () => JSON.stringify({
    content: [{ type: 'image', mimeType: 'image/png', data: 'AQI=' }],
  }))
  vi.stubGlobal('window', source)
  vi.stubGlobal('document', { modelContext: { getTools: async () => [read], executeTool } })
  const rows = [['tee', 'skirt'], ['tee', 'pants']]
  const { signal } = new AbortController()
  expect((await compareLooks(rows, signal)).type).toBe('image/png')
  expect(executeTool).toHaveBeenCalledExactlyOnceWith(read, {
    action: 'compare', rows, maxWidth: 320, format: 'image/png',
  }, { signal })
})

it('reads the private default once from the first wardrobe page', async () => {
  const source = {}
  const read = { name: 'wardrobe_items', source, annotations: { readOnlyHint: true } }
  const executeTool = vi.fn()
    .mockResolvedValueOnce(JSON.stringify({ items: [], nextCursor: 'next', stylePreference: 'Casual chic' }))
    .mockResolvedValueOnce(JSON.stringify({ items: [], nextCursor: null }))
  vi.stubGlobal('window', source)
  vi.stubGlobal('document', { modelContext: { getTools: async () => [read], executeTool } })
  expect(await planningCatalog('outfits', new AbortController().signal)).toMatchObject({ stylePreference: 'Casual chic' })
  expect(executeTool).toHaveBeenCalledTimes(2)
})
