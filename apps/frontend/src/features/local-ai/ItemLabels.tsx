import { Button } from '@sardrobe/react-components'
import { Sparkles, Undo2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { WardrobeFormState } from '../wardrobe/domain'
import type { LabelTarget } from './planningTools'
import type { ItemSuggestion, LocalAiStatus } from './types'

type Props = {
  target: LabelTarget
  status: LocalAiStatus
  form: WardrobeFormState
  onChange: (key: keyof WardrobeFormState, value: string) => void
}

type Fill = { before: ItemSuggestion; after: ItemSuggestion }
const fields = ['name', 'category', 'subcategory', 'color', 'season', 'occasion', 'description'] as const

export function ItemLabels({ target, status, form, onChange }: Props) {
  const [fill, setFill] = useState<Fill>()
  const [message, setMessage] = useState('')
  const [working, setWorking] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const current = useRef(form)
  current.current = form
  useEffect(() => () => pending.current?.abort(), [])

  // Apply and undo only untouched values. Category and subcategory move together.
  function update(before: ItemSuggestion, after: ItemSuggestion) {
    const latest = current.current
    const typeChanged = latest.category !== before.category || latest.subcategory !== before.subcategory
    let changed = false
    for (const key of fields) {
      if (typeChanged && (key === 'category' || key === 'subcategory')) continue
      if (latest[key] === before[key] && before[key] !== after[key]) {
        onChange(key, after[key])
        changed = true
      }
    }
    return changed
  }

  async function autofill() {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setWorking(true)
    setMessage('')
    try {
      const { suggestItemLabels } = await import('./runtime')
      const labels = await suggestItemLabels(target, controller.signal)
      if (controller.signal.aborted) return
      if (!labels) {
        setMessage('Couldn’t identify this piece.')
        return
      }
      const after = {
        ...labels,
        color: labels.color || form.color,
        season: form.season || labels.season,
        occasion: form.occasion || labels.occasion,
        description: form.description.trim() ? form.description : labels.description,
        subcategory: labels.subcategory || (labels.category === form.category ? form.subcategory : ''),
      }
      if (update(form, after)) setFill({ before: form, after })
      else setMessage('No new details to fill.')
    } catch {
      if (!controller.signal.aborted) setMessage('Couldn’t read this photo. Try again.')
    } finally {
      pending.current = null
      setWorking(false)
    }
  }

  function undo() {
    if (!fill) return
    update(fill.after, fill.before)
    setFill(undefined)
    setMessage('Autofill undone.')
  }

  return (
    <div className="closet-item-labels" data-filled={fill ? true : undefined}>
      <span role="status" aria-atomic="true">
        {fill ? (
          <>Details autofilled<span className="sr-only">. Review before saving.</span></>
        ) : message || (status.phase !== 'ready' ? status.message : '')}
      </span>
      <Button
        type="button"
        size="sm"
        color="neutral"
        variant={fill ? 'ghost' : 'outline'}
        disabled={!fill && (working || status.phase !== 'ready')}
        title={!fill && 'draftId' in target ? 'Check the cutout and fill in item details on this device' : undefined}
        onClick={fill ? undo : autofill}
      >
        {fill ? (
          <><Undo2 size={16} aria-hidden="true" />Undo</>
        ) : (
          <><Sparkles size={15} aria-hidden="true" />{working ? 'Reading photo…' : 'Autofill from photo'}</>
        )}
      </Button>
    </div>
  )
}
