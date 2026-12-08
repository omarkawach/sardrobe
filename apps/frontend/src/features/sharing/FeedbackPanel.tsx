import { Button, Dialog, DialogBackdrop, DialogDescription, DialogPopup, DialogPortal, DialogTitle, Input } from '@sardrobe/react-components'
import { Check, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type SubmitEvent } from 'react'
import { createOutfit } from '../outfits/api'
import { defaultZIndexForPlacement, legacyPositionFor, wardrobeCategoryToRole, type Outfit } from '../outfits/domain'
import { sharingRequest, type FeedbackPage, type FeedbackTarget, type SharedCollection, type SharedLook, type VisitorFeedback } from './domain'
import { PieceImage, SharedLookImage } from './SharedImages'

function FeedbackEntries({ entries, owner = false, onDelete, onSave, busyId, savedIds, confirming, onConfirm }: {
  entries: VisitorFeedback[]; owner?: boolean; onDelete?: (id: string) => void; onSave?: (entry: VisitorFeedback) => void
  busyId?: string; savedIds?: Set<string>; confirming?: string | null; onConfirm?: (id: string | null) => void
}) {
  return <div className="shared-feedback-list">{entries.map((entry) => <article className="shared-feedback-entry" key={entry.id}>
    <header><strong>{entry.authorName}</strong><time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</time></header>
    {owner && entry.targetName ? <p className="shared-feedback-target">{entry.targetName}</p> : null}
    {entry.suggestion ? <div className="shared-feedback-suggestion"><SharedLookImage look={{ id: entry.id, name: entry.suggestion.name, description: entry.body, occasion: null, season: null, items: entry.suggestion.items }} /><div><h3>{entry.suggestion.name}</h3><p>{entry.body}</p>{entry.suggestion.unavailableItems ? <p>{entry.suggestion.unavailableItems} pieces are no longer available.</p> : null}
      {owner && !entry.suggestion.unavailableItems ? <Button type="button" variant="outline" color="neutral" disabled={Boolean(busyId) || savedIds?.has(entry.id)} onClick={() => onSave?.(entry)}>{savedIds?.has(entry.id) ? <><Check size={14} />Saved as outfit</> : 'Save as outfit'}</Button> : null}
    </div></div> : <p className="shared-feedback-body">{entry.body}</p>}
    {owner ? confirming === entry.id ? <div className="shared-feedback-confirm" role="group" aria-label="Remove feedback"><span>Remove this feedback?</span><Button type="button" variant="ghost" color="neutral" onClick={() => onConfirm?.(null)}>Cancel</Button><Button type="button" variant="outline" color="destructive" disabled={Boolean(busyId)} onClick={() => onDelete?.(entry.id)}>Remove</Button></div> : <button className="share-text-button" type="button" disabled={Boolean(busyId)} onClick={() => onConfirm?.(entry.id)}>Remove feedback</button> : null}
  </article>)}</div>
}

export function VisitorFeedbackDialog({ collection, target, onClose }: { collection: SharedCollection; target: FeedbackTarget; onClose: () => void }) {
  const token = window.location.pathname.split('/').filter(Boolean)[1]
  const path = '/api/shared/' + token + '/feedback'
  const [mode, setMode] = useState<'comment' | 'suggestion'>('comment')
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
  const requestId = useRef<string | null>(null)
  const pieces = useMemo(() => [...new Map([...collection.items, ...collection.outfits.flatMap((look) => look.items)].map((item) => [item.id, item])).values()], [collection])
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
        <label>Your name<Input required maxLength={60} value={author} disabled={busy} onChange={(event) => { setAuthor(event.target.value); requestId.current = null }} autoComplete="name" /></label>
        {mode === 'suggestion' ? <>
          <label>Outfit name<Input required maxLength={80} value={name} disabled={busy} onChange={(event) => { setName(event.target.value); requestId.current = null }} /></label>
          <label>Find pieces<Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search shared pieces" /></label>
          <div className="shared-feedback-picker" role="group" aria-label="Choose outfit pieces">{candidates.map((piece) => <button type="button" key={piece.id} aria-pressed={selected.some((item) => item.id === piece.id)} disabled={busy} onClick={() => toggle(piece)}><span><PieceImage item={piece} decorative />{selected.some((item) => item.id === piece.id) ? <Check size={16} /> : null}</span><strong>{piece.name}</strong></button>)}</div>
          {!candidates.length ? <p>No matching pieces.</p> : null}
          {selected.length ? <div className="shared-feedback-preview"><SharedLookImage look={{ id: 'suggestion', name: name || 'Outfit preview', description: body, occasion: null, season: null, items: selected }} /><ul>{selected.map((piece) => <li key={piece.id}>{piece.name}<button type="button" disabled={busy} aria-label={'Remove ' + piece.name} onClick={() => toggle(piece)}><X size={14} /></button></li>)}</ul></div> : null}
        </> : null}
        <label>{mode === 'suggestion' ? 'Why these pieces?' : 'Comment'}<textarea required maxLength={2000} rows={3} value={body} disabled={busy} onChange={(event) => { setBody(event.target.value); requestId.current = null }} /></label>
        <div className="shared-feedback-submit"><Button color="primary" type="submit" disabled={busy || loading || !author.trim() || !body.trim() || (mode === 'suggestion' && (!name.trim() || !selected.length))}>{busy ? 'Sending…' : mode === 'suggestion' ? 'Send suggestion' : 'Post comment'}</Button></div>
      </form>
    </> : <p className="shared-feedback-disclosure">The owner has closed visitor feedback.</p>}
    {error ? <p className="share-error" role="alert">{error} <button type="button" onClick={() => setReload((value) => value + 1)}>Try again</button></p> : null}
    <p className="share-message" role="status">{message}</p>
    <FeedbackEntries entries={entries} />
    {loading ? <p role="status">Loading comments…</p> : !entries.length ? <p className="shared-feedback-disclosure">No comments yet.</p> : null}
    {cursor ? <Button type="button" variant="ghost" color="neutral" disabled={loading} onClick={() => void loadOlder()}>Load older comments</Button> : null}
  </DialogPopup></DialogPortal></Dialog>
}

export function OwnerFeedbackButton({ onOutfitSaved }: { onOutfitSaved?: (outfit: Outfit) => void }) {
  const [open, setOpen] = useState(false)
  const [entries, setEntries] = useState<VisitorFeedback[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState('')
  const [confirming, setConfirming] = useState<string | null>(null)
  const [savedIds, setSavedIds] = useState(new Set<string>())
  const [reload, setReload] = useState(0)
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    setLoading(true); setError('')
    void sharingRequest<FeedbackPage>('/api/share-feedback', 'GET', undefined, controller.signal).then((page) => { setEntries(page.feedback); setCursor(page.nextCursor) })
      .catch((caught) => { if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : 'Could not load feedback.') })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [open, reload])
  async function loadOlder() {
    setLoading(true); setError('')
    try { const page = await sharingRequest<FeedbackPage>('/api/share-feedback?before=' + cursor); setEntries((current) => [...current, ...page.feedback]); setCursor(page.nextCursor) }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load feedback.') }
    finally { setLoading(false) }
  }
  async function remove(id: string) {
    setBusyId(id); setError('')
    try { await sharingRequest('/api/share-feedback/' + id, 'DELETE'); setEntries((current) => current.filter((entry) => entry.id !== id)); setConfirming(null) }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not remove feedback.') }
    finally { setBusyId('') }
  }
  async function save(entry: VisitorFeedback) {
    if (!entry.suggestion || entry.suggestion.unavailableItems) return
    setBusyId(entry.id); setError('')
    const outfit = await createOutfit({ name: entry.suggestion.name, description: entry.body, items: entry.suggestion.items.map((item) => ({ itemId: item.id, role: item.role, x: item.x!, y: item.y!, scale: item.scale, rotation: item.rotation, zIndex: item.zIndex })) })
    if ('error' in outfit) setError(outfit.error)
    else { setSavedIds((current) => new Set([...current, entry.id])); onOutfitSaved?.(outfit) }
    setBusyId('')
  }
  return <><Button type="button" variant="ghost" color="neutral" onClick={() => setOpen(true)}>Visitor feedback</Button>
    <Dialog open={open} onOpenChange={setOpen}><DialogPortal><DialogBackdrop /><DialogPopup className="shared-feedback-dialog">
      <div className="share-dialog__heading"><DialogTitle>Visitor feedback</DialogTitle><button className="shared-icon-button" type="button" aria-label="Close visitor feedback" onClick={() => setOpen(false)}><X size={20} /></button></div>
      <DialogDescription className="shared-feedback-disclosure">Comments and outfit suggestions from your shared links. Visitor names are not verified.</DialogDescription>
      {error ? <p className="share-error" role="alert">{error} <button type="button" onClick={() => setReload((value) => value + 1)}>Try again</button></p> : null}
      <FeedbackEntries entries={entries} owner onDelete={(id) => void remove(id)} onSave={(entry) => void save(entry)} busyId={busyId} savedIds={savedIds} confirming={confirming} onConfirm={setConfirming} />
      {loading ? <p role="status">Loading feedback…</p> : !entries.length ? <p className="shared-feedback-disclosure">No visitor feedback yet.</p> : null}
      {cursor ? <Button type="button" variant="ghost" color="neutral" disabled={loading} onClick={() => void loadOlder()}>Load older feedback</Button> : null}
    </DialogPopup></DialogPortal></Dialog>
  </>
}
