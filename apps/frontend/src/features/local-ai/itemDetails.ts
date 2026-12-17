import { arrayToCsv, SUBCATEGORIES_BY_CATEGORY, type OCCASIONS, type SEASONS } from '../wardrobe/domain'
import type { inspectCutout } from './photoDetails'
import type { ItemLabel, ItemSuggestion } from './types'

const subjects: Record<string, string> = {
  Tops: 'top', Bottoms: 'bottom', Outerwear: 'outer layer', Shoes: 'footwear',
  Bags: 'bag', Accessories: 'accessory', Dresses: 'dress length', Skirts: 'skirt length',
}

export function useDetailView(category: string) {
  return !['Dresses', 'Skirts', 'Shoes'].includes(category)
}

export function detailPrompt(category: string, open = false) {
  // Small can echo long option lists. Large can use the controlled
  // vocabulary without being told the first prediction.
  if (open && useDetailView(category)) {
    return 'Describe the clothing item in detail. What does it look like?'
  }
  const choices = category === 'Dresses' || category === 'Skirts'
    ? ['Mini', 'Midi', 'Maxi'] : SUBCATEGORIES_BY_CATEGORY[category]
  return 'Choose the best match for this ' + subjects[category] + ' from: ' + choices.join(', ').toLowerCase()
    + '. Start with the choice, then describe the visible shape and details in one sentence. No brand or guesses.'
}

type Shape = Pick<NonNullable<ReturnType<typeof inspectCutout>>, 'flared' | 'legShape' | 'aspect' | 'straightHem' | 'contrast'>

function refineType(label: ItemLabel, first: string, second: string, shape?: Shape) {
  const { category, subcategory } = label
  const options = SUBCATEGORIES_BY_CATEGORY[category]
  // "Polo shirt" is one garment, while "polo, shirt" is a list.
  const answer = second.split(/[.;\n]|,\s+(?:it|the|with)\b/)[0].replace(/\bpolo shirts?\b/g, 'polo')
  const choices = options.filter(option => new RegExp('(?<![\\w-])' + option.toLowerCase().replaceAll('-', '[- ]') + 's?\\b').test(answer))
  // Do not accept a list echoed back by the model.
  const choice = choices.length === 1 ? choices[0] : ''
  const text = first + ' ' + second
  if (category === 'Bottoms' && subcategory === 'Shorts' && shape && shape.aspect < 0.5) return 'Trousers'
  if (category === 'Tops') {
    if (/\bturtleneck\b/.test(first) || (choice === 'Sweater' && /\bturtleneck\b/.test(second))) return 'Turtleneck'
    // A high collar alone can be a mock neck. Look for the fold as well.
    if (choice === 'Sweater' && (subcategory === 'Sweater' || subcategory === 'Cardigan')
      && /\b(?:roll[- ]neck|high[ ,]+(?:folded|rolled)(?:[- ]over)? (?:collar|neck))\b/.test(second)
      && !/\b(?:buttons?|open[- ]front|zip\w*)\b/.test(text)) return 'Turtleneck'
    if (!subcategory && /\b(?:one[- ]shoulder|over one shoulder)\b/.test(first)) return 'One-shoulder top'
    if (!subcategory && /\b(?:tube top|strapless top)\b/.test(first)) return 'Tube top'
    const draping = /\b(?:draped?|ruching|ruched|cowl neck)\b/
    if (!subcategory && draping.test(first) && draping.test(second)) return 'Draped top'
    if (!subcategory && /\bsleeveless\b/.test(first) && /\bsleeveless\b/.test(second)
      && !/\bshort[- ]sleeve/.test(text)) return 'Sleeveless top'
    if (draping.test(first) && !subcategory) return 'Draped top'
    if (!subcategory && /\bsleeveless\b/.test(first)) return 'Sleeveless top'
    if (!subcategory && /\blong[- ]sleeve/.test(first)) return 'Long-sleeve top'
    if (choice === 'Draped top' && /\b(cowl|draped) neck/.test(second)) return choice
    if (choice === 'Sweater' && subcategory === 'Cardigan' && !/\b(button|open front|zip)/.test(text)) return choice
    if (choice === 'Sweater' && subcategory === 'Shirt' && !/\bbutton[- ](down|front|up)/.test(first)) return choice
    if (choice === 'Polo' && (subcategory === 'Cardigan' || subcategory === 'Shirt')
      && /\bcollar(?:ed)?\b/.test(second) && /\bbutton(?:ed)? placket\b/.test(second)
      && !/\b(?:full[- ]length|button[- ](?:front|down)|open[- ]front)\b/.test(text)) return choice
    if (subcategory === 'Shirt' && /\bshort[- ]sleeve/.test(text) && /\bcollar(?:ed)?\b/.test(text)
      && /\b(?:placket|ribbed|knit|(?:two|three|[23]) buttons)\b/.test(text) && !/\bbutton[- ](?:front|down)\b/.test(text)) return 'Polo'
    if (subcategory === 'Polo' && choice === 'Shirt' && /\bbutton[- ](?:up|down)\b/.test(second)) return choice
  }
  if (category === 'Outerwear' && subcategory === 'Jacket' && choice === 'Vest'
    && /\bsleeveless\b/.test(second) && !/\b(?:long|short)[- ]sleeve|\bnot sleeveless\b/.test(text)) return choice
  if (category === 'Outerwear' && subcategory === 'Jacket' && choice === 'Blazer'
    && (/\b(?:a|the) (?:\w+ )?blazer\b/.test(answer) || /\b(lapels?|double[- ]breasted|suit jacket)\b/.test(text))) return choice
  // Require a visual cue as well as the choice. Small can simply repeat
  // the first option in the list when it is uncertain.
  if (category === 'Bottoms' && subcategory === 'Trousers' && /\b(?:sweatpants|track pants|joggers)\b/.test(answer)
    && !/\b(?:jeans|trousers|leggings|shorts)\b/.test(answer)) return 'Joggers'
  if (category === 'Bottoms' && subcategory === 'Trousers' && choice === 'Jeans'
    && /\b(?:denim|five[- ]pocket|faded wash|pair of (?:\w+ ){0,2}jeans)\b/.test(text)) return choice
  if (category === 'Shoes' && !subcategory && /\bflat (?:shoes|with no visible heel)|\bballet flats?\b/.test(text)) return 'Flats'
  return subcategory || choice
}

// Only use visible details from the captions. Don't copy speculative brands,
// materials, prices or styling instructions into a public item description.
const features: [RegExp, string][] = [
  [/\b(?:belted|a belt\b(?! loop))/, 'a belt'],
  [/\bcropped\b/, 'a cropped cut'],
  [/\b(?:high|folded) collar/, 'a high collar'],
  [/\bhigh neck/, 'a high neckline'],
  [/\bhigh[- ](?:rise|waist)/, 'a high waist'],
  [/\b(?:wrap[- ](?:front|style|design)|wraps? (?:at|around) the waist)\b/, 'a wrap front'],
  [/\b(?:ruffles?|ruffled)\b/, 'ruffled detailing'],
  [/\bsleeveless\b/, 'a sleeveless cut'],
  [/\b(?:zip[- ]front|zip[- ]up|full[- ]zip)\b/, 'a front zip'],
  [/\bnotched collar\b/, 'a notched collar'],
  [/\bsingle[- ]breasted\b/, 'a single-breasted front'],
  [/\bcable[- ]knit/, 'a cable-knit pattern'],
  [/\b(?:logo|text|lettering|the word|the letters)\b/, 'a graphic detail'],
  [/\bwith (?:an? )?\w+ on (?:it|the front) in the (?:middle|center)\b/, 'a central motif'],
  [/\bsmooth (?:surface|finish|texture)\b/, 'a smooth finish'],
  [/\b(?:(?:shiny|glossy) (?:surface|finish)|(?:is|are) (?:shiny|glossy))\b/, 'a glossy finish'],
  [/\btextured (?:pattern|surface|finish)\b/, 'a textured finish'],
  [/\b(?:spotted|dots|dotted)\b/, 'a dotted pattern'],
  [/\b(?:round|rounded|curved|crescent[- ]shaped) (?:body|shape|silhouette)\b/, 'a curved shape'],
  [/\b(?:gold|silver)[- ](?:tone[d]? )?(?:metal |hardware|clip|buckle|hinge|clasp|chain|accents)/, 'metal hardware'],
  [/\b(?:collared|(?:pointed |shirt |a )collar\b)/, 'a collar'],
  [/\b(?:boxy|rectangular|structured shape)/, 'a structured shape'],
  [/\b(?:straight[- ]leg|straight cut)/, 'a straight cut'],
  [/\b(?:wide[- ]leg|wide cut)/, 'a wide cut'],
  [/\bbelt loops?\b/, 'belt loops'],
  [/\b(?:five|5)[- ]pocket/, 'five-pocket styling'],
  [/\b(?:visible|contrast) stitching/, 'visible stitching'],
  [/\blow heel/, 'a low heel'],
  [/\bblock heel/, 'a block heel'],
  [/\b(?:a heel|heeled)\b/, 'a raised heel'],
  [/\b(?:dual|two) zippers?\b/, 'two zippers'],
  [/\bfront (?:zipper|zip)\b/, 'a front zipper'],
  [/\b(?:asymmetric|asymmetrical|draped) (?:cut|hem|design)/, 'an asymmetric cut'],
  [/\b(?:ruching|ruched|gathered).{0,25}(?:waist|midsection|torso)/, 'a ruched waist'],
  [/\b(?:ruching|ruched|gathered)\b/, 'gathered detailing'],
  [/\bboat[- ]neck/, 'a boat neckline'],
  [/\bv[- ]neck/, 'a V-neck'],
  [/\b(?:crew|round)[- ]neck/, 'a round neckline'],
  [/\bsquare[- ]neck/, 'a square neckline'],
  [/\b(?:scoop|cowl)[- ]neck/, 'a curved neckline'],
  [/\b(?:one[- ]shoulder|asymmetr\w* neckline)\b/, 'an asymmetric neckline'],
  [/\bshort[- ]sleeve/, 'short sleeves'],
  [/\blong[- ]sleeve/, 'long sleeves'],
  [/\b(?:thin|spaghetti) straps?\b/, 'thin straps'],
  [/\b(?:ankle straps?|strap across the (?:foot|instep))\b/, 'a strap detail'],
  [/\b(?:black|white|matching|colored) straps?\b/, 'strap detailing'],
  [/\bcontrasting sole/, 'a contrasting sole'],
  [/\bwhite sole/, 'a white sole'],
  [/\bblack sole/, 'a black sole'],
  [/\bdouble[- ]breasted\b/, 'a double-breasted front'],
  [/\blapels?\b/, 'lapels'],
  [/\b(?:button[- ](?:up|down|front)|front buttons)\b/, 'a button front'],
  [/\bzip(?:per|ped)?[- ](?:up|front|closure)\b/, 'a zip closure'],
  [/\b(?:ribbed|ribbing)\b/, 'ribbed detailing'],
  [/\bpleat(?:ed|s)?\b/, 'pleats'],
  [/\bflared?\b/, 'a flared cut'],
  [/\belastic(?:ated)? waist/, 'an elastic waist'],
  [/\bdrawstring\b/, 'a drawstring'],
  [/\bstripes?\b|\bstriped\b/, 'stripes'],
  [/\b(?:floral|flowers?)\b/, 'a floral pattern'],
  [/\b(?:all[- ]over print|graphic|printed|chest print)\b/, 'a printed design'],
  [/\b(?:color[- ]block|contrasting panels)\b/, 'contrasting panels'],
  [/\bpolka[- ]dots?\b/, 'polka dots'],
  [/\blace[- ]trim/, 'lace trim'],
  [/\b(?:a zipper|zipper closures?)\b/, 'a zip fastening'],
  [/\b(?:side|back|front) slit\b/, 'a slit'],
  [/\b(?:slim|narrow) fit/, 'a slim fit'],
  [/\b(?:patch|front|side|chest) pockets?\b|\ba pocket\b/, 'pocket detailing'],
  [/\b(?:buttons?|buttoned)\b/, 'button detailing'],
  [/\b(?:hood|hooded)\b/, 'a hood'],
  [/\b(?:flat sole|flat heel)/, 'a flat sole'],
  [/\b(?:thin|long|short|wide) strap\b/, 'a shoulder strap'],
  [/\bpointed[- ]toe/, 'a pointed toe'],
  [/\bround(?:ed)?[- ]toe/, 'a rounded toe'],
  [/\b(?:laces|lace[- ]up)\b/, 'a lace-up front'],
  [/\bbuckle\b/, 'a buckle'],
  [/\bclasp\b/, 'a clasp'],
  [/\badjustable strap/, 'an adjustable strap'],
  [/\b(?:fitted|form[- ]fitting)\b/, 'a fitted shape'],
  [/\b(?:relaxed|loose|oversized)\b/, 'a relaxed fit'],
]

function description(category: string, name: string, text: string) {
  const details = new Set<string>()
  const used = new Set<string>()
  const visible = text.replace(/\b(?:no|without|lacks?|not)\b[^.,;\n]*/g, '')
  const sleeveClaims = ['sleeveless', 'short sleeve', 'long sleeve'].filter(claim =>
    visible.replaceAll('-', ' ').includes(claim))
  for (const [pattern, detail] of features) {
    if (!pattern.test(visible) || pattern.test(name.toLowerCase())) continue
    if (detail.includes('sleeve') && sleeveClaims.length > 1) continue
    if (detail === 'a sleeveless cut' && /\b(?:draped|tube|one-shoulder) top/i.test(name)) continue
    if (/neck|collar|lapel|sleeve|button front|hood/.test(detail) && !['Tops', 'Dresses', 'Outerwear'].includes(category)) continue
    if (/toe|lace-up|heel|sole/.test(detail) && category !== 'Shoes') continue
    if (/shoulder strap/.test(detail) && category !== 'Bags') continue
    // A separate belt worn with trousers isn't necessarily part of the piece.
    if (detail === 'a belt' && category === 'Bottoms' && !/\b(belted|attached belt|built-in belt)\b/.test(visible)) continue
    if (detail.startsWith('gathered') && details.has('a ruched waist')) continue
    const group = detail.match(/neck|sleeves|fit|collar|button|cut|zip|strap|pocket|heel|sole|print|waist|graphic|finish/)?.[0]
    if (group && used.has(group)) continue
    if (detail === 'a hood' && /hoodie/i.test(name)) continue
    if (/sleeves/.test(detail) && /sleeveless|tank top|tube top/i.test(name)) continue
    if (/asymmetric neckline/.test(detail) && (!/top|blouse|dress/i.test(name) || /tube top/i.test(name))) continue
    if (group) used.add(group)
    details.add(detail)
    if (details.size === 3) break
  }
  return details.size ? name + ' with ' + new Intl.ListFormat('en').format(details) + '.' : ''
}

function suggestedUses(category: string, type: string, text: string) {
  let seasons: (typeof SEASONS)[number][] = []
  let occasions: (typeof OCCASIONS)[number][] = []
  if (/\b(trench|raincoat|windbreaker)\b/.test(text)) seasons = ['Spring', 'Fall']
  else if (/\b(winter|insulated|puffer|heavyweight|wool)\b/.test(text) || /^(Sweater|Hoodie|Sweatshirt|Turtleneck|Boots|Coat)$/.test(type)) seasons = ['Fall', 'Winter']
  else if (/\b(short[- ]sleeve\w*|sleeveless|lightweight|linen|strappy|spaghetti straps?)\b/.test(text)
    || /^(Tank top|Tube top|Shorts|Sandals|T-shirt|Polo|Sleeveless top|One-shoulder top)$/.test(type)) seasons = ['Spring', 'Summer']
  else if (/\blong[- ]sleeve/.test(text) || /^(Jacket|Cardigan|Blazer|Vest|Long-sleeve top|Loafers|Flats|Jeans|Joggers|Trousers)$/.test(type)) seasons = ['Spring', 'Fall']
  else if (category === 'Skirts' || category === 'Dresses') seasons = ['Spring', 'Summer', 'Fall']

  if (/\b(sportswear|athletic|workout|running|training)\b/.test(text) || /^(Joggers|Leggings)$/.test(type)) occasions = ['Casual', 'Athletic']
  else if (/\b(gown|cocktail|evening dress|formal)\b/.test(text)) occasions = ['Formal', 'Special Event']
  else if (/^(Blazer|Shirt|Blouse|Loafers|Trousers|Pencil|Satchel)$/.test(type)) occasions = ['Casual', 'Work']
  else if (/^(Heels|Clutch|One-shoulder top|Draped top|Tube top)$/.test(type)) occasions = ['Casual', 'Date Night']
  else if (category === 'Dresses' || category === 'Skirts') occasions = ['Casual', 'Date Night']
  else if (category === 'Bags' || category === 'Outerwear') occasions = ['Casual', 'Work']
  else if (category !== 'Accessories') occasions = ['Casual']
  return { season: arrayToCsv(seasons), occasion: arrayToCsv(occasions) }
}

export function enrichLabel(label: ItemLabel, primary: string, caption: string, extra = '', shape?: Shape): ItemSuggestion {
  const first = primary.toLowerCase()
  const second = caption.toLowerCase()
  const subcategory = refineType(label, first, second, shape)
  let name = label.name
  if (subcategory && subcategory !== label.subcategory) {
    const previous = label.subcategory || label.category.slice(0, -1)
    const ending = new RegExp('\\b(' + previous + '|pants|shoes|dress|skirt|top|bag)$', 'i')
    const suffix = label.category === 'Skirts' ? ' skirt' : label.category === 'Dresses' ? ' dress' : ''
    const revised = name.replace(/\b(?:off[- ]shoulder|long[- ]sleeved?) (?=top$)/i, '').replace(ending, subcategory.toLowerCase() + suffix)
      .replace(/\b(sleeveless|one-shoulder|tube|draped|long-sleeve) \1\b/i, '$1')
    name = revised.charAt(0).toUpperCase() + revised.slice(1)
  }
  const text = [first, second, extra.toLowerCase()].join(' ')
    .replace(/\b(?:v[- ]shaped neck|neckline is a v neck)/g, 'v-neck')
    .replace(/\bneckline is (round|square|high)/g, '$1 neckline')
    .replace(/\bsleeves are (long|short)/g, '$1 sleeves')
  let summary = description(label.category, name, text)
  if (!summary && label.color === 'Multicolor') {
    const subject = text.split(/\b(?:background|backdrop)\b/)[0].replace(/\b(?:on|against) (?:a |an )?\w+\s*$/, '')
    const colors = [...new Set(subject.replace(/\bgrey\b/g, 'gray').match(/\b(?:black|white|gray|grey|red|orange|yellow|green|blue|purple|pink|brown|navy|beige)\b/g))]
    if (colors.length >= 2 && colors.length <= 4) summary = name + ' in ' + new Intl.ListFormat('en').format(colors) + '.'
  }
  if (!summary && shape) {
    if (shape.contrast) summary = name + ' with contrasting light and dark sections.'
    if (shape.straightHem && ['Tops', 'Outerwear', 'Dresses'].includes(label.category)) summary = name + ' with a straight hem.'
    if (shape.flared && label.category === 'Skirts') summary = name + ' that widens toward the hem.'
    if (shape.legShape && label.category === 'Bottoms' && !name.toLowerCase().includes(shape.legShape)) {
      summary = name + (shape.legShape === 'tapered' ? ' that narrow toward the ankle.' : ' with a straight cut through the lower leg.')
    }
  }
  return {
    ...label, name, subcategory, description: summary,
    ...suggestedUses(label.category, subcategory, text),
  }
}
