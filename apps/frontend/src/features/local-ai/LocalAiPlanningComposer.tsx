import { Button, Checkbox, Progress, ProgressIndicator, ProgressTrack } from '@sardrobe/react-components'
import { ImagePlus, Sparkles, X } from 'lucide-react'
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { Outfit } from '../outfits/domain'
import type { WardrobeItem } from '../wardrobe/domain'
import { StyleContext } from '../wardrobe/styleContext'
import { planningCatalog } from './planningTools'
import type { LocalAiOutfitSuggestion, LocalAiPackingSuggestion, LocalAiStatus } from './types'

type LocalAiPlanningComposerProps = {
  items: WardrobeItem[]
  status: LocalAiStatus
  onStatusChange: (status: LocalAiStatus) => void
} & (
  | { mode: 'outfits'; outfits: Outfit[]; recentDrafts: string[][]; onApply: (suggestion: LocalAiOutfitSuggestion) => void }
  | { mode: 'packing'; outfits: Outfit[]; onApply: (suggestion: LocalAiPackingSuggestion) => void }
)

const copy = {
  outfits: {
    title: 'Create outfit with AI',
    label: 'Describe the look',
    placeholder: 'Dinner outside on a cool evening, polished but relaxed…',
    action: 'Submit',
  },
  packing: {
    title: 'Plan with AI',
    label: 'Describe the trip',
    placeholder: 'Four days in Lisbon in September, lots of walking and one nice dinner…',
    action: 'Submit',
  },
} as const

export function LocalAiPlanningComposer(props: LocalAiPlanningComposerProps) {
  const profile = useContext(StyleContext)
  const [useStyle, setUseStyle] = useState(true)
  const pending = useRef<AbortController | null>(null)
  const { onStatusChange } = props
  useEffect(() => () => {
    if (pending.current) {
      pending.current.abort()
      onStatusChange({ phase: 'ready', message: 'AI is ready on this device.', progress: 100 })
    }
  }, [onStatusChange])
  const [instruction, setInstruction] = useState('')
  const [referenceImage, setReferenceImage] = useState<File | null>(null)
  const [error, setError] = useState('')
  const referenceImageUrl = useMemo(
    () => referenceImage ? URL.createObjectURL(referenceImage) : null,
    [referenceImage],
  )
  const content = copy[props.mode]
  const busy = props.status.phase === 'preparing'
    || props.status.phase === 'downloading'
    || props.status.phase === 'running'
  const ready = props.status.phase === 'ready'
  const requestReady = instruction.trim().length > 0
    || referenceImage !== null

  useEffect(() => {
    if (!referenceImageUrl) return
    return () => URL.revokeObjectURL(referenceImageUrl)
  }, [referenceImageUrl])

  async function fillForm() {
    if (!requestReady || busy || pending.current) return
    const controller = new AbortController()
    const { signal } = controller
    pending.current = controller
    setError('')

    try {
      const onStatus = (status: LocalAiStatus) => {
        if (!signal.aborted) props.onStatusChange(status)
      }
      onStatus({ phase: 'running', message: 'Reading your wardrobe…', progress: null })
      const [runtime, catalog] = await Promise.all([import('./runtime'), planningCatalog(props.mode, signal)])
      signal.throwIfAborted()
      const stylePreference = useStyle ? (catalog ? catalog.stylePreference : profile?.preference) : undefined
      const request = { instruction, stylePreference, signal, items: catalog?.items ?? props.items, referenceImage: referenceImage ?? undefined, onStatus }
      if (props.mode === 'outfits') {
        const suggestion = await runtime.suggestOutfit({
          ...request,
          wardrobe: props.items,
          recent: [...props.recentDrafts, ...props.outfits.slice(0, 12).map(o => o.items.map(item => item.id))],
        })
        if (!signal.aborted) props.onApply(suggestion)
      } else {
        const suggestion = await runtime.suggestPackingPlan({ ...request, outfits: catalog?.outfits ?? props.outfits })
        if (!signal.aborted) props.onApply(suggestion)
      }
    } catch (caught) {
      if (signal.aborted || (caught instanceof Error && caught.name === 'AbortError')) return
      const message = caught instanceof Error ? caught.message : 'AI could not finish this request.'
      setError(message)
      props.onStatusChange({ phase: 'ready', message: 'AI is ready on this device.', progress: 100 })
    } finally {
      pending.current = null
    }
  }

  return (
    <section className={`closet-local-ai-inline closet-local-ai-inline--${props.mode}`} aria-label={content.title}>
      <p className="closet-local-ai-inline__privacy">
        AI uses your saved clothes and optional reference image on this device. Review the draft before saving.
      </p>
      <div className="closet-local-ai-inline__controls">
        <label className="closet-local-ai-inline__prompt">
          <span><Sparkles size={15} aria-hidden="true" />{content.label}</span>
          <textarea
            value={instruction}
            onChange={(event) => setInstruction(event.target.value)}
            placeholder={content.placeholder}
            rows={2}
          />
        </label>

        {profile?.preference && (
          <label className="closet-local-ai-inline__style">
            <Checkbox checked={useStyle} onCheckedChange={setUseStyle} disabled={busy} />
            Use my style
          </label>
        )}
        <div className="closet-local-ai-inline__actions">
          <div className="closet-local-ai-inline__reference">
            {referenceImageUrl ? (
              <span className="closet-local-ai-inline__reference-preview">
                <img src={referenceImageUrl} alt="Planning reference" />
                <button type="button" aria-label="Remove reference image" onClick={() => setReferenceImage(null)}>
                  <X size={14} aria-hidden="true" />
                </button>
              </span>
            ) : (
              <label>
                <ImagePlus size={14} aria-hidden="true" />
                <span>Reference image</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(event) => setReferenceImage(event.currentTarget.files?.[0] ?? null)}
                />
              </label>
            )}
          </div>

          <Button
            color="primary"
            size="sm"
            type="button"
            disabled={!ready || props.items.length === 0 || !requestReady}
            onClick={() => void fillForm()}
          >
            {busy ? 'Working…' : content.action}
          </Button>
        </div>
      </div>

      {props.items.length === 0 ? (
        <p className="closet-local-ai-inline__error">Add clothes before asking AI to choose pieces.</p>
      ) : error ? (
        <p className="closet-local-ai-inline__error" role="alert">{error}</p>
      ) : !ready ? (
        <div className="closet-local-ai-inline__status" role="status" aria-live="polite">
          <span>{props.status.message}</span>
          {props.status.progress !== null && props.status.phase !== 'running' ? (
            <Progress value={props.status.progress} aria-label="AI download progress">
              <ProgressTrack><ProgressIndicator /></ProgressTrack>
            </Progress>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
