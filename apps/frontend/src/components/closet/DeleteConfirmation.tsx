import { Button } from '@sardrobe/react-components'
import { useId, useLayoutEffect, useRef } from 'react'

type Props = {
  title: string
  description: string
  confirmLabel: string
  busy: boolean
  error?: string
  onCancel: () => void
  onConfirm: () => void
}

export function DeleteConfirmation({ title, description, confirmLabel, busy, error, onCancel, onConfirm }: Props) {
  const titleId = useId()
  const group = useRef<HTMLDivElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    cancel.current?.focus({ preventScroll: true })
    group.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }, [])

  return (
    <div className="closet-delete-confirm" role="group" aria-labelledby={titleId} ref={group}>
      <strong id={titleId}>{title}</strong>
      <span>{description}</span>
      {error && <span role="alert">{error}</span>}
      <div>
        <Button type="button" variant="outline" color="neutral" ref={cancel} disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" variant="outline" color="destructive" disabled={busy} onClick={onConfirm}>
          {busy ? 'Deleting…' : confirmLabel}
        </Button>
      </div>
    </div>
  )
}
