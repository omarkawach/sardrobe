import { expect, it, vi } from 'vitest'
import { analysisSize as n, refineCutout } from './refine-cutout'
import { keepSubject, supportsOutline } from './subject-mask'
import { softenShadow, studioMask, studioShade } from './background-edges'
import { restoreFabric } from './restore-fabric'

function scene() {
  const rgb = new Uint8ClampedArray(n * n * 4).fill(255)
  const mask = new Uint8ClampedArray(n * n)
  function rect(x: number, y: number, w: number, h: number, color: number, alpha: number) {
    for (let j = y; j < y + h; j++)
      for (let i = x; i < x + w; i++) {
        const p = j * n + i
        rgb.fill(color, 4 * p, 4 * p + 3)
        mask[p] = alpha
      }
  }
  return { rgb, mask, rect }
}

it('preserves a paired subject but drops an unrelated thumbnail', () => {
  const { mask, rect } = scene()
  rect(100, 200, 100, 50, 30, 255)
  rect(310, 200, 100, 50, 30, 255)
  rect(50, 460, 36, 21, 30, 255)
  const alpha = keepSubject(mask, n)
  expect([alpha[220 * n + 150], alpha[220 * n + 340], alpha[470 * n + 68]]).toEqual([255, 255, 0])
})

it('keeps a cropped selfie soft and does not guess sleeves or retry', async () => {
  const { rgb, mask, rect } = scene()
  rect(0, 0, n, n, 100, 0)
  rect(0, 0, n, 80, 130, 0)
  rect(150, 0, 200, 320, 190, 255)
  rect(147, 0, 3, 160, 185, 64)
  const retry = vi.fn()
  const result = await refineCutout(rgb, mask, retry)
  expect(result.preserve).toBe(true)
  expect(result.alpha[148]).toBe(64)
  expect(result.patch).toBeNull()
  expect(retry).not.toHaveBeenCalled()
})

it('recovers an uncertain white panel and clears sealed channels on a product page', () => {
  const { rgb, mask, rect } = scene()
  rect(0, 0, n, 60, 35, 230)
  rect(0, 80, n, 370, 248, 0)
  rect(70, 130, 360, 250, 210, 250)
  rect(145, 260, 43, 120, 248, 254)
  rect(255, 160, 45, 30, 248, 255)
  rect(252, 220, 70, 15, 210, 3)
  expect(studioShade(rgb)).toBe(248)
  studioMask(rgb, mask, n, 248)
  const alpha = keepSubject(mask, n)
  expect(alpha[20 * n + 99]).toBe(0)
  expect(alpha[299 * n + 166]).toBe(0)
  expect(alpha[175 * n + 280]).toBe(255)
  expect(alpha[228 * n + 280]).toBe(255)
})

it('recovers a tiny prediction with one retry and tolerates a failed retry', async () => {
  const { rgb, mask, rect } = scene()
  rect(0, 0, n, 80, 20, 0)
  rect(0, 80, n, n - 80, 150, 0)
  rect(225, 230, 60, 55, 30, 255)
  const first = mask.slice()
  rect(80, 90, 340, 320, 30, 255)
  const retry = vi.fn(async () => mask)
  expect((await refineCutout(rgb, first, retry)).alpha[160 * n + 130]).toBe(255)
  expect(retry).toHaveBeenCalledOnce()
  const fallback = await refineCutout(rgb, first, async () => {
    throw new Error('unavailable')
  })
  expect(fallback.alpha[250 * n + 250]).toBe(255)
  expect(fallback.patch).toBeNull()
})

it('rejects an outline that cuts through flat fabric', () => {
  const { rgb, mask, rect } = scene()
  rect(110, 90, 300, 300, 30, 255)
  const original = mask.slice()
  rect(110, 90, 150, 300, 30, 0)
  expect(supportsOutline(rgb, original, mask, n)).toBe(false)
})

it('copies a clipped short sleeve only on an eligible outline and never repaints the print', () => {
  const { rgb, mask, rect } = scene()
  rect(140, 55, 231, 400, 88, 255)
  rect(70, 113, 70, 99, 70, 255)
  rect(200, 150, 50, 18, 0, 255)
  expect(restoreFabric(rgb, mask, n, null)).toBeNull()
  const patch = restoreFabric(rgb, mask, n, mask)
  expect(patch?.copied).toBeGreaterThan(0)
  expect(patch?.data[4 * (155 * n + 410)]).toBe(70)
  expect(patch?.data[4 * (155 * n + 210) + 3]).toBe(0)
  expect(mask[155 * n + 410]).toBe(0)
  rect(230, 210, 40, 240, 255, 0)
  expect(restoreFabric(rgb, mask, n, mask)).toBeNull()
})

it('fades a detached studio shadow while retaining the dark contact edge', () => {
  const width = 200, height = 100
  const data = new Uint8ClampedArray(width * height * 4)
  const pixels = new Uint8ClampedArray(data.length).fill(255)
  for (let x = 10; x < 190; x++) {
    for (let y = 45; y <= 80; y++) {
      const p = 4 * (width * y + x)
      if ((x < 50 || x > 150) && y > 75 && y < 79) continue
      data[p + 3] = y === 80 ? 90 : 255
      pixels.fill(y >= 79 ? 204 : 35, p, p + 3)
    }
  }
  softenShadow(pixels, { data, width, height } as ImageData, 255)
  expect(data[4 * (width * 80 + 25) + 3]).toBeLessThan(30)
  expect(data[4 * (width * 78 + 100) + 3]).toBe(255)
})
