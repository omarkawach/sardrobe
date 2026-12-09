import { Button } from '@sardrobe/react-components'
import { ClosetPanel, ClosetSectionHeader } from '../../components/closet/ClosetPrimitives'
import { useEffect, useRef, useState } from 'react'
import { FeedbackInbox } from './FeedbackInbox'
import { sharingRequest, type FeedbackPage, type ReviewAction, type VisitorFeedback } from './domain'

import { COMMENTS_CHANGED_EVENT, useSharingRefresh } from './webmcp'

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

export function OwnerCommentsView() {
  const loadedPath = useRef<string | null>(null)
  const [entries, setEntries] = useState<VisitorFeedback[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [filter, setFilter] = useState<'pending' | 'completed'>('pending')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busyId, setBusyId] = useState('')
  const [confirming, setConfirming] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  useSharingRefresh(COMMENTS_CHANGED_EVENT, () => setReload(value => value + 1))
  const path = '/api/share-feedback?status=' + filter
  useEffect(() => {
    const refresh = () => { if (!document.hidden) setReload((value) => value + 1) }
    const onVisible = () => { if (!document.hidden) refresh() }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', onVisible)
    const interval = window.setInterval(refresh, 10000)
    return () => { window.clearInterval(interval); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', onVisible) }
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    const foreground = loadedPath.current !== path
    if (foreground) { setLoading(true); setConfirming(null) }
    setError('')
    void sharingRequest<FeedbackPage>(path, 'GET', undefined, controller.signal).then((page) => {
      if (controller.signal.aborted) return
      loadedPath.current = path
      setEntries(page.feedback); setCursor(page.nextCursor)
    }).catch((caught) => { if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : 'Could not load comments.') })
      .finally(() => { if (!controller.signal.aborted && foreground) setLoading(false) })
    return () => controller.abort()
  }, [path, reload])
  async function loadOlder() {
    setLoading(true); setError('')
    try {
      const page = await sharingRequest<FeedbackPage>(path + '&before=' + encodeURIComponent(cursor!))
      setEntries((current) => [...current, ...page.feedback]); setCursor(page.nextCursor)
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load comments.') }
    finally { setLoading(false) }
  }
  async function review(entry: VisitorFeedback, action: ReviewAction, reply?: string, requestId?: string) {
    setBusyId(entry.id); setError(''); setMessage('')
    try {
      const result = await sharingRequest<{ feedback: VisitorFeedback }>('/api/share-feedback/' + entry.id, 'PATCH', { action, ...(action === 'send' ? { reply } : {}), ...(requestId ? { requestId } : {}) })
      setEntries((current) => current.flatMap((value) => value.id !== entry.id ? [value] : (filter === 'pending') !== (result.feedback.reviewStatus === 'pending') ? [] : [result.feedback]))
      window.dispatchEvent(new Event(COMMENTS_CHANGED_EVENT))
      setMessage(action === 'approve' ? 'Outfit approved and saved to Outfits.' : action === 'decline' ? 'Suggestion declined.' : action === 'resolve' ? 'Comment marked resolved.' : action === 'reopen' ? 'Reopened for review.' : 'Reply sent.')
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
  return <section className="closet-library owner-comments-view" aria-labelledby="comments-title"><ClosetPanel className="owner-comments">
    <ClosetSectionHeader title="Comments" titleId="comments-title" className="closet-library__header owner-comments__header">
    <div className="shared-tabs" role="group" aria-label="Comment status"><button type="button" aria-pressed={filter === 'pending'} disabled={Boolean(busyId)} onClick={() => { setFilter('pending'); setMessage('') }}>To review</button><button type="button" title="Resolved comments and reviewed outfit suggestions" aria-pressed={filter === 'completed'} disabled={Boolean(busyId)} onClick={() => { setFilter('completed'); setMessage('') }}>Resolved</button></div>
    </ClosetSectionHeader>
    <div className="owner-comments__body">
    {error ? <p className="share-error" role="alert">{error} <button type="button" onClick={() => setReload((value) => value + 1)}>Try again</button></p> : null}
    <p className="share-message" role="status">{message}</p>
    <FeedbackInbox key={filter} entries={entries} owner onDelete={(id) => void remove(id)} onReview={review} busyId={busyId || (loading ? 'loading' : '')} confirming={confirming} onConfirm={setConfirming} />
    {loading ? <p role="status">Loading comments…</p> : !entries.length && !error ? <p className="shared-feedback-disclosure">{filter === 'pending' ? 'Nothing waiting for review.' : 'No resolved comments or reviewed suggestions yet.'}</p> : null}
    {cursor ? <Button type="button" variant="ghost" color="neutral" disabled={loading || Boolean(busyId)} onClick={() => void loadOlder()}>Load older comments</Button> : null}
    </div>
  </ClosetPanel></section>
}
