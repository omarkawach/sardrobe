import { Button } from '@sardrobe/react-components'
import { FlipHorizontal2, Redo2, Undo2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { CutoutAction, CutoutState, ImportDraft } from './domain'

export type DraftTools = {
  editDraftCutout: (id: string, action: CutoutAction, signal: AbortSignal, revision?: number) => Promise<ImportDraft | null>
}

export function ReviewImage({ src, original = false }: { src: string; original?: boolean }) {
  const [origin, setOrigin] = useState('')
  const label = original ? 'original photo' : 'cutout'
  return (
    <Button
      type="button"
      variant="ghost"
      color="neutral"
      className="closet-preview__zoom"
      aria-label={`Zoom ${label}`}
      aria-pressed={Boolean(origin)}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && origin) {
          event.stopPropagation()
          setOrigin('')
        }
      }}
      onClick={(event) => {
        const rect = event.currentTarget.getBoundingClientRect()
        const x = event.detail ? (event.clientX - rect.left) / rect.width : 0.5
        const y = event.detail ? (event.clientY - rect.top) / rect.height : 0.5
        setOrigin(origin ? '' : `${x * 100}% ${y * 100}%`)
      }}
    >
      <img
        src={src}
        alt={original ? 'Original photo' : 'Clothing cutout'}
        style={origin ? { transform: 'scale(2)', transformOrigin: origin } : undefined}
      />
    </Button>
  )
}

export function DraftCutout({
  draft,
  cutout,
  editDraftCutout,
}: DraftTools & { draft: ImportDraft; cutout: CutoutState }) {
  const [error, setError] = useState(false)
  const operation = useRef<AbortController | null>(null)
  const redo = draft.repair?.applied === false

  useEffect(() => () => {
    if (operation.current) {
      operation.current.abort()
      operation.current = null
    }
  }, [])

  async function flip() {
    if (operation.current) return
    const controller = new AbortController()
    operation.current = controller
    setError(false)
    try {
      await editDraftCutout(draft.id, 'flip', controller.signal)
    } catch {
      if (!controller.signal.aborted) setError(true)
    } finally {
      if (operation.current === controller) operation.current = null
    }
  }

  return (
    <div className="draft-cutout">
      <div className="cleanup-options">
        {draft.repair && (
          <Button type="button" size="sm" color="neutral" variant="outline" disabled={draft.editingCutout}
            onClick={() => {
              setError(false)
              void editDraftCutout(draft.id, redo ? 'redo_repair' : 'undo_repair', new AbortController().signal)
            }}>
            {redo ? <Redo2 size={15} aria-hidden="true" /> : <Undo2 size={15} aria-hidden="true" />}
            {redo ? 'Redo repair' : 'Undo repair'}
          </Button>
        )}
        <Button type="button" size="sm" color="neutral" variant="outline" disabled={draft.editingCutout}
          aria-pressed={Boolean(cutout.unflipped)} onClick={flip}>
          <FlipHorizontal2 size={16} aria-hidden="true" /> Flip
        </Button>
      </div>
      {error && <p role="alert">Couldn’t flip the cutout. Try again.</p>}
    </div>
  )
}
