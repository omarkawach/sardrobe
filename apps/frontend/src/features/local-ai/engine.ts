import { beginLocalAiLoad, finishLocalAiLoad, recordLocalAiLoadProgress } from './lifecycle'
import type { LocalModel } from './models'
import type { LocalAiStatus } from './types'

export type Inference = { prompt: string; candidates?: string[]; image?: Blob; maxOutputTokens: number; singleItem?: boolean }
export type WorkerRequest = { load: LocalModel } | (Inference & { id: number })
export type WorkerResult =
  | { type: 'progress'; percent: number }
  | { type: 'ready' }
  | { type: 'load-error' }
  | { type: 'answer'; id: number; text: string }
  | { type: 'error'; id: number }

type Pending = { resolve: (text: string) => void; reject: (error: Error) => void }
type Session = { choice: LocalModel; worker: Worker; pending: Map<number, Pending>; ready: boolean }
let active: Session | undefined
let nextId = 0

export function activeModel() {
  return active?.choice
}

export function startLocalAi(choice: LocalModel, onStatus: (status: LocalAiStatus) => void) {
  if (!navigator.gpu) {
    onStatus({ phase: 'unsupported', message: 'On-device AI needs a browser with WebGPU.', progress: null })
    return
  }
  let worker: Worker
  try {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  } catch {
    onStatus({ phase: 'error', message: 'Couldn’t open AI. Turn it off and try again.', progress: null })
    return
  }

  beginLocalAiLoad()
  const session: Session = { choice, worker, pending: new Map(), ready: false }
  active = session
  let recorded = 0

  function stop() {
    if (active !== session) return
    active = undefined
    worker.terminate()
    finishLocalAiLoad()
    for (const request of session.pending.values()) request.reject(new DOMException('AI stopped.', 'AbortError'))
    session.pending.clear()
  }

  function failed() {
    if (active !== session) return
    stop()
    const message = choice === 'large'
      ? 'Couldn’t load this size. Try Small and quick or turn AI off and retry.'
      : 'Couldn’t load AI. Check your connection and turn AI off and on to retry.'
    onStatus({ phase: 'error', message, progress: null })
  }

  worker.onerror = failed
  worker.onmessageerror = failed
  worker.onmessage = ({ data }: MessageEvent<WorkerResult>) => {
    if (active !== session) return
    if (data.type === 'load-error') return failed()
    if (data.type === 'progress') {
      if (data.percent >= recorded + 5) {
        recorded = data.percent
        recordLocalAiLoadProgress(recorded)
      }
      onStatus({ phase: 'downloading', message: 'Downloading AI… ' + data.percent + '%', progress: data.percent })
    } else if (data.type === 'ready') {
      finishLocalAiLoad()
      session.ready = true
      onStatus({ phase: 'ready', message: 'AI is ready on this device.', progress: 100 })
    } else {
      const request = session.pending.get(data.id)
      session.pending.delete(data.id)
      if (data.type === 'answer') request?.resolve(data.text)
      else request?.reject(new Error('AI couldn’t finish this request. Try a shorter description or a different photo.'))
    }
  }
  worker.postMessage({ load: choice } satisfies WorkerRequest)
  return stop
}

export async function generate(request: Inference, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted()
  const session = active
  if (!session?.ready) throw new DOMException('AI is not ready.', 'AbortError')
  const id = nextId++
  const cancel = () => session.pending.get(id)?.reject(new DOMException('Request cancelled.', 'AbortError'))
  try {
    return await new Promise<string>((resolve, reject) => {
      session.pending.set(id, { resolve, reject })
      signal?.addEventListener('abort', cancel, { once: true })
      session.worker.postMessage({ id, ...request } satisfies WorkerRequest)
    })
  } finally {
    signal?.removeEventListener('abort', cancel)
    session.pending.delete(id)
  }
}
