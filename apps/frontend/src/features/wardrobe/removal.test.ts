import { afterEach, expect, it, vi } from 'vitest'
import { BackgroundRemover, backgroundRemovalProgressLabel } from './import-processing'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function startRemoval(mobile = true) {
  const terminate = vi.fn()
  const postMessage = vi.fn()
  vi.stubGlobal('window', { location: { origin: 'https://wardrobe.test' } })
  vi.stubGlobal('Worker', class {
    terminate = terminate
    postMessage = postMessage
  })
  const remover = new BackgroundRemover()
  const controller = new AbortController()
  const bitmap = {} as ImageBitmap
  const result = remover.remove(bitmap, 'shirt.jpg', mobile, controller.signal, vi.fn())
  return { result, controller, postMessage, terminate }
}

it.each([true, false])('uses the same worker and cancels discarded drafts (mobile %s)', async mobile => {
  const { result, controller, postMessage, terminate } = startRemoval(mobile)
  expect(postMessage.mock.calls[0][0]).toEqual({ bitmap: {} })
  controller.abort()
  await expect(result).rejects.toThrow()
  expect(terminate).toHaveBeenCalledOnce()
})

it('releases a stalled worker instead of leaving the queue blocked', async () => {
  vi.useFakeTimers()
  const { result, terminate } = startRemoval()
  const failure = expect(result).rejects.toThrow(/timed out/)
  await vi.advanceTimersByTimeAsync(90000)
  await failure
  expect(terminate).toHaveBeenCalledOnce()
})

it('describes reading and checking model bytes without claiming a network transfer', () => {
  expect(backgroundRemovalProgressLabel({ stage: 'fetch-model', ratio: 0.185 })).toBe('Loading removal model... 50%')
  expect(backgroundRemovalProgressLabel({ stage: 'verify-model', ratio: 0.36 })).toBe('Checking removal model...')
})
