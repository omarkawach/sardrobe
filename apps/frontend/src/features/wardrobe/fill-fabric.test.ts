import { describe, expect, it } from 'vitest'
import { fillFabric } from './fill-fabric'

function patch(width: number, height: number) {
  const data = new Uint8ClampedArray(width * height * 4)
  const holes = new Uint8Array(width * height)
  return { width, height, data, holes }
}

describe('local fabric fill', () => {
  it('fills multiple rings without touching the print, unmarked pixels or alpha', () => {
    const layout = patch(13, 13)
    const { holes, data } = layout
    for (let y = 1; y < 12; y++) {
      for (let x = 1; x < 12; x++) {
        const i = y * 13 + x
        data.set([90, 130, 170, 255], i * 4)
        if (x >= 3 && x <= 9 && y >= 3 && y <= 9) {
          holes[i] = 1
          data.set([0, 0, 0], i * 4)
        }
      }
    }
    data.set([235, 16, 50, 255], 14 * 4)
    const before = data.slice()
    expect(fillFabric(layout)).toBe(true)
    for (let i = 0; i < holes.length; i++) {
      const expected = holes[i] ? [90, 130, 170, 255] : Array.from(before.slice(4 * i, 4 * i + 4))
      expect(Array.from(data.slice(4 * i, 4 * i + 4))).toEqual(expected)
    }
  })

  it('blends opposite sides of a seam and never samples across a row break', () => {
    const layout = patch(3, 2)
    layout.data.set([20, 40, 60, 255, 0, 0, 0, 255, 80, 100, 120, 255,
      0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0])
    layout.holes.set([0, 1, 0, 1, 0, 0])
    expect(fillFabric(layout)).toBe(true)
    expect(Array.from(layout.data.slice(4, 8))).toEqual([50, 70, 90, 255])
    expect(Array.from(layout.data.slice(12, 16))).toEqual([20, 40, 60, 255])
  })

  it('rejects a disconnected gap with no fabric donor', () => {
    const layout = patch(3, 1)
    layout.data.set([100, 100, 100, 255, 255, 255, 255, 0, 0, 0, 0, 255])
    layout.holes[2] = 1
    expect(fillFabric(layout)).toBe(false)
  })
})
