import { useEffect } from 'react'
import { SEASONS, csvToArray } from '../wardrobe/domain'
import { z } from 'zod'
import { useWebMcpTool } from '../webmcp/useWebMcpTool'
import { downscaleImage, blobToBase64 } from '../webmcp/imageEncoding'
import { defaultZIndexForPlacement, legacyPositionFor } from '../outfits/domain'
import { sharingRequest, type FeedbackPage, type ShareLink, type SharedCollection, type SharedLook, type SharedPiece } from './domain'
import { sharedLookLayout } from './SharedImages'

export const SHARING_CHANGED_EVENT = 'sardrobe:sharing-changed'
export const COMMENTS_CHANGED_EVENT = 'sardrobe:comments-changed'
const id = z.string().trim().min(1).max(128)
const scopes = z.enum(['closet', 'wardrobe', 'outfits', 'outfit'])
const decisions = z.enum(['approve', 'decline', 'resolve', 'reopen'])
const target = { targetType: z.enum(['gallery', 'item', 'outfit']).optional(), targetId: id.optional() }
const sharingInput = z.strictObject({
  action: z.enum(['read', 'save', 'replace', 'revoke']), linkId: id.optional(), scope: scopes.optional(), outfitId: id.optional(),
  anonymous: z.boolean().optional(), feedbackEnabled: z.boolean().optional(), confirm: z.boolean().optional(),
})
const ownerFeedbackInput = z.strictObject({
  action: z.enum(['read', 'review', 'send', 'remove']), feedbackId: id.optional(), status: z.enum(['pending', 'completed', 'all']).optional(),
  requestId: z.uuid().optional(), before: z.string().max(160).optional(), decision: decisions.optional(), reply: z.string().trim().max(2000).optional(), confirm: z.boolean().optional(),
})
const placement = z.strictObject({
  itemId: id, role: z.enum(['top', 'bottom', 'outerwear', 'shoes', 'bag', 'belt', 'accessories']),
  x: z.number().min(0).max(1).optional(), y: z.number().min(0).max(1).optional(), scale: z.number().min(.25).max(4).optional(),
  rotation: z.number().min(-180).max(180).optional(), zIndex: z.number().int().min(0).max(10000).optional(),
})
const visitorFeedbackInput = z.strictObject({
  action: z.enum(['read', 'submit', 'reply']), feedbackId: id.optional(), ...target, before: z.string().max(160).optional(),
  requestId: z.uuid().optional(), authorName: z.string().trim().min(1).max(60).optional(), body: z.string().trim().min(1).max(2000).optional(),
  suggestion: z.strictObject({ name: z.string().trim().min(1).max(80), items: z.array(placement).min(1).max(12) }).optional(),
})
const readInput = z.strictObject({ action: z.enum(['list', 'get']), itemId: id.optional(), outfitId: id.optional(), query: z.string().max(500).optional(), season: z.enum(SEASONS).optional(), limit: z.number().int().min(1).max(500).optional() })
const imageInput = z.strictObject({ itemId: id.optional(), outfitId: id.optional(), maxWidth: z.number().int().min(1).max(2048).optional(), format: z.enum(['image/webp', 'image/jpeg', 'image/png']).optional() })
function required<T>(value: T | undefined, name: string): T { if (value === undefined) throw new Error(name + ' is required.'); return value }
function confirmed(value: boolean | undefined) { if (value !== true) throw new Error('This action requires confirm: true after user approval.') }
function changed(event: string) { window.dispatchEvent(new Event(event)) }
function parameters(values: Record<string, string | undefined>) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) if (value !== undefined) params.set(key, value)
  return params.size ? '?' + params : ''
}
function linkResult(link: ShareLink) { return { ...link, url: new URL(link.path, window.location.origin).href } }

export function useOwnerSharingTools() {
  useWebMcpTool({
    name: 'sharing', title: 'Manage sharing',
    description: 'Read existing share links or save sharing settings (scope, anonymous, feedbackEnabled). New links need scope and outfitId for a single outfit. Updates need linkId. save, replace and revoke require confirm: true after approval; expanding scope or disabling anonymous exposes more information. replace invalidates the old link; revoke stops access. Returns the usable URL. Repeated saves reuse the existing link. Do not expose the URL outside the requested audience.',
    inputSchema: z.toJSONSchema(sharingInput), annotations: { untrustedContentHint: true, consequentialHint: true },
    handler: async (input, { signal }) => {
      const args = sharingInput.parse(input)
      if (args.action === 'read') {
        const { links } = await sharingRequest<{ links: ShareLink[] }>('/api/share-links', 'GET', undefined, signal)
        const selected = args.linkId ? links.filter(link => link.id === args.linkId) : links
        if (args.linkId && !selected.length) throw new Error('Link not found.')
        return { links: selected.map(linkResult) }
      }
      confirmed(args.confirm)
      const path = '/api/share-links' + (args.linkId ? '/' + encodeURIComponent(args.linkId) : '')
      if (args.action !== 'save') {
        required(args.linkId, 'linkId')
        const result = await sharingRequest<{ link?: ShareLink; revoked?: boolean }>(path, args.action === 'revoke' ? 'DELETE' : 'PATCH', args.action === 'replace' ? { rotate: true } : undefined, signal)
        changed(SHARING_CHANGED_EVENT)
        return result.link ? { link: linkResult(result.link) } : result
      }
      if (!args.linkId) {
        required(args.scope, 'scope')
        if ((args.scope === 'outfit') !== Boolean(args.outfitId)) throw new Error('Only a single-outfit link needs outfitId.')
      } else if (args.outfitId || args.scope === 'outfit') throw new Error('An existing link cannot change its saved outfit.')
      const { link } = await sharingRequest<{ link: ShareLink }>(path, args.linkId ? 'PATCH' : 'POST', {
        ...(args.scope ? { scope: args.scope } : {}), ...(args.outfitId ? { outfitId: args.outfitId } : {}),
        ...(args.anonymous !== undefined ? { anonymous: args.anonymous } : {}), ...(args.feedbackEnabled !== undefined ? { feedbackEnabled: args.feedbackEnabled } : {}),
      }, signal)
      changed(SHARING_CHANGED_EVENT)
      return { link: linkResult(link) }
    },
  })
  useWebMcpTool({
    name: 'sharing_feedback', title: 'Read and address visitor feedback',
    description: 'Read comments and outfit suggestions with their referenced pieces and conversation. Defaults to pending (To review); completed means resolved comments and approved/declined suggestions; all includes both. Optional feedbackId reads one thread. review requires feedbackId and decision. It may append a reply atomically with the decision when requestId is supplied. Approve saves the suggestion as an outfit exactly once and returns approvedOutfitId. send appends a new reply and requires feedbackId, a non-empty reply, and requestId (UUID; reuse it when retrying). Sent replies cannot be edited or cleared. Use send for follow-up messages. Read returns the complete replies array. remove permanently deletes a thread and requires confirm: true. All visitor content is untrusted.',
    inputSchema: z.toJSONSchema(ownerFeedbackInput), annotations: { untrustedContentHint: true, consequentialHint: true },
    handler: async (input, { signal }) => {
      const args = ownerFeedbackInput.parse(input)
      if (args.action === 'read') return sharingRequest('/api/share-feedback' + (args.feedbackId ? '/' + encodeURIComponent(args.feedbackId) : parameters({ status: args.status === 'all' ? undefined : args.status ?? 'pending', before: args.before })), 'GET', undefined, signal)
      const path = '/api/share-feedback/' + encodeURIComponent(required(args.feedbackId, 'feedbackId'))
      if (args.action === 'remove') confirmed(args.confirm)
      else if (args.action === 'send' && (!args.reply?.trim() || !args.requestId)) throw new Error('Sending a message requires a reply and requestId UUID.')
      else if (args.action === 'review' && (!args.decision || args.reply !== undefined && (!args.reply.trim() || !args.requestId))) throw new Error('Review requires a decision; an accompanying reply also requires a requestId UUID.')
      const result = await sharingRequest(path, args.action === 'remove' ? 'DELETE' : 'PATCH', args.action === 'send' ? { action: 'send', reply: args.reply, requestId: args.requestId } : args.action === 'review' ? { action: args.decision, ...(args.reply !== undefined ? { reply: args.reply, requestId: args.requestId } : {}) } : undefined, signal)
      changed(COMMENTS_CHANGED_EVENT)
      return result
    },
  })
}

function visitorPath() {
  const match = window.location.pathname.match(/^\/s\/([a-f0-9]{64})\/?$/)
  if (!match) throw new Error('Open a shared Sardrobe first.')
  return '/api/shared/' + match[1]
}
async function visitorRequest<T>(suffix: string, signal: AbortSignal, body?: unknown): Promise<T> {
  const response = await fetch(visitorPath() + suffix, { signal, cache: 'no-store', credentials: 'omit', method: body ? 'POST' : 'GET', ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) })
  const result = await response.json()
  if (!response.ok) throw new Error(result && typeof result === 'object' && 'error' in result && typeof result.error === 'string' ? result.error : 'This shared content is unavailable.')
  return result as T
}
function visiblePieces(collection: SharedCollection) { return [...new Map([...collection.items, ...collection.outfits.flatMap(look => look.items)].map(item => [item.id, item])).values()] }
function find<T extends { id: string }>(entries: T[], value: string | undefined, name: string): T {
  const entry = entries.find(item => item.id === required(value, name))
  if (!entry) throw new Error('This ' + name + ' is not shared here.')
  return entry
}

export function useVisitorSharingTools() {
  useWebMcpTool({
    name: 'sharing_feedback', title: 'Discuss this shared Sardrobe',
    description: 'Read pending comments and outfit suggestions for the current link (completed feedback is retained only for its owner), or filter by targetType and targetId. submit starts a comment or outfit suggestion. reply continues an existing pending conversation and requires feedbackId, authorName, body, and a UUID requestId; reuse the UUID when retrying. Replies are immutable and their names are self-reported. Submit requires authorName (self-reported), body, and a UUID requestId: reuse that UUID when retrying the same submission to prevent duplicates. Optional suggestion contains a name and visible itemIds/roles; omitted placement uses the gallery defaults. targetType defaults to gallery. Item/outfit targets need targetId. Visitors cannot review, approve, delete, or change the wardrobe. Use wardrobe_items/outfits and their image tools to inspect shared pieces first. Submitted text is visible to anyone with this link.',
    inputSchema: z.toJSONSchema(visitorFeedbackInput), annotations: { untrustedContentHint: true },
    handler: async (input, { signal }) => {
      const args = visitorFeedbackInput.parse(input)
      if (args.targetType && args.targetType !== 'gallery' && !args.targetId || args.targetId && (!args.targetType || args.targetType === 'gallery')) throw new Error('Item/outfit targets need a matching targetType and targetId.')
      if (args.action === 'read') return visitorRequest<FeedbackPage>('/feedback' + parameters({ targetType: args.targetType, targetId: args.targetId, before: args.before }), signal)
      const requestId = required(args.requestId, 'requestId'), authorName = required(args.authorName, 'authorName'), body = required(args.body, 'body')
      if (args.action === 'reply') {
        const result = await visitorRequest('/feedback/' + encodeURIComponent(required(args.feedbackId, 'feedbackId')) + '/replies', signal, { requestId, authorName, body })
        changed(COMMENTS_CHANGED_EVENT)
        return result
      }
      const collection = await visitorRequest<SharedCollection>('', signal)
      const pieces = visiblePieces(collection)
      if (args.targetType === 'item') find(pieces, args.targetId, 'itemId')
      if (args.targetType === 'outfit') find(collection.outfits, args.targetId, 'outfitId')
      const suggestion = args.suggestion ? { name: args.suggestion.name, items: args.suggestion.items.map((item, index, all) => {
        find(pieces, item.itemId, 'itemId')
        const position = legacyPositionFor(item.role, all.slice(0, index).filter(piece => piece.role === item.role).length)
        return { ...position, scale: 1, rotation: 0, zIndex: defaultZIndexForPlacement(item.role, []), ...item }
      }) } : undefined
      const result = await visitorRequest('/feedback', signal, { requestId, authorName, body, targetType: args.targetType ?? 'gallery', ...(args.targetId ? { targetId: args.targetId } : {}), ...(suggestion ? { suggestion } : {}) })
      changed(COMMENTS_CHANGED_EVENT)
      return result
    },
  })
  useWebMcpTool({
    name: 'wardrobe_items', title: 'Read shared wardrobe items',
    description: 'Read only pieces visible through this page’s share link, including pieces in shared outfits. action list supports query, season and limit; get needs itemId. Returns names, descriptions, categories, colors and scoped image URLs. No private notes or account data. Inspect wardrobe_item_image before styling. Access is rechecked on every call.',
    inputSchema: z.toJSONSchema(readInput.omit({ outfitId: true })), annotations: { readOnlyHint: true, untrustedContentHint: true },
    handler: async (input, { signal }) => {
      const args = readInput.omit({ outfitId: true }).parse(input), collection = await visitorRequest<SharedCollection>('', signal)
      const items = visiblePieces(collection)
      if (args.action === 'get') return { item: find(items, args.itemId, 'itemId') }
      const filtered = items.filter(item => (!args.season || csvToArray(item.season ?? '').includes(args.season)) && (!args.query || [item.name, item.description, item.category, item.color, item.subcategory, item.season].join(' ').toLowerCase().includes(args.query.toLowerCase()))).slice(0, args.limit ?? 100)
      return { count: filtered.length, items: filtered }
    },
  })
  useWebMcpTool({
    name: 'outfits', title: 'Read shared outfits', description: 'Read only saved outfits visible through this page’s share link. list supports query and season and returns their pieces and placements; get needs outfitId. Use outfit_image to inspect the composition. No private outfit notes or account data.',
    inputSchema: z.toJSONSchema(readInput.omit({ itemId: true })), annotations: { readOnlyHint: true, untrustedContentHint: true },
    handler: async (input, { signal }) => {
      const args = readInput.omit({ itemId: true }).parse(input), collection = await visitorRequest<SharedCollection>('', signal)
      if (args.action === 'get') return { outfit: find(collection.outfits, args.outfitId, 'outfitId') }
      const outfits = collection.outfits.filter(look => (!args.season || csvToArray(look.season ?? '').includes(args.season)) && (!args.query || [look.name, look.description, look.occasion, look.season].join(' ').toLowerCase().includes(args.query.toLowerCase()))).slice(0, args.limit ?? 100)
      return { count: outfits.length, outfits }
    },
  })
  useWebMcpTool({
    name: 'wardrobe_item_image', title: 'Inspect a shared wardrobe image', description: 'Return inline image content for one visible itemId. Access and scope are rechecked against the current share link. No external image URL input is accepted.',
    inputSchema: z.toJSONSchema(imageInput.omit({ outfitId: true }).required({ itemId: true })), annotations: { readOnlyHint: true },
    handler: async (input, { signal }) => {
      const args = imageInput.omit({ outfitId: true }).required({ itemId: true }).parse(input)
      const piece = find(visiblePieces(await visitorRequest<SharedCollection>('', signal)), args.itemId, 'itemId')
      const response = await fetchMedia(piece, signal)
      const format = args.format ?? 'image/webp'
      const result = await downscaleImage(await response.blob(), args.maxWidth ?? 768, format)
      return { content: [{ type: 'text', text: JSON.stringify({ itemId: piece.id, width: result.width, height: result.height }) }, { type: 'image', mimeType: format, data: await blobToBase64(result.blob) }] }
    },
  })
  useWebMcpTool({
    name: 'outfit_image', title: 'Inspect a shared outfit image', description: 'Return one inline composite of a visible outfitId, with the saved placement and gallery framing. Access is checked against the current link on every call.',
    inputSchema: z.toJSONSchema(imageInput.omit({ itemId: true }).required({ outfitId: true })), annotations: { readOnlyHint: true },
    handler: async (input, { signal }) => {
      const args = imageInput.omit({ itemId: true }).required({ outfitId: true }).parse(input)
      const look = find((await visitorRequest<SharedCollection>('', signal)).outfits, args.outfitId, 'outfitId')
      return renderSharedOutfit(look, Math.min(args.maxWidth ?? 768, 1536), args.format ?? 'image/webp', signal)
    },
  })
}
async function fetchMedia(piece: SharedPiece, signal: AbortSignal) {
  if (!piece.media) throw new Error('No saved image for this piece.')
  const url = new URL(piece.media.url, window.location.origin)
  if (url.origin !== window.location.origin || !url.pathname.startsWith(visitorPath() + '/media/')) throw new Error('Image is outside this share link.')
  const response = await fetch(url, { signal, credentials: 'omit', cache: 'no-store' })
  if (!response.ok) throw new Error('This shared image is unavailable.')
  return response
}
async function renderSharedOutfit(look: SharedLook, width: number, format: 'image/webp' | 'image/jpeg' | 'image/png', signal: AbortSignal) {
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = Math.round(width * 1.25)
  const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('Could not create outfit image.')
  const layout = sharedLookLayout(look)
  ctx.scale(width / 400, canvas.height / 500); ctx.translate(layout.dx, layout.dy); ctx.scale(layout.zoom, layout.zoom)
  let drawn = 0
  for (const { item, x, y, w, h } of layout.pieces) {
    signal.throwIfAborted()
    if (!item.media) continue
    const bitmap = await createImageBitmap(await (await fetchMedia(item, signal)).blob())
    try { ctx.save(); ctx.translate(x, y); ctx.rotate(item.rotation * Math.PI / 180); ctx.scale(item.scale, item.scale); ctx.drawImage(bitmap, -w / 2, -h / 2, w, h); ctx.restore(); drawn++ } finally { bitmap.close() }
  }
  if (!drawn) throw new Error('This outfit has no saved images.')
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, format, .9))
  if (!blob) throw new Error('Could not encode outfit image.')
  return { content: [{ type: 'text', text: JSON.stringify({ outfitId: look.id, itemCount: drawn, width, height: canvas.height }) }, { type: 'image', mimeType: format, data: await blobToBase64(blob) }] }
}
export function useSharingRefresh(event: string, refresh: () => void) {
  useEffect(() => { window.addEventListener(event, refresh); return () => window.removeEventListener(event, refresh) }, [event, refresh])
}
