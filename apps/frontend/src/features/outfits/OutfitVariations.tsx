import { Button } from '@sardrobe/react-components'
import { Check, ChevronLeft, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import type { WardrobeItem } from '../wardrobe/domain'
import { wardrobeCategoryToRole, type PlacedItem } from './domain'
import { Canvas } from './OutfitCanvas'

type Props = {
  placement: PlacedItem[]
  wardrobe: WardrobeItem[]
  onBack: () => void
  onReview: (placement: PlacedItem[], replacement: WardrobeItem) => void
}

const pageSize = 3

export function OutfitVariations({ placement, wardrobe, onBack, onReview }: Props) {
  const used = new Set(placement.map(({ item }) => item.id))
  const remaining = wardrobe.filter(item => !used.has(item.id))
  // Dresses share the bottom slot with separates, but replace a whole garment.
  const choices = placement.map(({ item, role }) => remaining.filter(candidate =>
    wardrobeCategoryToRole(candidate) === role &&
    (candidate.category === 'Dresses') === (item.category === 'Dresses'),
  ))
  const [slot, setSlot] = useState(() => Math.max(0, choices.findIndex(items => items.length)))
  const [start, setStart] = useState(0)
  const [selected, setSelected] = useState<string | null>(null)
  const options = choices[slot] ?? []
  const shown = options.slice(start, start + pageSize)
  const replacement = shown.find(item => item.id === selected)
  const swap = (item: WardrobeItem) => placement.map((piece, index) => index === slot ? { ...piece, item } : piece)

  function showPage(offset: number) {
    setStart(offset)
    setSelected(null)
  }

  return (
    <>
      <div className="variations">
        <fieldset className="variations__pieces">
          <legend>Choose a piece to swap</legend>
          {placement.map(({ item }, index) => (
            <label key={item.id}>
              <input
                type="radio"
                name="swap-piece"
                autoFocus={slot === index}
                checked={slot === index}
                onChange={() => {
                  setSlot(index)
                  showPage(0)
                }}
              />
              {item.media && <img src={item.media.url} alt="" />}
              {item.name}
            </label>
          ))}
        </fieldset>
        {options.length ? (
          <>
            <div className="variations__bar">
              <span role="status">Replacing {placement[slot].item.name}</span>
              {options.length > pageSize && (
                <div className="variations__pagination">
                  <Button type="button" size="sm" variant="outline" color="neutral" aria-label="Previous variations"
                    disabled={!start} onClick={() => showPage(start - pageSize)}>
                    <ChevronLeft size={16} />
                  </Button>
                  <span aria-live="polite">
                    {shown.length > 1 ? (start + 1) + '–' : ''}{start + shown.length} of {options.length}
                  </span>
                  <Button type="button" size="sm" variant="outline" color="neutral" aria-label="Next variations"
                    disabled={start + pageSize >= options.length} onClick={() => showPage(start + pageSize)}>
                    <ChevronRight size={16} />
                  </Button>
                </div>
              )}
            </div>
            <div className="variations__looks" role="group" aria-label="Compare outfits">
              <div className="variations__look">
                <Canvas placement={placement} interactive={false} />
                <span>Original</span>
              </div>
              {shown.map(item => (
                <button type="button" key={item.id} className="variations__look"
                  aria-pressed={selected === item.id} aria-label={'Use ' + item.name} onClick={() => setSelected(item.id)}>
                  <div aria-hidden="true">
                    <Canvas placement={swap(item)} interactive={false} />
                  </div>
                  <span>{selected === item.id && <Check size={15} aria-hidden="true" />}{item.name}</span>
                </button>
              ))}
            </div>
          </>
        ) : (
          <p role="status">No other pieces match {placement[slot]?.item.name}. {placement.length > 1 ? 'Choose another piece to swap.' : 'Add more pieces to your wardrobe to try a swap.'}</p>
        )}
      </div>
      <div className="closet-builder__footer">
        <Button type="button" variant="outline" color="neutral" onClick={onBack}>Back</Button>
        <span className="closet-builder__footer-spacer" />
        <Button type="button" color="primary" disabled={!replacement} onClick={() => replacement && onReview(swap(replacement), replacement)}>
          Review as new
        </Button>
      </div>
    </>
  )
}
