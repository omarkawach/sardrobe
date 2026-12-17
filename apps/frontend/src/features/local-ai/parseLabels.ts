import { COLORS, SUBCATEGORIES_BY_CATEGORY } from '../wardrobe/domain'
import type { ItemLabel } from './types'

// Only known garment terms can become labels. Model prose can include invented
// brands or describe other objects printed on the garment.
const garments = new Map<string, { category: string; subcategory: string }>()
for (const [category, choices] of Object.entries(SUBCATEGORIES_BY_CATEGORY)) {
  if (category === 'Dresses' || category === 'Skirts') continue
  for (const subcategory of choices) garments.set(subcategory.toLowerCase(), { category, subcategory })
}
for (const [category, nouns] of Object.entries({
  Tops: ['top'],
  Dresses: ['dress', 'gown'],
  Skirts: ['skirt'],
  Bags: ['bag', 'handbag', 'purse'],
  Shoes: ['shoes'],
  Accessories: ['necklace', 'bracelet', 'earrings'],
})) {
  for (const noun of nouns) garments.set(noun, { category, subcategory: '' })
}

const aliases: Record<string, string> = {
  jogger: 'joggers', sweatpants: 'joggers', 'track pants': 'joggers', 'tracksuit pants': 'joggers',
  'waist coat': 'vest', waistcoat: 'vest', suit: 'blazer', 'suit jacket': 'blazer', 'sport coat': 'blazer', 'shirt dress': 'dress',
  'pullover hoodie': 'hoodie', 'hooded sweatshirt': 'hoodie', jumper: 'sweater', pullover: 'sweater', 'sweat shirt': 'sweatshirt', 'one shoulder top': 'one-shoulder top',
  tank: 'tank top', camisole: 'tank top', cami: 'tank top', 'mary jane': 'flats', 'mary janes': 'flats',
  kilt: 'skirt', 'skirt dress': 'dress', mule: 'mules', 'ballet flats': 'flats', 'hobo bag': 'shoulder bag', 'shoulder handbag': 'shoulder bag',
  'crossbody bag': 'crossbody', 'tote bag': 'tote', 'clutch bag': 'clutch',
  pant: 'trousers', slacks: 'trousers', tee: 't-shirt', tshirt: 't-shirt',
  sneaker: 'sneakers', boot: 'boots', loafer: 'loafers', shoe: 'shoes',
  sandal: 'sandals', heel: 'heels', flat: 'flats', trainers: 'sneakers',
}
const nouns = [...garments.keys(), ...Object.keys(aliases)].sort((a, b) => b.length - a.length)
const garmentPattern = new RegExp('\\b(' + nouns.join('|') + ')(?:es|s)?\\b', 'i')
const shades: Record<string, string> = {
  cream: 'White', ivory: 'White', taupe: 'Brown', tan: 'Beige', khaki: 'Beige', camel: 'Beige',
  maroon: 'Burgundy', wine: 'Burgundy', charcoal: 'Gray', olive: 'Green', peach: 'Orange', teal: 'Green',
}
const colorPattern = new RegExp('\\b(' + [...COLORS, ...Object.keys(shades)].join('|') + ')\\b', 'i')

const stylePattern = /\b(?:tailored|pointed[- ]toe|v[- ]neck|cable[- ]knit|belted|wide[- ]leg(?:ged)?|straight[- ]leg|high[- ]waisted|slim[- ]fit|cropped|oversized|pleated|striped|collared|double[- ]breasted|button[- ]down|long[- ]sleeved?|short[- ]sleeved?|sleeveless|asymmetr(?:ic|ical)|off[- ]shoulder|one[- ]shoulder|strappy|graphic|denim|leather|ankle|trench|floral|knitted|ribbed|midi|maxi|mini)\b/g

type VisualDetails = {
  color: string
  wideLeg: boolean
  label?: string
  legs?: boolean
  aspect?: number
  flared?: boolean
  strap?: boolean
}

export function itemLabelsFromText(response: string, details?: VisualDetails): ItemLabel | null {
  const text = response.toLowerCase().replace(/\bgrey\b/g, 'gray').replace(/\bt shirt\b/g, 't-shirt')
  const match = garmentPattern.exec(text.replace(/\btop (?=of|center)/g, '    '))
  let noun = match ? aliases[match[1]] ?? match[1] : ''
  const aspect = details?.aspect ?? 0
  if (details?.legs && !/^(jeans|joggers|leggings|shorts)$/.test(noun)) noun = 'trousers'
  if (details?.flared && aspect > 0.45 && (!noun || /^(trousers|cardigan|top)$/.test(noun)
    || (noun === 'dress' && text.includes('skirt')))) noun = 'skirt'
  if (details?.strap && (!noun || /^(jacket|crossbody|bag|handbag|purse)$/.test(noun))) noun = 'shoulder bag'
  if ((noun === 'dress' || noun === 'top') && /\b(camisole|spaghetti straps)\b/.test(text) && aspect > 0.5) noun = 'tank top'
  if (!noun && /\bcrew[- ]?neck\b/.test(text) && /\bshort[- ]sleeve/.test(text)) noun = 't-shirt'
  if (!noun && /\b(?:one[- ]shoulder|off[- ]shoulder|tube) (?:\w+ ){0,2}garment\b/.test(text)) noun = 'top'
  if (noun === 'dress' && aspect > 0.8 && /\bcropped\b/.test(text) && /\b(collar|lapels?|buttons?)\b/.test(text)) noun = 'jacket'
  if (noun === 'trousers' && /\bdenim\b/.test(text.split(/\b(?:with|paired|featuring)\b/)[0])) noun = 'jeans'
  if (noun === 'jacket' && /\b(?:blazer|notched lapels?)\b/.test(text)) noun = 'blazer'
  const type = garments.get(noun)
  if (!type) return null

  // Ignore background and print descriptions. Generic shoe/bag responses
  // sometimes give the more precise type in the next sentence.
  const subject = text.split(/\b(?:background|against|with|on|by|from|displayed)\b/)[0]
  const word = subject.match(colorPattern)?.[0] ?? ''
  const modelColor = shades[word] ?? COLORS.find(value => value.toLowerCase() === word) ?? ''
  const multicolor = /\b(colou?r[ -]?block|multi[- ]?colou?red)\b/.test(text)
  const color = multicolor ? 'Multicolor' : details?.color || modelColor
  const modifiers = Array.from(text.slice(0, match?.index ?? 0).matchAll(stylePattern), m => m[0])
  let subcategory = type.subcategory
  let garment = noun
  if (noun === 'trousers' || noun === 'jeans') {
    if (details?.wideLeg) modifiers.splice(0, modifiers.length, 'wide-leg')
    if (noun === 'trousers' && modifiers.includes('wide-leg')) garment = 'pants'
  }
  if (noun === 'skirt' || noun === 'dress') {
    const length = /\b(mini|midi|maxi)\b/.exec(subject)?.[1]
    if (length) subcategory = length[0].toUpperCase() + length.slice(1)
    else if (noun === 'skirt' && details?.flared && aspect > 0.9) {
      subcategory = 'Mini'
      modifiers.unshift('mini')
    }
  }
  if (type.category === 'Bags' && !subcategory && /\b(shoulder|hobo)\b/.test(text)) {
    garment = 'shoulder bag'
    subcategory = 'Shoulder bag'
  }
  if ((noun === 'shoes' || noun === 'flats') && /\bmary janes?\b/.test(text)) {
    garment = 'Mary Jane flats'
    subcategory = 'Flats'
  }
  if (type.category === 'Shoes' && !subcategory && /\bsneakers?\b/.test(text)) {
    garment = 'sneakers'
    subcategory = 'Sneakers'
  }
  if (noun === 'crossbody') garment = 'crossbody bag'
  if (noun === 'tote') garment = 'tote bag'
  const phrase = [color.toLowerCase(), ...new Set(modifiers.slice(0, 2)), garment].filter(Boolean).join(' ')
  const name = details?.label ? details.label + ' ' + phrase : phrase[0].toUpperCase() + phrase.slice(1)
  return { name, color, category: type.category, subcategory }
}
