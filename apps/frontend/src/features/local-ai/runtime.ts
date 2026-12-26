import { z } from 'zod'
import {
  wardrobeCategoryToRole,
  type OutfitFormState,
  type OutfitRole,
} from '../outfits/domain'
import type { PackingPlanFormState } from '../packing/domain'
import {
  COLORS,
  OCCASIONS,
  SEASONS,
  type WardrobeItem,
} from '../wardrobe/domain'
import type {
  LocalAiOutfitSuggestion,
  LocalAiPackingSuggestion,
  LocalAiStatus,
} from './types'
import { activeModel, generate } from './engine'
import { compatibility } from './compatibility'
import { matchReference } from './referenceMatch'
import { photoDetails } from './photoDetails'
import { detailPrompt, enrichLabel, useDetailView } from './itemDetails'
import { itemLabelsFromText } from './parseLabels'
import { reviewDraftCutout } from './draftReview'
import { compareLooks, labelImage, type LabelTarget, type PlanningItem, type PlanningOutfit } from './planningTools'

const MAX_IMAGE_BYTES = 192 * 1024
const MAX_OUTFIT_ITEMS = 7
const MAX_PACKING_ITEMS = 12
const OUTFIT_ROLE_ORDER: OutfitRole[] = ['top', 'bottom', 'shoes', 'outerwear', 'bag', 'belt', 'accessories']

const flexibleText = z.preprocess((value) => {
  if (value == null) return ''
  if (Array.isArray(value)) return value.map(String).join(', ')
  return String(value)
}, z.string())

const flexibleStringArray = z.preprocess((value) => {
  if (value == null) return []
  if (Array.isArray(value)) return value.map(String)
  if (typeof value === 'string') return value.split(/[\s,|]+/).filter(Boolean)
  return []
}, z.array(z.string()))

const outfitResponseSchema = z.object({
  name: flexibleText,
  category: flexibleText,
  stylingFormula: flexibleText,
  occasion: flexibleText,
  season: flexibleText,
  itemKeys: flexibleStringArray,
})

const packingResponseSchema = z.object({
  plan: flexibleText,
  startDate: flexibleText,
  endDate: flexibleText,
  notes: flexibleText,
  outfitKeys: flexibleStringArray,
  itemKeys: flexibleStringArray,
})

// Build alternatives from the full wardrobe. Keep every fixed piece, and
// avoid offering a visibly conflicting option just for the sake of variety.
function planOptions(items: PlanningItem[], fit: ReturnType<typeof compatibility>, propose: (prior: string[][]) => string[]) {
  const byId = new Map(items.map(item => [item.id, item]))
  const choices: string[][] = []
  for (let i = 0; i < 3; i++) {
    const ids = propose(choices)
    if (!ids.length || ids.length > MAX_OUTFIT_ITEMS || choices.some(set => set.length === ids.length && set.every(id => ids.includes(id)))) break
    choices.push(ids)
  }
  const ranked = choices.map(ids => {
    const look = ids.map(id => byId.get(id)!)
    const score = look.reduce((sum, item, i) => sum + fit(item, look.slice(0, i), true), 0)
    return { ids, score }
  }).sort((a, b) => b.score - a.score)
  return ranked.filter(row => row.score >= ranked[0].score - 1).map(row => row.ids)
}

// Each cutout appears once, at the same location for every permutation of
// the proposed plans. The grid fits the read tool's four-row limit.
async function sharedCutouts(rows: string[][], signal: AbortSignal) {
  const pieces = [...new Set(rows.flat())].sort()
  const columns = Math.max(Math.ceil(Math.sqrt(pieces.length)), Math.ceil(pieces.length / 4))
  const grid = Array.from({ length: Math.ceil(pieces.length / columns) }, (_, i) =>
    pieces.slice(i * columns, (i + 1) * columns))
  try {
    return await compareLooks(grid, signal)
  } catch {
    signal.throwIfAborted()
    return undefined
  }
}

async function choosePlan(
  kind: 'outfit' | 'packing list', rows: string[][], items: PlanningItem[], instruction: string,
  signal: AbortSignal, onStatus: (status: LocalAiStatus) => void, reference?: Blob, referenceId?: string,
) {
  signal.throwIfAborted()
  if (rows.length === 1) {
    onStatus({ phase: 'ready', message: 'Suggestion ready to review.', progress: 100 })
    return rows[0]
  }
  const names = new Map(items.map(item => [
    item.id,
    kind === 'packing list' && item.subcategory && item.color && item.category !== 'Dresses' && item.category !== 'Skirts'
      ? item.color + ' ' + item.subcategory
      : item.name,
  ]))
  const image = reference ? await prepareImageForLocalAi(reference, 'compact') : await sharedCutouts(rows, signal)
  const options = rows.map(ids => ids.filter(id => id !== referenceId).map(id => names.get(id)).join(', '))
  const response = await runPrompt({
    image, comparison: true, candidates: options, signal, onStatus, maxOutputTokens: 1,
    prompt: 'Stylish ' + kind + '? ' + instruction,
  })
  return bestPlan(rows, response)
}

export function bestPlan(rows: string[][], response: string) {
  const values: unknown = JSON.parse(response)
  if (!Array.isArray(values) || values.length !== rows.length || !values.every(Number.isFinite)) {
    throw new Error('Could not compare the suggested combinations.')
  }
  return rows.map((ids, index) => ({ ids, score: values[index] as number, key: ids.slice().sort().join() }))
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key))[0].ids
}

// Keep the profile out of constraint parsing, generated titles, notes and
// descriptions. It guides the model only after the current request is applied.
function planningPrompt(request: string, preference?: string) {
  const style = preference?.trim()
  return style ? 'Default style (optional): ' + JSON.stringify(style) + '\nCurrent request takes priority: ' + request : request
}

export async function suggestOutfit({
  instruction,
  stylePreference,
  items,
  wardrobe,
  recent,
  referenceImage,
  signal,
  onStatus,
}: {
  instruction: string
  stylePreference?: string
  items: PlanningItem[]
  wardrobe: WardrobeItem[]
  recent: string[][]
  referenceImage?: Blob
  signal: AbortSignal
  onStatus: (status: LocalAiStatus) => void
}): Promise<LocalAiOutfitSuggestion> {
  const inspirationOnly = /\b(inspiration|inspired|similar|instead of|avoid|different from|without this)\b/i.test(instruction)
  const referenceId = referenceImage && !inspirationOnly
    ? await matchReference(referenceImage, wardrobe, signal)
    : undefined
  const preferences = { referenceId, recent }
  if (referenceId || !referenceImage) {
    const catalog = buildCatalog(stablePool(items, items.find(item => item.id === referenceId)?.name ?? instruction, stylePreference), instruction, preferences)
    const choices = planOptions(items, catalog.fit, prior =>
      completeOutfitSelection([], catalog, instruction, { referenceId, recent: [...prior, ...recent], alternatives: prior }))
    if (choices.length) {
      const ids = await choosePlan('outfit', choices, items, planningPrompt(instruction, stylePreference), signal, onStatus, referenceImage, referenceId)
      return outfitDraft(ids, items, instruction, Boolean(referenceImage), outfitResponseSchema.parse({}))
    }
  }
  const catalog = buildCatalog(stylePreference ? stablePool(items, instruction, stylePreference) : items, instruction, preferences)
  const photoHint = inspirationOnly ? 'Use the photo for styling inspiration.' : 'Match the pictured piece if available. Otherwise use the photo for inspiration.'
  const response = await runPrompt({
    image: referenceImage,
    signal,
    maxOutputTokens: 24,
    onStatus,
    prompt: `Create one practical outfit using only the wardrobe catalog below.

User request: ${planningPrompt(instruction.trim() || 'Create a versatile everyday outfit.', stylePreference)}
${referenceImage ? photoHint + '\n' : ''}
Wardrobe catalog:
${catalog.text}

Choose pieces that work together for the same activity. Check the layers and shoes. Use a top and bottom or one dress, plus shoes, unless requested otherwise. Respect exclusions.
Return only the selected w keys separated by commas.`,
  })

  const selection = stylePreference ? extractCatalogKeys(response).join(',') : response
  return outfitSuggestionFromModelText(selection, instruction, items, Boolean(referenceImage), preferences, catalog)
}

export async function suggestPackingPlan({
  instruction,
  stylePreference,
  items,
  outfits,
  referenceImage,
  signal = new AbortController().signal,
  onStatus,
}: {
  instruction: string
  stylePreference?: string
  items: PlanningItem[]
  outfits: PlanningOutfit[]
  referenceImage?: Blob
  signal?: AbortSignal
  onStatus: (status: LocalAiStatus) => void
}): Promise<LocalAiPackingSuggestion> {
  const normalized = normalizeSearchText(instruction)
  const useOutfits = /\b(?:outfits?|looks?)\b/i.test(instruction) || outfits.some(o =>
    o.name.length >= 6 && normalized.includes(normalizeSearchText(o.name)))
  if (!referenceImage && !useOutfits) {
    const catalog = buildCatalog(stablePool(items, instruction, stylePreference), instruction)
    const options = planOptions(items, catalog.fit, prior => completePackingSelection([], catalog, instruction, prior))
    if (options.length) {
      const ids = await choosePlan('packing list', options, items, planningPrompt(instruction, stylePreference), signal, onStatus)
      return packingDraft(ids, [], instruction, packingResponseSchema.parse({}))
    }
  }
  const catalog = buildCatalog(stylePreference ? stablePool(items, instruction, stylePreference) : items, instruction)
  const outfitCatalog = buildOutfitCatalog(useOutfits ? outfits : [], instruction)
  const response = await runPrompt({
    image: referenceImage,
    signal,
    maxOutputTokens: 42,
    onStatus,
    prompt: `Create a compact packing-list draft using only the saved outfits and wardrobe catalogs below.

Trip request: ${planningPrompt(instruction.trim() || 'Create a small versatile packing list.', stylePreference)}
${referenceImage ? 'Use the attached image as trip or style inspiration. Choose only saved pieces.' : ''}
Saved outfits:
${outfitCatalog.text || 'None'}

Wardrobe catalog:
${catalog.text}

Choose items that can be worn together across multiple days. Respect quantities, named pieces and exclusions. Do not repeat clothes already in a selected outfit.
Return only the selected o and w keys separated by commas.`,
  })

  const selection = stylePreference ? [...extractCatalogKeys(response, 'o'), ...extractCatalogKeys(response)].join(',') : response
  return packingSuggestionFromModelText(selection, instruction, items, outfits, catalog, outfitCatalog)
}

export function outfitSuggestionFromModelText(
  response: string,
  instruction: string,
  items: PlanningItem[],
  hasReferenceImage = false,
  preferences: OutfitPreferences = {},
  preparedCatalog = buildCatalog(items, instruction, preferences),
): LocalAiOutfitSuggestion {
  if (items.length === 0) throw new Error('Add at least one wardrobe item before building an outfit with AI.')

  const parsed = parseOutfitModelText(response)
  const itemIds = completeOutfitSelection(parsed.itemKeys, preparedCatalog, instruction, preferences)
  if (itemIds.length === 0) throw new Error('The wardrobe does not contain enough compatible items for an outfit.')

  return outfitDraft(itemIds, items, instruction, hasReferenceImage, parsed)
}

function outfitDraft(itemIds: string[], items: PlanningItem[], instruction: string, hasReferenceImage: boolean, parsed: z.infer<typeof outfitResponseSchema>): LocalAiOutfitSuggestion {
  const itemById = new Map(items.map((item) => [item.id, item]))
  const selectedNames = itemIds.map((itemId) => itemById.get(itemId)?.name).filter((name): name is string => Boolean(name))
  const form: OutfitFormState = {
    name: cleanText(parsed.name) || outfitTitle(selectedNames, instruction),
    category: cleanText(parsed.category),
    source: hasReferenceImage ? 'On-device AI reference image' : 'On-device planning AI',
    // Descriptions appear in shared galleries. Keep personal requests out of them.
    description: '',
    stylingFormula: selectedNames.join(' + '),
    occasion: normalizeCsvChoices(parsed.occasion, OCCASIONS) || inferChoicesFromPrompt(instruction, OCCASIONS),
    season: normalizeCsvChoices(parsed.season, SEASONS) || inferSeasonFromPrompt(instruction),
    notes: '',
  }

  return { kind: 'outfit', form, itemIds }
}

export function packingSuggestionFromModelText(
  response: string,
  instruction: string,
  items: PlanningItem[],
  outfits: PlanningOutfit[] = [],
  preparedCatalog = buildCatalog(items, instruction),
  preparedOutfitCatalog = buildOutfitCatalog(outfits, instruction),
): LocalAiPackingSuggestion {
  if (items.length === 0) throw new Error('Add at least one wardrobe item before filling a packing plan with AI.')

  const parsed = parsePackingModelText(response, instruction)
  const outfitIds = completePackingOutfitSelection(parsed.outfitKeys, preparedOutfitCatalog, instruction)
  const packedItemIds = new Set(outfits
    .filter((outfit) => outfitIds.includes(outfit.id))
    .flatMap((outfit) => outfit.items.map((item) => item.id)))
  const outfitOnly = outfitIds.length > 0 && /\b(?:outfit only|saved outfit only|only (?:the )?(?:saved )?outfit|do not (?:add|include|pack) individual (?:wardrobe )?items?)\b/i.test(instruction)
  const itemIds = outfitOnly
    ? []
    : completePackingSelection(parsed.itemKeys, preparedCatalog, instruction)
        .filter((itemId) => !packedItemIds.has(itemId))
  if (itemIds.length === 0 && outfitIds.length === 0) throw new Error('The wardrobe does not contain enough compatible items for a packing plan.')

  return packingDraft(itemIds, outfitIds, instruction, parsed)
}

function packingDraft(itemIds: string[], outfitIds: string[], instruction: string, parsed: z.infer<typeof packingResponseSchema>): LocalAiPackingSuggestion {
  const dates = extractPromptDates(instruction)
  const form: PackingPlanFormState = {
    plan: cleanText(parsed.plan) || titleFromInstruction(instruction, 'Packing plan'),
    startDate: normalizeDate(parsed.startDate) || dates[0] || '',
    endDate: normalizeDate(parsed.endDate) || dates[1] || '',
    status: 'planning',
    notes: cleanText(parsed.notes) || cleanText(instruction),
  }

  return { kind: 'packing', form, outfitIds, itemIds }
}

function parseOutfitModelText(value: string): z.infer<typeof outfitResponseSchema> {
  try {
    return outfitResponseSchema.parse(parseJsonObject(value))
  } catch {
    return {
      name: extractLabeledText(value, 'name'),
      category: '',
      stylingFormula: '',
      occasion: '',
      season: '',
      itemKeys: extractCatalogKeys(value),
    }
  }
}

function parsePackingModelText(value: string, instruction: string): z.infer<typeof packingResponseSchema> {
  try {
    return packingResponseSchema.parse(parseJsonObject(value))
  } catch {
    return {
      plan: extractLabeledText(value, 'plan') || titleFromInstruction(instruction, 'Packing plan'),
      startDate: extractLabeledText(value, 'start'),
      endDate: extractLabeledText(value, 'end'),
      notes: '',
      outfitKeys: extractCatalogKeys(value, 'o'),
      itemKeys: extractCatalogKeys(value),
    }
  }
}

function extractLabeledText(value: string, label: string) {
  const match = value.match(new RegExp(`(?:^|\\n)\\s*${label}\\s*:\\s*([^\\n]+)`, 'i'))
  return cleanText(match?.[1] ?? '')
}

function extractCatalogKeys(value: string, prefix = 'w') {
  return Array.from(new Set(value.match(new RegExp(`\\b${prefix}\\d+\\b`, 'gi'))?.map((key) => key.toLowerCase()) ?? []))
}

function outfitTitle(names: string[], instruction: string) {
  const request = normalizeSearchText(instruction)
  const named = names.filter(name => request.includes(normalizeSearchText(name)))
  const pieces = named.length ? named : names
  const title = pieces.slice(0, 2).join(' & ').replace(/(?:^|[\s-])\p{L}/gu, part => part.toUpperCase())
  return title.length > 80 ? title.slice(0, 79).trimEnd() + '…' : title || 'Outfit draft'
}

function titleFromInstruction(value: string, fallback: string) {
  const stopWords = new Set([
    'a', 'an', 'and', 'but', 'choose', 'create', 'exactly', 'for', 'from', 'in', 'item', 'items',
    'make', 'of', 'on', 'one', 'outfit', 'pair', 'piece', 'pieces', 'plan', 'the', 'to', 'use', 'with',
    'build', 'complete', 'around', 'my',
  ])
  const words = cleanText(value)
    .replace(/[^a-z0-9' -]/gi, '')
    .split(/\s+/)
    .filter(Boolean)
    .filter((word) => !stopWords.has(word.toLowerCase()))
    .slice(0, 5)
  if (words.length === 0) return fallback
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()).join(' ')
}

function inferChoicesFromPrompt(value: string, choices: readonly string[]) {
  const normalized = ` ${value.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `
  return choices.filter((choice) => normalized.includes(` ${choice.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `)).join(',')
}

export async function suggestItemLabels(target: LabelTarget, signal: AbortSignal) {
  if ('draftId' in target) {
    // An unavailable comparison or a stale decision must not prevent labeling.
    await reviewDraftCutout(target.draftId, signal, (prompt, candidates, image) =>
      generate({ prompt, candidates, image, maxOutputTokens: 1 }, signal),
    ).catch(() => null)
    signal.throwIfAborted()
  }
  const image = await labelImage(target, signal)
  signal.throwIfAborted()
  const prepared = await prepareImageForLocalAi(image)
  const identify = (prompt: string, maxOutputTokens: number, singleItem = true) =>
    generate({ prompt, image: prepared, maxOutputTokens, singleItem }, signal)
  const [response, details] = await Promise.all([
    identify(
      'What is the garment? Give only its color, distinctive style and specific type in a short product title. Distinguish tailored jackets and blazers from knit cardigans and shirts.',
      28,
    ),
    photoDetails(image, signal),
  ])
  signal.throwIfAborted()
  let evidence = response
  let labels = itemLabelsFromText(response, details)
  // Recheck an unreadable answer or an unusually short dress with the
  // processor's normal detailed view before assigning a whole outfit slot.
  const shortDress = labels?.category === 'Dresses' && details && details.aspect > 0.6
  if (!labels || shortDress) {
    const retry = await identify(
      'What is this item? Give the most specific type of clothing, footwear or bag and its color. Look at the full shape.',
      22, false,
    )
    const revised = itemLabelsFromText(retry, details)
    if (revised) {
      labels = revised
      evidence = retry
    } else if (!labels && details?.asymmetricTop && /\b(draped|folded|hanging|asymmetric(al)?)\b/i.test(retry)) {
      // Two inconclusive captions: only use a broad category if both the
      // neckline and the measured hem support the description of the drape.
      const top = itemLabelsFromText('asymmetric top', details)
      if (top) return { ...top, description: 'Wide neckline with a longer hem on one side.', season: '', occasion: '' }
    }
  }
  if (!labels) return null
  // Small needs padding for its square encoder. Large accepts a rectangular
  // grid, so it can keep the same proportions without encoding empty space.
  const small = activeModel() === 'small'
  const compact = useDetailView(labels.category)
  // Large benefits from explicit choices for similar layers and when
  // the first answer only identified the broad category.
  const independent = compact && (small || (Boolean(labels.subcategory)
    && labels.category !== 'Tops' && labels.category !== 'Outerwear'))
  const detailView = compact
    ? await prepareImageForLocalAi(image, small ? 'square' : 'compact')
    : prepared
  const describe = (prompt: string) => generate({
    prompt, image: detailView, maxOutputTokens: 32, singleItem: true,
  }, signal).catch(() => {
    signal.throwIfAborted()
    return ''
  })
  const caption = await describe(detailPrompt(labels.category, independent))
  const alternative = independent ? itemLabelsFromText(caption, details) : null
  const conflict = alternative && alternative.category !== labels.category
  const suggestion = enrichLabel(labels, evidence, conflict ? '' : caption, '', details)
  if (suggestion.description) return suggestion
  const extra = await describe('What details are visible on the front of this item? Describe its shape, trim and fastenings.')
  // Require two independent answers before changing category.
  const check = independent ? itemLabelsFromText(extra, details) : null
  if (conflict && check?.category === alternative.category) return enrichLabel(alternative, caption, extra, '', details)
  if (check && check.category !== labels.category) return suggestion
  return enrichLabel(labels, evidence, conflict ? '' : caption, extra, details)
}

async function runPrompt({
  prompt,
  image,
  signal,
  maxOutputTokens,
  comparison,
  candidates,
  onStatus,
}: {
  prompt: string
  image?: Blob
  signal?: AbortSignal
  maxOutputTokens: number
  comparison?: boolean
  candidates?: string[]
  onStatus: (status: LocalAiStatus) => void
}) {
  signal?.throwIfAborted()
  onStatus({ phase: 'running', message: 'Working locally on this device…', progress: null })
  // WebMCP comparison rows are already bounded JPEGs.
  const prepared = image && !comparison ? await prepareImageForLocalAi(image) : image
  const text = await generate({ prompt, image: prepared, maxOutputTokens, candidates, singleItem: comparison }, signal)
  onStatus({ phase: 'ready', message: 'Suggestion ready to review.', progress: 100 })
  return text
}

export function parseJsonObject(value: string): unknown {
  const trimmed = cleanModelOutput(value).replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  const start = trimmed.indexOf('{')
  const end = trimmed.lastIndexOf('}')

  if (start < 0 || end <= start) {
    throw new Error('The local model returned an unreadable suggestion. Try again.')
  }

  try {
    return JSON.parse(trimmed.slice(start, end + 1))
  } catch {
    throw new Error('The local model returned invalid structured data. Try again.')
  }
}

function catalogItemMatchScore(item: PlanningItem | PlanningOutfit, words: Set<string>) {
  const details = 'items' in item ? [] : [item.subcategory, item.color]
  const haystack = [item.name, item.category, ...details, item.occasion, item.season, item.description]
    .filter(Boolean).join(' ').toLowerCase()
  let score = 0
  for (const word of words) if (haystack.includes(word)) score += 1
  return score
}

// Break ties without favoring the most recently uploaded items. Keep this
// local to candidate generation, outside the catalog-key and WebMCP contracts.
function stablePool(items: PlanningItem[], seed: string, preference?: string) {
  // Only break ties on explicit, positive label matches. Leave nuanced
  // descriptions and negations to the model. Never invent a required role.
  const liked = preference?.split(/[.;\n]/)
    .filter(part => !/\b(?:avoid|except|hate|dislike|never|without|no|not|don['’]t)\b/i.test(part))
    .map(normalizeSearchText).join(' ')
  const matches = (item: PlanningItem) => liked
    ? [item.color, item.subcategory, item.category, ...(item.occasion?.split(',') ?? [])]
      .filter(label => label && (' ' + liked + ' ').includes(' ' + normalizeSearchText(label) + ' ')).length
    : 0
  const key = (item: PlanningItem) => {
    let hash = 2166136261
    const text = [seed, item.category, item.subcategory, item.color, item.name].join('|').toLowerCase()
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
    return hash >>> 0
  }
  return items.map(item => ({ item, tie: key(item), matches: matches(item) }))
    .sort((a, b) => b.matches - a.matches || a.tie - b.tie || a.item.id.localeCompare(b.item.id)).map(row => row.item)
}

function rankedEntries<T extends PlanningItem | PlanningOutfit>(items: T[], instruction: string, prefix: string, priorityId?: string) {
  const words = new Set(instruction.toLowerCase().match(/[a-z0-9]+/g)?.filter(word => word.length > 2 && !/^(and|for|the|with|one|two)$/.test(word)))
  return items.map(item => ({ item, score: item.id === priorityId ? Infinity : catalogItemMatchScore(item, words) }))
    .sort((a, b) => b.score - a.score)
    .map(({ item, score }, index) => ({ item, score, key: prefix + (index + 1) }))
}

type OutfitPreferences = { referenceId?: string; recent?: string[][]; alternatives?: string[][] }

function buildCatalog(items: PlanningItem[], instruction: string, preferences?: OutfitPreferences) {
  const entries = rankedEntries(items, instruction, 'w', preferences?.referenceId)
  // Keep all keys for local constraint checks. Show a balanced shortlist to the
  // model so one large category cannot crowd out shoes, layers or accessories.
  const counts = new Map<string, number>()
  const keyToId = new Map<string, string>()
  const lines: string[] = []
  for (const { key, item } of entries) {
    const role = wardrobeCategoryToRole(item)
    const group = role === 'belt' ? role : item.category
    const count = counts.get(group) ?? 0
    if (count >= 6) continue
    counts.set(group, count + 1)
    keyToId.set(key, item.id)
    const name = item.name.toLowerCase()
    const details = [item.subcategory, item.color].filter(value => value && !name.includes(value.toLowerCase()))
    if (!preferences) details.push(item.season, item.occasion)
    lines.push(key + ': ' + [item.category === 'Dresses' ? 'dress' : role, item.name, ...details].filter(Boolean).join(' | '))
  }
  return { entries, keyToId, text: lines.join('\n'), fit: compatibility(instruction) }
}

function buildOutfitCatalog(outfits: PlanningOutfit[], instruction: string) {
  const entries = rankedEntries(outfits, instruction, 'o')
  const shown = entries.slice(0, 24)
  const keyToId = new Map(shown.map(({ key, item }) => [key, item.id]))
  const text = shown.map(({ key, item }) =>
    key + ': ' + [item.name, item.items.length + ' pieces', item.season, item.occasion].filter(Boolean).join(' | '),
  ).join('\n')
  return { entries, keyToId, text }
}

function mapCatalogKeys(keys: string[], keyToId: Map<string, string>) {
  return Array.from(new Set(keys.map((key) => key.toLowerCase().replace(/[^a-z0-9]/g, '')).map((key) => keyToId.get(key)).filter((id): id is string => Boolean(id))))
}

type Catalog = ReturnType<typeof buildCatalog>
type OutfitCatalog = ReturnType<typeof buildOutfitCatalog>

// A complete photo suggestion may include a bag or coat even when the user
// hasn't named those roles. Preserve it if it satisfies the explicit request.
function completeModelOutfit(items: PlanningItem[], required: OutfitRole[], named: string[], count: number | null) {
  const roles = items.map(wardrobeCategoryToRole)
  const hasDress = items.some(item => item.category === 'Dresses')
  if (count !== null && count !== items.length) return false
  if (!roles.includes('shoes') || !roles.includes('bottom')) return false
  if (hasDress ? roles.includes('top') : !roles.includes('top')) return false
  if (roles.some((role, i) => role !== 'accessories' && roles.indexOf(role) !== i)) return false
  return required.every(role => roles.includes(role)) && named.every(id => items.some(item => item.id === id))
}

function completeOutfitSelection(
  keys: string[],
  catalog: Catalog,
  instruction: string,
  { referenceId, recent = [], alternatives = [] }: OutfitPreferences,
) {
  const explicitlyNamedIds = explicitlyNamedItemIds(instruction, catalog)
  const reference = catalog.entries.find(({ item }) => item.id === referenceId)?.item
  if (reference && !explicitlyNamedIds.includes(reference.id)) explicitlyNamedIds.push(reference.id)
  const modelIds = mapCatalogKeys(keys, catalog.keyToId)
  const exactCount = requestedItemCount(instruction)
  const requestedRoles = requestedOutfitRoles(instruction)
  const dressRequested = (reference?.category === 'Dresses' || /\b(dress|gown)\b/i.test(instruction)) && !instructionNegates(instruction, 'dress(?:es)?|gowns?')
  const skirtRequested = /\bskirts?\b/i.test(instruction) && !instructionNegates(instruction, 'skirts?')
  const excluded = new Set(OUTFIT_ROLE_ORDER.filter(role => instructionNegatesRole(instruction, role)))
  if (skirtRequested || dressRequested) excluded.delete('bottom')
  if (skirtRequested && !requestedRoles.includes('bottom')) requestedRoles.push('bottom')

  // Keep colors attached to their noun in requests like "white top, black shoes".
  const colors = new Map<OutfitRole, string>()
  for (const role of requestedRoles) {
    const pattern = '\\b(' + COLORS.join('|') + ')\\s+(?:[a-z-]+\\s+){0,2}(?:' + ROLE_NOUN_SOURCE[role] + ')\\b'
    const match = instruction.match(new RegExp(pattern, 'i'))
    if (match) colors.set(role, match[1].toLowerCase())
  }
  const allColor = instruction.match(new RegExp('\\ball[ -](' + COLORS.join('|') + ')\\b', 'i'))?.[1].toLowerCase()
  const matchesColor = (item: PlanningItem) => {
    const color = colors.get(wardrobeCategoryToRole(item)) ?? allColor
    return !color || item.color?.toLowerCase() === color || normalizeSearchText(item.name).split(' ').includes(color)
  }

  const omitted = excludedPieces(instruction)
  for (const role of omitted.partial) excluded.delete(role)
  const eligible = catalog.entries.filter(({ item }) => {
    if (omitted.matches(item)) return false
    const role = wardrobeCategoryToRole(item)
    if (excluded.has(role)) return false
    if (role !== 'bottom') return true
    if (dressRequested) return item.category === 'Dresses'
    if (skirtRequested) return item.category === 'Skirts'
    return item.category !== 'Dresses' || !instructionNegates(instruction, 'dress(?:es)?|gowns?')
  })
  const byId = new Map(eligible.map(({ item }) => [item.id, item]))
  const proposed = modelIds.flatMap(id => byId.get(id) ?? [])
  const complete = proposed.length === keys.length && proposed.length <= MAX_OUTFIT_ITEMS
    && completeModelOutfit(proposed, requestedRoles, explicitlyNamedIds, exactCount)
  const otherTypes = new Set(alternatives.flat().map(id => byId.get(id)?.subcategory).filter(Boolean))
  const preferredIds = [...new Set([...explicitlyNamedIds, ...modelIds])].slice(0, MAX_OUTFIT_ITEMS)
  const pool = rankCatalogEntries(eligible, explicitlyNamedIds, preferredIds)
  // Preserve optional layers and bags when the proposed outfit is complete.
  const desiredRoles = complete ? proposed.map(wardrobeCategoryToRole) : [...requestedRoles]
  const useDress = dressRequested || (complete && proposed.some(item => item.category === 'Dresses'))
  for (const { item } of pool) {
    const role = wardrobeCategoryToRole(item)
    if (explicitlyNamedIds.includes(item.id) && !desiredRoles.includes(role)) desiredRoles.push(role)
  }

  if (useDress) {
    if (!desiredRoles.includes('bottom')) desiredRoles.push('bottom')
    if (!excluded.has('shoes') && !desiredRoles.includes('shoes')) desiredRoles.push('shoes')
  } else {
    for (const role of ['top', 'bottom', 'shoes'] as const) {
      if (!excluded.has(role) && !desiredRoles.includes(role)) desiredRoles.push(role)
    }
  }

  if (!exactCount
    && !instructionNegatesRole(instruction, 'outerwear')
    && /\b(cool|cold|chilly|winter|fall|autumn|rain|layer)\b/i.test(instruction)
    && !desiredRoles.includes('outerwear')) {
    desiredRoles.push('outerwear')
  }
  if (!exactCount
    && !instructionNegatesRole(instruction, 'bag')
    && /\b(dinner|date|event|travel|vacation|bag|purse)\b/i.test(instruction)
    && !desiredRoles.includes('bag')) {
    desiredRoles.push('bag')
  }

  const targetCount = Math.min(MAX_OUTFIT_ITEMS, Math.max(1, exactCount ?? desiredRoles.length))
  const selected: PlanningItem[] = []
  const history = [...new Map(recent.map(ids => [ids.slice().sort().join(','), ids])).values()].slice(0, 12)
  const locked = explicitlyNamedIds.flatMap(id => byId.get(id) ?? [])
  const occasion = inferChoicesFromPrompt(instruction, OCCASIONS)
  const season = inferSeasonFromPrompt(instruction)
  const { fit } = catalog
  const monochrome = /\b(monochrom(?:e|atic)|one colou?r)\b/i.test(instruction)
  // Reserve named and matched pieces before filling a limited number of slots.
  const reserved = targetCount < desiredRoles.length ? locked.map(wardrobeCategoryToRole) : []
  for (const role of [...reserved, ...desiredRoles, ...OUTFIT_ROLE_ORDER]) {
    if (selected.length >= targetCount) break
    if (role !== 'accessories' && selected.some(item => wardrobeCategoryToRole(item) === role)) continue
    const candidates = pool.filter(({ item }) =>
      wardrobeCategoryToRole(item) === role && !selected.includes(item)
      && (role !== 'bottom' || (item.category === 'Dresses') === useDress))
    const fixed = locked.find(item => wardrobeCategoryToRole(item) === role && !selected.includes(item))
    if (fixed) {
      selected.push(fixed)
      continue
    }

    const specific = requestedGarment(instruction, role)
    const companions = [...new Set([...locked, ...selected])]
    const ranked = candidates.map(({ item }) => {
      // A requested garment and color always outrank novelty and the model's defaults.
      const garment = specific?.test(item.name + ' ' + item.subcategory) ?? false
      const color = matchesColor(item)
      const coordinated = item.color && companions.some(piece => piece.color === item.color)
      let score = fit(item, companions) + (modelIds.includes(item.id) ? 3 : 0)
      if (coordinated) score += 0.5
      if (occasion && item.occasion?.includes(occasion)) score += 4
      if (season && item.season?.includes(season)) score += 4
      let repeats = 0
      for (const look of history) {
        if (!look.includes(item.id)) continue
        repeats += companions.some(piece => look.includes(piece.id)) ? 3 : 1
      }
      score -= Math.min(repeats, 4)
      return { item, garment, color, sameShade: monochrome && Boolean(coordinated), score }
    })
    ranked.sort((a, b) => Number(b.garment) - Number(a.garment)
      || Number(b.color) - Number(a.color)
      || Number(b.sameShade) - Number(a.sameShade)
      || b.score - a.score
      || Number(otherTypes.has(a.item.subcategory)) - Number(otherTypes.has(b.item.subcategory)))
    if (ranked.length) selected.push(ranked[0].item)
  }
  return selected.map(item => item.id)
}

function completePackingSelection(
  keys: string[],
  catalog: Catalog,
  instruction: string,
  prior: string[][] = [],
) {
  const explicitlyNamedIds = explicitlyNamedItemIds(instruction, catalog)
  const preferredIds = Array.from(new Set([
    ...explicitlyNamedIds,
    ...mapCatalogKeys(keys, catalog.keyToId),
  ])).slice(0, MAX_PACKING_ITEMS)
  const omitted = excludedPieces(instruction)
  const pool = rankCatalogEntries(catalog.entries.filter(({ item }) => !omitted.matches(item)), explicitlyNamedIds, preferredIds)
  const days = tripDayCount(instruction)
  const { fit } = catalog
  const named = pool.filter(({ item }) => explicitlyNamedIds.includes(item.id)).map(entry => entry.item)
  const winter = inferSeasonFromPrompt(instruction) === 'Winter'
  const dressRequested = /\b(dress|gown)\b/i.test(instruction)
    && !instructionNegates(instruction, 'dress(?:es)?|gowns?')
  const selected: Catalog['entries'] = []
  const explicitlyRequestedRoles = new Set(requestedOutfitRoles(instruction))
  const quotas: Array<{ role: OutfitRole; count: number; dressesOnly?: boolean; excludeDresses?: boolean }> = []
  const defaultCounts: Partial<Record<OutfitRole, number>> = {
    top: Math.min(4, Math.max(2, days)),
    bottom: Math.min(3, Math.max(1, Math.ceil(days / 2))),
    shoes: days >= 5 ? 2 : 1,
  }
  for (const role of OUTFIT_ROLE_ORDER) {
    if (instructionNegatesRole(instruction, role) && !omitted.partial.has(role)) continue
    const requestedCount = requestedRoleCount(instruction, role)
    const namedCount = pool.filter(({ item }) => explicitlyNamedIds.includes(item.id) && wardrobeCategoryToRole(item) === role && item.category !== 'Dresses').length
    const explicitlyRequested = explicitlyRequestedRoles.has(role)
    const weatherLayer = role === 'outerwear' && /\b(cool|cold|chilly|winter|fall|autumn|rain|layer)\b/i.test(instruction)
    const count = requestedCount
      ?? Math.max(namedCount, explicitlyRequested || weatherLayer ? 1 : defaultCounts[role] ?? 0)
    if (count > 0) quotas.push({ role, count, excludeDresses: role === 'bottom' })
  }

  if (dressRequested || (!instructionNegates(instruction, 'dress(?:es)?|gowns?') && /\b(formal|wedding)\b/i.test(instruction))) {
    quotas.splice(2, 0, { role: 'bottom', count: 1, dressesOnly: true })
  }

  // Pick scarce layers and footwear before the pieces that have to work
  // with them every day. Restore checklist order after making the choices.
  const order = (role: OutfitRole) => OUTFIT_ROLE_ORDER.indexOf(role)
  quotas.sort((a, b) => a.count - b.count || order(b.role) - order(a.role))
  for (const quota of quotas) {
    const specific = requestedGarment(instruction, quota.role)
    const priority = (item: PlanningItem) => {
      if (explicitlyNamedIds.includes(item.id)) return 3
      if (specific?.test([item.name, item.subcategory, item.category].join(' '))) return 2
      if (!winter) return 0
      if (item.season?.includes('Winter') || item.subcategory === 'Coat') return 1
      if (quota.role === 'bottom' && item.category === 'Bottoms' && item.subcategory !== 'Shorts') return 1
      // When tags are incomplete, favor coverage without excluding anything.
      return /\b(?:shorts|mini|vest|sandals|sleeveless|short[- ]sleeve\w*)\b/i
        .test([item.name, item.subcategory, item.description].join(' ')) ? -1 : 0
    }
    const companions = [...new Set([...named, ...selected.map(entry => entry.item)])]
    const candidates = pool.filter(({ item }) =>
      wardrobeCategoryToRole(item) === quota.role
      && (!quota.dressesOnly || item.category === 'Dresses')
      && (!quota.excludeDresses || item.category !== 'Dresses'),
    ).map(entry => ({ ...entry, priority: priority(entry.item), score: entry.score + fit(entry.item, companions) - 2 * prior.filter(row => row.includes(entry.item.id)).length }))
      .sort((a, b) => b.priority - a.priority || b.score - a.score)
    // Prefer distinct names on a tie, but still allow two matching garments
    // when the requested quantity or available wardrobe calls for them.
    const names = new Set<string>()
    const types = new Set<string>()
    for (let count = 0; count < quota.count && candidates.length && selected.length < MAX_PACKING_ITEMS; count++) {
      const first = candidates[0]
      const tied = candidates.filter(({ item, score, priority }) =>
        score === first.score && priority === first.priority && !names.has(normalizeSearchText(item.name)))
      const candidate = tied.find(({ item }) => item.subcategory && !types.has(item.subcategory)) ?? tied[0] ?? first
      candidates.splice(candidates.indexOf(candidate), 1)
      selected.push(candidate)
      names.add(normalizeSearchText(candidate.item.name))
      if (candidate.item.subcategory) types.add(candidate.item.subcategory)
    }
  }

  if (selected.length === 0) {
    return pool.filter(({ item }) => {
      const role = wardrobeCategoryToRole(item)
      if (instructionNegatesRole(instruction, role) || requestedRoleCount(instruction, role) === 0) return false
      return item.category !== 'Dresses' || !instructionNegates(instruction, 'dress(?:es)?|gowns?')
    }).slice(0, 8).map(({ item }) => item.id)
  }
  return selected.sort((a, b) => order(wardrobeCategoryToRole(a.item)) - order(wardrobeCategoryToRole(b.item))).map(({ item }) => item.id)
}

function completePackingOutfitSelection(
  keys: string[],
  catalog: OutfitCatalog,
  instruction: string,
) {
  const normalizedInstruction = normalizeSearchText(instruction)
  const explicitlyNamed = catalog.entries
    .filter(({ item: outfit }) => {
      const name = normalizeSearchText(outfit.name)
      return name.length >= 6 && normalizedInstruction.includes(name)
    })
    .map(({ item }) => item.id)
  if (explicitlyNamed.length > 0) return explicitlyNamed.slice(0, 3)
  if (!/\b(?:outfit|look)\b/i.test(instruction)) return []
  const modelSelected = mapCatalogKeys(keys, catalog.keyToId)
  return Array.from(new Set(modelSelected)).slice(0, 3)
}

function normalizeSearchText(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

// A specific exclusion such as “no heels” still leaves room for other shoes.
function excludedPieces(instruction: string) {
  const partial = new Set<OutfitRole>()
  const patterns: RegExp[] = []
  for (const role of ['top', 'bottom', 'shoes'] as const) {
    if (!instructionNegatesRole(instruction, role) || instructionNegates(instruction, role === 'shoes' ? 'shoes?' : role + 's?')) continue
    for (const source of ROLE_NOUN_SOURCE[role].split('|')) {
      if (!instructionNegates(instruction, source)) continue
      partial.add(role)
      patterns.push(new RegExp('\\b(?:' + source + ')\\b', 'i'))
    }
  }
  return { partial, matches: (item: PlanningItem) => patterns.some(pattern =>
    pattern.test([item.name, item.category, item.subcategory].join(' '))) }
}

function requestedGarment(instruction: string, role: OutfitRole) {
  const noun = instruction.match(new RegExp('\\b(?:' + ROLE_NOUN_SOURCE[role] + ')\\b', 'i'))?.[0]
  if (role === 'shoes' && /\bflat shoes?\b/i.test(instruction) && !instructionNegates(instruction, 'flat shoes?')) return /\bflats?\b/i
  return noun && !/^(tops?|bottoms?|shoes?|bags?|outerwear|layers?|accessories)$/i.test(noun)
    ? new RegExp('\\b' + noun.replace(/s$/i, '') + 's?\\b', 'i') : null
}

const ROLE_NOUN_SOURCE: Record<OutfitRole, string> = {
  top: 'tops?|shirts?|t-?shirts?|tees?|blouses?|sweaters?|cardigans?|hoodies?|turtlenecks?|sweatshirts?|bodysuits?|tanks?|polos?',
  bottom: 'bottoms?|pants?|trousers?|jeans?|shorts?|leggings?|joggers?|skirts?',
  shoes: 'shoes?|sneakers?|boots?|loafers?|heels?|flats?|sandals?|mules?|pumps?',
  bag: 'bags?|handbags?|totes?|purses?|clutches?|backpacks?|satchels?|crossbodies|crossbody',
  outerwear: 'outerwear|coats?|jackets?|blazers?|vests?|trenches|trench coats?|parkas?|layers?',
  belt: 'belts?',
  accessories: 'accessor(?:y|ies)|hats?|scarf|scarves|jewelry|necklaces?|bracelets?|rings?|sunglasses|watch(?:es)?',
}

function instructionNegates(instruction: string, nounSource: string) {
  return new RegExp(
    `\\b(?:no|without|excluding?|skip|do not (?:include|add|pack)|don't (?:include|add|pack))\\s+(?:(?:a|an|any|individual|extra|additional)\\s+)?(?:[a-z-]+\\s+(?:or|and)\\s+)*(?:${nounSource})\\b`,
    'i',
  ).test(instruction)
}

function instructionNegatesRole(instruction: string, role: OutfitRole) {
  return instructionNegates(instruction, ROLE_NOUN_SOURCE[role])
}

function explicitlyNamedItemIds(instruction: string, catalog: Catalog) {
  const normalizedInstruction = normalizeSearchText(instruction)
  const seenNames = new Set<string>()
  return catalog.entries.flatMap(({ item }) => {
    const name = normalizeSearchText(item.name)
    if (name.length < 4 || seenNames.has(name) || !normalizedInstruction.includes(name)) return []
    seenNames.add(name)
    return [item.id]
  })
}

function rankCatalogEntries(
  entries: Catalog['entries'],
  explicitlyNamedIds: string[],
  preferredIds: string[],
) {
  const explicitlyNamed = new Set(explicitlyNamedIds)
  const preferredOrder = new Map(preferredIds.map((id, index) => [id, index]))
  return entries.slice().sort((first, second) => {
    const explicitDifference = Number(explicitlyNamed.has(second.item.id)) - Number(explicitlyNamed.has(first.item.id))
    if (explicitDifference) return explicitDifference
    const scoreDifference = second.score - first.score
    if (scoreDifference) return scoreDifference
    return (preferredOrder.get(first.item.id) ?? Number.MAX_SAFE_INTEGER)
      - (preferredOrder.get(second.item.id) ?? Number.MAX_SAFE_INTEGER)
  })
}

function requestedRoleCount(instruction: string, role: OutfitRole) {
  const numberWords: Record<string, number> = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  }
  const match = instruction.match(new RegExp(
    `\\b(one|two|three|four|five|six|\\d+)\\s+(?:pairs?\\s+of\\s+)?(?:[a-z-]+\\s+){0,2}(?:${ROLE_NOUN_SOURCE[role]})\\b`,
    'i',
  ))
  if (!match?.[1]) return null
  const count = numberWords[match[1].toLowerCase()] ?? Number.parseInt(match[1], 10)
  return Number.isFinite(count) ? Math.max(0, count) : null
}

function requestedOutfitRoles(instruction: string): OutfitRole[] {
  return OUTFIT_ROLE_ORDER.filter((role) => (
    new RegExp(`\\b(?:${ROLE_NOUN_SOURCE[role]})\\b`, 'i').test(instruction)
    && !instructionNegatesRole(instruction, role)
  ))
}

function requestedItemCount(instruction: string) {
  const numberWords: Record<string, number> = {
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
  }
  const match = instruction.match(/\b(?:exactly\s+)?(one|two|three|four|five|six|seven|\d+)\s+(?:items?|pieces?)\b/i)
  if (!match?.[1]) return null
  const count = numberWords[match[1].toLowerCase()] ?? Number.parseInt(match[1], 10)
  if (!Number.isFinite(count)) return null
  return Math.min(MAX_OUTFIT_ITEMS, Math.max(1, count))
}

function tripDayCount(instruction: string) {
  const numberWords: Record<string, number> = {
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
  }
  const match = instruction.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?:day|days|night|nights)\b/i)
  if (!match?.[1]) return 3
  const count = numberWords[match[1].toLowerCase()] ?? Number.parseInt(match[1], 10)
  return Math.min(10, Math.max(1, count))
}

function extractPromptDates(value: string) {
  const isoDates = Array.from(value.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g), (match) => match[1]).slice(0, 2)
  if (isoDates.length >= 2) return isoDates

  const monthNumber: Record<string, number> = {
    jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
    may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9,
    sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11,
    dec: 12, december: 12,
  }
  const mentions = Array.from(value.matchAll(/\b(january|february|march|april|may|june|july|august|september|sept|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?/gi))
  if (mentions.length < 2) return isoDates
  const sharedYear = mentions.find((match) => match[3])?.[3]
  if (!sharedYear) return isoDates

  const dates = mentions.slice(0, 2).map((match) => {
    const month = monthNumber[match[1].toLowerCase()]
    const day = Number.parseInt(match[2], 10)
    const year = Number.parseInt(match[3] || sharedYear, 10)
    const date = new Date(Date.UTC(year, month - 1, day))
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return ''
    return `${year.toString().padStart(4, '0')}-${month.toString().padStart(2, '0')}-${day.toString().padStart(2, '0')}`
  })
  return dates.every(Boolean) ? dates : isoDates
}

function inferSeasonFromPrompt(value: string) {
  const direct = inferChoicesFromPrompt(value, SEASONS)
  if (direct) return direct
  if (/\b(cold|chilly|snow|winter)\b/i.test(value)) return 'Winter'
  if (/\b(cool|autumn|fall)\b/i.test(value)) return 'Fall'
  if (/\b(hot|warm|beach|summer)\b/i.test(value)) return 'Summer'
  if (/\b(mild|spring)\b/i.test(value)) return 'Spring'
  return ''
}

function cleanText(value: string) {
  return value.trim().replace(/\s+/g, ' ')
}

function cleanModelOutput(value: string) {
  return value
    .replace(/<\/?(?:end_of_utterance|endoftext|bos|eos)>/gi, '')
    .replace(/<\|(?:end_of_utterance|endoftext|bos|eos)\|>/gi, '')
    .trim()
}

function normalizeCsvChoices(value: string, choices: readonly string[]) {
  const requested = value.split(/[,/|]+/).map((part) => part.trim().toLowerCase()).filter(Boolean)
  return choices.filter((choice) => requested.includes(choice.toLowerCase())).join(',')
}

function normalizeDate(value: string) {
  const normalized = cleanText(value)
  return /^\d{4}-\d{2}-\d{2}$/.test(normalized) ? normalized : ''
}

async function prepareImageForLocalAi(source: Blob, view: 'full' | 'compact' | 'square' = 'full') {
  const bitmap = await createImageBitmap(source)
  try {
    if (view !== 'full') return await renderCompressedImage(bitmap, 512, 0.84, view === 'square')
    let maxEdge = 768
    let quality = 0.84
    let output = await renderCompressedImage(bitmap, maxEdge, quality)

    while (output.size > MAX_IMAGE_BYTES && (maxEdge > 288 || quality > 0.48)) {
      if (quality > 0.5) quality -= 0.1
      else maxEdge = Math.max(288, Math.round(maxEdge * 0.78))
      output = await renderCompressedImage(bitmap, maxEdge, quality)
    }

    return output
  } finally {
    bitmap.close()
  }
}

async function renderCompressedImage(bitmap: ImageBitmap, maxEdge: number, quality: number, square = false) {
  const fit = maxEdge / Math.max(bitmap.width, bitmap.height)
  const scale = square ? fit : Math.min(1, fit)
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = square ? maxEdge : width
  canvas.height = square ? maxEdge : height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('This browser could not prepare the image for on-device AI.')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height)

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => blob ? resolve(blob) : reject(new Error('This browser could not prepare the image for on-device AI.')),
      'image/jpeg',
      quality,
    )
  })
}
