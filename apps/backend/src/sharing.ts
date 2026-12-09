import { OUTFIT_ROLES, SINGLE_SLOT_OUTFIT_ROLES, outfitItems, outfits, shareFeedback, shareLinks, user as users, wardrobeItemMedia, wardrobeItems } from '@sardrobe/data-ops'
import { and, asc, desc, eq, lt, ne, or, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/d1'
import { Hono, type MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import type { BackendAppOptions, BackendBindings } from './index'

type ShareLink = typeof shareLinks.$inferSelect
type Database = ReturnType<typeof drizzle>
type CollectionAccess = Pick<ShareLink, 'scope' | 'userId' | 'outfitId'> & { token: string | null }
const createSchema = z.object({
  scope: z.enum(['closet', 'wardrobe', 'outfits', 'outfit']),
  outfitId: z.string().trim().min(1).max(128).optional(),
  feedbackEnabled: z.boolean().optional(),
  anonymous: z.boolean().optional(),
}).strict().refine((value) => (value.scope === 'outfit') === Boolean(value.outfitId))
const updateSchema = z.object({
  rotate: z.boolean().optional(),
  scope: z.enum(['closet', 'wardrobe', 'outfits']).optional(),
  feedbackEnabled: z.boolean().optional(),
  anonymous: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0)

function newToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
function managementLink(link: ShareLink) {
  return {
    id: link.id, scope: link.scope, outfitId: link.outfitId,
    feedbackEnabled: link.feedbackEnabled, anonymous: link.anonymous,
    path: '/s/' + link.token, createdAt: link.createdAt, updatedAt: link.updatedAt,
  }
}
function sharingIdentity(name: string | null | undefined) {
  const displayName = name?.trim() || 'Sardrobe user'
  return { displayName, title: name?.trim() ? displayName + "'s Sardrobe" : 'Shared Sardrobe' }
}
async function findLink(db: Database, token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) return undefined
  return db.select().from(shareLinks).where(eq(shareLinks.token, token)).get()
}
const itemSelection = {
  id: wardrobeItems.id, name: wardrobeItems.name, category: wardrobeItems.category,
  subcategory: wardrobeItems.subcategory, color: wardrobeItems.color, description: wardrobeItems.description, season: wardrobeItems.season,
  mediaId: wardrobeItemMedia.id, width: wardrobeItemMedia.width, height: wardrobeItemMedia.height,
}
type PublicItemRow = { id: string; name: string; category: string; subcategory: string | null; color: string | null; description: string | null; season: string | null; mediaId: string | null; width: number | null; height: number | null }
function publicItem(row: PublicItemRow, token: string | null) {
  return {
    id: row.id, name: row.name, category: row.category, subcategory: row.subcategory, color: row.color, description: row.description, season: row.season,
    media: row.mediaId ? { url: token ? '/api/shared/' + token + '/media/' + row.mediaId : '/api/wardrobe/media/' + row.mediaId, width: row.width, height: row.height } : null,
  }
}

// Never serialize private models: notes, source, account and packing data stay private.
async function publicCollection(db: Database, link: CollectionAccess) {
  let sharedItems: ReturnType<typeof publicItem>[] = []
  if (link.scope === 'closet' || link.scope === 'wardrobe') {
    const rows = await db.select(itemSelection).from(wardrobeItems)
      .leftJoin(wardrobeItemMedia, and(eq(wardrobeItemMedia.itemId, wardrobeItems.id), eq(wardrobeItemMedia.userId, link.userId), eq(wardrobeItemMedia.kind, 'cutout')))
      .where(eq(wardrobeItems.userId, link.userId)).orderBy(desc(wardrobeItems.createdAt), asc(wardrobeItems.id))
    sharedItems = rows.map((row) => publicItem(row, link.token))
    if (link.scope === 'wardrobe') return { items: sharedItems, outfits: [] }
  }
  const looks = await db.select({ id: outfits.id, name: outfits.name, description: outfits.description, season: outfits.season, occasion: outfits.occasion })
    .from(outfits).where(and(eq(outfits.userId, link.userId), link.scope === 'outfit' ? eq(outfits.id, link.outfitId!) : undefined))
    .orderBy(desc(outfits.createdAt), asc(outfits.id))
  const pieces = await db.select({
    ...itemSelection, outfitId: outfitItems.outfitId, role: outfitItems.role,
    x: outfitItems.x, y: outfitItems.y, scale: outfitItems.scale, rotation: outfitItems.rotation, zIndex: outfitItems.zIndex,
  }).from(outfitItems)
    .innerJoin(outfits, and(eq(outfits.id, outfitItems.outfitId), eq(outfits.userId, link.userId)))
    .innerJoin(wardrobeItems, and(eq(wardrobeItems.id, outfitItems.itemId), eq(wardrobeItems.userId, link.userId)))
    .leftJoin(wardrobeItemMedia, and(eq(wardrobeItemMedia.itemId, wardrobeItems.id), eq(wardrobeItemMedia.userId, link.userId), eq(wardrobeItemMedia.kind, 'cutout')))
    .where(and(eq(outfitItems.userId, link.userId), link.scope === 'outfit' ? eq(outfitItems.outfitId, link.outfitId!) : undefined))
    .orderBy(asc(outfitItems.zIndex), asc(outfitItems.id))
  return {
    items: sharedItems,
    outfits: looks.map((look) => ({
      ...look,
      items: pieces.filter((piece) => piece.outfitId === look.id).map((piece) => ({
        ...publicItem(piece, link.token), role: piece.role, x: piece.x, y: piece.y,
        scale: piece.scale, rotation: piece.rotation, zIndex: piece.zIndex,
      })),
    })),
  }
}

const feedbackSchema = z.object({
  requestId: z.uuid(), authorName: z.string().trim().min(1).max(60), body: z.string().trim().min(1).max(2000),
  targetType: z.enum(['gallery', 'item', 'outfit']), targetId: z.string().min(1).max(128).optional(),
  suggestion: z.object({
    name: z.string().trim().min(1).max(80),
    items: z.array(z.object({
      itemId: z.string().min(1).max(128), role: z.enum(OUTFIT_ROLES),
      x: z.number().min(0).max(1), y: z.number().min(0).max(1), scale: z.number().min(.25).max(4),
      rotation: z.number().min(-180).max(180), zIndex: z.number().int().min(0).max(10000),
    }).strict()).min(1).max(12),
  }).strict().optional(),
}).strict().refine((value) => (value.targetType === 'gallery') === !value.targetId)
type Collection = Awaited<ReturnType<typeof publicCollection>>
type Feedback = typeof shareFeedback.$inferSelect
function collectionPieces(content: Collection) {
  return new Map([...content.items, ...content.outfits.flatMap((look) => look.items)].map((item) => [item.id, item]))
}
function feedbackView(row: Feedback, content: Collection, owner = false) {
  const pieces = collectionPieces(content)
  const target = row.targetType === 'item' ? pieces.get(row.targetId!) : content.outfits.find((look) => look.id === row.targetId)
  return {
    id: row.id, authorName: row.authorName, body: row.body, createdAt: row.createdAt,
    replies: [...(row.ownerReply ? [{ id: 'legacy-' + row.id, body: row.ownerReply, author: 'owner' as const, createdAt: row.repliedAt?.toISOString() ?? row.createdAt.toISOString() }] : []), ...row.replyMessages.map(message => ({ ...message, author: message.author ?? 'owner' }))],
    reviewStatus: row.reviewStatus, ownerReply: row.ownerReply, repliedAt: row.repliedAt, reviewedAt: row.reviewedAt,
    ...(owner ? { approvedOutfitId: row.approvedOutfitId } : {}),
    targetType: row.targetType, targetId: row.targetId, targetName: row.targetType === 'gallery' ? null : target?.name ?? 'Removed ' + (row.targetType === 'item' ? 'item' : 'outfit'),
    context: target ?? null,
    suggestion: row.suggestionItems ? {
      name: row.suggestionName!, unavailableItems: row.suggestionItems.filter((item) => !pieces.has(item.itemId)).length,
      items: row.suggestionItems.flatMap((placement) => {
        const item = pieces.get(placement.itemId)
        return item ? [{ ...item, ...placement }] : []
      }),
    } : null,
  }
}
function visibleFeedback(row: Feedback, content: Collection) {
  const pieces = collectionPieces(content)
  return row.reviewStatus === 'pending'
    && (row.targetType === 'gallery' || (row.targetType === 'item' ? pieces.has(row.targetId!) : content.outfits.some(look => look.id === row.targetId)))
    && (!row.suggestionItems || row.suggestionItems.every(item => pieces.has(item.itemId)))
}
async function feedbackPage(db: Database, ownerId: string, linkId: string | null, before: string | undefined, target?: { type: 'gallery' | 'item' | 'outfit'; id?: string }, status?: Feedback['reviewStatus'] | 'completed') {
  const boundary = and(linkId ? eq(shareFeedback.shareLinkId, linkId) : eq(shareFeedback.userId, ownerId),
    target ? eq(shareFeedback.targetType, target.type) : undefined, target?.id ? eq(shareFeedback.targetId, target.id) : undefined, status === 'completed' ? ne(shareFeedback.reviewStatus, 'pending') : status ? eq(shareFeedback.reviewStatus, status) : undefined)
  const cursor = before?.match(/^(\d{1,13}):([a-f0-9-]{36})$/)
  const cursorDate = cursor ? new Date(Number(cursor[1])) : null
  const rows = await db.select().from(shareFeedback).where(and(boundary,
    cursor && cursorDate ? or(lt(shareFeedback.createdAt, cursorDate), and(eq(shareFeedback.createdAt, cursorDate), lt(shareFeedback.id, cursor[2]))) : undefined,
  )).orderBy(desc(shareFeedback.createdAt), desc(shareFeedback.id)).limit(31)
  return { rows: rows.slice(0, 30), nextCursor: rows.length > 30 ? rows[29].createdAt.getTime() + ':' + rows[29].id : null }
}

// One transaction and a stable outfit ID make approval safe to retry, including concurrent requests.
async function approveSuggestion(binding: BackendBindings['DB'], row: Feedback, message?: { id: string; body: string; createdAt: string; author: 'owner' }) {
  const now = Date.now()
  await binding.batch([
    binding.prepare(`INSERT INTO outfits (id,user_id,name,description,status,created_at,updated_at)
      SELECT id,user_id,suggestion_name,body,'draft',?,? FROM share_feedback
      WHERE id=? AND user_id=? AND review_status='pending' AND suggestion_items IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM json_each(suggestion_items) piece
        LEFT JOIN wardrobe_items item ON item.id=json_extract(piece.value,'$.itemId') AND item.user_id=share_feedback.user_id WHERE item.id IS NULL)
      ON CONFLICT(id) DO NOTHING`).bind(now, now, row.id, row.userId),
    binding.prepare(`INSERT INTO outfit_items (id,outfit_id,item_id,user_id,role,x,y,scale,rotation,z_index,created_at)
      SELECT feedback.id||':'||json_extract(piece.value,'$.itemId'),feedback.id,json_extract(piece.value,'$.itemId'),feedback.user_id,
        json_extract(piece.value,'$.role'),json_extract(piece.value,'$.x'),json_extract(piece.value,'$.y'),
        json_extract(piece.value,'$.scale'),json_extract(piece.value,'$.rotation'),json_extract(piece.value,'$.zIndex'),?
      FROM share_feedback feedback JOIN json_each(feedback.suggestion_items) piece
      JOIN outfits outfit ON outfit.id=feedback.id AND outfit.user_id=feedback.user_id
      WHERE feedback.id=? AND feedback.user_id=? AND feedback.review_status='pending'
      ON CONFLICT(outfit_id,item_id) DO NOTHING`).bind(now, row.id, row.userId),
    binding.prepare(`UPDATE share_feedback SET review_status='approved',approved_outfit_id=id,reviewed_at=?,
      reply_messages=CASE WHEN ? AND NOT EXISTS (SELECT 1 FROM json_each(reply_messages) WHERE json_extract(value,'$.id')=?) THEN json_insert(reply_messages,'$[#]',json(?)) ELSE reply_messages END
      WHERE id=? AND user_id=? AND review_status='pending'
      AND EXISTS (SELECT 1 FROM outfits WHERE outfits.id=share_feedback.id AND outfits.user_id=share_feedback.user_id)`).bind(now, Number(Boolean(message)), message?.id ?? '', JSON.stringify(message ?? null), row.id, row.userId),
  ])
}

const reviewSchema = z.discriminatedUnion('action', [
  z.object({ action: z.enum(['approve', 'decline', 'resolve', 'reopen']), reply: z.string().trim().min(1).max(2000).optional(), requestId: z.uuid().optional() }).strict().refine(value => !value.reply || Boolean(value.requestId)),
  z.object({ action: z.literal('send'), reply: z.string().trim().min(1).max(2000), requestId: z.uuid() }).strict(),
])

export function createSharingRoutes(resolveUser: NonNullable<BackendAppOptions['resolveUser']>) {
  const router = new Hono<{ Bindings: BackendBindings }>()
  const privateHeaders: MiddlewareHandler<{ Bindings: BackendBindings }> = async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    c.header('Referrer-Policy', 'no-referrer')
    c.header('X-Robots-Tag', 'noindex, nofollow, noarchive')
    await next()
  }
  router.use('/share-links', privateHeaders)
  router.use('/share-links/*', privateHeaders)
  router.use('/shared/*', privateHeaders)
  router.use('/shared/*', async (c, next) => {
    if (c.req.method === 'POST') {
      if (!c.req.header('content-type')?.toLowerCase().startsWith('application/json')) return c.json({ error: 'Send feedback as JSON.' }, 415)
      const forwardedHost = c.req.header('x-forwarded-host')
      const publicOrigin = forwardedHost ? (c.req.header('x-forwarded-proto') ?? 'https') + '://' + forwardedHost : new URL(c.req.url).origin
      if (c.req.header('origin') && c.req.header('origin') !== publicOrigin) return c.json({ error: 'Submit feedback from the shared gallery.' }, 403)
    }
    await next()
  })
  router.use('/share-feedback', privateHeaders)
  router.use('/share-feedback/*', privateHeaders)

  router.get('/share-feedback', async (c) => {
    const user = await resolveUser(c)
    if (!user) return c.json({ error: 'Authentication required' }, 401)
    const db = drizzle(c.env.DB)
    const content = await publicCollection(db, { userId: user.id, scope: 'closet', outfitId: null, token: null })
    const status = z.enum(['pending', 'approved', 'declined', 'resolved', 'completed']).optional().safeParse(c.req.query('status'))
    if (!status.success) return c.json({ error: 'Choose a valid comment status.' }, 400)
    const page = await feedbackPage(db, user.id, null, c.req.query('before'), undefined, status.data)
    return c.json({ feedback: page.rows.map((row) => feedbackView(row, content, true)), nextCursor: page.nextCursor })
  })
  router.get('/share-feedback/summary', async (c) => {
    const user = await resolveUser(c)
    if (!user) return c.json({ error: 'Authentication required' }, 401)
    const row = await drizzle(c.env.DB).select({ pending: sql<number>`count(*)` }).from(shareFeedback)
      .where(and(eq(shareFeedback.userId, user.id), eq(shareFeedback.reviewStatus, 'pending'))).get()
    return c.json({ pending: row?.pending ?? 0 })
  })
  router.get('/share-feedback/:id', async (c) => {
    const user = await resolveUser(c)
    if (!user) return c.json({ error: 'Authentication required' }, 401)
    const db = drizzle(c.env.DB)
    const row = await db.select().from(shareFeedback).where(and(eq(shareFeedback.id, c.req.param('id')), eq(shareFeedback.userId, user.id))).get()
    if (!row) return c.json({ error: 'Comment not found' }, 404)
    const content = await publicCollection(db, { userId: user.id, scope: 'closet', outfitId: null, token: null })
    return c.json({ feedback: feedbackView(row, content, true) })
  })
  router.patch('/share-feedback/:id', bodyLimit({ maxSize: 8192 }), async (c) => {
    const user = await resolveUser(c)
    if (!user) return c.json({ error: 'Authentication required' }, 401)
    const parsed = reviewSchema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: 'Choose a review action or a reply of up to 2000 characters.' }, 400)
    const db = drizzle(c.env.DB)
    const condition = and(eq(shareFeedback.id, c.req.param('id')), eq(shareFeedback.userId, user.id))
    const row = await db.select().from(shareFeedback).where(condition).get()
    if (!row) return c.json({ error: 'Comment not found' }, 404)
    const action = parsed.data.action
    const message = parsed.data.reply && parsed.data.requestId ? { id: parsed.data.requestId, body: parsed.data.reply, author: 'owner' as const, createdAt: new Date().toISOString() } : undefined
    const previousMessage = message ? row.replyMessages.find(value => value.id === message.id) : undefined
    if (previousMessage && (previousMessage.body !== message?.body || (previousMessage.author ?? 'owner') !== 'owner')) return c.json({ error: 'Sent replies cannot be edited. Send a new message instead.' }, 409)
    const replyFields = message ? { replyMessages: sql`CASE WHEN EXISTS (SELECT 1 FROM json_each(${shareFeedback.replyMessages}) WHERE json_extract(value, '$.id') = ${message.id}) THEN ${shareFeedback.replyMessages} ELSE json_insert(${shareFeedback.replyMessages}, '$[#]', json(${JSON.stringify(message)})) END` } : {}
    if (action === 'send') {
      const message = { id: parsed.data.requestId, body: parsed.data.reply, author: 'owner' as const, createdAt: new Date().toISOString() }
      // Append and deduplicate in one statement so retries and concurrent sends keep the full history.
      await db.update(shareFeedback).set({ replyMessages: sql`json_insert(${shareFeedback.replyMessages}, '$[#]', json(${JSON.stringify(message)}))` })
        .where(and(condition, sql`NOT EXISTS (SELECT 1 FROM json_each(${shareFeedback.replyMessages}) WHERE json_extract(value, '$.id') = ${message.id})`))
      const saved = await db.select().from(shareFeedback).where(condition).get()
      if (saved?.replyMessages.find(value => value.id === message.id)?.body !== message.body) return c.json({ error: 'This message ID was already used. Please send again.' }, 409)
    } else {
      if ((action === 'approve' || action === 'decline') && !row.suggestionItems || action === 'resolve' && row.suggestionItems) return c.json({ error: 'Choose the appropriate action for this comment or suggestion.' }, 400)
      const desired = action === 'approve' ? 'approved' : action === 'decline' ? 'declined' : action === 'resolve' ? 'resolved' : 'pending'
      if (row.reviewStatus !== desired) {
        if (action === 'reopen' ? row.reviewStatus === 'approved' : row.reviewStatus !== 'pending') return c.json({ error: 'This has already been reviewed. Reopen it before reviewing again.' }, 409)
        if (action === 'approve') {
          const content = await publicCollection(db, { userId: user.id, scope: 'closet', outfitId: null, token: null })
          if (feedbackView(row, content).suggestion?.unavailableItems) return c.json({ error: 'Some suggested pieces have been removed. This outfit cannot be approved.' }, 409)
          await approveSuggestion(c.env.DB, row, message)
        } else {
          await db.update(shareFeedback).set({ reviewStatus: desired, reviewedAt: action === 'reopen' ? null : new Date(), ...replyFields })
            .where(and(condition, eq(shareFeedback.reviewStatus, row.reviewStatus)))
        }
      } else if (parsed.data.reply !== undefined) {
        await db.update(shareFeedback).set(replyFields).where(and(condition, eq(shareFeedback.reviewStatus, desired)))
      }
      const current = await db.select().from(shareFeedback).where(condition).get()
      if (!current || current.reviewStatus !== desired) return c.json({ error: 'The comment or its pieces changed. Refresh and try again.' }, 409)
    }
    const updated = await db.select().from(shareFeedback).where(condition).get()
    if (!updated) return c.json({ error: 'Comment not found' }, 404)
    const content = await publicCollection(db, { userId: user.id, scope: 'closet', outfitId: null, token: null })
    return c.json({ feedback: feedbackView(updated, content, true) })
  })
  router.delete('/share-feedback/:id', async (c) => {
    const user = await resolveUser(c)
    if (!user) return c.json({ error: 'Authentication required' }, 401)
    const row = await drizzle(c.env.DB).delete(shareFeedback).where(and(eq(shareFeedback.id, c.req.param('id')), eq(shareFeedback.userId, user.id))).returning({ id: shareFeedback.id }).get()
    return row ? c.json({ deleted: true }) : c.json({ error: 'Feedback not found' }, 404)
  })
  router.get('/shared/:token/feedback', async (c) => {
    const db = drizzle(c.env.DB)
    const link = await findLink(db, c.req.param('token'))
    if (!link) return c.json({ error: 'This link is no longer available.' }, 404)
    const content = await publicCollection(db, link)
    const targetType = z.enum(['gallery', 'item', 'outfit']).optional().safeParse(c.req.query('targetType'))
    const targetId = c.req.query('targetId')
    if (!targetType.success || (targetType.data && targetType.data !== 'gallery' && !targetId) || targetId && !targetType.data) return c.json({ error: 'Choose a shared item or outfit.' }, 400)
    const page = await feedbackPage(db, link.userId, link.id, c.req.query('before'), targetType.data ? { type: targetType.data, ...(targetType.data !== 'gallery' ? { id: targetId } : {}) } : undefined, 'pending')
    const visible = page.rows.filter(row => visibleFeedback(row, content))
    return c.json({ feedback: visible.map((row) => feedbackView(row, content)), nextCursor: page.nextCursor, feedbackEnabled: link.feedbackEnabled })
  })
  router.post('/shared/:token/feedback/:id/replies', bodyLimit({ maxSize: 8192 }), async (c) => {
    const db = drizzle(c.env.DB)
    const link = await findLink(db, c.req.param('token'))
    if (!link) return c.json({ error: 'This link is no longer available.' }, 404)
    if (!link.feedbackEnabled) return c.json({ error: 'The owner has closed visitor feedback.' }, 403)
    const parsed = z.object({ requestId: z.uuid(), authorName: z.string().trim().min(1).max(60), body: z.string().trim().min(1).max(2000) }).strict().safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: 'Add your name and a reply of up to 2000 characters.' }, 400)
    const condition = and(eq(shareFeedback.id, c.req.param('id')), eq(shareFeedback.shareLinkId, link.id), eq(shareFeedback.userId, link.userId))
    const row = await db.select().from(shareFeedback).where(condition).get()
    const content = await publicCollection(db, link)
    if (!row || !visibleFeedback(row, content)) return c.json({ error: 'This conversation is no longer available.' }, 404)
    const message = { id: parsed.data.requestId, body: parsed.data.body, author: 'visitor' as const, authorName: parsed.data.authorName, createdAt: new Date().toISOString() }
    await db.update(shareFeedback).set({ replyMessages: sql`json_insert(${shareFeedback.replyMessages}, '$[#]', json(${JSON.stringify(message)}))` })
      .where(and(condition, eq(shareFeedback.reviewStatus, 'pending'),
        sql`EXISTS (SELECT 1 FROM share_links WHERE id=${link.id} AND token=${link.token} AND feedback_enabled=1 AND updated_at=${link.updatedAt.getTime()} AND scope=${link.scope})`,
        sql`NOT EXISTS (SELECT 1 FROM json_each(${shareFeedback.replyMessages}) WHERE json_extract(value, '$.id') = ${message.id})`))
    const updated = await db.select().from(shareFeedback).where(condition).get()
    if (!updated || updated.reviewStatus !== 'pending') return c.json({ error: 'This conversation is no longer available.' }, 404)
    const saved = updated.replyMessages.find(value => value.id === message.id)
    if (!saved) return c.json({ error: 'Sharing settings changed. Refresh before replying.' }, 409)
    if (saved.body !== message.body || saved.author !== 'visitor' || saved.authorName !== message.authorName) return c.json({ error: 'This message ID was already used. Send a new reply.' }, 409)
    return c.json({ feedback: feedbackView(updated, content) }, 201)
  })
  router.post('/shared/:token/feedback', bodyLimit({ maxSize: 8192 }), async (c) => {
    const db = drizzle(c.env.DB)
    const link = await findLink(db, c.req.param('token'))
    if (!link) return c.json({ error: 'This link is no longer available.' }, 404)
    if (!link.feedbackEnabled) return c.json({ error: 'The owner has closed visitor feedback.' }, 403)
    const parsed = feedbackSchema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: 'Add your name, a comment, and valid shared pieces.' }, 400)
    const data = parsed.data
    const content = await publicCollection(db, link)
    const pieces = collectionPieces(content)
    if (data.targetType === 'item' && !pieces.has(data.targetId!) || data.targetType === 'outfit' && !content.outfits.some((look) => look.id === data.targetId)) return c.json({ error: 'This item or outfit is not shared here.' }, 400)
    if (data.suggestion) {
      const ids = new Set<string>(); const slots = new Set<string>()
      for (const item of data.suggestion.items) {
        if (!pieces.has(item.itemId) || ids.has(item.itemId) || SINGLE_SLOT_OUTFIT_ROLES.has(item.role) && slots.has(item.role)) return c.json({ error: 'Choose shared pieces, with one piece in each outfit slot.' }, 400)
        ids.add(item.itemId); slots.add(item.role)
      }
    }
    await db.insert(shareFeedback).values({
      id: crypto.randomUUID(), userId: link.userId, shareLinkId: link.id, requestId: data.requestId,
      authorName: data.authorName, body: data.body, targetType: data.targetType, targetId: data.targetId ?? null,
      suggestionName: data.suggestion?.name ?? null, suggestionItems: data.suggestion?.items ?? null,
    }).onConflictDoNothing({ target: [shareFeedback.shareLinkId, shareFeedback.requestId] }).run()
    const submitted = await db.select({ id: shareFeedback.id }).from(shareFeedback).where(and(eq(shareFeedback.shareLinkId, link.id), eq(shareFeedback.requestId, data.requestId))).get()
    return c.json({ submitted: true, feedbackId: submitted!.id }, 201)
  })

  router.get('/share-links', async (c) => {
    const user = await resolveUser(c)
    if (!user) return c.json({ error: 'Authentication required' }, 401)
    const links = await drizzle(c.env.DB).select().from(shareLinks).where(eq(shareLinks.userId, user.id)).orderBy(desc(shareLinks.createdAt))
    return c.json({ links: links.map(managementLink) })
  })
  router.post('/share-links', bodyLimit({ maxSize: 4096 }), async (c) => {
    const user = await resolveUser(c)
    if (!user) return c.json({ error: 'Authentication required' }, 401)
    const parsed = createSchema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: 'Check your sharing selection.' }, 400)
    const data = parsed.data
    const db = drizzle(c.env.DB)
    if (data.scope === 'outfit') {
      const outfit = await db.select({ id: outfits.id }).from(outfits).where(and(eq(outfits.id, data.outfitId!), eq(outfits.userId, user.id))).get()
      if (!outfit) return c.json({ error: 'Outfit not found' }, 404)
    }
    const target = data.scope === 'outfit' ? 'outfit:' + data.outfitId : 'gallery'
    await db.insert(shareLinks).values({
      id: crypto.randomUUID(), userId: user.id, token: newToken(), target, scope: data.scope, outfitId: data.outfitId ?? null,
      ...sharingIdentity(user.name), caption: '', feedbackEnabled: data.feedbackEnabled ?? true, anonymous: data.anonymous ?? false,
    }).onConflictDoNothing({ target: [shareLinks.userId, shareLinks.target] }).run()
    const link = await db.select().from(shareLinks).where(and(eq(shareLinks.userId, user.id), eq(shareLinks.target, target))).get()
    return c.json({ link: managementLink(link!) }, 201)
  })
  router.patch('/share-links/:id', bodyLimit({ maxSize: 4096 }), async (c) => {
    const user = await resolveUser(c)
    if (!user) return c.json({ error: 'Authentication required' }, 401)
    const parsed = updateSchema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: 'Check your sharing details.' }, 400)
    const { rotate, ...fields } = parsed.data
    const db = drizzle(c.env.DB)
    const existing = await db.select().from(shareLinks).where(and(eq(shareLinks.id, c.req.param('id')), eq(shareLinks.userId, user.id))).get()
    if (!existing) return c.json({ error: 'Link not found' }, 404)
    if (fields.scope && existing.scope === 'outfit') return c.json({ error: 'An outfit link can only share its saved outfit.' }, 400)
    const link = await db.update(shareLinks).set({
      ...fields, ...(rotate ? { token: newToken() } : {}), updatedAt: new Date(),
    }).where(and(eq(shareLinks.id, c.req.param('id')), eq(shareLinks.userId, user.id))).returning().get()
    if (!link) return c.json({ error: 'Link not found' }, 404)
    return c.json({ link: managementLink(link) })
  })
  router.delete('/share-links/:id', async (c) => {
    const user = await resolveUser(c)
    if (!user) return c.json({ error: 'Authentication required' }, 401)
    const link = await drizzle(c.env.DB).delete(shareLinks)
      .where(and(eq(shareLinks.id, c.req.param('id')), eq(shareLinks.userId, user.id))).returning({ id: shareLinks.id }).get()
    if (!link) return c.json({ error: 'Link not found' }, 404)
    return c.json({ revoked: true })
  })
  router.get('/shared/:token', async (c) => {
    const db = drizzle(c.env.DB)
    const link = await findLink(db, c.req.param('token'))
    if (!link) return c.json({ error: 'This collection is unavailable.' }, 404)
    const content = await publicCollection(db, link)
    const outfit = link.scope === 'outfit' ? content.outfits[0] : null
    const owner = link.anonymous ? null : await db.select({ name: users.name }).from(users).where(eq(users.id, link.userId)).get()
    const identity = link.anonymous ? { title: 'Shared Sardrobe', displayName: '' } : sharingIdentity(owner?.name)
    return c.json({ feedbackEnabled: link.feedbackEnabled, scope: link.scope, ...identity, title: outfit?.name ?? identity.title, caption: outfit?.description ?? '', ...content })
  })
  router.get('/shared/:token/media/:id', async (c) => {
    const db = drizzle(c.env.DB)
    const link = await findLink(db, c.req.param('token'))
    if (!link) return c.json({ error: 'Media not found' }, 404)
    const media = await db.select({ objectKey: wardrobeItemMedia.objectKey, itemId: wardrobeItemMedia.itemId }).from(wardrobeItemMedia)
      .innerJoin(wardrobeItems, and(eq(wardrobeItems.id, wardrobeItemMedia.itemId), eq(wardrobeItems.userId, link.userId)))
      .where(and(eq(wardrobeItemMedia.id, c.req.param('id')), eq(wardrobeItemMedia.userId, link.userId), eq(wardrobeItemMedia.kind, 'cutout'))).get()
    if (!media) return c.json({ error: 'Media not found' }, 404)
    if (link.scope !== 'closet' && link.scope !== 'wardrobe') {
      const included = await db.select({ id: outfitItems.id }).from(outfitItems)
        .innerJoin(outfits, and(eq(outfits.id, outfitItems.outfitId), eq(outfits.userId, link.userId)))
        .where(and(eq(outfitItems.userId, link.userId), eq(outfitItems.itemId, media.itemId),
          link.scope === 'outfit' ? eq(outfitItems.outfitId, link.outfitId!) : undefined)).limit(1).get()
      if (!included) return c.json({ error: 'Media not found' }, 404)
    }
    const object = await c.env.WARDROBE_MEDIA.get(media.objectKey)
    if (!object) return c.json({ error: 'Media not found' }, 404)
    return new Response(object.body, { headers: {
      'Content-Type': 'image/webp', 'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'X-Content-Type-Options': 'nosniff',
    } })
  })
  return router
}
