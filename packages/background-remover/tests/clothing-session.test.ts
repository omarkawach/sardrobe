import { expect, it, vi } from 'vitest'
import { createClothingSegmenter } from '../src/clothing'

const { dispose, run } = vi.hoisted(() => ({ dispose: vi.fn(), run: vi.fn() }))
vi.mock('../src/fetch-model', () => ({ fetchModelBytes: async () => new ArrayBuffer(1) }))
vi.mock('../src/session', () => ({
  getSession: async () => ({ session: { run } }),
  ort: { env: { wasm: {} }, Tensor: class { dispose = dispose } },
}))

it('releases the input after a failed run and both tensors after an invalid mask', async () => {
  const detect = await createClothingSegmenter('https://wardrobe.test/wasm/')
  const sample = { data: new Uint8ClampedArray(256 * 256 * 4) } as ImageData
  run.mockRejectedValueOnce(new Error('Inference failed'))
  await expect(detect(sample)).rejects.toThrow('Inference failed')
  expect(dispose).toHaveBeenCalledOnce()

  const release = vi.fn()
  run.mockResolvedValueOnce({ Identity: { data: new Float32Array(1), dispose: release } })
  await expect(detect(sample)).rejects.toThrow('Unexpected clothing mask')
  expect(dispose).toHaveBeenCalledTimes(2)
  expect(release).toHaveBeenCalledOnce()
})
