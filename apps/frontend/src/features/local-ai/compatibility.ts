import type { PlanningItem } from './planningTools'

// These are soft signals, never eligibility rules. Unknown details are neutral.
function profile(item: PlanningItem) {
  const text = [item.name, item.subcategory, item.description].join(' ')
  const active = item.occasion?.includes('Athletic') || /\b(?:joggers?|track pants|sportswear|running|workout|hoodie|sweatpants)\b/i.test(text)
  const trainers = /\b(?:sneakers?|trainers?|running shoes?)\b/i.test(text)
  const relaxed = trainers || /\b(?:sweatshirt|t-shirt|jeans|denim|tee)\b/i.test(text)
  const tailored = /\b(?:lapels?|blazer|loafers?|tailored|tuxedo|suit|formal|pressed|pleated)\b/i.test(text)
  const delicate = /\b(?:cocktail|heels|heeled|raised heel|block heel|lace trim|satin|slingbacks?|gown)\b/i.test(text)
  return {
    active, relaxed, tailored, delicate, trainers,
    work: item.occasion?.includes('Work'),
    formal: item.occasion?.includes('Formal'),
    layer: item.category === 'Outerwear',
    baseLayer: item.category === 'Tops' && /\b(?:tank|camisole|sleeveless|fitted|slim fit|turtleneck|button[- ]down)\b/i.test(text),
    exposed: item.category === 'Tops' && /\b(?:one[- ]shoulder|off[- ]shoulder|strapless|tube top)\b/i.test(text),
    print: /\b(?:graphic|floral|striped|plaid|polka dots|all-over print)\b/i.test(text),
    fittedLayer: item.category === 'Outerwear' && /\b(?:tailored|fitted|blazer|slim fit)\b/i.test(text),
    bulky: item.category === 'Tops' && /\b(?:hoodie|chunky|oversized|sweatshirt|heavyweight)\b/i.test(text),
    seasons: item.season?.split(',').filter(Boolean) ?? [],
  }
}

// One cache per request. No stored preferences or extra model calls.
export function compatibility(instruction: string) {
  const profiles = new Map<PlanningItem, ReturnType<typeof profile>>()
  function get(item: PlanningItem) {
    if (!profiles.has(item)) profiles.set(item, profile(item))
    return profiles.get(item)!
  }
  const mix = /\b(?:contrast|clash|unexpected|mix styles|juxtapose|dress up|dress down|high.low)\b/i.test(instruction)
  const cold = /\b(?:winter|snow|cold|freezing)\b/i.test(instruction)
  return (item: PlanningItem, companions: PlanningItem[], conflictsOnly = false) => {
    const a = get(item)
    let score = !conflictsOnly && cold && item.category === 'Outerwear' && item.subcategory === 'Coat' ? 2 : 0
    for (const piece of companions) {
      if (piece.id === item.id) continue
      const b = get(piece)
      if ((a.fittedLayer && b.bulky) || (b.fittedLayer && a.bulky)) score -= 5
      if (mix) continue
      const other = a.active && !b.active ? b : b.active && !a.active ? a : null
      if (other) {
        if (other.tailored || other.delicate || other.formal) score -= 6
        else if (other.work && !other.relaxed) score -= 2
        else if (!conflictsOnly && other.relaxed) score += other.trainers ? 4 : 2
      }
      const under = a.layer ? b : b.layer ? a : null
      if (under?.exposed) score -= 3
      if (!conflictsOnly && under?.baseLayer) score += 1
      if (!conflictsOnly && a.tailored && b.tailored) score += 1
      if ((a.tailored && b.print) || (b.tailored && a.print)) score -= 1
      if (a.print && b.print) score -= 1
      if (!conflictsOnly && a.seasons.length && b.seasons.length && !a.seasons.some(s => b.seasons.includes(s))) score -= 1
    }
    return score
  }
}
