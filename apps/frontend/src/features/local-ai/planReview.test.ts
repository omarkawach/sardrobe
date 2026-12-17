import { beforeEach, expect, it, vi } from 'vitest'
import { generate } from './engine'
import { compareLooks, type PlanningItem } from './planningTools'
import { bestPlan, suggestOutfit, suggestPackingPlan } from './runtime'

vi.mock('./engine', () => ({ generate: vi.fn() }))
vi.mock('./planningTools', () => ({ compareLooks: vi.fn() }))

const board = new Blob(['comparison'], { type: 'image/png' })
const items: PlanningItem[] = ['Tops', 'Bottoms', 'Shoes'].flatMap(category =>
  [1, 2, 3].map(i => ({
    id: category + i, name: category + ' ' + i, category,
    subcategory: null, color: null, season: null, occasion: null, description: null,
  })))

function request(signal = new AbortController().signal) {
  return suggestOutfit({ items, wardrobe: [], recent: [], instruction: 'A weekend look', signal, onStatus: vi.fn() })
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(compareLooks).mockResolvedValue(board)
})

it('shares the visual context but scores separate candidate descriptions', async () => {
  vi.mocked(generate).mockResolvedValue('[-2,1,0]')
  const result = await request()
  const [grid] = vi.mocked(compareLooks).mock.calls[0]
  expect(grid.flat()).toEqual([...new Set(grid.flat())].sort())
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ image: board }), expect.any(AbortSignal))
  const { candidates, prompt } = vi.mocked(generate).mock.calls[0][0]
  expect(prompt).not.toContain('1.')
  expect(candidates).toHaveLength(3)
  expect(result.itemIds.map(id => items.find(item => item.id === id)?.name).join(', ')).toBe(candidates![1])
  const reversed = await suggestOutfit({
    items: items.slice().reverse(), wardrobe: [], recent: [], instruction: 'A weekend look',
    signal: new AbortController().signal, onStatus: vi.fn(),
  })
  expect(reversed.itemIds).toEqual(result.itemIds)
  expect(vi.mocked(generate).mock.calls[1][0].candidates).toEqual(candidates)
})

it('keeps scores attached to their outfits, including ties', () => {
  const rows = [['c'], ['a'], ['b']]
  for (const scores of [[-3, 2, -1], [1, 1, 1]]) {
    for (const order of [[0, 1, 2], [2, 1, 0], [1, 0, 2], [2, 0, 1], [1, 2, 0], [0, 2, 1]]) {
      expect(bestPlan(order.map(i => rows[i]), JSON.stringify(order.map(i => scores[i])))).toEqual(['a'])
    }
  }
  expect(() => bestPlan(rows, '[null,1,3]')).toThrow()
  expect(() => bestPlan(rows, '[2]')).toThrow()
})

it('can compare the descriptions if cutouts are unavailable', async () => {
  vi.mocked(compareLooks).mockRejectedValue(new Error('Unavailable'))
  vi.mocked(generate).mockResolvedValue('[0,1,2]')
  const result = await request()
  expect(result.itemIds).toHaveLength(3)
  expect(vi.mocked(generate).mock.calls[0][0].image).toBeUndefined()
})

it('does not start inference after the comparison is cancelled', async () => {
  const controller = new AbortController()
  vi.mocked(compareLooks).mockImplementation(async () => {
    controller.abort()
    throw new Error('Cancelled')
  })
  await expect(request(controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(generate).not.toHaveBeenCalled()
})

it('uses style as private context for scoring and keeps current requests and draft text separate', async () => {
  const stylePreference = 'Casual chic. No sneakers. Two coats for winter.'
  vi.mocked(generate).mockResolvedValue('[0,1,2]')
  const options = { items, stylePreference, signal: new AbortController().signal, onStatus: vi.fn() }
  const instruction = 'A summer outfit with sneakers. No coat.'
  const result = await suggestOutfit({ ...options, instruction, wardrobe: [], recent: [] })
  const { prompt } = vi.mocked(generate).mock.calls[0][0]
  expect(prompt).toContain(stylePreference)
  expect(prompt).toContain(instruction)
  expect(result.itemIds.some(id => id.startsWith('Shoes'))).toBe(true)
  expect(result.form.season).toBe('Summer')
  expect(JSON.stringify(result)).not.toContain('Casual chic')

  vi.mocked(generate).mockResolvedValue('{"plan":"Casual chic","notes":"No sneakers","itemKeys":["w1"]}')
  const trip = await suggestPackingPlan({ ...options, instruction: 'Pack outfits for May', outfits: [] })
  expect(vi.mocked(generate).mock.calls.at(-1)?.[0].prompt).toContain(stylePreference)
  expect(trip.form.notes).toBe('Pack outfits for May')
  expect(JSON.stringify(trip)).not.toContain('Casual chic')
})

it('uses preferred labels to break ties but lets a request override them', async () => {
  const wardrobe = [...items.filter(item => item.category !== 'Shoes'),
    ...['Boots', 'Loafers', 'Flats', 'Sneakers'].map(subcategory => ({
      ...items[0], id: subcategory, category: 'Shoes', name: subcategory, subcategory,
    }))]
  vi.mocked(generate).mockResolvedValue('[3,2,1]')
  const common = { items: wardrobe, wardrobe: [], recent: [], signal: new AbortController().signal, onStatus: vi.fn() }
  const stylePreference = 'I prefer loafers.'
  const a = await suggestOutfit({ ...common, stylePreference, instruction: 'Everyday look' })
  expect(a.itemIds).toContain('Loafers')
  const b = await suggestOutfit({ ...common, stylePreference, instruction: 'A look with sneakers' })
  expect(b.itemIds).toContain('Sneakers')
  expect(b.itemIds).not.toContain('Loafers')
})
