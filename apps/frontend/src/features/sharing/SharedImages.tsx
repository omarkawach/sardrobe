import { Shirt } from 'lucide-react'
import { useState, type CSSProperties } from 'react'
import { legacyPositionFor } from '../outfits/domain'
import type { SharedLook, SharedPiece } from './domain'

const roleHeight = { top: 0.285, bottom: 0.345, outerwear: 0.285, shoes: 0.105, bag: 0.1275, belt: 0.09, accessories: 0.105 }

export function PieceImage({ item, eager = false, decorative = false }: { item: SharedPiece; eager?: boolean; decorative?: boolean }) {
  const [failed, setFailed] = useState(false)
  return item.media && !failed
    ? <img src={item.media.url} alt={decorative ? '' : item.name} loading={eager ? 'eager' : 'lazy'} decoding="async" draggable={false} onError={() => setFailed(true)} />
    : <span className="shared-image-missing" aria-hidden={decorative || undefined}><Shirt size={32} strokeWidth={1.1} aria-hidden="true" /><span>No photo</span></span>
}

// Fit the saved composition to the photo frame without changing piece positions.
export function sharedLookLayout(look: SharedLook) {
  const pieces = [...look.items].sort((a, b) => a.zIndex - b.zIndex).map((item) => {
    const fallback = legacyPositionFor(item.role, 0)
    const h = roleHeight[item.role] * 500
    const w = h * (item.media?.width && item.media.height ? item.media.width / item.media.height : 1)
    const x = (item.x ?? fallback.x) * 400
    const y = (item.y ?? fallback.y) * 500
    const angle = item.rotation * Math.PI / 180
    const bw = (Math.abs(Math.cos(angle)) * w + Math.abs(Math.sin(angle)) * h) * item.scale
    const bh = (Math.abs(Math.sin(angle)) * w + Math.abs(Math.cos(angle)) * h) * item.scale
    return { item, x, y, w, h, left: x - bw / 2, right: x + bw / 2, top: y - bh / 2, bottom: y + bh / 2 }
  })
  const left = Math.min(...pieces.map((piece) => piece.left), 400)
  const right = Math.max(...pieces.map((piece) => piece.right), 0)
  const top = Math.min(...pieces.map((piece) => piece.top), 500)
  const bottom = Math.max(...pieces.map((piece) => piece.bottom), 0)
  const zoom = pieces.length ? Math.min(344 / Math.max(1, right - left), 444 / Math.max(1, bottom - top), 2.8) : 1
  const dx = 200 - (left + right) / 2 * zoom
  const dy = 250 - (top + bottom) / 2 * zoom
  return { pieces, zoom, dx, dy }
}

export function SharedLookImage({ look, eager = false, decorative = false }: { look: SharedLook; eager?: boolean; decorative?: boolean }) {
  const { pieces, zoom, dx, dy } = sharedLookLayout(look)
  return <div className="shared-outfit-image" role={decorative ? undefined : "img"} aria-label={decorative ? undefined : look.name} aria-hidden={decorative || undefined}>
    <div className="shared-outfit-layout" style={{ transform: 'translate(' + dx / 4 + '%, ' + dy / 5 + '%) scale(' + zoom + ')' }}>
      {pieces.map(({ item, x, y, w, h }, index) => {
        const style: CSSProperties = { left: x / 4 + '%', top: y / 5 + '%', width: w / 4 + '%', height: h / 5 + '%',
          transform: 'translate(-50%, -50%) scale(' + item.scale + ') rotate(' + item.rotation + 'deg)', zIndex: index }
        return <div className="shared-outfit-piece" key={item.id} style={style}><PieceImage item={item} eager={eager} /></div>
      })}
    </div>
    {!pieces.length ? <span className="shared-image-missing">No pieces</span> : null}
  </div>
}
