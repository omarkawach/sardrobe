import { describe, expect, it } from 'vitest'
import { clothingMask } from '../src/clothing'

function logits(...classes: number[]) {
  const scores = new Float32Array(classes.length * 6)
  classes.forEach((category, i) => { scores[i * 6 + category] = 10 })
  return scores
}

describe('clothing segmentation', () => {
  it('keeps confident fabric and excludes background, hair, skin, face and accessories', () => {
    expect(clothingMask(logits(0, 1, 2, 3, 4, 5))?.alpha).toEqual(new Uint8ClampedArray([0, 0, 0, 0, 255, 0]))
  })

  it('declines flat lays, empty masks and tiny false positives', () => {
    expect(clothingMask(logits(0, 4, 4))).toBeNull()
    expect(clothingMask(logits(2, 3, 0))).toBeNull()
    expect(clothingMask(logits(4, ...Array(100).fill(2)))).toBeNull()
  })

  it('requires stronger evidence of a wearer for automatic edits', () => {
    const accent = logits(2, ...Array(99).fill(4))
    expect(clothingMask(accent)?.worn).toBe(false)
    const worn = logits(...Array(20).fill(2), ...Array(75).fill(4), ...Array(5).fill(5))
    expect(clothingMask(worn)).toMatchObject({ worn: true, cropped: true, obstructed: true })
  })

  it('preserves a soft boundary and is invariant to a shared logit offset', () => {
    const scores = logits(2, 4, 4)
    scores[16] = 3.5
    const mask = clothingMask(scores)!.alpha
    expect(mask[2]).toBeGreaterThan(0)
    expect(mask[2]).toBeLessThan(255)
    expect(clothingMask(scores.map(score => score + 100))?.alpha).toEqual(mask)
  })
})
