import { Button, Checkbox, Dialog, DialogBackdrop, DialogDescription, DialogPopup, DialogPortal, DialogTitle, Input, Menu, Select, SelectList, SelectOption, SelectPopup, SelectPortal, SelectPositioner, SelectTrigger, SelectValue } from '@sardrobe/react-components'
import { ArrowUpRight, Check, ChevronDown, Copy, Ellipsis, Link2, MessageSquare, Share2, X } from 'lucide-react'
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
  const hasChanges = Boolean(link && (selectedScope !== link.scope || title.trim() !== link.title || displayName.trim() !== link.displayName || caption.trim() !== link.caption || feedbackEnabled !== link.feedbackEnabled))
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPortal><DialogBackdrop /><DialogPopup className="share-dialog">
        <div className="share-dialog__header">
          <div className="share-dialog__heading">
            <DialogTitle>{scope === 'outfit' ? 'Share outfit' : 'Share your Sardrobe'}</DialogTitle>
            <div className="share-dialog__header-actions">
              {link && !loading && !confirmation ? <Menu.Root><Menu.Trigger render={<Button type="button" variant="ghost" color="neutral" size="icon" aria-label="Link options" title="Link options" disabled={busy} />}><Ellipsis size={18} aria-hidden="true" /></Menu.Trigger><Menu.Portal><Menu.Positioner className="share-options-positioner" side="bottom" align="end" sideOffset={6}><Menu.Popup className="share-options-menu"><Menu.Item onClick={() => setConfirmation('replace')}>Replace link</Menu.Item><Menu.Item onClick={() => setConfirmation('stop')}>Stop sharing</Menu.Item></Menu.Popup></Menu.Positioner></Menu.Portal></Menu.Root> : null}
            <Button type="button" variant="ghost" color="neutral" size="icon" aria-label="Close sharing" onClick={() => onOpenChange(false)}><X size={18} strokeWidth={1.3} aria-hidden="true" /></Button>
            </div>
          </div>
          <DialogDescription className="share-dialog__description">Anyone with the link can view it. No sign-in needed.</DialogDescription>
        </div>
        <form className="share-dialog__form" onSubmit={(event) => { event.preventDefault(); if (link && !hasChanges) onOpenChange(false); else void save() }}>
          <div className="share-dialog__body">
            {loading ? <p role="status">Loading…</p> : <>
              {link ? <div className="share-link">
                <div className="share-link__label"><span>Shareable link</span><a href={link.path} target="_blank" rel="noopener noreferrer">Preview <ArrowUpRight size={14} aria-hidden="true" /></a></div>
                <div className="share-link__copy"><div className="share-link__address"><Link2 size={15} aria-hidden="true" /><input aria-label="Shareable link" readOnly value={url} onFocus={(event) => event.currentTarget.select()} /></div><Button type="button" variant="outline" color="neutral" disabled={busy} onClick={() => void copyLink()}>{copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}{copied ? 'Copied' : 'Copy link'}</Button></div>
              </div> : null}
              {scope !== 'outfit' ? <>
                <div className="share-fields"><label className="share-fields__wide">Shared content
                  <Select disabled={busy} value={selectedScope} onValueChange={changeScope}>
                    <SelectTrigger aria-label="Shared content"><SelectValue>{selectedScope === 'closet' ? 'Wardrobe and outfits' : selectedScope === 'wardrobe' ? 'Wardrobe only' : 'Outfits only'}</SelectValue><ChevronDown size={14} aria-hidden="true" /></SelectTrigger>
                    <SelectPortal><SelectPositioner><SelectPopup><SelectList><SelectOption value="closet">Wardrobe and outfits</SelectOption><SelectOption value="wardrobe">Wardrobe only</SelectOption><SelectOption value="outfits">Outfits only</SelectOption></SelectList></SelectPopup></SelectPositioner></SelectPortal>
                  </Select>
                </label></div>
                <details className="share-gallery-details" open={detailsOpen} onToggle={(event) => setDetailsOpen(event.currentTarget.open)}>
                  <summary><span>Gallery details</span><ChevronDown size={15} strokeWidth={1.3} aria-hidden="true" /></summary>
                  <div className="share-fields">
                    <label>Gallery name<Input disabled={busy} value={title} onChange={(event) => setTitle(event.target.value)} maxLength={80} required /></label>
                    <label>Displayed name<Input disabled={busy} value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={60} required autoComplete="off" /></label>
                    <label className="share-fields__wide"><span className="share-field-label">Description <span>Optional</span></span><textarea disabled={busy} value={caption} onChange={(event) => setCaption(event.target.value)} rows={2} maxLength={280} /></label>
                  </div>
                </details>
              </> : <div className="share-fields"><label className="share-fields__wide">Displayed name<Input disabled={busy} value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={60} required autoComplete="off" /></label></div>}
              <label className="share-feedback-setting"><span>Allow visitor comments and outfit suggestions</span><Checkbox checked={feedbackEnabled} disabled={busy} onCheckedChange={(checked) => setFeedbackEnabled(checked === true)} /></label>
              <p className="share-boundary">Your notes, packing lists and account details stay private.</p>
              {error ? <div className="share-error" role="alert">{error} <button type="button" onClick={() => setReload((value) => value + 1)}>Try again</button></div> : null}
              <p className="share-message" role="status">{link && link.scope !== selectedScope ? 'Save changes to update what this link shares.' : message}</p>
            </>}
          </div>
          <div className="share-dialog__footer">
            {confirmation ? <div className="share-confirm" role="group" aria-label="Confirm link change">
              <strong>{confirmation === 'stop' ? 'Stop sharing?' : 'Replace this link?'}</strong>
              <p>{confirmation === 'stop' ? 'The current link will stop working.' : 'The old link will stop working. Send the new link to anyone you want to share with.'}</p>
              <div><Button type="button" variant="ghost" color="neutral" onClick={() => setConfirmation(null)} disabled={busy}>Cancel</Button><Button type="button" color="primary" onClick={() => void changeAccess()} disabled={busy}>{busy ? 'Updating…' : confirmation === 'stop' ? 'Stop sharing' : 'Replace link'}</Button></div>
            </div> : <>
              <a className="share-comments-link" href="/app/#comments" data-astro-reload onClick={() => onOpenChange(false)}><MessageSquare size={15} strokeWidth={1.3} aria-hidden="true" />View comments</a>
              <div className="share-dialog__footer-actions">
                <Button color="primary" type="submit" disabled={busy || !ready || !title.trim() || !displayName.trim()}>{busy ? 'Saving…' : !link ? 'Create link' : hasChanges ? 'Save changes' : 'Done'}</Button>
              </div>
            </>}
          </div>
        </form>
      </DialogPopup></DialogPortal>
    </Dialog>
  )
}
