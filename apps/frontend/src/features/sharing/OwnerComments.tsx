import { Button, Dialog, DialogBackdrop, DialogDescription, DialogPopup, DialogPortal, DialogTitle } from '@sardrobe/react-components'
import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Outfit } from '../outfits/domain'
import { FeedbackEntries } from './FeedbackPanel'
import { sharingRequest, type FeedbackPage, type ReviewAction, type VisitorFeedback } from './domain'

export const COMMENTS_CHANGED_EVENT = 'sardrobe:comments-changed'

export function usePendingCommentCount() {
  const [pending, setPending] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    let generation = 0
    const refresh = () => {
      const current = ++generation
      void sharingRequest<{ pending: number }>('/api/share-feedback/summary', 'GET', undefined, controller.signal)
        .then((result) => { if (!controller.signal.aborted && current === generation) setPending(result.pending) }).catch(() => {})
    }
    const onVisible = () => { if (!document.hidden) refresh() }
    refresh()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', refresh)
    window.addEventListener(COMMENTS_CHANGED_EVENT, refresh)
    return () => { controller.abort(); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('focus', refresh); window.removeEventListener(COMMENTS_CHANGED_EVENT, refresh) }
  }, [])
  return pending
}

function OwnerCommentsContent({ onOutfitSaved }: { onOutfitSaved?: (outfit: Outfit) => void }) {
  const [entries, setEntries] = useState<VisitorFeedback[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [filter, setFilter] = useState<'pending' | 'all'>('pending')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busyId, setBusyId] = useState('')
  const [confirming, setConfirming] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const path = '/api/share-feedback' + (filter === 'pending' ? '?status=pending' : '')
  useEffect(() => {
    const refresh = () => setReload((value) => value + 1)
    const onVisible = () => { if (!document.hidden) refresh() }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', onVisible)
    return () => { window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', onVisible) }
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true); setError(''); setConfirming(null)
    void sharingRequest<FeedbackPage>(path, 'GET', undefined, controller.signal).then((page) => {
      if (controller.signal.aborted) return
      setEntries(page.feedback); setCursor(page.nextCursor)
    }).catch((caught) => { if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : 'Could not load comments.') })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [path, reload])
  async function loadOlder() {
    setLoading(true); setError('')
    try {
      const page = await sharingRequest<FeedbackPage>(path + (filter === 'pending' ? '&' : '?') + 'before=' + encodeURIComponent(cursor!))
      setEntries((current) => [...current, ...page.feedback]); setCursor(page.nextCursor)
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load comments.') }
    finally { setLoading(false) }
  }
  async function review(entry: VisitorFeedback, action: ReviewAction, reply?: string) {
    setBusyId(entry.id); setError(''); setMessage('')
    try {
      const result = await sharingRequest<{ feedback: VisitorFeedback }>('/api/share-feedback/' + entry.id, 'PATCH', { action, ...(action === 'reply' ? { reply } : {}) })
      setEntries((current) => current.flatMap((value) => value.id !== entry.id ? [value] : filter === 'pending' && result.feedback.reviewStatus !== 'pending' ? [] : [result.feedback]))
      window.dispatchEvent(new Event(COMMENTS_CHANGED_EVENT))
      setMessage(action === 'approve' ? 'Outfit approved and saved to Outfits.' : action === 'decline' ? 'Suggestion declined.' : action === 'resolve' ? 'Comment marked resolved.' : action === 'reopen' ? 'Reopened for review.' : 'Reply saved.')
      if (action === 'approve' && result.feedback.approvedOutfitId && onOutfitSaved) {
        try { const saved = await sharingRequest<{ outfit: Outfit }>('/api/outfits/' + result.feedback.approvedOutfitId); onOutfitSaved(saved.outfit) }
        catch { setError('The outfit was approved. Refresh Outfits to see it.') }
      }
      return true
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not review this comment.'); return false }
    finally { setBusyId('') }
  }
  async function remove(id: string) {
    setBusyId(id); setError(''); setMessage('')
    try {
      await sharingRequest('/api/share-feedback/' + id, 'DELETE')
      setEntries((current) => current.filter((entry) => entry.id !== id)); setConfirming(null)
      setMessage('Comment removed.'); window.dispatchEvent(new Event(COMMENTS_CHANGED_EVENT))
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not remove this comment.') }
    finally { setBusyId('') }
  }
  return <>
    <div className="shared-tabs" role="group" aria-label="Comment status"><button type="button" aria-pressed={filter === 'pending'} disabled={Boolean(busyId)} onClick={() => { setFilter('pending'); setMessage('') }}>To review</button><button type="button" aria-pressed={filter === 'all'} disabled={Boolean(busyId)} onClick={() => { setFilter('all'); setMessage('') }}>All</button></div>
    {error ? <p className="share-error" role="alert">{error} <button type="button" onClick={() => setReload((value) => value + 1)}>Try again</button></p> : null}
    <p className="share-message" role="status">{message}</p>
    <FeedbackEntries entries={entries} owner onDelete={(id) => void remove(id)} onReview={review} busyId={busyId || (loading ? 'loading' : '')} confirming={confirming} onConfirm={setConfirming} />
    {loading ? <p role="status">Loading comments…</p> : !entries.length && !error ? <p className="shared-feedback-disclosure">{filter === 'pending' ? 'Nothing waiting for review.' : 'No comments or outfit suggestions yet.'}</p> : null}
    {cursor ? <Button type="button" variant="ghost" color="neutral" disabled={loading || Boolean(busyId)} onClick={() => void loadOlder()}>Load older comments</Button> : null}
  </>
}

export function OwnerCommentsView() {
  return <section className="closet-panel owner-comments" aria-labelledby="comments-title">
    <header className="owner-comments__header"><h1 id="comments-title">Comments</h1><p>Comments and outfit suggestions from your shared links. Approving a suggestion adds it to your outfits.</p></header>
    <div className="owner-comments__body"><OwnerCommentsContent /></div>
  </section>
}

export function OwnerFeedbackButton({ onOutfitSaved }: { onOutfitSaved?: (outfit: Outfit) => void }) {
  const [open, setOpen] = useState(false)
  return <><Button type="button" variant="ghost" color="neutral" onClick={() => setOpen(true)}>Visitor comments</Button>
    <Dialog open={open} onOpenChange={setOpen}><DialogPortal><DialogBackdrop /><DialogPopup className="shared-feedback-dialog">
      <div className="share-dialog__heading"><DialogTitle>Visitor comments</DialogTitle><button className="shared-icon-button" type="button" aria-label="Close visitor comments" onClick={() => setOpen(false)}><X size={20} /></button></div>
      <DialogDescription className="shared-feedback-disclosure">Comments and outfit suggestions from your shared links. Approving a suggestion adds it to your outfits.</DialogDescription>
      {open ? <OwnerCommentsContent onOutfitSaved={onOutfitSaved} /> : null}
    </DialogPopup></DialogPortal></Dialog>
  </>
}
