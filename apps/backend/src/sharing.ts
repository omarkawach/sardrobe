import { outfitItems, outfits, shareLinks, wardrobeItemMedia, wardrobeItems } from '@sardrobe/data-ops'
import { and, asc, desc, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/d1'
import { Hono, type MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import type { BackendAppOptions, BackendBindings } from './index'

type ShareLink = typeof shareLinks.$inferSelect
type Database = ReturnType<typeof drizzle>
const details = {
  title: z.string().trim().min(1).max(80),
  displayName: z.string().trim().min(1).max(60),
  caption: z.string().trim().max(280),
}
const createSchema = z.object({
  ...details,
  scope: z.enum(['closet', 'wardrobe', 'outfits', 'outfit']),
  outfitId: z.string().trim().min(1).max(128).optional(),
}).strict().refine((value) => (value.scope === 'outfit') === Boolean(value.outfitId))
const updateSchema = z.object({
  title: details.title.optional(), displayName: details.displayName.optional(),
  caption: details.caption.optional(), rotate: z.boolean().optional(),
  scope: z.enum(['closet', 'wardrobe', 'outfits']).optional(),
}).strict().refine((value) => Object.keys(value).length > 0)

function newToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
function managementLink(link: ShareLink) {
  return {
    id: link.id, scope: link.scope, outfitId: link.outfitId,
    title: link.title, displayName: link.displayName, caption: link.caption,
    path: '/s/' + link.token, createdAt: link.createdAt, updatedAt: link.updatedAt,
  }
}
async function findLink(db: Database, token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) return undefined
  return db.select().from(shareLinks).where(eq(shareLinks.token, token)).get()
}
const itemSelection = {
  id: wardrobeItems.id, name: wardrobeItems.name, category: wardrobeItems.category,
  subcategory: wardrobeItems.subcategory, color: wardrobeItems.color, description: wardrobeItems.description,
  mediaId: wardrobeItemMedia.id, width: wardrobeItemMedia.width, height: wardrobeItemMedia.height,
}
type PublicItemRow = { id: string; name: string; category: string; subcategory: string | null; color: string | null; description: string | null; mediaId: string | null; width: number | null; height: number | null }
function publicItem(row: PublicItemRow, token: string) {
  return {
    id: row.id, name: row.name, category: row.category, subcategory: row.subcategory, color: row.color, description: row.description,
    media: row.mediaId ? { url: '/api/shared/' + token + '/media/' + row.mediaId, width: row.width, height: row.height } : null,
  }
}

// Never serialize private models: notes, source, account and packing data stay private.
async function publicCollection(db: Database, link: ShareLink) {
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
    if (!parsed.success) return c.json({ error: 'Check the gallery name, displayed name, and sharing selection.' }, 400)
    const data = parsed.data
    const db = drizzle(c.env.DB)
    if (data.scope === 'outfit') {
      const outfit = await db.select({ id: outfits.id }).from(outfits).where(and(eq(outfits.id, data.outfitId!), eq(outfits.userId, user.id))).get()
      if (!outfit) return c.json({ error: 'Outfit not found' }, 404)
    }
    const target = data.scope === 'outfit' ? 'outfit:' + data.outfitId : 'gallery'
    await db.insert(shareLinks).values({
      id: crypto.randomUUID(), userId: user.id, token: newToken(), target, scope: data.scope, outfitId: data.outfitId ?? null,
      title: data.title, displayName: data.displayName, caption: data.caption,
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
    return c.json({ scope: link.scope, title: outfit?.name ?? link.title, displayName: link.displayName, caption: outfit?.description ?? (link.scope === 'outfit' ? '' : link.caption), ...content })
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
