import { expect, it } from 'vitest'
import { mendSides, shapeNeck, softenTrim } from './precut-edges'
import { trimFragments } from './trim-fragments'
import { refineScene } from './refine-scene'
import { precutPlan, trimPrecut } from './precut-cleanup'

function fixture(background = [245, 245, 245], width = 256, height = width) {
  const data = new Uint8ClampedArray(width * height * 4)
  const mask = new Uint8ClampedArray(width * height)
  function rect(x: number, y: number, w: number, h: number, color: number[], alpha = 255) {
    for (let row = y; row < y + h; row++) {
      for (let col = x; col < x + w; col++) {
        const p = row * width + col
        data.set(color, 4 * p)
        data[4 * p + 3] = mask[p] = alpha
      }
    }
  }
  rect(0, 0, width, height, background, 0)
  return { data, width, height, mask, rect }
}

it('removes a connected neutral shadow without opening holes in a print', () => {
  const { data, mask, width, rect } = fixture()
  rect(50, 20, 160, 212, [42, 32, 65])
  rect(210, 24, 10, 202, [212, 210, 209])
  rect(100, 100, 34, 40, [250, 250, 250])
  const refined = refineScene(data, mask, width, true, true)
  expect(refined[120 * width + 214]).toBe(0)
  expect(refined[120 * width + 115]).toBe(255)
  expect(mask[120 * width + 214]).toBe(255)
})

it('clears a sealed background patch between sleeves on a uniform surface', () => {
  const bg = [35, 35, 35]
  const { data, mask, width, rect } = fixture(bg)
  rect(30, 20, 196, 220, [220, 205, 195])
  rect(66, 187, 124, 53, bg)
  const refined = refineScene(data, mask, width, true)
  expect(refined[210 * width + 120]).toBe(0)
  expect(refined[210 * width + 46]).toBe(255)
})

it('preserves a near-white garment with widespread ambiguous highlights', () => {
  const { data, mask, width, rect } = fixture()
  rect(50, 20, 160, 212, [243, 243, 243])
  rect(90, 84, 50, 80, [245, 245, 245])
  expect(refineScene(data, mask, width, true)).toBe(mask)
})

it('trims attached clutter while preserving the pale main panel and a small button', () => {
  const { data, mask, width, rect } = fixture([132, 105, 92])
  rect(58, 25, 140, 195, [225, 218, 204])
  rect(85, 110, 10, 10, [20, 15, 14])
  rect(14, 95, 44, 110, [80, 48, 15])
  const refined = refineScene(data, mask, width, false)
  expect(refined[140 * width + 30]).toBe(0)
  expect(refined[115 * width + 89]).toBe(255)
  expect(refined[165 * width + 78]).toBe(255)
})

it('recovers a connected dark panel without adding unrelated dark objects', () => {
  const { data, mask, width, rect } = fixture([202, 170, 154])
  rect(28, 82, 200, 112, [211, 120, 66])
  rect(137, 100, 85, 83, [180, 160, 95])
  rect(35, 100, 90, 86, [18, 10, 12])
  rect(36, 85, 78, 15, [18, 10, 12], 0)
  rect(60, 10, 40, 35, [18, 10, 12], 0)
  const refined = refineScene(data, mask, width, false)
  expect(refined[94 * width + 75]).toBe(255)
  expect(refined[28 * width + 75]).toBe(0)
})

it('keeps a source with a genuine white printed detail and no hanger', () => {
  const image = fixture()
  image.rect(24, 72, 200, 160, [15, 15, 15])
  image.rect(75, 90, 95, 40, [225, 225, 225])
  const first = image.data.slice()
  expect(trimPrecut(image)).toBeNull()
  expect(image.data.every((c, i) => c === first[i])).toBe(true)
})

it('removes a light hanger above a dark garment on a non-square canvas', () => {
  const image = fixture([0, 0, 0], 200, 300)
  image.rect(25, 65, 150, 200, [12, 14, 16])
  image.rect(95, 12, 10, 53, [190, 195, 200])
  image.rect(80, 93, 40, 10, [255, 255, 255])
  expect(trimPrecut(image)).toBe('hanger')
  expect(image.data[4 * (31 * 200 + 99) + 3]).toBe(0)
  expect(image.data[4 * (98 * 200 + 99) + 3]).toBe(255)
})

it('requires both wearer evidence and a compatible garment before trimming the neckline', () => {
  const image = fixture()
  image.rect(10, 0, 236, 256, [90, 75, 33])
  image.rect(95, 0, 65, 54, [208, 165, 142])
  expect(precutPlan(image)).toBeNull()
  expect(trimPrecut(image, 'neck')).toBe('wearer')
  expect(image.data[4 * (11 * 256 + 120) + 3]).toBe(0)
  expect(image.data[4 * (150 * 256 + 120) + 3]).toBe(255)
})

it('removes a projection between continuous edges but preserves a same-fabric tab', () => {
  const { data, mask, width, rect } = fixture([145, 118, 93], 512)
  const fabric = [20, 18, 18]
  rect(100, 50, 312, 400, fabric)
  rect(82, 200, 18, 38, [87, 80, 63])
  rect(412, 200, 18, 38, fabric)
  const result = trimFragments(data, mask, width)
  expect(result[218 * width + 91]).toBe(0)
  expect(result[218 * width + 100]).toBe(255)
  expect(result[218 * width + 420]).toBe(255)
  expect(mask[218 * width + 91]).toBe(255)
})

it('protects a multicolored garment and its contrasting trim', () => {
  const { data, mask, width, rect } = fixture([60, 60, 60], 512)
  rect(100, 50, 312, 400, [20, 18, 18])
  rect(100, 50, 156, 400, [34, 106, 185])
  rect(82, 200, 18, 38, [87, 80, 63])
  expect(trimFragments(data, mask, width)).toBe(mask)
})

it('removes a thin trail below a broad hem without cutting into the hem', () => {
  const { data, mask, width, rect } = fixture([128, 118, 108], 512)
  rect(115, 50, 288, 419, [22, 22, 22])
  rect(202, 469, 29, 43, [70, 66, 65], 100)
  const result = trimFragments(data, mask, width)
  expect(result[468 * width + 210]).toBe(255)
  expect(result[488 * width + 210]).toBe(0)
})

it('clears collar spikes only when two intact panels taper towards each other', () => {
  const image = fixture([10, 10, 10], 200, 300)
  image.rect(10, 20, 180, 260, [98, 75, 35])
  const keep = Uint8Array.from(image.mask, (a) => Number(a > 0))
  const opening = (y: number, left: number, right: number) => keep.fill(0, y * 200 + left, y * 200 + right)
  opening(41, 80, 120)
  opening(56, 75, 125)
  shapeNeck(image, keep, false)
  expect(keep[30 * 200 + 82]).toBe(1)
  keep.fill(1, 56 * 200 + 10, 56 * 200 + 190)
  opening(56, 85, 115)
  shapeNeck(image, keep, false)
  expect(keep[30 * 200 + 82]).toBe(0)
  expect(keep[30 * 200 + 65]).toBe(1)
  expect(keep[30 * 200 + 130]).toBe(1)
  expect(keep[57 * 200 + 100]).toBe(1)
})

it('mends both trouser seams from their own leg within the source alpha', () => {
  const image = fixture([0, 0, 0], 200, 400)
  image.rect(38, 30, 124, 320, [130, 110, 100])
  image.rect(38, 184, 60, 150, [160, 140, 130])
  image.rect(102, 184, 60, 150, [110, 90, 80])
  const keep = Uint8Array.from(image.mask, (a) => Number(a > 0))
  const row = 120 * 200
  keep.fill(0, row + 38, row + 45)
  keep.fill(0, row + 155, row + 162)
  image.data[4 * (row + 39) + 3] = 0
  mendSides(image, keep)
  expect(keep[row + 39]).toBe(0)
  expect(keep[row + 40]).toBe(1)
  expect(keep[row + 160]).toBe(1)
  expect(image.data[4 * (row + 40)]).toBe(160)
  expect(image.data[4 * (row + 160)]).toBe(110)
  expect(image.data[4 * (row + 100)]).toBe(130)
  expect(image.data[4 * (45 * 200 + 40)]).toBe(130)
})

it('softens a stair step without expanding the cutout or increasing source opacity', () => {
  const image = fixture()
  image.rect(50, 30, 150, 130, [40, 40, 40])
  image.rect(50, 31, 1, 1, [40, 40, 40], 122)
  const keep = Uint8Array.from(image.mask, (a) => Number(a > 0))
  softenTrim(image, keep, 0.3)
  const opacity = (x: number, y: number) => image.data[4 * (y * 256 + x) + 3]
  expect(opacity(50, 30)).toBeLessThan(255)
  expect(opacity(50, 31)).toBeLessThanOrEqual(122)
  expect(opacity(49, 30)).toBe(0)
  expect(opacity(100, 45)).toBe(255)
})
