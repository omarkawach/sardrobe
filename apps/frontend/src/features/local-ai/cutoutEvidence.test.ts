import { expect, it } from 'vitest'
import { compareShape } from './cutoutEvidence'
import { printDirection } from './printDirection'

function shirt() {
  const width = 300, height = 300
  const data = new Uint8ClampedArray(width * height * 4)
  function panel(x: number, y: number, w: number, h: number, color = [120, 160, 215]) {
    for (let row = y; row < y + h; row++) {
      for (let col = x; col < x + w; col++) data.set([...color, 255], (row * width + col) * 4)
    }
  }
  panel(75, 25, 150, 250)
  return { width, height, data, panel }
}

it('prefers a complete pair of sleeves over one clipped side in either order', () => {
  const complete = shirt(), missing = shirt()
  complete.panel(25, 56, 250, 70)
  missing.panel(25, 56, 50, 70)
  expect(compareShape(missing, complete)).toBe('alternate')
  expect(compareShape(complete, missing)).toBe('current')
  expect(compareShape(complete, complete)).toBeNull()
  // Both sleeves missing is insufficient evidence.
  expect(compareShape(missing, shirt())).toBeNull()
  complete.panel(75, 135, 150, 130, [25, 20, 10])
  expect(compareShape(missing, complete)).toBeNull()
})

it('checks for extra material above the collar and preserves contrasting trim', () => {
  const clean = shirt(), occluded = shirt(), trim = shirt()
  occluded.panel(40, 25, 220, 30, [60, 32, 24])
  trim.panel(75, 25, 150, 30, [60, 32, 24])
  expect(compareShape(occluded, clean)).toBe('alternate')
  expect(compareShape(clean, occluded)).toBe('current')
  expect(compareShape(trim, clean)).toBeNull()
})

it('needs multiple distinct readable words to choose a direction', () => {
  const words = ['MOUNTAIN', 'CLUB'].map(text => ({ text, confidence: 93 }))
  expect(printDirection(words, [])).toBe('forward')
  expect(printDirection([], words)).toBe('reversed')
  expect(printDirection(words, words)).toBeNull()
  expect(printDirection([], [words[0], words[0]])).toBeNull()
  expect(printDirection([], words.map(word => ({ ...word, confidence: 50 })))).toBeNull()
  expect(printDirection([], [{ text: 'MOUNTAIN', confidence: 91 }])).toBeNull()
})
