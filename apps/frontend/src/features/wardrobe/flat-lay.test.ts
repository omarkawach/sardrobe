import { describe, expect, it } from 'vitest'
import { layOutShirt, shirtShape } from './flat-lay'

function shirt(sleeve: 'left' | 'right' | 'both' | 'none') {
  const width = 360
  const height = 440
  const data = new Uint8ClampedArray(width * height * 4)
  function rect(x: number, y: number, w: number, h: number, color: number[]) {
    for (let j = y; j < y + h; j++) {
      for (let i = x; i < x + w; i++) data.set(color, (j * width + i) * 4)
    }
  }
  const fabric = [20, 80, 124, 255]
  rect(90, 20, 180, 400, fabric)
  if (sleeve === 'left' || sleeve === 'both') rect(25, 35, 65, 160, fabric)
  if (sleeve === 'right' || sleeve === 'both') rect(270, 35, 65, 160, fabric)
  rect(142, 120, 18, 14, [221, 14, 19, 255])
  return { data, width, height, rect }
}

describe('on-device shirt reconstruction', () => {
  it.each(['left', 'right'] as const)('spreads a single %s sleeve and protects the chest mark', side => {
    const source = shirt(side)
    const before = source.data.slice()
    const { data, holes, width, height } = layOutShirt(source)!
    expect(source.data.every((v, i) => v === before[i])).toBe(true)
    const at = (x: number, y: number) => Math.floor(y * height) * width + Math.floor(x * width)
    expect(data[at(0.1, 0.3) * 4 + 3]).toBe(255)
    expect(data[at(0.9, 0.3) * 4 + 3]).toBe(255)
    expect(data[at(0.9, 0.7) * 4 + 3]).toBe(0)
    let protectedMark = 0, paintedOver = 0, duplicated = 0, background = 0
    for (let i = 0; i < holes.length; i++) {
      if (holes[i] && !data[i * 4 + 3]) background++
      if (data[i * 4] !== 221) continue
      protectedMark++
      if (holes[i]) paintedOver++
      if (i % width > width / 2) duplicated++
    }
    expect(protectedMark).toBeGreaterThan(50)
    expect({ paintedOver, duplicated, background }).toEqual({ paintedOver: 0, duplicated: 0, background: 0 })
    expect(holes.some(Boolean)).toBe(true)
  })

  it('declines intact shapes, missing cuffs, central holes and long sleeves', () => {
    expect(shirtShape(shirt('both'))).toBeNull()
    expect(shirtShape(shirt('none'))).toBeNull()
    const blocked = shirt('left')
    blocked.rect(150, 80, 50, 90, [0, 0, 0, 0])
    expect(layOutShirt(blocked)).toBeNull()
    const long = shirt('left')
    long.rect(25, 185, 65, 170, [20, 80, 124, 255])
    expect(layOutShirt(long)).toBeNull()
  })

  it('keeps the collar and chest aligned when the phone obscures one side', () => {
    const source = shirt('left')
    const before = shirtShape(source)!
    source.rect(245, 202, 25, 42, [0, 0, 0, 0])
    const after = shirtShape(source)!
    expect(after.axis(after.top)).toBeCloseTo(before.axis(before.top))
    expect(after.lean).toBeCloseTo(before.lean)
  })
})
