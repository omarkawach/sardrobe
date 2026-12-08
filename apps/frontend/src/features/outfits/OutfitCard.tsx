import { useMemo } from 'react'
import type { WardrobeItem } from '../wardrobe/domain'
import { outfitToPlacement, type Outfit } from './domain'
import { Canvas } from './OutfitCanvas'
import { ShareButton } from '../sharing/ShareButton'

type OutfitCardProps = {
  onOutfitSaved?: (outfit: Outfit) => void
  ownerName?: string | null
  outfit: Outfit
  wardrobe: WardrobeItem[]
  onOpen: () => void
}

export function OutfitCard({ outfit, wardrobe, onOpen, ownerName, onOutfitSaved }: OutfitCardProps) {
  const placement = useMemo(() => outfitToPlacement(outfit, wardrobe), [outfit, wardrobe])

  return (
    <article className="closet-outfit-card">
      <div className="closet-outfit-card__share"><ShareButton scope="outfit" outfitId={outfit.id} collectionName={outfit.name} description={outfit.description} ownerName={ownerName} onOutfitSaved={onOutfitSaved} iconOnly /></div>
      <button
        className="closet-outfit-card__open"
        type="button"
        aria-label={`Open outfit ${outfit.name}, ${outfit.items.length} ${outfit.items.length === 1 ? 'piece' : 'pieces'}`}
        onClick={onOpen}
      >
        <span className="closet-outfit-card__preview" aria-hidden="true">
          <Canvas placement={placement} interactive={false} />
        </span>
        <span className="closet-outfit-card__title">{outfit.name}</span>
        <span className="closet-outfit-card__meta">
          {outfit.items.length} {outfit.items.length === 1 ? 'piece' : 'pieces'}
        </span>
      </button>
    </article>
  )
}
