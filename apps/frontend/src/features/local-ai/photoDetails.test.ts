import { expect, it } from 'vitest'
import { inspectCutout } from './photoDetails'

function cutout(occupied: (x: number, y: number) => boolean, rgb = [24, 29, 55]) {
  const width = 64, height = 100
  const pixels = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      pixels.set(occupied(x, y) ? [...rgb, 255] : [255, 255, 255, 0], 4 * (y * width + x))
    }
  }
  return inspectCutout(pixels, width, height)
}

it('measures a persistent leg gap independently of background and fabric color', () => {
  const fabric = (x: number, y: number) => Math.abs(x - 32) < 18 + 0.13 * y
  const pants = cutout((x, y) => fabric(x, y) && (y < 36 || Math.abs(x - 32) > 1))
  expect(pants).toMatchObject({ color: 'Navy', legs: true, wideLeg: true, flared: false })
  expect(cutout(fabric)).toMatchObject({ legs: false, wideLeg: false, flared: true })
  expect(cutout((x, y) => fabric(x, y) && (y < 85 || x !== 32))?.legs).toBe(false)
  expect(cutout(() => false)).toBeUndefined()
})

it('retains dark saturated colors and detects a narrow strap above a bag', () => {
  const bag = cutout((x, y) => y >= 50 || x === 4 || x === 59, [90, 32, 45])
  expect(bag).toMatchObject({ color: 'Burgundy', strap: true, legs: false })
  expect(cutout(() => true, [12, 12, 12])?.color).toBe('Black')
})

it('separates a straight hem from a sloping edge or an opaque background', () => {
  expect(cutout((x, y) => y < 90 && x > 4 && x < 60)?.straightHem).toBe(true)
  expect(cutout((x, y) => y < 68 + x / 2)?.straightHem).toBe(false)
  expect(cutout(() => true)?.straightHem).toBe(false)
})

it('recognizes tapered and straight legs only when there is a leg gap', () => {
  const pants = (x: number, y: number) => y < 34 || Math.abs(x - 32) > 3
  expect(cutout(pants)?.legShape).toBe('straight')
  expect(cutout((x, y) => pants(x, y) && Math.abs(x - 32) < 32 - y / 6)?.legShape).toBe('tapered')
  expect(cutout(() => true)?.legShape).toBe('')
})

it('requires a neckline and a sustained one-sided drop for a draped top', () => {
  const garment = (x: number, y: number) => y >= (Math.abs(x - 32) < 15 ? 5 : 0)
    && y < (x >= 40 && x <= 57 ? 99 : 72)
  expect(cutout(garment)?.asymmetricTop).toBe(true)
  expect(cutout((x, y) => garment(63 - x, y))?.asymmetricTop).toBe(true)
  expect(cutout((x, y) => y < (x > 40 ? 99 : 72))?.asymmetricTop).toBe(false)
  expect(cutout((x, y) => garment(x, y) && y < 72)?.asymmetricTop).toBe(false)
})
