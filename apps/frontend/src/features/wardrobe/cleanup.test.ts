import { afterEach, expect, it, vi } from 'vitest'
import { ClothingDetector } from './cleanup'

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
