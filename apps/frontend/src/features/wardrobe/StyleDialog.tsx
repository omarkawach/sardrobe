import { Button, Dialog, DialogBackdrop, DialogDescription, DialogPopup, DialogPortal, DialogTitle } from '@sardrobe/react-components'
import { X } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { saveStylePreference } from './api'

type Props = { value: string; onSave: (value: string) => void; onClose: () => void }

export function StyleDialog({ value, onSave, onClose }: Props) {
  const [draft, setDraft] = useState(value)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const editor = useRef<HTMLTextAreaElement>(null)
  const field = useId()
  const limit = 300

  async function save() {
    if (saving || draft.trim() === value) return
    setSaving(true)
    setError('')
    try {
      onSave(await saveStylePreference(draft.trim()))
      onClose()
    } catch {
      setError('Couldn’t save your style. Try again.')
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !saving) onClose() }}>
      <DialogPortal>
        <DialogBackdrop />
        <DialogPopup
          className="share-dialog"
          initialFocus={() => window.matchMedia('(pointer: coarse)').matches ? true : editor.current}
        >
          <div className="share-dialog__header">
            <div className="share-dialog__heading">
              <DialogTitle>My style</DialogTitle>
              <div className="share-dialog__header-actions">
                <Button type="button" variant="ghost" color="neutral" size="icon" aria-label="Close" disabled={saving} onClick={onClose}>
                  <X size={18} strokeWidth={1.3} aria-hidden="true" />
                </Button>
              </div>
            </div>
            <DialogDescription className="share-dialog__description">
              Set a default for outfits and packing. Your request always takes priority.
            </DialogDescription>
          </div>
          <form className="share-dialog__form" onSubmit={event => { event.preventDefault(); void save() }}>
            <div className="share-dialog__body">
              <div className="style-preference">
                <label htmlFor={field}>How do you like to dress?</label>
                <span aria-hidden="true">{draft.length} / {limit}</span>
                <textarea
                  ref={editor}
                  id={field}
                  aria-describedby={field + '-hint'}
                  value={draft}
                  onChange={event => setDraft(event.target.value)}
                  placeholder="Casual chic. I like relaxed tailoring, neutral colors and shoes I can walk in."
                  maxLength={limit}
                  rows={4}
                  disabled={saving}
                />
                <p id={field + '-hint'}>
                  Saved to your account. On-device AI and assistants you let read your wardrobe can use this. Visitors can’t see it on shared links.
                </p>
              </div>
              {error && <p className="share-error" role="alert">{error}</p>}
            </div>
            <div className="share-dialog__footer">
              {value && <Button type="button" variant="ghost" color="neutral" disabled={!draft || saving} onClick={() => { setDraft(''); editor.current?.focus() }}>Clear</Button>}
              <div className="share-dialog__footer-actions">
                <Button type="button" variant="outline" color="neutral" onClick={onClose} disabled={saving}>Cancel</Button>
                <Button type="submit" color="primary" disabled={saving || draft.trim() === value}>
                  {saving ? 'Saving…' : value && !draft.trim() ? 'Remove style' : 'Save style'}
                </Button>
              </div>
            </div>
          </form>
        </DialogPopup>
      </DialogPortal>
    </Dialog>
  )
}
