import { Button, Dialog, DialogBackdrop, DialogDescription, DialogPopup, DialogPortal, DialogTitle } from '@sardrobe/react-components'
import { X } from 'lucide-react'
import { useState } from 'react'
import type { SharedLook, VisitorFeedback } from './domain'
import { PieceImage, SharedLookImage } from './SharedImages'

function referenceFor(entry: VisitorFeedback) {
  const context = entry.context
  const look: SharedLook | null = entry.suggestion
    ? { id: entry.id, name: entry.suggestion.name, description: entry.body, occasion: null, season: null, items: entry.suggestion.items }
    : context && 'items' in context ? context : null
  const item = context && !('items' in context) ? context : null
  const name = look?.name ?? item?.name ?? entry.targetName
  const kind = entry.suggestion ? 'Outfit suggestion' : entry.targetType === 'outfit' ? 'Outfit' : 'Wardrobe item'
  const status = entry.reviewStatus === 'approved' ? entry.approvedOutfitId ? 'Added to outfits' : 'Added outfit removed'
    : entry.reviewStatus === 'declined' ? 'Declined' : entry.reviewStatus === 'resolved' ? 'Resolved' : null
  return { look, item, name, kind, status }
}

export function FeedbackThumbnail({ entry }: { entry: VisitorFeedback }) {
  const { look, item } = referenceFor(entry)
  return look ? <SharedLookImage look={look} decorative /> : item ? <PieceImage item={item} decorative /> : null
}

export function FeedbackMedia({ entry, onApprove, onDecline, busy = false }: { entry: VisitorFeedback; onApprove?: () => void; onDecline?: () => void; busy?: boolean }) {
  const [open, setOpen] = useState(false)
  const { look, item, name, kind, status } = referenceFor(entry)
  if (!name) return null
  return <>
    <div className="owner-comment-reference">
    {look || item ? <button type="button" className={'owner-comment-media' + (look ? '' : ' owner-comment-media--item')} aria-label={'View ' + name} onClick={() => setOpen(true)}>
      <FeedbackThumbnail entry={entry} />
    </button> : null}
    <div className="owner-comment-reference__details"><h3>{name}</h3><p>{kind}</p>{status ? <p className="owner-comment-decision">{status}</p> : null}{onApprove && entry.reviewStatus === 'pending' && entry.suggestion ? <div className="owner-comment-decisions"><Button size="xs" type="button" variant="outline" color="neutral" aria-label="Approve outfit" disabled={busy || Boolean(entry.suggestion.unavailableItems)} onClick={onApprove}>Approve</Button><Button size="xs" type="button" variant="outline" color="neutral" disabled={busy} onClick={onDecline}>Decline</Button></div> : null}</div>
    </div>
    <Dialog open={open} onOpenChange={setOpen}><DialogPortal><DialogBackdrop /><DialogPopup className="shared-feedback-dialog owner-comment-preview">
      <div className="share-dialog__heading"><DialogTitle>{name}</DialogTitle><button type="button" className="shared-icon-button" aria-label="Close preview" onClick={() => setOpen(false)}><X size={20} strokeWidth={1.3} aria-hidden="true" /></button></div>
      <DialogDescription className="sr-only">Clothes referenced in this comment.</DialogDescription>
      <div className="owner-comment-preview__image">{look ? <SharedLookImage look={look} eager /> : item ? <PieceImage item={item} eager /> : null}</div>
      <p className="shared-feedback-body">{entry.body}</p>
      {(look?.description ?? item?.description) && (look?.description ?? item?.description) !== entry.body ? <p className="shared-feedback-disclosure">{look?.description ?? item?.description}</p> : null}
    </DialogPopup></DialogPortal></Dialog>
  </>
}
