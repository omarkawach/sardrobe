import type { Outfit } from '../outfits/domain'
import type { WardrobeItem } from '../wardrobe/domain'
import { registeredHere } from '../webmcp/registerTool'

type Details = 'id' | 'name' | 'category' | 'description' | 'occasion' | 'season'
export type PlanningItem = Pick<WardrobeItem, Details | 'subcategory' | 'color'>
export type PlanningOutfit = Pick<Outfit, Details> & { items: { id: string }[] }

export type LabelTarget = { draftId: string } | { itemId: string }

async function localReadTools() {
  const context = document.modelContext
  if (!context?.getTools || !context.executeTool) return null
  const tools = (await context.getTools()).filter(tool => registeredHere(tool) && tool.annotations?.readOnlyHint)
  return { tools, execute: context.executeTool.bind(context) }
}

export async function labelImage(target: LabelTarget, signal: AbortSignal, maxWidth = 2048) {
  return toolImage('draftId' in target ? 'import_drafts' : 'wardrobe_items', { action: 'image', ...target, maxWidth, format: 'image/png' }, signal)
}

export function draftPhoto(draftId: string, source: 'original' | 'cutout' | 'unrepaired' | 'repaired', signal: AbortSignal) {
  return toolImage('import_drafts', { action: 'image', draftId, source, maxWidth: 512, format: 'image/png' }, signal)
}

export function compareLooks(rows: string[][], signal: AbortSignal) {
  return toolImage('wardrobe_items', { action: 'compare', rows, maxWidth: 320, format: 'image/png' }, signal)
}

async function toolImage(name: string, request: Record<string, unknown>, signal: AbortSignal) {
  const context = await localReadTools()
  const tool = context?.tools.find(candidate => candidate.name === name)
  if (!context || !tool) throw new Error('This browser could not open the photo through WebMCP.')
  const result = await context.execute(tool, request, { signal })
  const blocks: { type: string; data?: string; mimeType?: string }[] = result ? JSON.parse(result).content : []
  const image = blocks.find(block => block.type === 'image' && block.mimeType === request.format)
  if (!image?.data) throw new Error('No cutout available for this item.')
  return new Blob([Uint8Array.from(atob(image.data), c => c.charCodeAt(0))], { type: image.mimeType })
}

// The app chooses the read operations. Model output can only select catalog keys.
export async function planningCatalog(mode: 'outfits' | 'packing', signal: AbortSignal) {
  const context = await localReadTools()
  if (!context) return null
  const { tools, execute } = context
  const wardrobe = tools.find(tool => tool.name === 'wardrobe_items')
  const looks = tools.find(tool => tool.name === 'outfits')
  if (!wardrobe || (mode === 'packing' && !looks)) return null

  let stylePreference: string | undefined
  async function list<T>(tool: WebMCP.Tool, field: 'items' | 'outfits') {
    const rows: T[] = []
    let cursor: string | undefined
    do {
      const input = { action: 'list', compact: true, limit: 500, ...(cursor && { cursor }) }
      const result = await execute(tool, input, { signal })
      const page = result && JSON.parse(result)
      if (!Array.isArray(page?.[field]) || (page.nextCursor && page.nextCursor === cursor)) {
        throw new Error('Could not read the planning catalog. Please refresh your wardrobe.')
      }
      if (field === 'items' && !cursor && typeof page.stylePreference === 'string') {
        stylePreference = page.stylePreference
      }
      rows.push(...page[field])
      cursor = page.nextCursor
    } while (cursor)
    return rows
  }

  const [items, outfits] = await Promise.all([
    list<PlanningItem>(wardrobe, 'items'),
    mode === 'packing' && looks ? list<PlanningOutfit>(looks, 'outfits') : [],
  ])
  return { items, outfits, stylePreference }
}
