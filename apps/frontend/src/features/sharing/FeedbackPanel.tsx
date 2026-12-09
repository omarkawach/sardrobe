import { Button, Dialog, DialogBackdrop, DialogDescription, DialogPopup, DialogPortal, DialogTitle, Input, Menu, Tooltip, TooltipTrigger, TooltipPortal, TooltipPositioner, TooltipPopup } from '@sardrobe/react-components'
import { Check, Ellipsis, MessageSquare, Pencil, RotateCcw, Trash2, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type SubmitEvent } from 'react'
import { defaultZIndexForPlacement, legacyPositionFor, wardrobeCategoryToRole } from '../outfits/domain'
import { COMMENTS_CHANGED_EVENT, useSharingRefresh } from './webmcp'
import { sharingRequest, type ReviewAction, type FeedbackPage, type FeedbackTarget, type SharedCollection, type SharedLook, type VisitorFeedback } from './domain'
import { FeedbackMedia } from './FeedbackMedia'
import { PieceImage, SharedLookImage } from './SharedImages'

function SuggestionStatus({ entry, owner }: { entry: VisitorFeedback; owner: boolean }) {
  if (entry.reviewStatus !== 'approved' && entry.reviewStatus !== 'declined') return null
  const approved = entry.reviewStatus === 'approved'
  const label = approved ? owner && !entry.approvedOutfitId ? 'Approved; saved outfit removed' : 'Approved' : 'Declined'
  return <Tooltip><TooltipTrigger render={<span role="img" tabIndex={0} aria-label={label} className={'shared-feedback-status-mark shared-feedback-status-mark--' + entry.reviewStatus} />}>
    {approved ? <Check size={16} strokeWidth={1.8} aria-hidden="true" /> : <X size={16} strokeWidth={1.8} aria-hidden="true" />}
  </TooltipTrigger><TooltipPortal><TooltipPositioner side="top" sideOffset={5}><TooltipPopup>{label}</TooltipPopup></TooltipPositioner></TooltipPortal></Tooltip>
}

export function FeedbackEntries({ entries, owner = false, onDelete, onReview, busyId, confirming, onConfirm }: {
  entries: VisitorFeedback[]; owner?: boolean; onDelete?: (id: string) => void
  onReview?: (entry: VisitorFeedback, action: ReviewAction, reply?: string) => Promise<boolean>
  busyId?: string; confirming?: string | null; onConfirm?: (id: string | null) => void
}) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [reply, setReply] = useState('')
  return <div className="shared-feedback-list">{entries.filter(entry => owner || entry.reviewStatus === 'pending').map((entry) => <article className="shared-feedback-entry" key={entry.id}>
    {owner && (entry.suggestion || entry.context) ? <FeedbackMedia entry={entry} /> : null}
    <div className="shared-feedback-content">
    <header><div className="shared-feedback-author"><strong>{entry.authorName}</strong>{owner ? <span className="shared-feedback-target">{entry.targetName ?? (entry.suggestion ? 'Outfit suggestion' : 'General comment')}</span> : null}</div><div className="owner-comment-header-actions"><time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</time>
      {owner ? <Menu.Root><Menu.Trigger render={<Button size="icon" type="button" variant="ghost" color="neutral" className="owner-comment-icon" aria-label="Comment options" title="Comment options" disabled={Boolean(busyId)} />}><Ellipsis size={16} aria-hidden="true" /></Menu.Trigger><Menu.Portal><Menu.Positioner className="owner-comment-options-positioner" side="bottom" align="end" sideOffset={5}><Menu.Popup className="owner-comment-options">
        {entry.reviewStatus === 'pending' && !entry.suggestion ? <Menu.Item onClick={() => void onReview?.(entry, 'resolve')}><Check size={14} strokeWidth={1.3} aria-hidden="true" />Mark resolved</Menu.Item> : null}
        {entry.ownerReply ? <Menu.Item onClick={() => { setEditingId(entry.id); setReply(entry.ownerReply!) }}><Pencil size={14} aria-hidden="true" />Edit reply</Menu.Item> : null}
        {entry.reviewStatus === 'pending' && entry.suggestion ? <Menu.Item onClick={() => void onReview?.(entry, 'decline')}><X size={14} aria-hidden="true" />Decline</Menu.Item> : null}
        {entry.reviewStatus === 'resolved' || entry.reviewStatus === 'declined' ? <Menu.Item onClick={() => void onReview?.(entry, 'reopen')}><RotateCcw size={14} aria-hidden="true" />Reopen</Menu.Item> : null}
        <Menu.Item onClick={() => onConfirm?.(entry.id)}><Trash2 size={14} aria-hidden="true" />{entry.suggestion ? 'Remove suggestion' : 'Remove comment'}</Menu.Item>
      </Menu.Popup></Menu.Positioner></Menu.Portal></Menu.Root> : null}
    </div></header>
    {entry.suggestion ? owner ? <div className="owner-comment-suggestion"><div className="shared-feedback-suggestion-heading"><h3>{entry.suggestion.name}</h3><SuggestionStatus entry={entry} owner={owner} /></div><p>{entry.body}</p>{entry.suggestion.unavailableItems ? <p>{entry.suggestion.unavailableItems} pieces are no longer available.</p> : null}</div> : <div className="shared-feedback-suggestion"><SharedLookImage look={{ id: entry.id, name: entry.suggestion.name, description: entry.body, occasion: null, season: null, items: entry.suggestion.items }} /><div><div className="shared-feedback-suggestion-heading"><h3>{entry.suggestion.name}</h3><SuggestionStatus entry={entry} owner={owner} /></div><p>{entry.body}</p>{entry.suggestion.unavailableItems ? <p>{entry.suggestion.unavailableItems} pieces are no longer available.</p> : null}</div></div> : <p className="shared-feedback-body">{entry.body}</p>}
    {owner && (entry.reviewStatus === 'resolved' || entry.reviewStatus === 'pending' && entry.suggestion || entry.reviewStatus === 'approved' && !entry.approvedOutfitId) ? <p className="shared-feedback-status">{entry.reviewStatus === 'resolved' ? 'Resolved' : entry.reviewStatus === 'approved' ? 'Saved outfit removed' : owner ? 'To review' : 'Awaiting review'}</p> : null}
    {entry.ownerReply ? <div className="shared-feedback-reply"><strong>Owner reply</strong><p>{entry.ownerReply}</p></div> : null}
    {owner ? <>
      {entry.reviewStatus === 'pending' && entry.suggestion || !entry.ownerReply ? <div className="shared-feedback-actions">
        {entry.reviewStatus === 'pending' && entry.suggestion ? <Button size="xs" type="button" variant="outline" color="neutral" aria-label="Approve outfit" disabled={Boolean(busyId) || Boolean(entry.suggestion.unavailableItems)} onClick={() => void onReview?.(entry, 'approve')}><Check size={14} strokeWidth={1.3} aria-hidden="true" />Approve</Button> : null}
        {!entry.ownerReply ? <Button size="xs" type="button" variant="outline" color="neutral" disabled={Boolean(busyId)} onClick={() => { setEditingId(entry.id); setReply('') }}><MessageSquare size={14} strokeWidth={1.3} aria-hidden="true" />Reply</Button> : null}
      </div> : null}
      {editingId === entry.id ? <form className="shared-feedback-form shared-feedback-reply-form" onSubmit={(event) => { event.preventDefault(); void onReview?.(entry, 'reply', reply).then((saved) => { if (saved) setEditingId(null) }) }}>
        <label>Reply<textarea maxLength={2000} rows={3} value={reply} disabled={Boolean(busyId)} onChange={(event) => setReply(event.target.value)} /></label>
        <p className="shared-feedback-disclosure">Your reply is visible to anyone with the shared link.</p>
        <div className="shared-feedback-actions"><Button size="sm" type="submit" color="primary" disabled={Boolean(busyId) || (!reply.trim() && !entry.ownerReply)}>{entry.ownerReply && !reply.trim() ? 'Remove reply' : 'Save reply'}</Button><Button size="sm" type="button" variant="outline" color="neutral" disabled={Boolean(busyId)} onClick={() => setEditingId(null)}>Cancel</Button></div>
      </form> : null}
      {confirming === entry.id ? <div className="shared-feedback-confirm" role="group" aria-label={entry.suggestion ? 'Remove suggestion' : 'Remove comment'}><span>Remove this {entry.suggestion ? 'suggestion' : 'comment'}?</span><Button size="sm" type="button" variant="outline" color="neutral" onClick={() => onConfirm?.(null)}>Cancel</Button><Button size="sm" type="button" variant="outline" color="destructive" disabled={Boolean(busyId)} onClick={() => onDelete?.(entry.id)}>Remove</Button></div> : null}
    </> : null}
    </div>
  </article>)}</div>
}

export function VisitorFeedbackDialog({ collection, target, onClose }: { collection: SharedCollection; target: FeedbackTarget; onClose: () => void }) {
  const token = window.location.pathname.split('/').filter(Boolean)[1]
  const path = '/api/shared/' + token + '/feedback'
  const [mode, setMode] = useState<'comment' | 'suggestion'>('comment')
  const pieceRequirementId = useId()
  const [entries, setEntries] = useState<VisitorFeedback[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [enabled, setEnabled] = useState(collection.feedbackEnabled)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [author, setAuthor] = useState(() => { try { return sessionStorage.getItem('sardrobe-visitor-name') ?? '' } catch { return '' } })
  const [body, setBody] = useState('')
  const [name, setName] = useState(target.type === 'outfit' ? target.name ?? '' : '')
  const [selected, setSelected] = useState<SharedLook['items']>(() => {
    if (target.type === 'outfit') return collection.outfits.find((look) => look.id === target.id)?.items ?? []
    const item = target.type === 'item' ? [...collection.items, ...collection.outfits.flatMap((look) => look.items)].find((piece) => piece.id === target.id) : null
    if (!item) return []
    const role = wardrobeCategoryToRole(item)
    return [{ ...item, role, ...legacyPositionFor(role, 0), scale: 1, rotation: 0, zIndex: defaultZIndexForPlacement(role, []) }]
  })
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  useSharingRefresh(COMMENTS_CHANGED_EVENT, () => setReload(value => value + 1))
  const requestId = useRef<string | null>(null)
  useEffect(() => {
    const refresh = () => { if (!document.hidden) setReload(value => value + 1) }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    const interval = window.setInterval(refresh, 30000)
    return () => { window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); window.clearInterval(interval) }
  }, [])
  const pieces = useMemo(() => [...new Map([...collection.items, ...collection.outfits.flatMap((look) => look.items)].map((item) => [item.id, item])).values()], [collection])
  const visibleEntries = entries.filter(entry => entry.reviewStatus === 'pending')
  const candidates = pieces.filter((piece) => [piece.name, piece.category, piece.color].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const targetQuery = '?targetType=' + target.type + (target.id ? '&targetId=' + encodeURIComponent(target.id) : '')
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true); setError('')
    void sharingRequest<FeedbackPage>(path + targetQuery, 'GET', undefined, controller.signal).then((page) => {
      setEntries(page.feedback); setCursor(page.nextCursor); setEnabled(page.feedbackEnabled ?? false)
    }).catch((caught) => { if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : 'Could not load comments.') })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [path, targetQuery, reload])
  async function loadOlder() {
    setLoading(true); setError('')
    try {
      const page = await sharingRequest<FeedbackPage>(path + targetQuery + '&before=' + cursor)
      setEntries((current) => [...current, ...page.feedback]); setCursor(page.nextCursor)
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load comments.') }
    finally { setLoading(false) }
  }
  function toggle(item: typeof pieces[number]) {
    requestId.current = null
    const role = wardrobeCategoryToRole(item)
    setSelected((current) => current.some((piece) => piece.id === item.id) ? current.filter((piece) => piece.id !== item.id) : [
      ...current.filter((piece) => role === 'accessories' || piece.role !== role),
      { ...item, role, ...legacyPositionFor(role, current.filter((piece) => piece.role === role).length), scale: 1, rotation: 0, zIndex: defaultZIndexForPlacement(role, []) },
    ].slice(0, 12))
  }
  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setMessage('')
    requestId.current ??= crypto.randomUUID()
    try {
      await sharingRequest(path, 'POST', {
        requestId: requestId.current, authorName: author.trim(), body: body.trim(), targetType: target.type, ...(target.id ? { targetId: target.id } : {}),
        ...(mode === 'suggestion' ? { suggestion: { name: name.trim(), items: selected.map((item) => ({ itemId: item.id, role: item.role, x: item.x!, y: item.y!, scale: item.scale, rotation: item.rotation, zIndex: item.zIndex })) } } : {}),
      })
      try { sessionStorage.setItem('sardrobe-visitor-name', author.trim()) } catch { /* Optional convenience only. */ }
      setBody(''); setName(''); setSelected([]); requestId.current = null; setMessage(mode === 'suggestion' ? 'Outfit suggestion sent.' : 'Comment posted.'); setReload((value) => value + 1)
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not send feedback.') }
    finally { setBusy(false) }
  }
  return <Dialog open onOpenChange={(open) => { if (!open) onClose() }}><DialogPortal><DialogBackdrop /><DialogPopup className="shared-feedback-dialog">
    <div className="share-dialog__heading"><DialogTitle>{target.name ? 'Comments on ' + target.name : 'Leave a comment'}</DialogTitle><button className="shared-icon-button" type="button" aria-label="Close feedback" onClick={onClose}><X size={20} /></button></div>
    <DialogDescription className="shared-feedback-disclosure">Visible to anyone with this link. Visitor names are not verified.</DialogDescription>
    {enabled ? <>
      <div className="shared-tabs" role="group" aria-label="Feedback type"><button type="button" aria-pressed={mode === 'comment'} onClick={() => { setMode('comment'); requestId.current = null }}>Comment</button>{pieces.length ? <button type="button" aria-pressed={mode === 'suggestion'} onClick={() => { setMode('suggestion'); requestId.current = null }}>Suggest outfit</button> : null}</div>
      <form className="shared-feedback-form" data-mode={mode} onSubmit={(event) => void submit(event)}>
        <label><span>Your name <span className="shared-required" aria-hidden="true">*</span></span><Input required maxLength={60} value={author} disabled={busy} onChange={(event) => { setAuthor(event.target.value); requestId.current = null }} autoComplete="name" /></label>
        {mode === 'suggestion' ? <>
          <label><span>Outfit name <span className="shared-required" aria-hidden="true">*</span></span><Input required maxLength={80} value={name} disabled={busy} onChange={(event) => { setName(event.target.value); requestId.current = null }} /></label>
          <label>Find pieces<Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search shared pieces" /></label>
          <div className="shared-feedback-piece-label">Choose pieces <span className="shared-required" aria-hidden="true">*</span></div>
          <span className="sr-only" id={pieceRequirementId}>Choose at least one piece.</span>
          <div className="shared-feedback-picker" role="group" aria-label="Choose outfit pieces" aria-describedby={pieceRequirementId}>{candidates.map((piece) => <button type="button" key={piece.id} aria-pressed={selected.some((item) => item.id === piece.id)} disabled={busy} onClick={() => toggle(piece)}><span><PieceImage item={piece} decorative />{selected.some((item) => item.id === piece.id) ? <Check size={16} /> : null}</span><strong>{piece.name}</strong></button>)}</div>
          {!candidates.length ? <p>No matching pieces.</p> : null}
          {selected.length ? <div className="shared-feedback-preview"><SharedLookImage look={{ id: 'suggestion', name: name || 'Outfit preview', description: body, occasion: null, season: null, items: selected }} /><ul>{selected.map((piece) => <li key={piece.id}>{piece.name}<button type="button" disabled={busy} aria-label={'Remove ' + piece.name} onClick={() => toggle(piece)}><X size={14} /></button></li>)}</ul></div> : null}
        </> : null}
        <label><span>{mode === 'suggestion' ? 'Why these pieces?' : 'Comment'} <span className="shared-required" aria-hidden="true">*</span></span><textarea required maxLength={2000} rows={3} value={body} disabled={busy} onChange={(event) => { setBody(event.target.value); requestId.current = null }} /></label>
        <div className="shared-feedback-submit"><Button color="primary" type="submit" disabled={busy || loading || !author.trim() || !body.trim() || (mode === 'suggestion' && (!name.trim() || !selected.length))}>{busy ? 'Sending…' : mode === 'suggestion' ? 'Send suggestion' : 'Post comment'}</Button></div>
      </form>
    </> : <p className="shared-feedback-disclosure">The owner has closed visitor feedback.</p>}
    {error ? <p className="share-error" role="alert">{error} <button type="button" onClick={() => setReload((value) => value + 1)}>Try again</button></p> : null}
    <p className="share-message" role="status">{message}</p>
    <div className="shared-visitor-comments"><FeedbackEntries entries={visibleEntries} /></div>
    {loading ? <p role="status">Loading comments…</p> : !visibleEntries.length ? <p className="shared-feedback-disclosure">No comments yet.</p> : null}
    {cursor ? <Button type="button" variant="ghost" color="neutral" disabled={loading} onClick={() => void loadOlder()}>Load older comments</Button> : null}
  </DialogPopup></DialogPortal></Dialog>
}
