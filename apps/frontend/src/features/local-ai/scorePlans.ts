import { RawImage, Tensor, type AutoModelForImageTextToText, type AutoProcessor } from '@huggingface/transformers'
import type { LocalModel } from './models'

type Model = Awaited<ReturnType<typeof AutoModelForImageTextToText.from_pretrained>>
type Processor = Awaited<ReturnType<typeof AutoProcessor.from_pretrained>>

// Score each candidate as a separate yes/no question. A single decoder
// pass returns the log odds for all candidates, without numbered choices.
export async function scorePlans(
  model: Model, processor: Processor, choice: LocalModel, candidates: string[], prompt: string, image?: Blob,
) {
  const tokenizer = processor.tokenizer
  if (!tokenizer) throw new Error('Missing tokenizer.')
  const encode = (text: string) => tokenizer.encode(text, { add_special_tokens: false })
  const answerToken = (word: string) => {
    const ids = encode(choice === 'small' ? ' ' + word : word)
    if (ids.length !== 1) throw new Error('Expected a single answer token.')
    return ids[0]
  }
  const yes = answerToken('Yes'), no = answerToken('No')
  const options = { add_generation_prompt: true, enable_thinking: false, tokenize: false }
  const chats = candidates.map(candidate => {
    const text = { type: 'text', text: (prompt + ' ' + candidate + ' Yes or no?').replace(/<[^>]*>/g, '') }
    const content = image ? [{ type: 'image' }, text] : [text]
    const chat = processor.apply_chat_template([{ role: 'user', content }], options)
    if (typeof chat !== 'string') throw new Error('Missing chat template.')
    return chat
  })
  const tensors = new Set<Tensor>()
  function keep(t: Tensor) {
    tensors.add(t)
    return t
  }
  function track(values: object) {
    for (const value of Object.values(values)) if (value instanceof Tensor) keep(value)
  }
  try {
    const tokens = chats.map(encode)
    let vision: Tensor | undefined
    let offset = 0
    if (image) {
      const raw = await RawImage.read(image)
      const scale = Math.min(1, 96 / Math.max(raw.width, raw.height))
      const photo = choice === 'small' || scale === 1 ? raw
        : await raw.resize(Math.max(1, Math.round(raw.width * scale)), Math.max(1, Math.round(raw.height * scale)))
      const pre = processor.image_processor
      if (!pre) throw new Error('Missing image processor.')
      // Smol already resamples each unsplit image to its fixed encoder size.
      // Avoid upscaling it to 2048 first. The worker serializes requests.
      const resize = pre.do_resize
      if (choice === 'small') pre.do_resize = false
      let inputs
      try {
        inputs = choice === 'small' ? await processor(chats[0], photo, { do_image_splitting: false })
          : await processor(photo, chats[0], { add_special_tokens: false })
      } finally {
        pre.do_resize = resize
      }
      track(inputs)
      vision = keep(await model.encode_image(inputs))
      // The processor expands the common image placeholder differently for
      // each model. Reuse its expanded prefix and the same visual embedding.
      const config = model.config as { image_token_id?: number; image_token_index?: number }
      const imageId = config.image_token_index ?? config.image_token_id
      const expanded = Array.from(inputs.input_ids.data as BigInt64Array, Number)
      if (imageId == null || !expanded.includes(imageId)) throw new Error('Missing image token.')
      offset = expanded.indexOf(imageId)
      const marker = tokens[0].indexOf(imageId)
      if (marker < 0) throw new Error('Missing image marker.')
      const prefix = expanded.slice(0, expanded.length - tokens[0].length + marker + 1)
      for (const row of tokens) row.splice(0, marker + 1, ...prefix)
    }

    // Align final tokens across different caption lengths. Padding on the
    // right would score the padding token for all but the longest prompt.
    const width = Math.max(...tokens.map(row => row.length))
    const ids = new BigInt64Array(tokens.length * width)
    const mask = new BigInt64Array(ids.length)
    const starts = tokens.map((row, i) => {
      const end = (i + 1) * width
      ids.set(row.map(BigInt), end - row.length)
      mask.fill(1n, end - row.length, end)
      return end - row.length
    })
    const shape = [tokens.length, width]
    const input_ids = keep(new Tensor('int64', ids, shape))
    const attention_mask = keep(new Tensor('int64', mask, shape))
    let inputs_embeds
    if (vision) {
      const embeds = keep(await model.encode_text({ input_ids }))
      const data = embeds.data as Float32Array
      const size = vision.size / embeds.dims[2]
      if (!Number.isInteger(size) || starts.some((_, i) => offset + size > tokens[i].length)) {
        throw new Error('Invalid visual embedding shape.')
      }
      for (const start of starts) data.set(vision.data as Float32Array, (start + offset) * embeds.dims[2])
      inputs_embeds = embeds
    }
    const output = await model.forward({
      input_ids, attention_mask, inputs_embeds, num_logits_to_keep: keep(new Tensor('int64', [1n], [])),
    })
    track(output)
    const last = keep(output.logits.slice(null, -1, null))
    const logits = keep(last.to('float32'))
    return candidates.map((_, i) => {
      const base = i * logits.dims[1]
      return Number(logits.data[base + yes]) - Number(logits.data[base + no])
    })
  } finally {
    for (const tensor of tensors) tensor.dispose()
  }
}
