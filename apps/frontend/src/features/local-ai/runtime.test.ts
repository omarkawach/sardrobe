import { localModels, readAiSetting, saveAiSetting } from './models'
import { describe, expect, it, vi } from 'vitest'
import type { Outfit, OutfitItem, OutfitRole } from '../outfits/domain'
import type { WardrobeItem } from '../wardrobe/domain'
import {
  outfitSuggestionFromModelText,
  packingSuggestionFromModelText,
  parseJsonObject,
} from './runtime'

function wardrobeItem(
  id: string,
  name: string,
  category: string,
  subcategory: string,
  extras: Partial<WardrobeItem> = {},
): WardrobeItem {
  return {
    id,
    name,
    category,
    subcategory,
    color: 'Black',
    description: null,
    occasion: 'Casual',
    season: 'Fall,Winter',
    status: 'owned',
    notes: null,
    createdAt: '',
    updatedAt: '',
    media: null,
    ...extras,
  }
}

const planningWardrobe: WardrobeItem[] = [
  wardrobeItem('top-1', 'Black T-shirt', 'Tops', 'T-shirt'),
  wardrobeItem('bottom-1', 'Gray trousers', 'Bottoms', 'Trousers', { color: 'Gray' }),
  wardrobeItem('shoes-1', 'Black loafers', 'Shoes', 'Flats'),
  wardrobeItem('bag-1', 'Black shoulder bag', 'Bags', 'Crossbody'),
  wardrobeItem('outerwear-1', 'Beige trench coat', 'Outerwear', 'Coat', { color: 'Beige' }),
  wardrobeItem('top-2', 'White shirt', 'Tops', 'Blouse', { color: 'White' }),
  wardrobeItem('top-3', 'Navy sweater', 'Tops', 'Sweater', { color: 'Navy' }),
  wardrobeItem('top-4', 'Red polo', 'Tops', 'Polo', { color: 'Red' }),
  wardrobeItem('bottom-2', 'Blue jeans', 'Bottoms', 'Jeans', { color: 'Blue' }),
  wardrobeItem('dress-1', 'Black dinner dress', 'Dresses', 'Cocktail', { occasion: 'Formal,Date Night' }),
  wardrobeItem('shoes-2', 'White sneakers', 'Shoes', 'Sneakers', { color: 'White' }),
]

function savedOutfitItem(item: WardrobeItem, role: OutfitRole): OutfitItem {
  return {
    id: item.id,
    outfitItemId: `outfit-${item.id}`,
    role,
    x: null,
    y: null,
    scale: 1,
    rotation: 0,
    zIndex: 0,
    name: item.name,
    category: item.category,
    subcategory: item.subcategory,
    color: item.color,
    description: item.description,
    occasion: item.occasion,
    season: item.season,
    status: item.status,
    notes: item.notes,
    media: null,
  }
}

const dinnerOutfit: Outfit = {
  id: 'outfit-dinner',
  name: 'Build Polished Fall Dinner Ralph',
  category: null,
  source: 'Local AI',
  description: 'Polished fall dinner outfit.',
  stylingFormula: null,
  occasion: 'Date Night',
  season: 'Fall',
  status: 'saved',
  notes: null,
  createdAt: '',
  updatedAt: '',
  items: [
    savedOutfitItem(planningWardrobe[0]!, 'top'),
    savedOutfitItem(planningWardrobe[1]!, 'bottom'),
    savedOutfitItem(planningWardrobe[2]!, 'shoes'),
    savedOutfitItem(planningWardrobe[4]!, 'outerwear'),
  ],
}

describe('local AI model settings', () => {
  it('requires an explicit size even for legacy opt-ins and remembers the choice', () => {
    const values = new Map<string, string>()
    vi.stubGlobal('window', { localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    } })
    try {
      expect(readAiSetting()).toBe('off')
      values.set('sardrobe-private-ai-enabled', 'true')
      expect(readAiSetting()).toBe('off')
      saveAiSetting('large')
      expect(readAiSetting()).toBe('large')
      expect(values.has('sardrobe-private-ai-enabled')).toBe(false)
      saveAiSetting('off')
      expect(readAiSetting()).toBe('off')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('offers only the two benchmarked models with their tested weights', () => {
    expect(Object.keys(localModels)).toEqual(['small', 'large'])
    expect(localModels.large.id).toBe('onnx-community/LFM3-VL-2B-ONNX')
    expect(localModels.large.dtype).toEqual({ embed_tokens: 'q4f16', vision_encoder: 'q4f16', decoder_model_merged: 'q4f16' })
    expect(localModels.small.id).toBe('HuggingFaceTB/SmolVLM-500M-Instruct')
    expect(localModels.small.dtype).toEqual({
      embed_tokens: 'q8',
      vision_encoder: 'q4',
      decoder_model_merged: 'q4',
    })
  })
})

describe('parseJsonObject', () => {
  it('accepts a JSON object wrapped in a model response', () => {
    expect(parseJsonObject('Here is the draft:\n```json\n{"name":"Blue shirt"}\n```')).toEqual({
      name: 'Blue shirt',
    })
  })

  it('rejects responses without an object', () => {
    expect(() => parseJsonObject('I could not decide.')).toThrow('unreadable suggestion')
  })

  it('rejects malformed structured output', () => {
    expect(() => parseJsonObject('{"name":}')).toThrow('invalid structured data')
  })
})

describe('outfitSuggestionFromModelText', () => {
  it('keeps scarce categories available even when the first 80 pieces are all tops', () => {
    const tops = Array.from({ length: 90 }, (_, i) => ({ ...planningWardrobe[0], id: 'tee-' + i }))
    const items = [...tops, planningWardrobe[1], planningWardrobe[2]]
    const result = outfitSuggestionFromModelText('w1,w91,w92', '', items)
    expect(result.itemIds).toEqual(['tee-0', 'bottom-1', 'shoes-1'])
  })

  it('keeps the matched garment even beyond the model shortlist and with duplicate names', () => {
    const items = Array.from({ length: 90 }, (_, i) => ({ ...planningWardrobe[0], id: 'tee-' + i }))
    const result = outfitSuggestionFromModelText('w2,w3', '', [...planningWardrobe, ...items], true, { referenceId: 'tee-89' })
    expect(result.itemIds).toEqual(['tee-89', 'bottom-1', 'shoes-1'])
  })

  it('uses a matched dress as the base and keeps a matched layer with separates', () => {
    const match = (referenceId: string, prompt = '') =>
      outfitSuggestionFromModelText('w1,w2,w3', prompt, planningWardrobe, true, { referenceId }).itemIds
    expect(match('dress-1')).toEqual(['dress-1', 'shoes-1'])
    expect(match('outerwear-1')).toEqual(expect.arrayContaining(['top-1', 'bottom-1', 'shoes-1', 'outerwear-1']))
    expect(match('bag-1', 'No bag')).not.toContain('bag-1')
  })

  it('prefers requested footwear over a complete proposal and frequent alternatives', () => {
    const recent = [['top-1', 'bottom-1', 'shoes-1'], ['top-2', 'bottom-2', 'shoes-1']]
    const result = outfitSuggestionFromModelText('w2,w3,w11', 'Wear loafers', planningWardrobe, false, { recent })
    expect(result.itemIds).toContain('shoes-1')
    expect(result.itemIds).not.toContain('shoes-2')
  })

  it('varies supporting pieces without rotating out a requested or matched piece', () => {
    const recent = [['top-1', 'bottom-1', 'shoes-1'], ['top-1', 'bottom-1', 'shoes-1', 'bag-1']]
    const options = { recent, referenceId: 'top-1' }
    const suggestion = outfitSuggestionFromModelText('w1,w2,w3', '', planningWardrobe, true, options)
    expect(suggestion.itemIds).toEqual(['top-1', 'bottom-2', 'shoes-2'])
    const named = outfitSuggestionFromModelText('w1,w2,w3', 'Black T-shirt, Gray trousers and Black loafers.', planningWardrobe, false, { recent })
    expect(named.itemIds).toEqual(['top-1', 'bottom-1', 'shoes-1'])
  })

  it('keeps a monochrome request ahead of variety', () => {
    const items = [...planningWardrobe, wardrobeItem('black', 'Black trousers', 'Bottoms', 'Trousers')]
    const recent = [['top-1', 'black', 'shoes-1']]
    const result = outfitSuggestionFromModelText('w1,w2,w3', 'Exactly three pieces, all black.', items, false, { recent })
    expect(result.itemIds.sort()).toEqual(['black', 'shoes-1', 'top-1'])
  })

  it('preserves a complete reference outfit including its optional bag and coat', () => {
    const suggestion = outfitSuggestionFromModelText('w1,w2,w3,w4,w5', '', planningWardrobe, true)
    expect(suggestion.itemIds).toEqual(['top-1', 'bottom-1', 'shoes-1', 'bag-1', 'outerwear-1'])
  })

  it('names a reference look after its pieces instead of copying the instruction', () => {
    const prompt = 'Make a complete outfit using the exact piece shown in the reference photo.'
    const result = outfitSuggestionFromModelText('w1,w2,w3', prompt, planningWardrobe, true)
    expect(result.form.name).toBe('Black T-Shirt & Gray Trousers')
  })

  it('keeps a suggested dress and shoes without adding separates', () => {
    expect(outfitSuggestionFromModelText('w10,w3', '', planningWardrobe, true).itemIds)
      .toEqual(['dress-1', 'shoes-1'])
  })

  it('keeps wearable alternatives to excluded subcategories', () => {
    const options = [
      wardrobeItem('mini', 'Plaid skirt', 'Skirts', 'Mini'),
      wardrobeItem('pumps', 'Coral pumps', 'Shoes', 'Heels'),
      ...planningWardrobe,
    ]
    const ids = outfitSuggestionFromModelText('w1,w2', 'Jeans and a sweater. No heels or skirts.', options).itemIds
    expect(ids).toContain('bottom-2')
    expect(ids.some(id => id.startsWith('shoes-'))).toBe(true)
    expect(ids).not.toContain('pumps')
    expect(ids).not.toContain('mini')
  })

  it('matches active pieces without overriding a named shoe or requested contrast', () => {
    const items = [...planningWardrobe, wardrobeItem('run', 'Run shorts', 'Bottoms', 'Joggers', { occasion: 'Athletic' })]
    const suggest = (instruction: string) => outfitSuggestionFromModelText(
      'w1,w2,w4', instruction, items, true, { referenceId: 'run' },
    ).itemIds
    expect(suggest('')).toContain('shoes-2')
    expect(suggest('Wear my Black loafers')).toContain('shoes-1')
    expect(suggest('Try a contrast')).toContain('shoes-1')
  })

  it('keeps a requested skirt and honors grouped exclusions', () => {
    const items = [...planningWardrobe, wardrobeItem('skirt', 'Black skirt', 'Skirts', 'Midi')]
    const result = outfitSuggestionFromModelText('w1,w2,w3,w4,w5', 'Dinner with a skirt. No trousers. No coat or bag.', items)
    expect(result.itemIds).toContain('skirt')
    expect(result.itemIds).toHaveLength(3)
    expect(result.itemIds).not.toContain('bag-1')
    expect(result.itemIds).not.toContain('outerwear-1')
  })

  it('preserves named pieces and per-role colors when repairing model choices', () => {
    const result = outfitSuggestionFromModelText('w8,w9,w10', 'White top, black shoes and a Black shoulder bag', planningWardrobe)
    expect(result.itemIds).toEqual(expect.arrayContaining(['top-2', 'shoes-1', 'bag-1']))
  })

  it('rejects an otherwise complete suggestion that omits the requested handbag', () => {
    const items = [...planningWardrobe, wardrobeItem('handbag', 'Leather handbag', 'Bags', 'Clutch')]
    const result = outfitSuggestionFromModelText('w2,w3,w4', 'Build a complete outfit around my leather handbag.', items)
    expect(result.itemIds).toContain('handbag')
    expect(result.form.name).toBe('Leather Handbag')
  })

  it('fills every requested role when the model returns only one key', () => {
    const suggestion = outfitSuggestionFromModelText(
      'w3',
      'Create an outfit with a top, bottom, shoes, and bag.',
      planningWardrobe,
    )

    expect(suggestion.itemIds).toEqual(['top-1', 'bottom-1', 'shoes-1', 'bag-1'])
    expect(suggestion.form.stylingFormula).toBe('Black T-shirt + Gray trousers + Black loafers + Black shoulder bag')
    expect(suggestion.form.description).toBe('')
  })

  it('honors an exact count and ignores an overlong model response', () => {
    const suggestion = outfitSuggestionFromModelText(
      'w1,w2,w3,w4,w5,w6,w7,w8,w9,w10,w11',
      'Choose exactly four items: one top, one bottom, one pair of shoes, and one bag. Make it polished for a cool evening.',
      planningWardrobe,
    )

    expect(suggestion.itemIds).toHaveLength(4)
    expect(suggestion.itemIds).toEqual(['top-1', 'bottom-1', 'shoes-1', 'bag-1'])
    expect(suggestion.form.name).toBe('Black T-Shirt & Gray Trousers')
    expect(suggestion.form.stylingFormula).not.toContain('Beige trench coat')
  })

  it('creates a complete default outfit from malformed model output', () => {
    const suggestion = outfitSuggestionFromModelText(
      'I could not choose. Black T-shirt Gray trousers Black loafers Black shoulder bag Beige trench coat',
      'Polished casual dinner on a cool evening.',
      planningWardrobe,
    )

    expect(suggestion.itemIds).toEqual(['top-1', 'bottom-1', 'shoes-1', 'outerwear-1', 'bag-1'])
    expect(suggestion.form.occasion).toBe('Casual')
    expect(suggestion.form.season).toBe('Fall')
  })

  it('respects exclusions and prioritizes requested garment details', () => {
    const suggestion = outfitSuggestionFromModelText(
      'w6,w2,w3,w4,w5',
      'Business casual work outfit for a cool fall day. Use a sweater, trousers, and black loafers. Do not include a bag.',
      planningWardrobe,
    )

    expect(suggestion.itemIds).toEqual(['top-3', 'bottom-1', 'shoes-1', 'outerwear-1'])
    expect(suggestion.itemIds).not.toContain('bag-1')
  })

  it('honors exact named items without adding excluded roles', () => {
    const suggestion = outfitSuggestionFromModelText(
      'w2,w3,w4,w5',
      'Casual summer outfit with a Black T-shirt, Gray trousers, and White sneakers. No outerwear and no bag.',
      planningWardrobe,
    )

    expect(suggestion.itemIds).toEqual(['top-1', 'bottom-1', 'shoes-2'])
  })
})

describe('packingSuggestionFromModelText', () => {
  it('keeps scarce categories in reach when a large wardrobe starts with similar items', () => {
    const shirts = Array.from({ length: 100 }, (_, i) => wardrobeItem('shirt-' + i, 'Shirt ' + i, 'Tops', 'Shirt'))
    const result = packingSuggestionFromModelText('w1,w999', 'Pack for a weekend', [
      ...shirts, wardrobeItem('denim', 'Dark jeans', 'Bottoms', 'Jeans'),
      wardrobeItem('trainers', 'Green trainers', 'Shoes', 'Sneakers'),
    ])
    expect(result.itemIds).toEqual(expect.arrayContaining(['trainers', 'denim']))
    expect(result.itemIds).not.toContain('w999')
  })

  it('prefers distinct names on ties and keeps specific garment requests ahead of variety', () => {
    const shirts = ['a', 'b'].map(id => wardrobeItem(id, 'Linen shirt', 'Tops', 'Shirt'))
    const items = [...shirts, wardrobeItem('c', 'Ribbed tee', 'Tops', 'T-shirt')]
    expect(packingSuggestionFromModelText('w1,w2', 'Two tops', items).itemIds).toEqual(['a', 'c'])
    expect(packingSuggestionFromModelText('w1,w2', 'Two shirts', shirts).itemIds).toEqual(['a', 'b'])
    const layers = [
      wardrobeItem('coat', 'Wool coat', 'Outerwear', 'Coat', { description: 'Jacket collar' }),
      wardrobeItem('jacket', 'Quilted jacket', 'Outerwear', 'Jacket'),
    ]
    expect(packingSuggestionFromModelText('w1', 'Pack a jacket', layers).itemIds).toEqual(['jacket'])
  })

  it('includes requested belts and accessories even with incomplete model output', () => {
    const items = [
      ...planningWardrobe, wardrobeItem('belt', 'Woven belt', 'Accessories', 'Belt'),
      wardrobeItem('scarf', 'Silk scarf', 'Accessories', 'Scarf'),
    ]
    const result = packingSuggestionFromModelText('w1', 'Pack a belt and scarf. No bag.', items)
    expect(result.itemIds).toEqual(expect.arrayContaining(['belt', 'scarf']))
    expect(result.itemIds).not.toContain('bag-1')
  })

  it('checks a single bottom against the shoes that have to cover the trip', () => {
    const items = [
      wardrobeItem('track', 'Training pants', 'Bottoms', 'Joggers', { occasion: 'Athletic' }),
      ...planningWardrobe,
    ]
    const plan = packingSuggestionFromModelText('w1,w2', 'Include black loafers and one bottom.', items)
    expect(plan.itemIds).toContain('shoes-1')
    expect(plan.itemIds).not.toContain('track')
    expect(plan.itemIds.some(id => id.startsWith('bottom-'))).toBe(true)
    expect(packingSuggestionFromModelText('', 'One bottom with black loafers and training pants.', items).itemIds).toContain('track')
  })

  it('favors coverage for cold trips without overruling requested garments', () => {
    const items = [
      wardrobeItem('shorts', 'Linen shorts', 'Bottoms', 'Shorts', { season: null }),
      wardrobeItem('denim', 'Jeans', 'Bottoms', 'Jeans', { season: null }),
      wardrobeItem('vest', 'Fleece vest', 'Outerwear', 'Vest', { season: null }),
      wardrobeItem('coat', 'Raincoat', 'Outerwear', 'Coat', { season: null }),
    ]
    expect(packingSuggestionFromModelText('w1,w3', 'One day in winter', items).itemIds).toEqual(['denim', 'coat'])
    expect(packingSuggestionFromModelText('w3,w4', 'One cold day with shorts and a vest', items).itemIds).toEqual(['shorts', 'vest'])
  })

  it('does not fall back to an excluded item when nothing fits', () => {
    const items = [wardrobeItem('boots', 'Snow boots', 'Shoes', 'Boots')]
    expect(() => packingSuggestionFromModelText('w1', 'No shoes', items)).toThrow('compatible')
  })

  it('creates a compact multi-category list when model output is partial', () => {
    const instruction = 'Four days in Lisbon in September with lots of walking and one nice dinner.'
    const suggestion = packingSuggestionFromModelText('w1', instruction, planningWardrobe)
    const selected = planningWardrobe.filter((item) => suggestion.itemIds.includes(item.id))

    expect(suggestion.itemIds.length).toBeGreaterThanOrEqual(7)
    expect(suggestion.itemIds.length).toBeLessThanOrEqual(12)
    expect(selected.filter((item) => item.category === 'Tops')).toHaveLength(4)
    expect(selected.some((item) => item.category === 'Bottoms')).toBe(true)
    expect(selected.some((item) => item.category === 'Shoes')).toBe(true)
    expect(selected.some((item) => item.category === 'Bags')).toBe(false)
    expect(selected.some((item) => item.category === 'Dresses')).toBe(false)
    expect(suggestion.form.notes).toBe(instruction)
  })

  it('uses ISO dates from the request when the model omits dates', () => {
    const suggestion = packingSuggestionFromModelText(
      'w1,w2,w3',
      'Pack for a trip from 2026-09-10 to 2026-09-14.',
      planningWardrobe,
    )

    expect(suggestion.form.startDate).toBe('2026-09-10')
    expect(suggestion.form.endDate).toBe('2026-09-14')
  })

  it('includes a named saved outfit and parses natural-language dates without duplicating its pieces', () => {
    const suggestion = packingSuggestionFromModelText(
      'w1,w2,w3,w4,w5',
      'Three days in Seattle from October 9 to October 11, 2026. Include the Build Polished Fall Dinner Ralph outfit.',
      planningWardrobe,
      [dinnerOutfit],
    )

    expect(suggestion.outfitIds).toEqual(['outfit-dinner'])
    expect(suggestion.form.startDate).toBe('2026-10-09')
    expect(suggestion.form.endDate).toBe('2026-10-11')
    expect(suggestion.itemIds).not.toContain('top-1')
    expect(suggestion.itemIds).not.toContain('bottom-1')
    expect(suggestion.itemIds).not.toContain('shoes-1')
    expect(suggestion.itemIds).not.toContain('outerwear-1')
  })

  it('honors requested packing quantities and exclusions', () => {
    const suggestion = packingSuggestionFromModelText(
      'o1,w1,w2,w3,w4,w5,w6,w7,w8,w9',
      'Three-day summer city trip. Pack two tops, one pair of trousers, White sneakers, and one light outer layer. No bag and no dress.',
      planningWardrobe,
      [dinnerOutfit],
    )
    const selected = planningWardrobe.filter((item) => suggestion.itemIds.includes(item.id))

    expect(selected.filter((item) => item.category === 'Tops')).toHaveLength(2)
    expect(selected.filter((item) => item.category === 'Bottoms')).toHaveLength(1)
    expect(selected.filter((item) => item.category === 'Shoes')).toEqual([planningWardrobe[10]])
    expect(selected.filter((item) => item.category === 'Outerwear')).toHaveLength(1)
    expect(selected.some((item) => item.category === 'Bags')).toBe(false)
    expect(selected.some((item) => item.category === 'Dresses')).toBe(false)
    expect(suggestion.outfitIds).toEqual([])
  })

  it('packs an explicitly named saved outfit without unrelated individual items', () => {
    const suggestion = packingSuggestionFromModelText(
      'o1,w1,w2,w3,w4,w5',
      'One-night trip. Pack the saved outfit named Build Polished Fall Dinner Ralph. Include that saved outfit only and do not add individual wardrobe items.',
      planningWardrobe,
      [dinnerOutfit],
    )

    expect(suggestion.outfitIds).toEqual(['outfit-dinner'])
    expect(suggestion.itemIds).toEqual([])
  })
})
