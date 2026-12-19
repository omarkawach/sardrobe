import { expect, it } from 'vitest'
import { averageBlocks, confidentMatch, cutoutDifference, matchReference } from './referenceMatch'

it('ignores transparent background color but measures silhouette and fabric changes', () => {
  const sample = new Uint8ClampedArray([20, 20, 20, 255, 0, 0, 0, 0])
  expect(cutoutDifference(sample, new Uint8ClampedArray([20, 20, 20, 255, 255, 255, 255, 0]))).toBe(0)
  expect(cutoutDifference(sample, new Uint8ClampedArray([20, 20, 20, 255, 20, 20, 20, 255]))).toBeGreaterThan(0.4)
  expect(cutoutDifference(sample, new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 0]))).toBeGreaterThan(0.8)
  expect(cutoutDifference(new Uint8ClampedArray(4), new Uint8ClampedArray(4))).toBe(Infinity)
})

it('leaves ambiguous and unrelated photos to the model', () => {
  const match = { id: 'coat', distance: 0.015 }
  expect(confidentMatch([])).toBeUndefined()
  expect(confidentMatch([{ id: 'other', distance: 0.2 }])).toBeUndefined()
  expect(confidentMatch([match, { id: 'copy', distance: 0.016 }])).toBeUndefined()
  expect(confidentMatch([{ id: 'other', distance: 0.11 }, match])).toBe('coat')
})

it('stops before decoding a cancelled reference', async () => {
  await expect(matchReference(new Blob(), [], AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
})

it('preserves fabric color across transparent pixels when averaging a resized cutout', () => {
  const data = new Uint8ClampedArray(192 * 192 * 4)
  for (let i = 0; i < data.length; i += 8) data.set([28, 40, 128, 255, 255, 255, 255, 0], i)
  const blocks = averageBlocks(data)
  expect(blocks.length).toBe(24 * 24 * 4)
  expect([...blocks.slice(-4)]).toEqual([28, 40, 128, 128])
})
