import { expect, it } from 'vitest'
import { refineNeckline } from './neckline'

function shirt(color = [115, 155, 225], depth = 16) {
  const width = 256, height = 256
  const data = new Uint8ClampedArray(width * height * 4)
  const hair = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 40; x < 220; x++) {
      const p = y * width + x
      if (y < 10 || (x > 90 && x < 118 && y < 48)) continue
      const covered = x >= 146 && x < 178 && y < 10 + depth
      if (covered) hair[p] = 1
      const button = x >= 120 && x < 128 && y >= 63 && y < 72
      data.set(covered ? [80, 50, 30, 255] : button ? [255, 255, 255, 255] : [...color, 255], 4 * p)
    }
  }
  const cutout = { width, height, data: data.slice() }
  for (let i = 0; i < hair.length; i++) if (hair[i]) cutout.data[4 * i + 3] = 0
  const pixel = (x: number, y: number) => Array.from(cutout.data.slice(4 * (y * width + x), 4 * (y * width + x) + 4))
  return { source: { width, height, data }, cutout, hair, pixel }
}

it('fills an occluded shoulder from nearby fabric and keeps the open neck, buttons and photo boundaries', () => {
  const { source, cutout, hair, pixel } = shirt()
  expect(refineNeckline(source, cutout, hair)).toBe(true)
  expect(pixel(160, 19)).toEqual([115, 155, 225, 255])
  expect(pixel(105, 19)[3]).toBe(0)
  expect(pixel(124, 65)).toEqual([255, 255, 255, 255])
  expect(pixel(160, 6)[3]).toBe(0)
  expect(pixel(160, 255)).toEqual([115, 155, 225, 255])
})

it('leaves a neckline or a gap without supporting hair evidence open', () => {
  const { source, cutout, hair, pixel } = shirt()
  hair.fill(0)
  expect(refineNeckline(source, cutout, hair)).toBe(false)
  expect(pixel(160, 19)[3]).toBe(0)
})

it('declines deep or neutral-color gaps', () => {
  for (const { source, cutout, hair, pixel } of [shirt(undefined, 40), shirt([140, 140, 140])]) {
    expect(refineNeckline(source, cutout, hair)).toBe(false)
    expect(pixel(160, 19)[3]).toBe(0)
  }
})
