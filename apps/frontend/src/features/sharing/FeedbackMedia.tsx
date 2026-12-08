import { Dialog, DialogBackdrop, DialogDescription, DialogPopup, DialogPortal, DialogTitle } from '@sardrobe/react-components'
import { X } from 'lucide-react'
import { useState } from 'react'
import type { SharedLook, VisitorFeedback } from './domain'
import { PieceImage, SharedLookImage } from './SharedImages'

export function FeedbackMedia({ entry }: { entry: VisitorFeedback }) {
  const [open, setOpen] = useState(false)
  const context = entry.context
  const look: SharedLook | null = entry.suggestion
    ? { id: entry.id, name: entry.suggestion.name, description: entry.body, occasion: null, season: null, items: entry.suggestion.items }
    : context && 'items' in context ? context : null
  const item = context && !('items' in context) ? context : null
  const name = look?.name ?? item?.name
  if (!name) return null
  return <>
    <button type="button" className={'owner-comment-media' + (look ? '' : ' owner-comment-media--item')} aria-label={'View ' + name} onClick={() => setOpen(true)}>
      {look ? <SharedLookImage look={look} decorative /> : item ? <PieceImage item={item} decorative /> : null}
    </button>
    <Dialog open={open} onOpenChange={setOpen}><DialogPortal><DialogBackdrop /><DialogPopup className="shared-feedback-dialog owner-comment-preview">
      <div className="share-dialog__heading"><DialogTitle>{name}</DialogTitle><button type="button" className="shared-icon-button" aria-label="Close preview" onClick={() => setOpen(false)}><X size={20} strokeWidth={1.3} aria-hidden="true" /></button></div>
      <DialogDescription className="sr-only">Clothes referenced in this comment.</DialogDescription>
      <div className="owner-comment-preview__image">{look ? <SharedLookImage look={look} eager /> : item ? <PieceImage item={item} eager /> : null}</div>
      <p className="shared-feedback-body">{entry.body}</p>
      {(look?.description ?? item?.description) && (look?.description ?? item?.description) !== entry.body ? <p className="shared-feedback-disclosure">{look?.description ?? item?.description}</p> : null}
    </DialogPopup></DialogPortal></Dialog>
  </>
}
