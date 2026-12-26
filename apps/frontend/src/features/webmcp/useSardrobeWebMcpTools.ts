import { listPage } from './listPage'
import { useWebMcpTool } from './useWebMcpTool'
import { compareCutouts, downscaleImage, inlineImage, prepareBackground } from './imageEncoding'
import { deleteWardrobeItem, fetchWardrobeCatalog, fetchWardrobeItem, fetchWardrobeItems, updateWardrobeItem } from '../wardrobe/api'
import {
  COLORS,
  cutoutActions,
  type CutoutAction,
  OCCASIONS,
  SEASONS,
  SUBCATEGORIES_BY_CATEGORY,
  arrayToCsv,
  categories,
  csvToArray,
  type CreateItemResponse,
  type ImportDraft,
  type ImportDraftStatus,
  type WardrobeFormState,
  type WardrobeItem,
} from '../wardrobe/domain'
import { draftImageUrl } from '../wardrobe/import-processing'
import { createOutfit, deleteOutfit, listOutfits, updateOutfit } from '../outfits/api'
import { clampUnit, defaultZIndexForPlacement, legacyPositionFor, wardrobeCategoryToRole, type CreateOutfitItemPayload, type CreateOutfitPayload, type Outfit, type OutfitItem, type OutfitRole } from '../outfits/domain'
import {
  addPackingItems,
  addPackingOutfits,
  createPackingPlan,
  deletePackingPlan,
  fetchPackingPlan,
  listPackingPlans,
  reconcilePackedStatus,
  removePackingItem,
  removePackingOutfit,
  togglePackingItem,
  togglePackingOutfit,
  updatePackingPlan,
} from '../packing/api'
import type { PackingPlan, PackingPlanFormState, PackingPlanStatus } from '../packing/domain'
import type { WorkspaceUser } from '../wardrobe/WorkspaceNavigation'

type ItemUpdateFields = Partial<Pick<WardrobeFormState, 'name' | 'category' | 'subcategory' | 'color' | 'description' | 'occasion' | 'season' | 'notes'>>

type UseSardrobeWebMcpToolsOptions = {
  cleanupItemId?: string
  previewCleanup?: (id: string) => boolean
  applyItemUpdate: (item: WardrobeItem) => void
  getDrafts: () => ImportDraft[]
  editDraftCutout: (id: string, action: CutoutAction, signal: AbortSignal, revision?: number) => Promise<ImportDraft | null>
  revealImportDraft: (draftId: string) => void
  revealImportDraftList: () => void
  revealOutfitDelete: (outfitId: string) => void
  revealOutfitUpdate: (outfit: Outfit, mode: 'created' | 'updated') => void
  revealPackingPlanDelete: (planId: string) => void
  revealPackingPlanUpdate: (plan: PackingPlan, mode: 'created' | 'updated') => void
  refreshItems: () => Promise<void>
  removeDraft: (draftId: string) => void
  removeItem: (itemId: string) => void
  saveDraftById: (draftId: string, options?: { refresh?: boolean; quiet?: boolean }) => Promise<CreateItemResponse['item'] | null>
  updateDraftForm: (draftId: string, key: keyof WardrobeFormState, value: string) => void
  user: WorkspaceUser
}

const outfitRoles: readonly OutfitRole[] = ['top', 'bottom', 'outerwear', 'shoes', 'bag', 'belt', 'accessories']
const packingStatuses: readonly PackingPlanStatus[] = ['planning', 'packed']

const itemUpdateKeys = ['name', 'category', 'subcategory', 'color', 'description', 'occasion', 'season', 'notes'] as const

// Status filter values for the import_drafts schema, kept in sync with
// ImportDraftStatus in wardrobe/domain.ts. Typing the entries as
// ImportDraftStatus makes a removed or renamed status a compile error here;
// when adding a new status to the union, add it to this list too.
const importDraftStatuses: readonly ImportDraftStatus[] = ['queued', 'processing', 'ready', 'failed', 'saving']

const draftSources = ['cutout', 'original', 'unrepaired', 'repaired'] as const
const imageActions = ['list', 'get', 'image'] as const
const wardrobeActions = [...imageActions, 'compare'] as const
const listOptions = {
  compact: { type: 'boolean', description: 'List summaries only.' },
  cursor: { type: 'string', description: 'Continue the same list with nextCursor.' },
  limit: { type: 'integer', minimum: 1, maximum: 500 },
} as const
const imageFormats = ['image/webp', 'image/jpeg', 'image/png'] as const
const imageOptions = {
  action: { type: 'string', enum: imageActions },
  maxWidth: { type: 'integer', minimum: 1, default: 768, description: 'Image pixels, capped at 1536 for outfits or 2048 for cutouts.' },
  format: { type: 'string', enum: imageFormats, default: 'image/webp' },
} as const
type ImageFormat = (typeof imageFormats)[number]

// Flat list of every controlled subcategory across all categories. Used as the
// schema enum so an agent cannot invent values (e.g. "collarless jacket"). The
// per-category cross-check in parseItemUpdateArgs still rejects valid-but-
// mismatched pairs (e.g. Tops + Jacket); both derive from SUBCATEGORIES_BY_CATEGORY.
const allSubcategories: readonly string[] = Array.from(new Set(Object.values(SUBCATEGORIES_BY_CATEGORY).flat()))

const itemUpdateFields = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'Alias for name.' },
    name: { type: 'string' },
    category: { type: 'string', enum: categories },
    subcategory: { type: 'string', enum: allSubcategories, description: 'Must match category.' },
    color: { type: 'string', enum: COLORS },
    description: { type: 'string' },
    occasion: { type: 'array', items: { type: 'string', enum: OCCASIONS }, description: 'Replaces all. Pass [] to clear.' },
    season: { type: 'array', items: { type: 'string', enum: SEASONS }, description: 'Replaces all. Pass [] to clear.' },
    notes: { type: 'string' },
  },
  additionalProperties: false,
} as const

export function useSardrobeWebMcpTools(options: UseSardrobeWebMcpToolsOptions) {
  const itemActions = options.previewCleanup ? ['update', 'delete', 'cleanup'] : ['update', 'delete']
  const draftActions = ['update', ...cutoutActions, 'submit', 'discard'] as const
  const cleanupHint = options.previewCleanup ? ' Cleanup opens a local preview for the owner to approve.' : ''

  function preview(id: string) {
    if (!options.previewCleanup?.(id)) {
      throw new ToolCallError('Choose a ready cutout and close any open cleanup preview.', 'invalid_state')
    }
    return { kind: 'cutout.review_requested', target: 'item', id, saved: false }
  }
  // --- Wardrobe ---

  useWebMcpTool({
    name: 'wardrobe_items',
    title: 'Read wardrobe items',
    description: 'Search clothes, inspect a cutout or compare combinations before saving.',
    inputSchema: {
      type: 'object',
      properties: {
        ...imageOptions,
        action: { type: 'string', enum: wardrobeActions },
        rows: {
          type: 'array', minItems: 1, maxItems: 4, description: 'For compare, one row of item IDs per look.',
          items: { type: 'array', minItems: 1, maxItems: 7, items: { type: 'string' } },
        },
        ...listOptions,
        limit: { ...listOptions.limit, default: 100 },
        itemId: { type: 'string', description: 'Required for get and image.' },
        query: { type: 'string', description: 'Search item details and notes.' },
        missingOnly: { type: 'boolean', description: 'Missing labels or cutouts. Ignores private notes.' },
      },
      required: ['action'],
      additionalProperties: false,
    } as const,
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    handler: async (args, { signal }) => {
      const action = readAction(args, wardrobeActions)
      if (action === 'compare') {
        const rows = args.rows
        if (!Array.isArray(rows) || !rows.length || rows.length > 4 || rows.some(row =>
          !Array.isArray(row) || !row.length || row.length > 7 || row.some(id => typeof id !== 'string' || !id.trim()))) {
          throw new ToolCallError('Compare up to four rows of one to seven item IDs.', 'invalid_input')
        }
        const items = await fetchWardrobeItems(signal)
        if (!items) throw new ToolCallError('Could not load wardrobe items.', 'request_failed')
        const media = new Map(items.map(item => [item.id, item.media?.url ?? '']))
        return compareCutouts(rows, media, boundedLimit(args.maxWidth, 768, 1536), imageFormat(args), signal,
          (url, signal) => fetch(url, { signal }))
      }
      if (action !== 'list') {
        const item = await fetchWardrobeItem(requiredString(args.itemId, 'itemId'), signal)
        if (action === 'image') {
          if (!item.media) throw new ToolCallError('This item has no saved cutout image.', 'missing_media')
          return cutoutImage(item.media.url, args, signal, { kind: 'wardrobe.item_image', itemId: item.id, mediaId: item.media.id })
        }
        return { kind: 'wardrobe.item_detail', item: serializeAgentWardrobeItem(item) }
      }

      const query = optionalString(args.query).toLowerCase()
      const limit = boundedLimit(args.limit, 100, 500)
      const missingOnly = args.missingOnly === true

      const catalog = await fetchWardrobeCatalog(signal)
      if (!catalog) throw new ToolCallError('Could not load wardrobe items.', 'request_failed')
      const { items, stylePreference } = catalog
      const matches = items.filter((item) =>
        (!query || searchableItemText(item).includes(query)) && (!missingOnly || wardrobeItemGaps(item).length > 0))
      const { rows, ...page } = listPage(matches, args.cursor, limit)
      // User-authored context belongs to the owner's list, never the trusted
      // overview, individual items, images, or shared gallery.
      const header = {
        kind: 'wardrobe.item_list', ...page,
        ...(!args.cursor && stylePreference && { stylePreference }),
      }
      if (args.compact === true) {
        return { ...header, items: rows.map((item) => ({
          ...catalogFields(item), subcategory: item.subcategory, color: item.color,
          outfitRole: wardrobeCategoryToRole(item), metadataGaps: wardrobeItemGaps(item),
        })) }
      }
      return { ...header, authenticatedUser: safeUser(options.user), items: rows.map(serializeAgentWardrobeItem) }
    },
  })

  useWebMcpTool({
    name: 'wardrobe_item_mutate',
    title: 'Change a wardrobe item',
    description: 'Edit labels or delete an item after approval.' + cleanupHint,
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: itemActions },
        itemId: { type: 'string' },
        fields: itemUpdateFields,
        confirm: { type: 'boolean', description: 'Required true for action "delete".' },
      },
      required: ['action', 'itemId'],
      additionalProperties: false,
    } as const,
    annotations: { consequentialHint: true, untrustedContentHint: true },
    handler: async (args) => {
      const action = readAction(args, itemActions)
      const itemId = requiredString(args.itemId, 'itemId')
      if (options.cleanupItemId === itemId) {
        throw new ToolCallError('Wait for the owner to apply or cancel cleanup.', 'invalid_state')
      }
      if (action === 'cleanup') return preview(itemId)

      if (action === 'delete') {
        if (args.confirm !== true) throw new ToolCallError('Set confirm: true to permanently delete this item.', 'confirmation_required')
        await deleteWardrobeItem(itemId)
        options.removeItem(itemId)
        return { kind: 'wardrobe.item_deleted', itemId }
      }

      const current = await fetchWardrobeItem(itemId)
      // Validate subcategory against the saved category when the update does not
      // change it, so a subcategory-only edit is still checked against the right list.
      const fields = parseItemFields(args.fields, current.category)
      // Match the editor when only the category is supplied. A previous
      // subcategory may no longer be valid, even after a classification retry.
      if (fields.category && !fields.subcategory && current.subcategory &&
        !SUBCATEGORIES_BY_CATEGORY[fields.category]?.includes(current.subcategory)) {
        fields.subcategory = ''
      }

      const form: WardrobeFormState = {
        name: current.name,
        category: current.category,
        subcategory: current.subcategory ?? '',
        color: current.color ?? '',
        description: current.description ?? '',
        occasion: current.occasion ?? '',
        season: current.season ?? '',
        status: current.status,
        notes: current.notes ?? '',
        ...fields,
      }

      const item = await updateWardrobeItem(itemId, form)
      options.applyItemUpdate(item)
      return { kind: 'wardrobe.item_updated', item: serializeAgentWardrobeItem(item) }
    },
  })

  // --- Import drafts (browser-local) ---

  useWebMcpTool({
    name: 'import_drafts',
    title: 'Read import drafts',
    description: 'Inspect drafts. Wait for ready. Use image with source to compare versions. Check cutoutRevision and available actions before editing.',
    inputSchema: {
      type: 'object',
      properties: {
        ...imageOptions,
        draftId: { type: 'string', description: 'Required for get and image.' },
        source: { type: 'string', enum: draftSources, description: 'For image only. Defaults to the current version. Original may include people and surroundings.' },
        status: { type: 'string', enum: importDraftStatuses, description: 'Filter drafts by status.' },
      },
      required: ['action'],
      additionalProperties: false,
    } as const,
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    handler: async (args, { signal }) => {
      const action = readAction(args, imageActions)
      if (action !== 'list') {
        const draftId = requiredString(args.draftId, 'draftId')
        const draft = options.getDrafts().find((candidate) => candidate.id === draftId)
        if (!draft) throw new ToolCallError('Import draft not found in this browser session.', 'not_found')
        if (action === 'image') {
          const source = args.source === undefined
            ? (draft.cutout ? 'cutout' : 'original')
            : readAction({ action: args.source }, draftSources)
          const versions = {
            original: draft.originalUrl,
            cutout: draft.cutout?.url,
            unrepaired: draft.repair?.applied ? draft.repair.alternate.url : draft.cutout?.url,
            repaired: draft.repair?.applied ? draft.cutout?.url : draft.repair?.alternate.url,
          }
          const url = versions[source]
          if (!url) throw new ToolCallError('That image version is unavailable.', 'missing_media')
          return cutoutImage(url, args, signal, {
            kind: 'imports.draft_image', draftId, source, cutoutRevision: draft.cutoutRevision ?? 0,
          })
        }
        return { kind: 'imports.draft_detail', draft: serializeAgentImportDraft(draft) }
      }

      const status = optionalString(args.status)
      const drafts = options.getDrafts().filter((draft) => !status || draft.status === status)
        .map(serializeAgentImportDraft)
      return { kind: 'imports.draft_list', count: drafts.length, drafts }
    },
  })

  useWebMcpTool({
    name: 'import_draft_mutate',
    title: 'Change an import draft',
    description: 'Update details or undo_repair, redo_repair or flip a ready draft. These edits stay in this tab. Only submit and discard require approval.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: draftActions },
        draftId: { type: 'string' },
        fields: itemUpdateFields,
        expectedRevision: { type: 'integer', minimum: 0, description: 'Use the cutoutRevision you inspected to avoid overwriting a newer edit.' },
        confirm: { type: 'boolean', description: 'Required true for "submit" and "discard".' },
      },
      required: ['action', 'draftId'],
      additionalProperties: false,
    } as const,
    annotations: { consequentialHint: true, untrustedContentHint: true },
    handler: async (args, { signal }) => {
      const action = readAction(args, draftActions)
      const draftId = requiredString(args.draftId, 'draftId')
      const draft = options.getDrafts().find(candidate => candidate.id === draftId)
      if (!draft) throw new ToolCallError('Import draft not found in this browser session.', 'not_found')
      if (draft.editingCutout) throw new ToolCallError('Wait for the cutout edit to finish.', 'invalid_state')
      const revision = draft.cutoutRevision ?? 0
      if (args.expectedRevision !== undefined && args.expectedRevision !== revision) {
        throw new ToolCallError('The cutout changed. Inspect it again.', 'invalid_state')
      }
      if (action === 'undo_repair' || action === 'redo_repair' || action === 'flip') {
        if (args.fields !== undefined) throw new ToolCallError('Edit details separately.', 'invalid_input')
        const edited = await options.editDraftCutout(draftId, action, signal, revision)
        if (!edited) throw new ToolCallError('That edit is unavailable for this cutout.', 'invalid_state')
        options.revealImportDraft(draftId)
        return { kind: 'imports.cutout_updated', draftId, action, saved: false, draft: serializeAgentImportDraft(edited) }
      }

      if (action === 'discard') {
        if (args.confirm !== true) throw new ToolCallError('Set confirm: true to discard this draft.', 'confirmation_required')
        options.removeDraft(draftId)
        options.revealImportDraftList()
        return { kind: 'imports.draft_discarded', draftId }
      }

      if (action === 'submit') {
        if (args.confirm !== true) throw new ToolCallError('Set confirm: true to save this draft as a wardrobe item.', 'confirmation_required')
        if (draft.status !== 'ready') throw new ToolCallError(`Draft is not ready to save (status: ${draft.status}).`, 'invalid_state')
        const savedItem = await options.saveDraftById(draftId, { refresh: false })
        if (!savedItem) throw new ToolCallError('Could not save this draft. Check its readiness and required fields.', 'request_failed')
        try {
          options.applyItemUpdate(await fetchWardrobeItem(savedItem.id))
        } catch {
          await options.refreshItems()
        }
        // Return the created wardrobe item id (and a light summary) so the agent
        // does not have to search the closet to find what it just saved.
        return { kind: 'imports.draft_submitted', draftId, itemId: savedItem.id, item: savedItem }
      }

      // update: validate against the draft's current category and apply per field.
      const fields = parseItemFields(args.fields, draft.form.category)
      for (const key of itemUpdateKeys) {
        if (fields[key] !== undefined) options.updateDraftForm(draftId, key, fields[key])
      }
      options.revealImportDraft(draftId)
      return { kind: 'imports.draft_updated', draftId, fields }
    },
  })

  // --- Outfits ---

  useWebMcpTool({
    name: 'outfits',
    title: 'Read outfits',
    description: 'List saved outfits, get details, or render a flat-lay image.',
    inputSchema: {
      type: 'object',
      properties: {
        ...imageOptions,
        ...listOptions,
        outfitId: { type: 'string', description: 'Required for get and image.' },
      },
      required: ['action'],
      additionalProperties: false,
    } as const,
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    handler: async (args, { signal }) => {
      const action = readAction(args, imageActions)
      if (action !== 'list') {
        const outfitId = requiredString(args.outfitId, 'outfitId')
        const payload = await requestJson<{ outfit: Outfit }>(`/api/outfits/${encodeURIComponent(outfitId)}`, { signal })
        if (action === 'image') return outfitImage(payload.outfit, args, signal)
        return { kind: 'outfits.detail', outfit: serializeAgentOutfit(payload.outfit) }
      }

      const outfits = await listOutfits(signal)
      if ('error' in outfits) throw new ToolCallError(outfits.error, 'request_failed')
      // Preserve unbounded full lists for existing callers.
      const limit = boundedLimit(args.limit, args.compact === true ? 100 : outfits.length, 500)
      const { rows, ...page } = listPage(outfits, args.cursor, limit)
      const results = args.compact === true
        ? rows.map((outfit) => ({ ...catalogFields(outfit), items: outfit.items.map(({ id }) => ({ id })) }))
        : rows.map(serializeAgentOutfit)
      return { kind: 'outfits.list', ...page, outfits: results }
    },
  })

  useWebMcpTool({
    name: 'outfit_mutate',
    title: 'Change an outfit',
    description: 'Save a new outfit or replace a full composition. Confirm before replacing a nonempty outfit or deleting.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['create', 'update', 'delete'] },
        outfitId: { type: 'string', description: 'Required for "update" and "delete".' },
        name: { type: 'string', description: 'Outfit name (required for create/update).' },
        description: { type: 'string' },
        notes: { type: 'string' },
        occasion: { type: 'array', items: { type: 'string', enum: OCCASIONS } },
        season: { type: 'array', items: { type: 'string', enum: SEASONS } },
        items: {
          type: 'array',
          minItems: 1,
          description: 'Required for create/update. Omit placement for automatic layout.',
          items: {
            type: 'object',
            properties: {
              itemId: { type: 'string', description: 'A wardrobe item ID you own.' },
              role: { type: 'string', enum: outfitRoles },
              x: { type: 'number', description: 'Horizontal center, 0–1.' },
              y: { type: 'number', description: 'Vertical center, 0–1.' },
              scale: { type: 'number', description: 'Scale multiplier, default 1.' },
              rotation: { type: 'number', description: 'Degrees, default 0.' },
              zIndex: { type: 'number', description: 'Stacking order.' },
            },
            required: ['itemId', 'role'],
            additionalProperties: false,
          },
        },
        confirm: { type: 'boolean', description: 'Required for delete or replacement.' },
      },
      required: ['action'],
      additionalProperties: false,
    } as const,
    annotations: { consequentialHint: true, untrustedContentHint: true },
    handler: async (args) => {
      const action = readAction(args, ['create', 'update', 'delete'] as const)

      if (action === 'delete') {
        const outfitId = requiredString(args.outfitId, 'outfitId')
        if (args.confirm !== true) throw new ToolCallError('Set confirm: true to delete this outfit.', 'confirmation_required')
        const result = await deleteOutfit(outfitId)
        if ('error' in result) throw new ToolCallError(result.error, 'request_failed')
        options.revealOutfitDelete(outfitId)
        return { kind: 'outfits.deleted', outfitId }
      }

      const payload = buildOutfitPayload(args)

      if (action === 'create') {
        const created = await createOutfit(payload)
        if ('error' in created) throw new ToolCallError(created.error, 'request_failed')
        options.revealOutfitUpdate(created, 'created')
        return { kind: 'outfits.created', outfit: serializeAgentOutfit(created) }
      }

      // update: replacing a non-empty composition is effectively destructive of
      // the prior layout, so gate it behind confirm.
      const outfitId = requiredString(args.outfitId, 'outfitId')
      const existing = await requestJson<{ outfit: Outfit }>(`/api/outfits/${encodeURIComponent(outfitId)}`)
      if (existing.outfit.items.length > 0 && args.confirm !== true) {
        throw new ToolCallError('This outfit already has items; set confirm: true to replace its composition.', 'confirmation_required')
      }

      const updated = await updateOutfit(outfitId, payload)
      if ('error' in updated) throw new ToolCallError(updated.error, 'request_failed')
      options.revealOutfitUpdate(updated, 'updated')
      return { kind: 'outfits.updated', outfit: serializeAgentOutfit(updated) }
    },
  })

  // --- Packing plans ---

  useWebMcpTool({
    name: 'packing_plans',
    title: 'Read packing plans',
    description: 'List trip summaries or get a checklist with row IDs and packed states.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'get'], description: 'List summaries or get one checklist.' },
        planId: { type: 'string', description: 'Required for action "get".' },
      },
      required: ['action'],
      additionalProperties: false,
    } as const,
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    handler: async (args) => {
      const action = readAction(args, ['list', 'get'] as const)

      if (action === 'get') {
        const plan = await fetchPackingPlan(requiredString(args.planId, 'planId'))
        if ('error' in plan) throw new ToolCallError(plan.error, 'request_failed')
        return {
          kind: 'packing.plan_detail',
          plan: {
            ...plan,
            outfits: plan.outfits.map((row) => ({ ...row, outfit: serializeAgentOutfit(row.outfit) })),
            items: plan.items.map((row) => ({ ...row, item: serializeAgentWardrobeItem(row.item) })),
          },
        }
      }

      const plans = await listPackingPlans()
      if ('error' in plans) throw new ToolCallError(plans.error, 'request_failed')
      return { kind: 'packing.plan_list', count: plans.length, plans }
    },
  })

  useWebMcpTool({
    name: 'packing_plan_mutate',
    title: 'Change a packing plan',
    description: 'Manage trips and checklist rows. Checking rows updates plan status. Confirm before deleting a trip.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['create', 'update', 'delete', 'add_outfits', 'add_items', 'remove_outfit', 'remove_item', 'set_outfit_packed', 'set_item_packed'],
        },
        planId: { type: 'string', description: 'Required for every action except create.' },
        name: { type: 'string', description: 'Plan name (required for create).' },
        startDate: { type: 'string', description: 'create/update: optional ISO yyyy-mm-dd start date.' },
        endDate: { type: 'string', description: 'create/update: optional ISO yyyy-mm-dd end date.' },
        status: { type: 'string', enum: packingStatuses, description: 'create/update: plan status. Usually let set_*_packed manage this.' },
        notes: { type: 'string', description: 'create/update: notes.' },
        outfitIds: { type: 'array', items: { type: 'string' }, description: 'create (seed) or add_outfits: outfit ids to include.' },
        itemIds: { type: 'array', items: { type: 'string' }, description: 'create (seed) or add_items: wardrobe item ids to include.' },
        rowId: { type: 'string', description: 'Checklist row ID for remove_* and set_*_packed.' },
        packed: { type: 'boolean', description: 'Target packed state for set_outfit_packed / set_item_packed.' },
        confirm: { type: 'boolean', description: 'Required true for delete.' },
      },
      required: ['action'],
      additionalProperties: false,
    } as const,
    annotations: { consequentialHint: true, untrustedContentHint: true },
    handler: async (args) => {
      const action = readAction(
        args,
        ['create', 'update', 'delete', 'add_outfits', 'add_items', 'remove_outfit', 'remove_item', 'set_outfit_packed', 'set_item_packed'] as const,
      )

      if (action === 'create') {
        const form = buildPackingForm(args, true)
        const rows = { outfitIds: optionalStringArray(args.outfitIds, 'outfitIds'), itemIds: optionalStringArray(args.itemIds, 'itemIds') }
        const created = await createPackingPlan(form, rows)
        if ('error' in created) throw new ToolCallError(created.error, 'request_failed')
        options.revealPackingPlanUpdate(created, 'created')
        return { kind: 'packing.created', plan: created }
      }

      const planId = requiredString(args.planId, 'planId')

      switch (action) {
        case 'delete': {
          if (args.confirm !== true) throw new ToolCallError('Set confirm: true to delete this packing plan.', 'confirmation_required')
          const result = await deletePackingPlan(planId)
          if ('error' in result) throw new ToolCallError(result.error, 'request_failed')
          options.revealPackingPlanDelete(planId)
          return { kind: 'packing.deleted', planId }
        }
        case 'update': {
          const current = await fetchPackingPlan(planId)
          if ('error' in current) throw new ToolCallError(current.error, 'request_failed')
          const form = buildPackingForm({
            name: current.plan,
            startDate: current.startDate,
            endDate: current.endDate,
            status: current.status,
            notes: current.notes,
            ...args,
          }, true)
          const updated = await updatePackingPlan(planId, form)
          if ('error' in updated) throw new ToolCallError(updated.error, 'request_failed')
          options.revealPackingPlanUpdate(updated, 'updated')
          return { kind: 'packing.updated', plan: updated }
        }
        case 'add_outfits':
          return packingResult('packing.outfits_added', await reconcilePlanResult(await addPackingOutfits(planId, requireStringArray(args.outfitIds, 'outfitIds'))), (plan) => options.revealPackingPlanUpdate(plan, 'updated'))
        case 'add_items':
          return packingResult('packing.items_added', await reconcilePlanResult(await addPackingItems(planId, requireStringArray(args.itemIds, 'itemIds'))), (plan) => options.revealPackingPlanUpdate(plan, 'updated'))
        case 'remove_outfit':
          return packingResult('packing.outfit_removed', await reconcilePlanResult(await removePackingOutfit(planId, requiredString(args.rowId, 'rowId'))), (plan) => options.revealPackingPlanUpdate(plan, 'updated'))
        case 'remove_item':
          return packingResult('packing.item_removed', await reconcilePlanResult(await removePackingItem(planId, requiredString(args.rowId, 'rowId'))), (plan) => options.revealPackingPlanUpdate(plan, 'updated'))
        case 'set_outfit_packed':
          return packingResult('packing.outfit_packed', await reconcilePlanResult(await togglePackingOutfit(planId, requiredString(args.rowId, 'rowId'), readBoolean(args.packed, 'packed'))), (plan) => options.revealPackingPlanUpdate(plan, 'updated'))
        case 'set_item_packed':
          return packingResult('packing.item_packed', await reconcilePlanResult(await togglePackingItem(planId, requiredString(args.rowId, 'rowId'), readBoolean(args.packed, 'packed'))), (plan) => options.revealPackingPlanUpdate(plan, 'updated'))
      }
    },
  })
}

// Membership and packed-state changes return the updated plan; reconcile its
// status against the rows (all packed -> packed, otherwise planning) so the
// WebMCP path matches the UI's auto-status behavior. Adding an unpacked row to a
// fully-packed plan correctly flips it back to planning.
async function reconcilePlanResult(result: PackingPlan | { error: string }): Promise<PackingPlan | { error: string }> {
  if ('error' in result) return result
  return reconcilePackedStatus(result)
}

function packingResult(kind: string, result: PackingPlan | { error: string }, reveal?: (plan: PackingPlan) => void) {
  if ('error' in result) throw new ToolCallError(result.error, 'request_failed')
  reveal?.(result)
  return { kind, plan: result }
}

function imageFormat(args: Record<string, unknown>) {
  return imageFormats.includes(args.format as ImageFormat) ? args.format as ImageFormat : 'image/webp'
}

async function cutoutImage(url: string, args: Record<string, unknown>, signal: AbortSignal, details: object) {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new ToolCallError('Could not load the image.', 'request_failed')
  const { blob, width, height } = await downscaleImage(await response.blob(), boundedLimit(args.maxWidth, 768, 2048), imageFormat(args))
  return inlineImage(blob, { ...details, width, height })
}

// Per-role piece heights as a fraction of canvas height, mirroring the UI's
// container-query units (--piece-h-* in cqh, outfit-builder.css). Width follows
// each cutout's intrinsic aspect ratio. This keeps the composite faithful to
// what the user sees in the builder.
const OUTFIT_PIECE_HEIGHT_FRACTION: Record<OutfitRole, number> = {
  top: 0.285,
  outerwear: 0.285,
  bottom: 0.345,
  bag: 0.1275,
  shoes: 0.105,
  belt: 0.09,
  accessories: 0.105,
}

async function outfitImage(outfit: Outfit, args: Record<string, unknown>, signal: AbortSignal) {
  const canvasWidth = boundedLimit(args.maxWidth, 768, 1536)
  const canvasHeight = Math.round(canvasWidth * 1.25)
  const format = imageFormat(args)
  const pieces = outfit.items.filter((item) => item.media)
  if (pieces.length === 0) {
    throw new ToolCallError('This outfit has no items with saved images to composite.', 'missing_media')
  }

  const canvas = document.createElement('canvas')
  canvas.width = canvasWidth
  canvas.height = canvasHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new ToolCallError('Could not get a 2D canvas context to composite the outfit.', 'image_encode_failed')

  prepareBackground(ctx, format)
  // Draw back-to-front by zIndex, matching OutfitCanvas.
  const ordered = [...pieces].sort((a, b) => a.zIndex - b.zIndex)
  let drawn = 0
  for (const piece of ordered) {
    const bitmap = await loadOutfitPieceBitmap(piece, signal)
    if (!bitmap) continue
    try {
      const targetH = OUTFIT_PIECE_HEIGHT_FRACTION[piece.role] * canvasHeight * piece.scale
      const targetW = targetH * (bitmap.width / bitmap.height)
      // Backend leaves x/y null when the user never positioned a piece; fall back
      // to centered so the composite still renders something sensible.
      const cx = (piece.x ?? 0.5) * canvasWidth
      const cy = (piece.y ?? 0.5) * canvasHeight

      ctx.save()
      ctx.translate(cx, cy)
      ctx.rotate((piece.rotation * Math.PI) / 180)
      ctx.drawImage(bitmap, -targetW / 2, -targetH / 2, targetW, targetH)
      ctx.restore()
      drawn += 1
    } finally {
      bitmap.close()
    }
  }

  if (drawn === 0) throw new ToolCallError('Could not load any of this outfit\'s item images.', 'request_failed')

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, format, 0.86))
  if (!blob) throw new ToolCallError('Could not encode the composited outfit image.', 'image_encode_failed')
  return inlineImage(blob, { kind: 'outfit.image', outfitId: outfit.id, itemCount: drawn, width: canvasWidth, height: canvasHeight })
}

async function loadOutfitPieceBitmap(piece: OutfitItem, signal: AbortSignal): Promise<ImageBitmap | null> {
  if (!piece.media) return null
  try {
    const response = await fetch(piece.media.url, { signal, credentials: 'include' })
    if (!response.ok) return null
    return await createImageBitmap(await response.blob())
  } catch {
    signal.throwIfAborted()
    return null
  }
}

function catalogFields({ id, name, category, description, occasion, season }: WardrobeItem | Outfit) {
  return { id, name, category, description, occasion, season }
}

function itemMetadata(item: WardrobeItem | OutfitItem) {
  return {
    name: metadataField(item.name),
    category: metadataField(item.category),
    subcategory: metadataField(item.subcategory),
    color: metadataField(item.color),
    description: metadataField(item.description),
    occasion: metadataListField(item.occasion),
    season: metadataListField(item.season),
    status: statusField(item.status),
    notes: metadataField(item.notes),
  }
}

function serializeAgentWardrobeItem(item: WardrobeItem) {
  const metadata = itemMetadata(item)
  const derivedRole = wardrobeCategoryToRole(item)

  return {
    id: item.id,
    type: 'wardrobe_item',
    metadata,
    derived: {
      outfitRole: {
        value: derivedRole,
        source: 'derived',
        confidence: roleConfidence(item.category, derivedRole),
        basis: 'wardrobe category',
      },
    },
    metadataGaps: wardrobeItemGaps(item),
    media: serializeMedia(item.media),
    timestamps: {
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    },
  }
}

function serializeAgentImportDraft(draft: ImportDraft) {
  const imageUrl = draftImageUrl(draft)
  const editable = draft.status === 'ready' && !!draft.cutout && !draft.outfitDetected && !draft.editingCutout

  return {
    id: draft.id,
    type: 'import_draft',
    fileName: draft.fileName,
    fileSize: draft.fileSize,
    status: draft.status,
    cleanupApplied: Boolean(draft.repair?.applied),
    cutoutRevision: draft.cutoutRevision ?? 0,
    editingCutout: Boolean(draft.editingCutout),
    repairApplied: Boolean(draft.repair?.applied),
    flipped: Boolean(draft.cutout?.unflipped),
    canUndoRepair: editable && Boolean(draft.repair?.applied),
    canRedoRepair: editable && draft.repair?.applied === false,
    canFlip: editable,
    outfitDetected: Boolean(draft.outfitDetected),
    sleeveRepaired: Boolean(draft.cutout?.sleeveRepaired),
    shoulderRepaired: Boolean(draft.cutout?.shoulderRepaired),
    failureStage: draft.failureStage,
    message: draft.message,
    error: draft.error,
    canSave: draft.status === 'ready' && !draft.editingCutout && Boolean(draft.cutout && draft.form.name.trim() && draft.form.category.trim()),
    metadata: {
      name: metadataField(draft.form.name),
      category: metadataField(draft.form.category),
      subcategory: metadataField(draft.form.subcategory),
      color: metadataField(draft.form.color),
      description: metadataField(draft.form.description),
      occasion: metadataListField(draft.form.occasion),
      season: metadataListField(draft.form.season),
      status: statusField(draft.form.status),
      notes: metadataField(draft.form.notes),
    },
    metadataGaps: formGaps(draft.form, Boolean(draft.cutout)),
    media: {
      kind: draft.cutout ? 'browser-local-cutout-preview' : 'browser-local-source-preview',
      url: imageUrl,
      originalUrl: draft.originalUrl,
      cutoutUrl: draft.cutout?.url ?? null,
      width: draft.cutout?.width ?? null,
      height: draft.cutout?.height ?? null,
      availability: imageUrl ? 'current_tab_session' : 'missing',
    },
  }
}

function serializeAgentOutfit(outfit: Outfit) {
  return {
    ...outfit,
    type: 'outfit',
    metadata: {
      name: metadataField(outfit.name),
      category: metadataField(outfit.category),
      source: metadataField(outfit.source),
      description: metadataField(outfit.description),
      stylingFormula: metadataField(outfit.stylingFormula),
      occasion: metadataListField(outfit.occasion),
      season: metadataListField(outfit.season),
      status: statusField(outfit.status),
      notes: metadataField(outfit.notes),
    },
    metadataGaps: outfitGaps(outfit),
    preview: {
      compositionModel: 'layered_item_cutouts',
      itemCount: outfit.items.length,
    },
    items: outfit.items.map((item) => ({
      id: item.id,
      outfitItemId: item.outfitItemId,
      role: metadataField(item.role),
      placement: {
        x: item.x,
        y: item.y,
        scale: item.scale,
        rotation: item.rotation,
        zIndex: item.zIndex,
      },
      metadata: itemMetadata(item),
      metadataGaps: wardrobeItemGaps(item),
      media: serializeMedia(item.media),
    })),
  }
}

function metadataField(value: string | null | undefined) {
  const normalized = typeof value === 'string' ? value.trim() : ''

  if (!normalized) {
    return {
      value: null,
      source: 'missing',
      confidence: 0,
    }
  }

  return {
    value: normalized,
    source: 'user_entered',
    confidence: 1,
  }
}

// status is a controlled lifecycle value (e.g. 'owned') the app assigns and
// manages, not free-form metadata a user types. Mark it system-managed so the
// agent does not treat it as user-entered metadata it could revise or flag as
// a gap.
function statusField(value: string | null | undefined) {
  const normalized = typeof value === 'string' ? value.trim() : ''

  return {
    value: normalized || null,
    source: 'system_managed',
    confidence: normalized ? 1 : 0,
  }
}

// occasion and season are multi-select controlled values stored as CSV. Expose
// them to the agent as an array under `values` so reads mirror what
// wardrobe_item_mutate accepts on write (an array of enum values).
function metadataListField(value: string | null | undefined) {
  const values = csvToArray(typeof value === 'string' ? value : '')

  if (values.length === 0) {
    return { values: [], source: 'missing', confidence: 0 }
  }

  return { values, source: 'user_entered', confidence: 1 }
}

function serializeMedia(media: WardrobeItem['media']) {
  if (!media) {
    return {
      availability: 'missing',
      reference: null,
    }
  }

  return {
    availability: 'authenticated_same_origin',
    reference: {
      id: media.id,
      url: absoluteUrl(media.url),
      relativeUrl: media.url,
      width: media.width,
      height: media.height,
      requiresBrowserSession: true,
    },
  }
}

function wardrobeItemGaps(item: Pick<WardrobeItem, 'media' | 'subcategory' | 'color' | 'occasion' | 'season' | 'description'>) {
  const gaps: string[] = []
  if (!item.media) gaps.push('missing_media')
  if (!item.subcategory?.trim()) gaps.push('missing_subcategory')
  if (!item.color?.trim()) gaps.push('missing_color')
  if (!item.occasion?.trim()) gaps.push('missing_occasion')
  if (!item.season?.trim()) gaps.push('missing_season')
  if (!item.description?.trim()) gaps.push('missing_description')
  return gaps
}

function formGaps(form: WardrobeFormState, hasMedia: boolean) {
  return wardrobeItemGaps({
    media: hasMedia ? { id: 'draft-cutout', url: '', width: null, height: null } : null,
    subcategory: form.subcategory,
    color: form.color,
    occasion: form.occasion,
    season: form.season,
    description: form.description,
  })
}

function outfitGaps(outfit: Outfit) {
  const gaps: string[] = []
  if (!outfit.items.length) gaps.push('missing_items')
  if (!outfit.occasion?.trim()) gaps.push('missing_occasion')
  if (!outfit.season?.trim()) gaps.push('missing_season')
  if (!outfit.description?.trim()) gaps.push('missing_description')
  if (outfit.items.some((item) => !item.media)) gaps.push('item_missing_media')
  return gaps
}

function roleConfidence(category: string | null | undefined, role: OutfitRole) {
  if (!category?.trim()) return 0
  if (role === 'accessories' && category !== 'Accessories') return 0.4
  return 0.7
}

function searchableItemText(item: WardrobeItem) {
  return [
    item.name,
    item.category,
    item.subcategory,
    item.color,
    item.description,
    item.occasion,
    item.season,
    item.notes,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
}

// Read and validate the discriminating "action" field of a mutation/read tool.
// Per-action required fields are enforced in each handler rather than via JSON
// Schema oneOf, which the polyfill validator does not handle reliably.
function readAction<T extends string>(args: Record<string, unknown>, allowed: readonly T[]): T {
  const action = args.action
  if (typeof action !== 'string' || !allowed.includes(action as T)) {
    throw new ToolCallError(`action must be one of: ${allowed.join(', ')}.`, 'invalid_input')
  }
  return action as T
}

function optionalStringArray(value: unknown, label: string): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new ToolCallError(`${label} must be an array of ids.`, 'invalid_input')
  return value.map((entry) => {
    if (typeof entry !== 'string' || !entry.trim()) throw new ToolCallError(`${label} must contain non-empty id strings.`, 'invalid_input')
    return entry.trim()
  })
}

function requireStringArray(value: unknown, label: string): string[] {
  const ids = optionalStringArray(value, label)
  if (ids.length === 0) throw new ToolCallError(`${label} must contain at least one id.`, 'invalid_input')
  return ids
}

function readBoolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') throw new ToolCallError(`${label} must be true or false.`, 'invalid_input')
  return value
}

// Build the outfit create/update payload from tool args. The composition is
// replace-all: every item needs itemId + role; placement is optional. When an
// agent omits placement, use the same kind of flat-lay defaults the visual
// builder starts with instead of stacking pieces in the center.
function buildOutfitPayload(args: Record<string, unknown>): CreateOutfitPayload {
  const name = requiredString(args.name, 'name')

  if (!Array.isArray(args.items) || args.items.length === 0) {
    throw new ToolCallError('items must be a non-empty array; an outfit needs at least one piece.', 'invalid_input')
  }

  const seenItems = new Set<string>()
  const roleOffsets = new Map<OutfitRole, number>()
  const items: CreateOutfitItemPayload[] = args.items.map((raw, index) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ToolCallError('Each outfit item must be an object.', 'invalid_input')
    const entry = raw as Record<string, unknown>
    const itemId = requiredString(entry.itemId, `items[${index}].itemId`)
    const role = entry.role
    if (typeof role !== 'string' || !outfitRoles.includes(role as OutfitRole)) {
      throw new ToolCallError(`items[${index}].role must be one of: ${outfitRoles.join(', ')}.`, 'invalid_input')
    }
    if (seenItems.has(itemId)) throw new ToolCallError(`items[${index}].itemId "${itemId}" appears more than once; each wardrobe item can be used once per outfit.`, 'invalid_input')
    seenItems.add(itemId)
    const outfitRole = role as OutfitRole
    const roleOffset = roleOffsets.get(outfitRole) ?? 0
    roleOffsets.set(outfitRole, roleOffset + 1)
    const defaultPosition = defaultAgentOutfitPosition(outfitRole, roleOffset)

    return {
      itemId,
      role: outfitRole,
      x: optionalNumber(entry.x) ?? defaultPosition.x,
      y: optionalNumber(entry.y) ?? defaultPosition.y,
      scale: optionalNumber(entry.scale) ?? 1,
      rotation: optionalNumber(entry.rotation) ?? 0,
      zIndex: optionalNumber(entry.zIndex) ?? defaultZIndexForPlacement(outfitRole, []) + roleOffset,
    }
  })

  return {
    name,
    description: optionalString(args.description) || null,
    notes: optionalString(args.notes) || null,
    occasion: args.occasion === undefined ? null : parseControlledList(args.occasion, 'occasion', OCCASIONS) || null,
    season: args.season === undefined ? null : parseControlledList(args.season, 'season', SEASONS) || null,
    items,
  }
}

function defaultAgentOutfitPosition(role: OutfitRole, roleOffset: number) {
  const position = legacyPositionFor(role, roleOffset)

  if (role === 'accessories' || roleOffset === 0) {
    return position
  }

  const offsetX = ((roleOffset % 3) - 1) * 0.05
  return { x: clampUnit(position.x + offsetX), y: position.y }
}

function buildPackingForm(args: Record<string, unknown>, requireName: boolean): PackingPlanFormState {
  const name = requireName ? requiredString(args.name, 'name') : optionalString(args.name)
  const status = args.status === undefined ? 'planning' : readEnum(args.status, 'status', packingStatuses)

  return {
    plan: name,
    startDate: optionalString(args.startDate),
    endDate: optionalString(args.endDate),
    status,
    notes: optionalString(args.notes),
  }
}

function readEnum<T extends string>(value: unknown, label: string, allowed: readonly T[]): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new ToolCallError(`${label} must be one of: ${allowed.join(', ')}.`, 'invalid_input')
  }
  return value as T
}

function optionalNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

// Validate a multi-select controlled field (occasion, season) supplied as an
// array of enum values and return the CSV string the form/API expects. Order is
// preserved and duplicates are dropped; an empty array clears the field.
function parseControlledList(value: unknown, label: string, allowed: readonly string[]): string {
  if (!Array.isArray(value)) {
    throw new ToolCallError(`${label} must be an array of values from: ${allowed.join(', ')}.`, 'invalid_input')
  }

  const seen = new Set<string>()
  for (const entry of value) {
    if (typeof entry !== 'string' || !allowed.includes(entry)) {
      throw new ToolCallError(`${label} contains an invalid value; allowed values are: ${allowed.join(', ')}.`, 'invalid_input')
    }
    seen.add(entry)
  }

  return arrayToCsv([...seen])
}

// Parse and validate the editable metadata fields shared by wardrobe items and
// import drafts. currentCategory is the resource's saved category, used to
// validate a subcategory when the update does not also change the category. Does
// not read any id field, so it works for both wardrobe items (itemId) and drafts
// (draftId).
function parseItemFields(rawFieldsValue: unknown, currentCategory: string): ItemUpdateFields {
  if (!rawFieldsValue || typeof rawFieldsValue !== 'object' || Array.isArray(rawFieldsValue)) {
    throw new ToolCallError('fields must be an object.', 'invalid_input')
  }

  const fields: ItemUpdateFields = {}
  const rawFields = rawFieldsValue as Record<string, unknown>

  if (Object.hasOwn(rawFields, 'title')) {
    const title = rawFields.title
    if (typeof title !== 'string') {
      throw new ToolCallError('title must be text.', 'invalid_input')
    }

    if (Object.hasOwn(rawFields, 'name')) {
      const name = rawFields.name
      if (typeof name !== 'string') {
        throw new ToolCallError('name must be text.', 'invalid_input')
      }
      if (name !== title) {
        throw new ToolCallError('Use either fields.title or fields.name, or provide the same value for both.', 'invalid_input')
      }
    }

    fields.name = title
  }

  // occasion and season are multi-select controlled values stored as CSV. The
  // agent sends them as arrays of enum values; everything else is a string.
  const stringKeys = itemUpdateKeys.filter((key) => key !== 'occasion' && key !== 'season')

  for (const key of stringKeys) {
    if (!Object.hasOwn(rawFields, key)) continue
    const value = rawFields[key]
    if (typeof value !== 'string') {
      throw new ToolCallError(`${key} must be text.`, 'invalid_input')
    }
    fields[key] = value
  }

  if (Object.hasOwn(rawFields, 'occasion')) {
    fields.occasion = parseControlledList(rawFields.occasion, 'occasion', OCCASIONS)
  }
  if (Object.hasOwn(rawFields, 'season')) {
    fields.season = parseControlledList(rawFields.season, 'season', SEASONS)
  }

  if (Object.keys(fields).length === 0) {
    throw new ToolCallError('At least one update field is required.', 'invalid_input')
  }

  if (fields.name !== undefined && !fields.name.trim()) {
    throw new ToolCallError('name cannot be blank.', 'invalid_input')
  }

  if (fields.category !== undefined && !categories.includes(fields.category)) {
    throw new ToolCallError(`category must be one of: ${categories.join(', ')}.`, 'invalid_input')
  }

  if (fields.color !== undefined && fields.color.trim() && !COLORS.includes(fields.color as (typeof COLORS)[number])) {
    throw new ToolCallError(`color must be one of: ${COLORS.join(', ')}.`, 'invalid_input')
  }

  // Cross-check subcategory against the resolved category (the field being set,
  // or the item's current one). This rejects valid-but-mismatched pairs like
  // Tops + Jacket that a flat enum alone would allow.
  if (fields.subcategory !== undefined && fields.subcategory.trim()) {
    const category = fields.category ?? currentCategory
    const allowed = SUBCATEGORIES_BY_CATEGORY[category] ?? []
    if (!allowed.includes(fields.subcategory)) {
      throw new ToolCallError(
        `subcategory "${fields.subcategory}" is not valid for category "${category}". Allowed: ${allowed.length ? allowed.join(', ') : '(none for this category)'}.`,
        'invalid_input',
      )
    }
  }

  return fields
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const payload = (await response.json().catch(() => null)) as { error?: string } | null

  if (!response.ok) {
    throw new ToolCallError(payload?.error ?? `Request failed with status ${response.status}.`, response.status === 401 ? 'authentication_required' : 'request_failed')
  }

  return payload as T
}

// WebMCP reports rejected execute callbacks as failed tool calls, so handlers
// throw instead of returning a separate error envelope.
class ToolCallError extends Error {
  constructor(message: string, code: string) {
    super(`[${code}] ${message}`)
    this.name = 'ToolCallError'
  }
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ToolCallError(`${label} is required.`, 'invalid_input')
  }

  return value.trim()
}

function optionalString(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

function boundedLimit(value: unknown, fallback: number, max: number) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.max(1, Math.min(Math.trunc(value), max))
}

function safeUser(user: WorkspaceUser) {
  return {
    name: user.name ?? null,
    email: user.email ?? null,
  }
}

function absoluteUrl(url: string) {
  if (typeof window === 'undefined') return url
  return new URL(url, window.location.origin).toString()
}
