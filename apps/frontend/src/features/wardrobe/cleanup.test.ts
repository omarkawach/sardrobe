import { afterEach, expect, it, vi } from 'vitest'
import { ClothingDetector, coversSubject } from './cleanup'

vi.mock('./import-processing', () => ({ canvasToWebp: vi.fn() }))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('keeps the worker through slow background removal and releases it only between batches', () => {
  vi.useFakeTimers()
  vi.stubGlobal('Worker', class { terminate = vi.fn() })
  const detector = new ClothingDetector()
  const worker = detector.prepare()
  vi.advanceTimersByTime(120000)
  expect(detector.prepare()).toBe(worker)

  detector.closeWhenIdle()
  vi.advanceTimersByTime(89000)
  expect(detector.prepare()).toBe(worker)
  vi.advanceTimersByTime(120000)
  expect(worker.terminate).not.toHaveBeenCalled()

  detector.closeWhenIdle()
  vi.advanceTimersByTime(90000)
  expect(worker.terminate).toHaveBeenCalledOnce()
  expect(detector.prepare()).not.toBe(worker)
  detector.close()
})

it('rejects a small or peripheral clothing prediction before replacing the subject', () => {
  const alpha = new Uint8ClampedArray(100 * 100)
  for (let y = 0; y < 100; y++) alpha.fill(255, y * 100, y * 100 + 18)
  expect(coversSubject(alpha)).toBe(false)
  alpha.fill(0)
  alpha.fill(255, 4700, 5200)
  expect(coversSubject(alpha)).toBe(false)
  for (let y = 20; y < 80; y++) alpha.fill(255, y * 100 + 30, y * 100 + 70)
  expect(coversSubject(alpha)).toBe(true)
})
