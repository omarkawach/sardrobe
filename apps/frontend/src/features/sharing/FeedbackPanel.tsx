import { Button, Dialog, DialogBackdrop, DialogDescription, DialogPopup, DialogPortal, DialogTitle, Input, Menu } from '@sardrobe/react-components'
import { ArrowLeft, ArrowUp, Check, Ellipsis, RotateCcw, Trash2, X } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type SubmitEvent } from 'react'
import { defaultZIndexForPlacement, legacyPositionFor, wardrobeCategoryToRole } from '../outfits/domain'
import { COMMENTS_CHANGED_EVENT, useSharingRefresh } from './webmcp'
import { sharingRequest, type ReviewAction, type FeedbackPage, type FeedbackTarget, type SharedCollection, type SharedLook, type VisitorFeedback } from './domain'
import { FeedbackMedia } from './FeedbackMedia'
import { PieceImage, SharedLookImage } from './SharedImages'

export function FeedbackEntries({ entries, owner = false, onDelete, onReview, busyId, confirming, onConfirm, onReply, onOpenThread, visitorName = '', onVisitorNameChange }: {
  onReply?: (entry: VisitorFeedback, body: string, requestId: string) => Promise<boolean>; onOpenThread?: (entry: VisitorFeedback) => void
  visitorName?: string; onVisitorNameChange?: (name: string) => void
  entries: VisitorFeedback[]; owner?: boolean; onDelete?: (id: string) => void
  onReview?: (entry: VisitorFeedback, action: ReviewAction, reply?: string, requestId?: string) => Promise<boolean>
  busyId?: string; confirming?: string | null; onConfirm?: (id: string | null) => void
}) {
  const chat = owner || Boolean(onReply)
  const [sentId, setSentId] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const requestIds = useRef(new Map<string, { id: string; fingerprint: string }>())
  const sending = useRef(false)
  const compositionEndedAt = useRef<number | null>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const messages = useRef<HTMLDivElement>(null)
  const revision = entries.map(entry => entry.id + ':' + (entry.replies?.length ?? Number(Boolean(entry.ownerReply)))).join(',')
  useEffect(() => {
    if (chat && messages.current) messages.current.scrollTop = messages.current.scrollHeight
  }, [chat, revision])
  useLayoutEffect(() => {
    if (sentId && !busyId) {
      if (composer.current?.id === 'reply-' + sentId) composer.current.focus()
      setSentId(null)
    }
  }, [sentId, busyId])
  function changeDraft(id: string, value: string) {
    setDrafts(current => ({ ...current, [id]: value }))
    requestIds.current.delete(id)
  }
  async function send(entry: VisitorFeedback) {
    const reply = (drafts[entry.id] ?? '').trim()
    if (sending.current || busyId || !reply || (!owner && !visitorName.trim())) return
    sending.current = true
    const fingerprint = JSON.stringify([reply, owner ? '' : visitorName.trim()])
    if (requestIds.current.get(entry.id)?.fingerprint !== fingerprint) requestIds.current.set(entry.id, { id: crypto.randomUUID(), fingerprint })
    const requestId = requestIds.current.get(entry.id)!.id
    try {
      if (await (owner ? onReview?.(entry, 'send', reply, requestId) : onReply?.(entry, reply, requestId))) {
        changeDraft(entry.id, '')
        setSentId(entry.id)
      }
    } finally { sending.current = false }
  }
  return <div className="shared-feedback-list">{entries.filter(entry => owner || entry.reviewStatus === 'pending').map((entry) => <article className="shared-feedback-entry" key={entry.id}>
    {chat ? <header className="owner-comment-topbar">{entry.suggestion || entry.context || entry.targetName ? <FeedbackMedia entry={entry} busy={Boolean(busyId)} onApprove={owner ? () => void onReview?.(entry, 'approve') : undefined} onDecline={owner ? () => void onReview?.(entry, 'decline') : undefined} /> : <div><h3 className="owner-comment-general-title">General comment</h3>{entry.reviewStatus === 'resolved' ? <p className="shared-feedback-status">Resolved</p> : null}</div>}<div className="owner-comment-header-actions"><time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</time>
      {owner && (!entry.suggestion || entry.reviewStatus !== 'pending') ? <Menu.Root><Menu.Trigger render={<Button size="icon" type="button" variant="ghost" color="neutral" className="owner-comment-icon" aria-label="Comment options" title="Comment options" disabled={Boolean(busyId)} />}><Ellipsis size={16} aria-hidden="true" /></Menu.Trigger><Menu.Portal><Menu.Positioner className="owner-comment-options-positioner" side="bottom" align="end" sideOffset={5}><Menu.Popup className="owner-comment-options">
        {entry.reviewStatus === 'pending' && !entry.suggestion ? <Menu.Item onClick={() => void onReview?.(entry, 'resolve')}><Check size={14} strokeWidth={1.3} aria-hidden="true" />Mark resolved</Menu.Item> : null}
        {entry.reviewStatus === 'resolved' || entry.reviewStatus === 'declined' ? <Menu.Item onClick={() => void onReview?.(entry, 'reopen')}><RotateCcw size={14} aria-hidden="true" />Reopen</Menu.Item> : null}
        {!entry.suggestion || entry.reviewStatus !== 'pending' ? <Menu.Item onClick={() => onConfirm?.(entry.id)}><Trash2 size={14} aria-hidden="true" />Delete conversation</Menu.Item> : null}
      </Menu.Popup></Menu.Positioner></Menu.Portal></Menu.Root> : null}
    </div></header> : null}
    <div className="shared-feedback-content" ref={chat ? messages : undefined} tabIndex={chat ? 0 : undefined} role={chat ? 'log' : undefined} aria-label={chat ? 'Messages' : undefined}>
    <div className={chat ? owner ? 'owner-comment-incoming' : 'shared-feedback-reply' : 'shared-feedback-message'}>
    <header><div className="shared-feedback-author"><strong>{entry.authorName}</strong></div>{!chat ? <time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</time> : null}</header>
    {entry.suggestion && !chat ? <div className="shared-feedback-suggestion"><SharedLookImage look={{ id: entry.id, name: entry.suggestion.name, description: entry.body, occasion: null, season: null, items: entry.suggestion.items }} /><div><h3>{entry.suggestion.name}</h3><p>{entry.body}</p></div></div> : <p className="shared-feedback-body">{entry.body}</p>}
    {entry.suggestion?.unavailableItems ? <p className="shared-feedback-status">{entry.suggestion.unavailableItems} pieces are no longer available.</p> : null}
    </div>
    {(entry.replies ?? (entry.ownerReply ? [{ id: 'legacy-' + entry.id, body: entry.ownerReply, createdAt: entry.repliedAt ?? entry.createdAt, author: 'owner' as const }] : [])).map(message => {
      const visitor = message.author === 'visitor'
      const outgoing = owner ? !visitor : visitor
      return <div className={chat && !outgoing ? 'owner-comment-incoming' : 'shared-feedback-reply'} key={message.id}><strong>{visitor ? message.authorName ?? 'Visitor' : owner ? 'You' : 'Owner'}</strong><p>{message.body}</p></div>
    })}
    </div>
    {!chat && onOpenThread ? <Button type="button" size="xs" variant="outline" color="neutral" id={'open-thread-' + entry.id} onClick={() => onOpenThread(entry)}>Reply</Button> : null}
    {chat ? <>
      <form className="owner-comment-composer" aria-label="Reply composer" onSubmit={event => { event.preventDefault(); void send(entry) }}>
        {!owner ? <label className="visitor-reply-name"><span>Your name <span className="shared-required" aria-hidden="true">*</span></span><Input required maxLength={60} autoComplete="name" value={visitorName} readOnly={Boolean(busyId)} onChange={event => onVisitorNameChange?.(event.target.value)} /></label> : null}
        <label className="sr-only" htmlFor={'reply-' + entry.id}>Reply</label>
        <textarea id={'reply-' + entry.id} ref={composer} maxLength={2000} rows={2} placeholder="Write a reply…" value={drafts[entry.id] ?? ''} readOnly={Boolean(busyId)}
          onChange={event => changeDraft(entry.id, event.target.value)} onCompositionEnd={event => { compositionEndedAt.current = event.timeStamp }} onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && (compositionEndedAt.current === null || Math.abs(event.timeStamp - compositionEndedAt.current) >= 50)) {
              event.preventDefault(); event.currentTarget.form?.requestSubmit()
            }
          }} />
        <div className="owner-comment-composer__actions">
          <Button size="icon" type="submit" color="primary" className="owner-comment-send" aria-label="Send reply" title="Send reply" disabled={Boolean(busyId) || !drafts[entry.id]?.trim() || (!owner && !visitorName.trim())}><ArrowUp size={16} aria-hidden="true" /></Button>
        </div>
      </form>
      {owner && confirming === entry.id ? <div className="shared-feedback-confirm" role="group" aria-label="Delete conversation"><span>Delete this conversation and its replies?</span><Button size="sm" type="button" variant="outline" color="neutral" onClick={() => onConfirm?.(null)}>Cancel</Button><Button size="sm" type="button" variant="outline" color="destructive" disabled={Boolean(busyId)} onClick={() => onDelete?.(entry.id)}>Delete</Button></div> : null}
    </> : null}
  </article>)}</div>
}

export function VisitorFeedbackDialog({ collection, target, onClose }: { collection: SharedCollection; target: FeedbackTarget; onClose: () => void }) {
  const token = window.location.pathname.split('/').filter(Boolean)[1]
  const path = '/api/shared/' + token + '/feedback'
  const [threadId, setThreadId] = useState<string | null>(null)
  const threadPanel = useRef<HTMLDivElement>(null)
  const previousThread = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (threadId) threadPanel.current?.focus()
    else if (previousThread.current) document.getElementById('open-thread-' + previousThread.current)?.focus()
    previousThread.current = threadId
  }, [threadId])
  const [replyBusyId, setReplyBusyId] = useState('')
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
    const interval = window.setInterval(refresh, threadId ? 10000 : 30000)
    return () => { window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); window.clearInterval(interval) }
  }, [threadId])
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
  async function replyToThread(entry: VisitorFeedback, body: string, requestId: string) {
    setReplyBusyId(entry.id); setError('')
    try {
      const result = await sharingRequest<{ feedback: VisitorFeedback }>(path + '/' + encodeURIComponent(entry.id) + '/replies', 'POST', { requestId, authorName: author.trim(), body })
      setEntries(current => current.map(value => value.id === entry.id ? result.feedback : value))
      try { sessionStorage.setItem('sardrobe-visitor-name', author.trim()) } catch { /* Optional convenience only. */ }
      return true
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not send your reply.'); return false }
    finally { setReplyBusyId('') }
  }
  const activeThread = visibleEntries.find(entry => entry.id === threadId)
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
  return <Dialog open onOpenChange={(open) => { if (!open) onClose() }}><DialogPortal><DialogBackdrop /><DialogPopup className={'shared-feedback-dialog' + (threadId ? ' shared-conversation-dialog' : '')}>
    <div className="share-dialog__heading"><DialogTitle>{threadId ? 'Conversation' : target.name ? 'Comments on ' + target.name : 'Leave a comment'}</DialogTitle><button className="shared-icon-button" type="button" aria-label="Close feedback" onClick={onClose}><X size={20} /></button></div>
    <DialogDescription className="shared-feedback-disclosure">Visible to anyone with this link. Visitor names are not verified.</DialogDescription>
    {threadId ? <>
      <Button type="button" size="xs" variant="outline" color="neutral" className="visitor-conversation-back" onClick={() => { setThreadId(null); setError('') }}><ArrowLeft size={14} aria-hidden="true" />All comments</Button>
      {activeThread ? <div className="visitor-conversation" ref={threadPanel} role="region" aria-label="Conversation" tabIndex={-1}><FeedbackEntries entries={[activeThread]} onReply={replyToThread} visitorName={author} onVisitorNameChange={setAuthor} busyId={replyBusyId || (!enabled ? 'closed' : '')} /></div> : <p className="shared-feedback-disclosure" role="status">{loading ? 'Loading conversation…' : 'This conversation is no longer available.'}</p>}
      {!enabled ? <p className="shared-feedback-disclosure">The owner has closed visitor feedback.</p> : null}
    </> : <>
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
    <div className="shared-visitor-comments"><FeedbackEntries entries={visibleEntries} onOpenThread={entry => { setThreadId(entry.id); setError('') }} /></div>
    {loading ? <p role="status">Loading comments…</p> : !visibleEntries.length ? <p className="shared-feedback-disclosure">No comments yet.</p> : null}
    {cursor ? <Button type="button" variant="ghost" color="neutral" disabled={loading} onClick={() => void loadOlder()}>Load older comments</Button> : null}
    </>}
    {threadId && error ? <p className="share-error" role="alert">{error}</p> : null}
  </DialogPopup></DialogPortal></Dialog>
}
