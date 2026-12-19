import { Button, Dialog, DialogBackdrop, DialogDescription, DialogPopup, DialogPortal, DialogTitle, Input, Select, SelectList, SelectOption, SelectPopup, SelectPortal, SelectPositioner, SelectTrigger, SelectValue, Tooltip, TooltipTrigger, TooltipPortal, TooltipPositioner, TooltipPopup } from '@sardrobe/react-components'
import { ArrowLeft, ArrowRight, Check, ChevronDown, Copy, Grid2X2, MessageSquare, Search, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { ThemeToggle } from '../../components/ThemeMenu'
import { SEASONS, csvToArray } from '../wardrobe/domain'
import { matchesSharedPieceSearch, type FeedbackTarget, type SharedCollection, type SharedLook, type SharedPiece } from './domain'
import { PieceImage, SharedLookImage } from './SharedImages'
import { useVisitorSharingTools } from './webmcp'
import { VisitorFeedbackDialog } from './FeedbackPanel'

const emptyPieces: SharedPiece[] = []
const emptyLooks: SharedLook[] = []

function GalleryFilter({ label, allLabel, options, value, onChange }: {
  label: string
  allLabel: string
  options: readonly string[]
  value: string
  onChange: (value: string) => void
}) {
  return (
    <Select value={value} onValueChange={next => {
      if (typeof next === 'string' && (next === 'All' || options.includes(next))) onChange(next)
    }}>
      <SelectTrigger aria-label={label}>
        <SelectValue>{value === 'All' ? allLabel : value}</SelectValue>
        <ChevronDown size={14} aria-hidden="true" />
      </SelectTrigger>
      <SelectPortal>
        <SelectPositioner alignItemWithTrigger={false} align="start" sideOffset={6}>
          <SelectPopup className="shared-filter-popup">
            <SelectList>
              <SelectOption value="All">{allLabel}</SelectOption>
              {options.map(option => <SelectOption key={option} value={option}>{option}</SelectOption>)}
            </SelectList>
          </SelectPopup>
        </SelectPositioner>
      </SelectPortal>
    </Select>
  )
}

export function SharedCollectionView() {
  useVisitorSharingTools()
  const [collection, setCollection] = useState<SharedCollection | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading')
  const [reload, setReload] = useState(0)
  const [tab, setTab] = useState<'wardrobe' | 'outfits'>('wardrobe')
  const [category, setCategory] = useState('All')
  const [season, setSeason] = useState('All')
  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const [viewing, setViewing] = useState<{ kind: 'piece' | 'look'; index: number } | null>(null)
  const [copied, setCopied] = useState(false)
  const [feedbackTarget, setFeedbackTarget] = useState<FeedbackTarget | null>(null)
  const swipe = useRef<{ x: number; y: number; pointerId: number } | null>(null)

  useEffect(() => {
    const token = window.location.pathname.split('/').filter(Boolean)[1] ?? ''
    if (!/^[a-f0-9]{64}$/.test(token)) { setState('missing'); return }
    const controller = new AbortController()
    setState('loading')
    void fetch('/api/shared/' + token, { cache: 'no-store', credentials: 'omit', signal: controller.signal })
      .then(async (response) => {
        if (response.status === 404) { setState('missing'); return }
        if (!response.ok) throw new Error('Could not load gallery')
        const data = await response.json() as SharedCollection
        if (controller.signal.aborted) return
        setCollection(data)
        setTab(data.scope === 'outfit' || data.scope === 'outfits' ? 'outfits' : 'wardrobe')
        setState('ready')
        document.title = data.title + ' | Sardrobe'
      })
      .catch(() => { if (!controller.signal.aborted) setState('error') })
    return () => controller.abort()
  }, [reload])

  useEffect(() => { if (searchOpen) searchRef.current?.focus() }, [searchOpen])

  const items = collection?.items ?? emptyPieces
  const looks = collection?.outfits ?? emptyLooks
  const single = collection?.scope === 'outfit'
  const categories = useMemo(() => [...new Set(items.map((item) => item.category))].sort(), [items])
  const filteredItems = useMemo(() => items.filter((item) =>
    (category === 'All' || item.category === category) && (season === 'All' || csvToArray(item.season ?? '').includes(season)) && matchesSharedPieceSearch(item, query)), [items, category, season, query])
  const filteredLooks = useMemo(() => looks.filter((look) => (season === 'All' || csvToArray(look.season ?? '').includes(season)) && (!query.trim()
    || [look.name, look.description, look.occasion, look.season].join(' ').toLowerCase().includes(query.trim().toLowerCase()))), [looks, season, query])
  const piecePool = single ? looks[0]?.items ?? emptyPieces : filteredItems
  const currentPiece = viewing?.kind === 'piece' ? piecePool[viewing.index] : undefined
  const currentLook = viewing?.kind === 'look' ? filteredLooks[viewing.index] : undefined
  const total = viewing?.kind === 'piece' ? piecePool.length : filteredLooks.length
  const shown = tab === 'wardrobe' ? filteredItems.length : filteredLooks.length
  const itemLabel = tab === 'wardrobe' ? (shown === 1 ? 'item' : 'items') : shown === 1 ? 'outfit' : 'outfits'
  function step(direction: number) {
    setViewing((current) => current && total ? { ...current, index: (current.index + direction + total) % total } : null)
  }
  function startSwipe(event: PointerEvent<HTMLDivElement>) {
    if (event.target instanceof Element && event.target.closest('button')) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    swipe.current = { x: event.clientX, y: event.clientY, pointerId: event.pointerId }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  function finishSwipe(event: PointerEvent<HTMLDivElement>) {
    const start = swipe.current
    swipe.current = null
    if (!start || start.pointerId !== event.pointerId) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) step(dx < 0 ? 1 : -1)
  }
  async function copy() {
    try { await navigator.clipboard.writeText(window.location.origin + window.location.pathname); setCopied(true) }
    catch { setCopied(false) }
  }

  const searchControl = <label className={'shared-search' + (searchOpen || query ? ' shared-search--open' : '')}>
    <Button className="shared-search-toggle" variant="ghost" color="neutral" type="button" aria-label={tab === 'wardrobe' ? 'Search wardrobe' : 'Search outfits'} onClick={() => setSearchOpen(true)}><Search size={17} strokeWidth={1.3} /></Button>
    <Search className="shared-search__icon" size={16} strokeWidth={1.3} aria-hidden="true" />
    <Input ref={searchRef} aria-label={tab === 'wardrobe' ? 'Search wardrobe' : 'Search outfits'} placeholder={tab === 'wardrobe' ? 'Search wardrobe' : 'Search outfits'} value={query} onChange={(event) => setQuery(event.target.value)} />
    {query || searchOpen ? <button className="shared-search__clear" type="button" aria-label={query ? 'Clear search' : 'Close search'} onClick={() => { setQuery(''); setSearchOpen(false) }}><X size={15} /></button> : null}
  </label>

  return <main className="shared-gallery" id="main-content">
    <header className="shared-header">{state === 'ready' && collection ? <div className="shared-header__identity"><h1 className="shared-title" id="shared-title">{collection.title}</h1>{collection.displayName && !collection.title.toLowerCase().includes(collection.displayName.toLowerCase()) ? <p className="shared-owner">Shared by {collection.displayName}</p> : null}</div> : <a className="site-logo" href="/" aria-label="Sardrobe home">Sardrobe</a>}
      <div className="shared-header__actions">
        {collection && <>
          <Tooltip><TooltipTrigger render={<Button type="button" variant="outline" color="neutral" aria-label="Leave a comment" onClick={() => setFeedbackTarget({ type: 'gallery' })} />}><MessageSquare size={15} strokeWidth={1.3} aria-hidden="true" /><span className="shared-header__action-label">Leave a comment</span></TooltipTrigger><TooltipPortal><TooltipPositioner side="bottom" align="end" sideOffset={6}><TooltipPopup>Leave a comment</TooltipPopup></TooltipPositioner></TooltipPortal></Tooltip>
          <Tooltip><TooltipTrigger render={<Button type="button" variant="outline" color="neutral" aria-label={copied ? 'Copied' : 'Copy link'} onClick={() => void copy()} />}>{copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}<span className="shared-header__action-label">{copied ? 'Copied' : 'Copy link'}</span></TooltipTrigger><TooltipPortal><TooltipPositioner side="bottom" align="end" sideOffset={6}><TooltipPopup>{copied ? 'Copied' : 'Copy link'}</TooltipPopup></TooltipPositioner></TooltipPortal></Tooltip>
        </>}
        <ThemeToggle />
      </div>
    </header>
    {state === 'loading' ? <section className="shared-loading" role="status" aria-label="Loading gallery"><p>Loading…</p><div>{[0, 1, 2, 3].map((index) => <span key={index} />)}</div></section>
      : state !== 'ready' || !collection ? <section className="shared-unavailable">
        <h1>{state === 'error' ? 'Could not load this gallery' : 'This link is no longer available'}</h1>
        <p>{state === 'error' ? 'Please try again.' : 'Ask the owner for a new link.'}</p>
        {state === 'error' ? <Button type="button" onClick={() => setReload((value) => value + 1)}>Try again</Button> : null}
      </section> : <>
        {collection.caption || collection.scope !== 'closet' ? <section className="shared-album" aria-label="Gallery details">
          {collection.caption ? <p className="shared-album__description">{collection.caption}</p> : null}
          {collection.scope !== 'closet' ? <div className="shared-album__actions"><span className="shared-album__count">{single ? looks[0]?.items.length ?? 0 : shown} {single ? 'pieces' : itemLabel}</span>{!single ? searchControl : null}</div> : null}
        </section> : null}

        {!single && collection.scope === 'closet' ? <div className="shared-toolbar">
          <div className="shared-tabs" role="group" aria-label="Gallery section">
            <button type="button" aria-pressed={tab === 'wardrobe'} onClick={() => { setTab('wardrobe'); setQuery(''); setSearchOpen(false) }}>Wardrobe <span>{items.length}</span></button>
            <button type="button" aria-pressed={tab === 'outfits'} onClick={() => { setTab('outfits'); setQuery(''); setSearchOpen(false) }}>Outfits <span>{looks.length}</span></button>
          </div>
          {searchControl}
        </div> : null}
        {!single && (items.length > 0 || looks.length > 0) ? <search className="shared-filterbar" aria-label="Gallery filters">
          {tab === 'wardrobe' && items.length > 0 && (
            <div className="shared-category-filter">
              <GalleryFilter label="Category" allLabel="All categories" options={categories} value={category}
                onChange={value => { setCategory(value); setViewing(null) }} />
            </div>
          )}
          <div className="shared-season-filter">
            <GalleryFilter label="Season" allLabel="All seasons" options={SEASONS} value={season}
              onChange={value => { setSeason(value); setViewing(null) }} />
          </div>
        </search> : null}

        {single && looks[0] ? <section className="shared-single" aria-label={looks[0].name}>
          <div className="shared-single__photo"><SharedLookImage look={looks[0]} eager /></div>
          <div className="shared-single__pieces"><Button type="button" variant="outline" color="neutral" className="shared-comment-button" onClick={() => setFeedbackTarget({ type: 'outfit', id: looks[0].id, name: looks[0].name })}><MessageSquare size={15} strokeWidth={1.3} aria-hidden="true" />Comments</Button><h2>In this outfit</h2>{looks[0].items.map((item, index) => <button className="shared-piece-row" type="button" key={item.id} onClick={() => setViewing({ kind: 'piece', index })}><span className="shared-piece-row__image"><PieceImage item={item} decorative /></span><span><strong>{item.name}</strong>{item.description ? <span>{item.description}</span> : <span>{[item.category, item.color].filter(Boolean).join(' · ')}</span>}</span></button>)}</div>
        </section> : <section className={'shared-grid' + (tab === 'outfits' ? ' shared-grid--outfits' : '')} aria-label={tab === 'wardrobe' ? 'Wardrobe gallery' : 'Outfit gallery'}>
          {tab === 'wardrobe' ? filteredItems.map((item, index) => <button type="button" className="shared-card" key={item.id} onClick={() => setViewing({ kind: 'piece', index })}>
            <span className="shared-card__photo"><PieceImage item={item} decorative /></span><span className="shared-card__caption"><strong>{item.name}</strong>{item.description ? <span>{item.description}</span> : <span>{[item.subcategory || item.category, item.color].filter(Boolean).join(' · ')}</span>}</span>
          </button>) : filteredLooks.map((look, index) => <button type="button" className="shared-card" key={look.id} onClick={() => setViewing({ kind: 'look', index })}>
            <span className="shared-card__photo"><SharedLookImage look={look} decorative /></span><span className="shared-card__caption"><strong>{look.name}</strong>{look.description ? <span>{look.description}</span> : <span>{look.items.length} pieces{look.occasion ? ' · ' + look.occasion : ''}</span>}</span>
          </button>)}
        </section>}
        {!single && shown === 0 ? <div className="shared-empty"><Grid2X2 size={24} strokeWidth={1} aria-hidden="true" /><p>{query || season !== 'All' || (tab === 'wardrobe' && category !== 'All') ? 'No matches' : tab === 'wardrobe' ? 'No wardrobe items yet' : 'No saved outfits yet'}</p>{query || category !== 'All' || season !== 'All' ? <Button variant="ghost" color="neutral" type="button" onClick={() => { setQuery(''); setCategory('All'); setSeason('All') }}>Clear filters</Button> : null}</div> : null}
      </>}

    <Dialog open={Boolean(viewing)} onOpenChange={(open) => { if (!open) setViewing(null) }}>
      <DialogPortal><DialogBackdrop /><DialogPopup className="shared-lightbox" size="fullscreen" onKeyDown={(event) => { if (event.key === 'ArrowRight') { event.preventDefault(); step(1) } if (event.key === 'ArrowLeft') { event.preventDefault(); step(-1) } }}>
        <div className="shared-lightbox__bar"><span aria-live="polite">{(viewing?.index ?? 0) + 1} / {total}</span><button className="shared-icon-button" type="button" aria-label="Close preview" onClick={() => setViewing(null)}><X size={21} strokeWidth={1.3} /></button></div>
        <div className="shared-lightbox__body"><div className="shared-lightbox__image" onPointerDown={startSwipe} onPointerUp={finishSwipe} onPointerCancel={() => { swipe.current = null }}>{currentPiece ? <PieceImage item={currentPiece} key={currentPiece.id} eager /> : currentLook ? <SharedLookImage look={currentLook} eager /> : null}
          {total > 1 ? <><button className="shared-lightbox__previous shared-icon-button" type="button" aria-label="Previous preview" onClick={() => step(-1)}><ArrowLeft size={21} /></button><button className="shared-lightbox__next shared-icon-button" type="button" aria-label="Next preview" onClick={() => step(1)}><ArrowRight size={21} /></button></> : null}
        </div><aside className="shared-lightbox__details"><DialogTitle>{currentPiece?.name || currentLook?.name || 'Preview'}</DialogTitle><DialogDescription>{currentPiece?.description || currentLook?.description || ''}</DialogDescription>
          <Button type="button" variant="outline" color="neutral" className="shared-comment-button" onClick={() => setFeedbackTarget(currentPiece ? { type: 'item', id: currentPiece.id, name: currentPiece.name } : { type: 'outfit', id: currentLook!.id, name: currentLook!.name })}><MessageSquare size={15} strokeWidth={1.3} aria-hidden="true" />Comments</Button>
          {currentPiece ? <dl>{[[currentPiece.category ? 'Category' : '', currentPiece.category], ['Subcategory', currentPiece.subcategory], ['Color', currentPiece.color]].filter(([label, value]) => label && value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl> : currentLook ? <><p className="shared-lightbox__metadata">{[currentLook.occasion, currentLook.season].filter(Boolean).join(' · ')}</p><h3>In this outfit</h3><ul>{currentLook.items.map((item) => <li key={item.id}><span className="shared-piece-row__image"><PieceImage item={item} decorative /></span><span><strong>{item.name}</strong><span>{item.description || [item.category, item.color].filter(Boolean).join(' · ')}</span></span></li>)}</ul></> : null}
        </aside></div>
      </DialogPopup></DialogPortal>
    </Dialog>
    {collection && feedbackTarget ? <VisitorFeedbackDialog collection={collection} target={feedbackTarget} onClose={() => setFeedbackTarget(null)} /> : null}
  </main>
}
