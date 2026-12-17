import { expect, it } from 'vitest'
import { detailPrompt, enrichLabel } from './itemDetails'
import { itemLabelsFromText } from './parseLabels'
import { OCCASIONS, SEASONS, SUBCATEGORIES_BY_CATEGORY, csvToArray } from '../wardrobe/domain'

function suggest(primary: string, caption: string) {
  const basic = itemLabelsFromText(primary)
  if (!basic) throw new Error('No primary label')
  return enrichLabel(basic, primary, caption)
}

it('asks a category-specific question and only accepts a supported choice', () => {
  expect(detailPrompt('Shoes')).toContain('loafers')
  expect(detailPrompt('Dresses')).not.toContain('sneakers')
  expect(detailPrompt('Skirts')).toContain('midi')
  expect(detailPrompt('Tops', true)).not.toContain('shirt')
  expect(detailPrompt('Outerwear')).toContain('blazer')
  expect(suggest('A pair of shoes', 'Flats. Rounded toes.').subcategory).toBe('Flats')
  expect(suggest('A pair of shoes', 'Heels, boots, flats').subcategory).toBe('')
  expect(suggest('A dress', 'Jacket.').subcategory).toBe('')
  expect(suggest('A yellow skirt', 'Mini.').name).toBe('Yellow mini skirt')
})

it('retains precise initial answers and upgrades vague labels with supporting evidence', () => {
  expect(suggest('Red tailored jacket', 'Blazer.').subcategory).toBe('Jacket')
  expect(suggest('Red tailored jacket', 'Blazer. Notched lapels.').subcategory).toBe('Blazer')
  expect(suggest('Blue jeans', 'Trousers.').subcategory).toBe('Jeans')
  expect(suggest('Wide-leg pants', 'The best match is jeans.').subcategory).toBe('Trousers')
  expect(suggest('Black pants', 'Jeans. Faded wash and five-pocket styling.').subcategory).toBe('Jeans')
  expect(suggest('White denim pants', '').subcategory).toBe('Jeans')
  expect(suggest('Beige pullover hoodie', 'T-shirt.').subcategory).toBe('Hoodie')
  expect(suggest('Yellow long sleeve top', 'Long-sleeve top.').name).toBe('Yellow long-sleeve top')
  expect(suggest('Green top with a cowl neck', 'Shirt.').subcategory).toBe('Draped top')
})

it('requires corroborating construction details for similar layers', () => {
  expect(suggest('Green jacket', 'Vest. Sleeveless with a zip closure.').name).toBe('Green vest')
  expect(suggest('Green long sleeve jacket', 'Vest. Sleeveless.').subcategory).toBe('Jacket')
  expect(suggest('Red sweater', 'Sweater with a high rolled neck.').subcategory).toBe('Turtleneck')
  expect(suggest('Red sweater', 'Sweater with a high collar.').subcategory).toBe('Sweater')
  expect(suggest('Blue cardigan', 'Polo. Ribbed collar and a button placket.').subcategory).toBe('Polo')
  expect(suggest('Blue cardigan', 'Polo - a polo shirt with a collar and a buttoned placket.').name).toBe('Blue polo')
  expect(suggest('Blue cardigan', 'Polo, shirt. Collar and buttoned placket.').subcategory).toBe('Cardigan')
  expect(suggest('Blue cardigan', 'Polo. Ribbed collar with a full-length button placket.').subcategory).toBe('Cardigan')
})

it('describes visible details without copying speculation, brand guesses or unrelated garments', () => {
  const top = suggest('Red top with a boat neckline and short sleeves', 'Draped top. Gathered at the waist. Probably $400 in silk by Someone.')
  expect(top.description).toContain('boat neckline')
  expect(top.description).toContain('short sleeves')
  expect(top.description).not.toMatch(/silk|someone|400/i)
  expect(suggest('Blue trousers', 'Trousers. Paired with long sleeves.').description).not.toContain('sleeves')
  expect(suggest('A black bag', 'Tote. No visible pockets or buttons.').description).toBe('')
})

it('offers editable uses from garment cues and leaves uncertain fields unset', () => {
  expect(suggest('Purple running shorts', '')).toMatchObject({ occasion: 'Casual,Athletic', season: 'Spring,Summer' })
  expect(suggest('White watch', '')).toMatchObject({ season: '', occasion: '' })
  for (const [category, choices] of Object.entries(SUBCATEGORIES_BY_CATEGORY)) {
    for (const subcategory of choices) {
      const result = enrichLabel({ name: subcategory, category, subcategory, color: '' }, '', '')
      expect(csvToArray(result.season).every(tag => SEASONS.some(s => s === tag))).toBe(true)
      expect(csvToArray(result.occasion).every(tag => OCCASIONS.some(o => o === tag))).toBe(true)
      expect(result).not.toHaveProperty('notes')
    }
  }
})


it('uses independent details without changing unambiguous labels', () => {
  expect(detailPrompt('Tops', true)).not.toContain('cardigan')
  expect(detailPrompt('Skirts', true)).toContain('maxi')
  expect(suggest('Green cardigan', 'A sweater with a zipper on the front.').subcategory).toBe('Cardigan')
  expect(suggest('Red collared shirt', 'Short sleeves with a ribbed collar and three buttons.').subcategory).toBe('Polo')
  expect(suggest('Teal trousers', 'A pair of teal sweatpants with a stripe.').subcategory).toBe('Joggers')
  expect(suggest('Shorts', 'A pair of shorts.').subcategory).toBe('Shorts')
})

it('keeps details distinct and does not add unsupported information to a title', () => {
  const repeated = suggest('Green shirt', 'Full-zip shirt with a full zip, high waist, and ruffled cuffs.')
  expect(repeated.description).toBe('Green shirt with a high waist, ruffled detailing, and a front zip.')
  expect(suggest('Tan shoes', 'The shoes are slip-ons. No visible straps or heels.').description).toBe('')
  expect(suggest('Brown satchel', 'A satchel with a glossy finish and an adjustable strap.').description)
    .toBe('Brown satchel with a glossy finish and an adjustable strap.')
  expect(suggest('Green skirt', 'A green skirt.').description).toBe('')
})

it('uses shape measurements only for appropriate garments', () => {
  const shape = { aspect: 0.38, flared: false, legShape: 'tapered', straightHem: false, contrast: false }
  const pants = { category: 'Bottoms', subcategory: 'Shorts', name: 'Red shorts', color: 'Red' }
  expect(enrichLabel(pants, 'shorts', 'shorts', '', shape)).toMatchObject({
    subcategory: 'Trousers', description: 'Red trousers that narrow toward the ankle.',
  })
  const bag = { category: 'Bags', subcategory: 'Tote', name: 'Red tote', color: 'Red' }
  expect(enrichLabel(bag, 'Tote', 'Tote', '', shape).description).toBe('')
})

it('uses texture and pattern without copying an incidental accessory', () => {
  expect(suggest('Green dress', 'An ivory dotted pattern.').description).toBe('Green dress with a dotted pattern.')
  expect(suggest('Red heels', 'The surface is shiny.').description).toContain('glossy finish')
  expect(suggest('Tan trousers', 'A belt and a straight cut.').description).toBe('Beige trousers with a straight cut.')
  expect(suggest('Blue hoodie', 'A full zip, a front zipper, and a zip closure.').description).toBe('Blue hoodie with a front zip.')
})
