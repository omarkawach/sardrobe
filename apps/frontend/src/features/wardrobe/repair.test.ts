import { describe, expect, it } from 'vitest'
import { mendPinholes, mendSleeve } from './repair'
import { photoHint } from './photo-quality'

function canvas(width = 300) {
  const data = new Uint8ClampedArray(width * width * 4)
  const pixel = (x: number, y: number) => (y * width + x) * 4
  function paint(x: number, y: number, w: number, h: number, shade = 140) {
    for (let j = y; j < y + h; j++) {
      for (let i = x; i < x + w; i++) data.set([shade, shade, shade, 255], pixel(i, j))
    }
  }
  return { data, width, height: width, paint, pixel }
}

describe('optional garment repair', () => {
  it('fills a pinhole in uniform fabric, leaving edges and high contrast details alone', () => {
    const image = canvas()
    image.paint(40, 40, 200, 200)
    image.data[image.pixel(60, 60) + 3] = 0
    image.data[image.pixel(80, 80) + 3] = 0
    image.paint(79, 80, 1, 1, 0)
    expect(mendPinholes(image)).toBe(1)
    expect(image.data[image.pixel(60, 60) + 3]).toBe(255)
    expect(image.data[image.pixel(80, 80) + 3]).toBe(0)
    expect(image.data[image.pixel(39, 60) + 3]).toBe(0)
  })

  it('needs evidence of both cuffs and does not mirror a chest design', () => {
    const image = canvas()
    image.paint(75, 25, 150, 245)
    image.paint(20, 46, 55, 82)
    image.paint(108, 78, 18, 18, 12)
    expect(mendSleeve(image)).toBe(false)
    image.paint(225, 103, 55, 25)
    expect(mendSleeve(image)).toBe(true)
    expect(image.data[image.pixel(255, 82) + 3]).toBe(255)
    expect(image.data[image.pixel(110, 80)]).toBe(12)
    expect(image.data[image.pixel(189, 80)]).toBe(140)
    expect(image.data[image.pixel(255, 200) + 3]).toBe(0)
  })

  it('leaves complete silhouettes unchanged', () => {
    const image = canvas()
    image.paint(72, 30, 160, 240)
    image.paint(20, 48, 260, 80)
    const before = image.data.slice()
    expect(mendSleeve(image)).toBe(false)
    expect(image.data.every((byte, i) => byte === before[i])).toBe(true)
  })
})

it('offers non-blocking size, lighting and focus hints', () => {
  expect(photoHint(canvas(60))).toContain('larger')
  const image = canvas()
  image.paint(0, 0, 300, 300, 0)
  expect(photoHint(image)).toContain('more light')
  image.paint(0, 0, 300, 300, 255)
  expect(photoHint(image)).toContain('softer light')
  image.paint(0, 0, 300, 300)
  expect(photoHint(image)).toContain('focus')
})
