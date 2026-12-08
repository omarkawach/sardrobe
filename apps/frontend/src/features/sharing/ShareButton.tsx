import { Button, Checkbox, Dialog, DialogBackdrop, DialogDescription, DialogPopup, DialogPortal, DialogTitle, Input, Select, SelectList, SelectOption, SelectPopup, SelectPortal, SelectPositioner, SelectTrigger, SelectValue } from '@sardrobe/react-components'
import { ArrowUpRight, Check, ChevronDown, Copy, Link2, Share2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { sharingRequest, type ShareLink, type ShareScope } from './domain'

type ShareDetails = { scope: ShareScope; outfitId?: string; collectionName?: string; description?: string | null; ownerName?: string | null }
type Props = ShareDetails & { iconOnly?: boolean }
function defaultTitle(scope: ShareScope, name: string, collectionName?: string) {
  return scope === 'outfit' ? collectionName || 'Outfit' : (name === 'My' ? 'My ' : name + "'s ") + (scope === 'closet' ? 'Sardrobe' : scope === 'wardrobe' ? 'wardrobe' : 'outfits')
}
export function ShareButton({ iconOnly = false, ...details }: Props) {
  const [open, setOpen] = useState(false)
  return <>
    <Button type="button" variant={iconOnly ? 'ghost' : 'outline'} color="neutral" className={'share-trigger' + (iconOnly ? ' share-trigger--icon' : '')}
      aria-label={iconOnly ? 'Share ' + (details.collectionName || 'outfit') : undefined} onClick={() => setOpen(true)}>
      <Share2 size={15} strokeWidth={1.3} aria-hidden="true" />{iconOnly ? null : details.scope === 'outfit' ? 'Share outfit' : 'Share'}
    </Button>
    <ShareDialog {...details} open={open} onOpenChange={setOpen} />
  </>
}

export function ShareDialog({ scope, outfitId, collectionName, description, ownerName, open, onOpenChange }: ShareDetails & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const name = ownerName?.trim().split(/\s+/)[0] || 'My'
  const [selectedScope, setSelectedScope] = useState<ShareScope>(scope)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [link, setLink] = useState<ShareLink | null>(null)
  const [title, setTitle] = useState(defaultTitle(scope, name, collectionName).slice(0, 80))
  const [displayName, setDisplayName] = useState((name === 'My' ? '' : name).slice(0, 60))
  const [caption, setCaption] = useState('')
  const [feedbackEnabled, setFeedbackEnabled] = useState(true)
  const [loading, setLoading] = useState(false)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [copied, setCopied] = useState(false)
  const [confirmation, setConfirmation] = useState<'stop' | 'replace' | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    setLoading(true); setReady(false); setError(''); setMessage(''); setCopied(false); setConfirmation(null)
    void sharingRequest<{ links: ShareLink[] }>('/api/share-links', 'GET', undefined, controller.signal)
      .then(({ links }) => {
        const existing = links.find((candidate) => scope === 'outfit' ? candidate.scope === 'outfit' && candidate.outfitId === outfitId : candidate.scope !== 'outfit') ?? null
        setLink(existing); setReady(true)
        setDetailsOpen(!existing); setSelectedScope(existing?.scope ?? scope); setFeedbackEnabled(existing?.feedbackEnabled ?? true)
        setTitle(existing?.title ?? defaultTitle(scope, name, collectionName).slice(0, 80)); setDisplayName(existing?.displayName ?? (name === 'My' ? '' : name).slice(0, 60)); setCaption(existing?.caption ?? '')
      })
      .catch((caught) => { if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : 'Could not load sharing.') })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [open, scope, outfitId, reload, name, collectionName])

  function changeScope(value: unknown) {
    if (value !== 'closet' && value !== 'wardrobe' && value !== 'outfits') return
    setSelectedScope(value)
    if (!link) setTitle(defaultTitle(value, name, collectionName).slice(0, 80))
    setMessage(''); setCopied(false)
  }
  async function save() {
    setBusy(true); setError(''); setCopied(false)
    try {
      const fields = { feedbackEnabled, title: selectedScope === 'outfit' ? (collectionName || title).slice(0, 80) : title, displayName, caption: selectedScope === 'outfit' ? (description || '').slice(0, 280) : caption }
      const result = await sharingRequest<{ link: ShareLink }>(
        link ? '/api/share-links/' + link.id : '/api/share-links', link ? 'PATCH' : 'POST',
        link ? { ...fields, ...(selectedScope !== 'outfit' ? { scope: selectedScope } : {}) } : { ...fields, scope: selectedScope, ...(outfitId ? { outfitId } : {}) },
      )
      setLink(result.link); setTitle(result.link.title); setDisplayName(result.link.displayName); setCaption(result.link.caption)
      setMessage(link ? 'Changes saved.' : 'Link created.')
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not save sharing.') }
    finally { setBusy(false) }
  }
  async function changeAccess() {
    if (!link || !confirmation) return
    setBusy(true); setError('')
    try {
      if (confirmation === 'stop') { await sharingRequest('/api/share-links/' + link.id, 'DELETE'); setLink(null); setMessage('Sharing stopped. The old link no longer works.') }
      else { const result = await sharingRequest<{ link: ShareLink }>('/api/share-links/' + link.id, 'PATCH', { rotate: true }); setLink(result.link); setMessage('Link replaced. The old link no longer works.') }
      setCopied(false); setConfirmation(null)
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not change access.') }
    finally { setBusy(false) }
  }
  async function copyLink() {
    if (!link) return
    try { await navigator.clipboard.writeText(new URL(link.path, window.location.origin).href); setCopied(true); setMessage('Link copied.') }
    catch { setError('Select and copy the link below.') }
  }
  const url = link && typeof window !== 'undefined' ? new URL(link.path, window.location.origin).href : ''
  return (
    <Dialog open={open} onOpenChange={onOpenChange}><DialogPortal><DialogBackdrop /><DialogPopup className="share-dialog">
      <div className="share-dialog__heading"><DialogTitle>{scope === 'outfit' ? 'Share outfit' : 'Share your Sardrobe'}</DialogTitle><button className="share-icon-button" type="button" aria-label="Close sharing" onClick={() => onOpenChange(false)}><X size={19} /></button></div>
      <DialogDescription className="share-dialog__description">Anyone with the link can view what you share. They do not need an account.</DialogDescription>
      {loading ? <p role="status">Loading…</p> : <form onSubmit={(event) => { event.preventDefault(); void save() }}>
        {link ? <div className="share-link"><div className="share-link__label"><span>Sharing is on</span><a href={link.path} target="_blank" rel="noopener noreferrer">Preview <ArrowUpRight size={14} /></a></div><div className="share-link__copy"><Link2 size={16} aria-hidden="true" /><input aria-label="Shareable link" readOnly value={url} onFocus={(event) => event.currentTarget.select()} /><button type="button" disabled={busy} onClick={() => void copyLink()}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? 'Copied' : 'Copy link'}</button></div></div> : null}
        <div className="share-fields">
          {scope !== 'outfit' ? <label className="share-fields__wide">Shared content<Select disabled={busy} value={selectedScope} onValueChange={changeScope}><SelectTrigger aria-label="Shared content"><SelectValue>{selectedScope === 'closet' ? 'Wardrobe and outfits' : selectedScope === 'wardrobe' ? 'Wardrobe only' : 'Outfits only'}</SelectValue><ChevronDown size={14} aria-hidden="true" /></SelectTrigger><SelectPortal><SelectPositioner><SelectPopup><SelectList>
            <SelectOption value="closet">Wardrobe and outfits</SelectOption><SelectOption value="wardrobe">Wardrobe only</SelectOption><SelectOption value="outfits">Outfits only</SelectOption>
          </SelectList></SelectPopup></SelectPositioner></SelectPortal></Select></label> : null}
        </div>
        {scope !== 'outfit' ? <details className="share-gallery-details" open={detailsOpen} onToggle={(event) => setDetailsOpen(event.currentTarget.open)}><summary>Gallery details</summary><div className="share-fields">
          <label>Gallery name<Input disabled={busy} value={title} onChange={(event) => setTitle(event.target.value)} maxLength={80} required /></label>
          <label>Displayed name<Input disabled={busy} value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={60} required autoComplete="off" /></label>
          <label className="share-fields__wide">Description <span>Optional</span><textarea disabled={busy} value={caption} onChange={(event) => setCaption(event.target.value)} rows={2} maxLength={280} /></label>

        </div></details> : <div className="share-fields"><label className="share-fields__wide">Displayed name<Input disabled={busy} value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={60} required autoComplete="off" /></label></div>}
        <label className="share-feedback-setting"><Checkbox checked={feedbackEnabled} disabled={busy} onCheckedChange={(checked) => setFeedbackEnabled(checked === true)} />Allow visitor comments and outfit suggestions</label>
        <p className="share-boundary">{scope === 'outfit' ? 'The saved outfit, its description and its pieces are shared.' : 'Names, descriptions and photos are shared. Changes appear automatically.'}<span>Your notes, packing lists and account details stay private.</span></p>

        {error ? <div className="share-error" role="alert">{error} <button type="button" onClick={() => setReload((value) => value + 1)}>Try again</button></div> : null}
        <p className="share-message" role="status">{link && link.scope !== selectedScope ? 'Save changes to update what this link shares.' : message}</p>
        <div className="share-dialog__footer">{link ? <button className="share-text-button" type="button" onClick={() => setConfirmation('stop')} disabled={busy}>Stop sharing</button> : <span />}<Button color="primary" type="submit" disabled={busy || !ready || !title.trim() || !displayName.trim()}>{busy ? 'Saving…' : link ? 'Save changes' : 'Create link'}</Button></div>
        {link ? <button className="share-replace" type="button" disabled={busy} onClick={() => setConfirmation('replace')}>Replace link</button> : null}
        {confirmation ? <div className="share-confirm" role="group" aria-label="Confirm link change"><strong>{confirmation === 'stop' ? 'Stop sharing?' : 'Replace this link?'}</strong><p>{confirmation === 'stop' ? 'The current link will stop working.' : 'You will need to send the new link to anyone you want to share with.'}</p><div><button type="button" onClick={() => setConfirmation(null)} disabled={busy}>Cancel</button><button type="button" onClick={() => void changeAccess()} disabled={busy}>{busy ? 'Updating…' : confirmation === 'stop' ? 'Stop sharing' : 'Replace link'}</button></div></div> : null}
      </form>}
      <a className="share-comments-link" href="/app/#comments" data-astro-reload onClick={() => onOpenChange(false)}>View comments <ArrowUpRight size={14} aria-hidden="true" /></a>
    </DialogPopup></DialogPortal></Dialog>
  )
}
