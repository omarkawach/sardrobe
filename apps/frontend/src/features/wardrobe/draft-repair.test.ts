import { beforeEach, expect, it, vi } from 'vitest'
import { reconstructShirt, repairCutout } from './cleanup'
import { finishDraftRepair } from './draft-repair'

vi.mock('./cleanup', () => ({ reconstructShirt: vi.fn(), repairCutout: vi.fn() }))

const cutout = (name: string) => ({
  file: new File([name], name), width: 100, height: 140,
  tinySubjectWarning: false, touchesSide: false, touchesTopAndBottom: false, canReconstruct: false,
})
const base = cutout('base')
const isolated = { ...cutout('isolated'), canReconstruct: true }
const input = { base, isolated, message: 'Review', allowFill: true }
const { signal } = new AbortController()

beforeEach(() => vi.resetAllMocks())

it('keeps one undo point before sleeve reconstruction and gap filling', async () => {
  const sleeve = cutout('sleeve')
  const filled = cutout('filled')
  vi.mocked(reconstructShirt).mockResolvedValue(sleeve)
  vi.mocked(repairCutout).mockResolvedValue({ result: filled, sleeve: false })
  const result = await finishDraftRepair({ ...input, mirror: true }, signal)
  expect(reconstructShirt).toHaveBeenCalledWith(isolated.file, signal, true)
  expect(repairCutout).toHaveBeenCalledWith(sleeve.file)
  expect(result.previous).toBe(isolated)
  expect(result.result.file).toBe(filled.file)
  expect(result.result.sleeveRepaired).toBe(true)
})

it('uses the unpatched base for a shoulder repair or removal overlay', async () => {
  const shoulder = { ...cutout('shoulder'), shoulderRepaired: true }
  const filled = cutout('filled')
  vi.mocked(repairCutout).mockResolvedValueOnce({ result: filled, sleeve: false }).mockResolvedValueOnce(null)
  const first = await finishDraftRepair({ ...input, isolated: shoulder }, signal)
  expect(first.previous).toBe(base)
  expect(first.result.shoulderRepaired).toBe(true)
  const second = await finishDraftRepair({ ...input, isolated: undefined, overlay: filled }, signal)
  expect(second.previous).toBe(base)
  expect(second.result).toBe(filled)
})

it('avoids fabric edits for an outfit or blocked garment', async () => {
  const result = await finishDraftRepair({ base, message: 'Blocked', allowFill: false }, signal)
  expect(result).toEqual({ result: base, previous: undefined, message: 'Blocked' })
  expect(repairCutout).not.toHaveBeenCalled()
  expect(reconstructShirt).not.toHaveBeenCalled()
})

it('keeps the isolated cutout on failure without retrying a more general repair', async () => {
  vi.mocked(reconstructShirt).mockRejectedValue(new Error('Shape'))
  const result = await finishDraftRepair(input, signal)
  expect(result.result).toBe(isolated)
  expect(result.message).toMatch(/sleeve may be missing/)
  expect(repairCutout).not.toHaveBeenCalled()
})

it('does not publish a fallback when the user discards a draft mid-repair', async () => {
  const controller = new AbortController()
  vi.mocked(repairCutout).mockImplementation(async () => {
    controller.abort()
    return null
  })
  await expect(finishDraftRepair({ ...input, isolated: undefined }, controller.signal))
    .rejects.toMatchObject({ name: 'AbortError' })
})
