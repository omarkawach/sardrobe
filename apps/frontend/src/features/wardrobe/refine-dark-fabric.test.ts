import { expect, it } from 'vitest'
import { refineDarkFabric } from './refine-dark-fabric'
import { analysisSize as n } from './refine-cutout'

function fixture(background: number) {
  const rgb = new Uint8ClampedArray(n * n * 4).fill(background)
  const mask = new Uint8ClampedArray(n * n)
  function box(x: number, y: number, w: number, h: number, color: number[], coverage = 255) {
    for (let row = y; row < y + h; row++) {
      for (let col = x; col < x + w; col++) {
        const p = row * n + col
        rgb.set(color, p * 4)
        mask[p] = coverage
      }
    }
  }
  return { rgb, mask, box }
}

it('opens a low contrast channel connected to the backdrop and retains an enclosed label of that color', () => {
  const { rgb, mask, box } = fixture(42)
  box(150, 30, 212, 430, [34, 34, 34])
  box(242, 180, 28, 280, [42, 42, 42])
  box(218, 48, 76, 20, [42, 42, 42])
  const result = refineDarkFabric(rgb, mask, n, true)
  expect(result[300 * n + 255]).toBe(0)
  expect(result[55 * n + 255]).toBe(255)
  expect(result[300 * n + 210]).toBe(255)
  expect(mask[300 * n + 255]).toBe(255)
})

it('removes attached frame clutter while keeping a contrasting print and the photographed colors', () => {
  const { rgb, mask, box } = fixture(205)
  box(112, 40, 288, 390, [20, 25, 44])
  box(216, 120, 80, 80, [174, 133, 44])
  box(121, 430, 58, 82, [54, 42, 21])
  const photo = rgb.slice()
  const result = refineDarkFabric(rgb, mask, n, false)
  expect(result[470 * n + 140]).toBe(0)
  expect(result[170 * n + 230]).toBe(255)
  expect(result[400 * n + 120]).toBe(255)
  expect(rgb.every((v, i) => v === photo[i])).toBe(true)
})

it('avoids imposing symmetry on an asymmetric silhouette', () => {
  const { rgb, mask, box } = fixture(205)
  box(110, 45, 215, 370, [31, 31, 31])
  box(325, 50, 155, 145, [31, 31, 31])
  box(115, 415, 34, 97, [87, 63, 21])
  expect(refineDarkFabric(rgb, mask, n, false)).toBe(mask)
})

it('recovers a compact colored inset between two dark edges but leaves open background alone', () => {
  const { rgb, mask, box } = fixture(230)
  box(130, 80, 240, 300, [31, 31, 31])
  box(131, 328, 42, 35, [140, 95, 67], 0)
  box(220, 328, 42, 35, [230, 230, 230], 0)
  const result = refineDarkFabric(rgb, mask, n, false)
  expect(result[340 * n + 150]).toBe(255)
  expect(result[340 * n + 240]).toBe(0)
  expect(result[340 * n + 125]).toBe(0)
})

it('leaves a light garment and a dark cutout on a textured border untouched', () => {
  const { rgb, mask, box } = fixture(40)
  box(90, 75, 290, 320, [208, 207, 210])
  expect(refineDarkFabric(rgb, mask, n, true)).toBe(mask)
  box(90, 75, 290, 320, [29, 29, 29])
  box(0, 0, 10, n, [62, 55, 50], 0)
  expect(refineDarkFabric(rgb, mask, n, true)).toBe(mask)
})

it('keeps a supported handle with different colored fittings, excluding a nearby object', () => {
  const { rgb, mask, box } = fixture(219)
  const leather = [92, 68, 68]
  box(125, 250, 262, 180, leather)
  box(155, 100, 202, 22, leather)
  for (const x of [155, 335]) {
    box(x, 122, 22, 128, leather)
    box(x, 198, 22, 25, [150, 131, 86])
  }
  box(65, 210, 60, 190, [81, 86, 30], 200)
  const result = refineDarkFabric(rgb, mask, n, false)
  expect(result[n * 282 + 83]).toBe(0)
  expect(result[n * 210 + 165]).toBe(255)
  expect(result[n * 210 + 345]).toBe(255)
  expect(result[n * 190 + 255]).toBe(0)
  expect(result[n * 345 + 255]).toBe(255)
})
