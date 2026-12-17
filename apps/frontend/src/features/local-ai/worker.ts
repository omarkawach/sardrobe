/// <reference lib="webworker" />

import { AutoModelForImageTextToText, AutoProcessor, RawImage, Tensor, env, type ProgressCallback } from '@huggingface/transformers'
import type { Inference, WorkerRequest, WorkerResult } from './engine'
import { scorePlans } from './scorePlans'
import { localModels, type LocalModel } from './models'

const runtimeBase = new URL(`/vendor/transformers/${__TRANSFORMERS_VERSION__}/`, self.location.origin)
if (env.backends.onnx.wasm) {
  env.backends.onnx.wasm.wasmPaths = {
    mjs: new URL('ort-wasm-simd-threaded.asyncify.mjs', runtimeBase).href,
    wasm: new URL('ort-wasm-simd-threaded.asyncify.wasm', runtimeBase).href,
  }
}

function send(message: WorkerResult) {
  self.postMessage(message)
}

async function load(choice: LocalModel) {
  const config = localModels[choice]
  const files = new Map<string, number>()
  let lastPercent = 0
  const progress: ProgressCallback = event => {
    if (event.status !== 'progress' || !event.file.startsWith('onnx/')) return
    files.set(event.file, event.loaded)
    const loaded = Array.from(files.values()).reduce((sum, bytes) => sum + bytes, 0)
    const percent = Math.min(99, Math.floor(100 * loaded / config.bytes))
    if (percent > lastPercent) {
      send({ type: 'progress', percent })
      lastPercent = percent
    }
  }

  const [processor, model] = await Promise.all([
    AutoProcessor.from_pretrained(config.id),
    AutoModelForImageTextToText.from_pretrained(config.id, {
      device: 'webgpu',
      dtype: config.dtype,
      progress_callback: progress,
    }),
  ])

  return async ({ prompt, image, maxOutputTokens, singleItem, candidates }: Inference) => {
    if (candidates) {
      const scores = await scorePlans(model, processor, choice, candidates, prompt, image)
      return JSON.stringify(scores)
    }
    const text = { type: 'text', text: prompt }
    const visual = { type: 'image' }
    const content = !image ? [text] : choice === 'small' ? [text, visual] : [visual, text]
    const options = { add_generation_prompt: true, enable_thinking: false, tokenize: false }
    const chat = processor.apply_chat_template([{ role: 'user', content }], options)
    if (typeof chat !== 'string' || !processor.tokenizer) throw new Error('Missing chat template or tokenizer.')
    const photo = image && await RawImage.read(image)
    // The processors have opposite argument orders. Text-only SmolVLM
    // requests also need to bypass its image processor in Transformers.js 4.3.
    let inputs
    if (!photo) inputs = processor.tokenizer(chat, { add_special_tokens: false })
    else if (choice === 'small') {
      // A single cutout needs one view. OCR still runs on the full resolution tag.
      inputs = await processor(chat, photo, singleItem ? { do_image_splitting: false } : {})
    } else inputs = await processor(photo, chat, { add_special_tokens: false })
    try {
      const output = await model.generate({ ...inputs, max_new_tokens: maxOutputTokens, do_sample: false })
      if (!(output instanceof Tensor)) throw new Error('Expected generated tokens.')
      try {
        const answer = output.slice(null, [inputs.input_ids.dims.at(-1), null])
        try {
          return processor.batch_decode(answer, { skip_special_tokens: true })[0]
        } finally {
          answer.dispose()
        }
      } finally {
        output.dispose()
      }
    } finally {
      for (const tensor of Object.values(inputs)) {
        if (tensor instanceof Tensor) tensor.dispose()
      }
    }
  }
}

let infer: Awaited<ReturnType<typeof load>>
let queue = Promise.resolve()
self.onmessage = ({ data }: MessageEvent<WorkerRequest>) => {
  // A model session owns its generation cache and handles one request at a time.
  queue = queue.then(async () => {
    if ('load' in data) {
      infer = await load(data.load)
      send({ type: 'ready' })
    } else {
      send({ type: 'answer', id: data.id, text: await infer(data) })
    }
  }).catch(() => {
    send('load' in data ? { type: 'load-error' } : { type: 'error', id: data.id })
  })
}
