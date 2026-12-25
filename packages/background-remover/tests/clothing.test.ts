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

  it('flags a likely full-length outfit only with skin at both ends', () => {
    const classes = Array(400).fill(4)
    classes.fill(2, 0, 12)
    expect(clothingMask(logits(...classes))?.issue).toBeUndefined()
    classes.fill(2, 388)
    expect(clothingMask(logits(...classes))).toMatchObject({ issue: 'outfit', worn: false })
  })

  it('distinguishes a central obstruction from one off to the side', () => {
    function photo(start: number) {
      const classes = Array(400).fill(4)
      for (let y = 5; y < 14; y++) {
        const index = y * 20 + start
        classes.fill(2, index, index + 5)
        classes.fill(5, index + 5, index + 7)
      }
      return clothingMask(logits(...classes))
    }
    expect(photo(0)?.issue).toBeUndefined()
    expect(photo(7)).toMatchObject({ issue: 'blocked', worn: true })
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

it('recognizes a close crop only with hair, neck and a garment reaching the lower edge', () => {
  const scene = Array(10000).fill(4)
  scene.fill(1, 0, 130)
  scene.fill(2, 130, 172)
  const portrait = clothingMask(logits(...scene))
  expect(portrait).toMatchObject({ worn: true, cropped: true })
  expect(portrait?.upperHair?.[40]).toBe(1)
  expect(portrait?.upperHair?.[134]).toBe(0)
  const noHair = scene.map(value => value === 1 ? 0 : value)
  const noNeck = scene.map(value => value === 2 ? 0 : value)
  expect(clothingMask(logits(...noHair))).toBeNull()
  expect(clothingMask(logits(...noNeck))).toBeNull()
  scene.fill(0, 9600)
  expect(clothingMask(logits(...scene))).toBeNull()
})

it('reports limited wearer evidence without authorizing an automatic full person cutout', () => {
  const jacket = Array(10000).fill(4)
  for (let y = 0; y < 12; y++) jacket.fill(2, y * 100 + 40, y * 100 + 60)
  expect(clothingMask(logits(...jacket))).toMatchObject({ evidence: 'neck', worn: false })
  const trousers = Array(10000).fill(4)
  for (let y = 20; y < 30; y++) {
    trousers.fill(2, y * 100, y * 100 + 7)
    trousers.fill(2, y * 100 + 93, y * 100 + 100)
  }
  expect(clothingMask(logits(...trousers))).toMatchObject({ evidence: 'sides', worn: false })
  const cardigan = Array(10000).fill(4)
  cardigan.fill(1, 300, 510)
  for (let y = 6; y < 12; y++) cardigan.fill(2, y * 100 + 40, y * 100 + 60)
  cardigan.fill(2, 8130, 8160)
  expect(clothingMask(logits(...cardigan))).toMatchObject({ evidence: 'upper', worn: false })
})
