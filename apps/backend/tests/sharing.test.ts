import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as Sentry from '@sentry/cloudflare'
import { createBackendApp, type AuthenticatedUser, type BackendBindings } from '../src/index'

const bindings = env as BackendBindings
const owner: AuthenticatedUser = { id: 'share-owner', name: 'Alex', email: 'private@example.test' }
const other: AuthenticatedUser = { id: 'share-other', name: 'Other', email: 'other@example.test' }
let currentUser: AuthenticatedUser | null = owner
const app = createBackendApp({ resolveUser: async () => currentUser, writeRateLimiter: { limit: async () => ({ success: true }) } })
const request = (path: string, method = 'GET', data?: unknown) => app.fetch(new Request('http://sardrobe.test' + path, {
  method, ...(data !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) } : {}),
}), bindings)
async function create(scope: 'closet' | 'wardrobe' | 'outfits' | 'outfit' = 'closet', outfitId?: string) {
  const response = await request('/api/share-links', 'POST', { scope, ...(outfitId ? { outfitId } : {}) })
  expect(response.status).toBe(201)
  return (await response.json() as { link: { id: string; path: string; scope: string } }).link
}
const publicPath = (path: string) => '/api/shared/' + path.split('/').at(-1)

beforeEach(async () => {
  currentUser = owner
  const now = Date.now()
  await bindings.DB.batch([owner, other].map((user) => bindings.DB.prepare(
    'INSERT INTO user (id,name,email,email_verified,created_at,updated_at) VALUES (?,?,?,?,?,?)',
  ).bind(user.id, user.name, user.email, 1, now, now)))
  for (const [id, userId] of [['top', owner.id], ['coat', owner.id], ['foreign', other.id]]) {
    await bindings.DB.prepare('INSERT INTO wardrobe_items (id,user_id,name,category,notes,description,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(id, userId, id, 'Tops', 'private wardrobe notes', 'Saved item description', 'owned', now, now).run()
    await bindings.DB.prepare('INSERT INTO wardrobe_item_media (id,item_id,user_id,object_key,content_type,byte_size) VALUES (?,?,?,?,?,?)')
      .bind('media-' + id, id, userId, 'cutouts/' + id, 'image/webp', 3).run()
    await bindings.WARDROBE_MEDIA.put('cutouts/' + id, new Uint8Array([1, 2, 3]), { httpMetadata: { contentType: 'image/webp' } })
  }
  await bindings.DB.batch([
    bindings.DB.prepare('INSERT INTO outfits (id,user_id,name,notes,source,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
      .bind('look', owner.id, 'The first look', 'private outfit notes', 'private source', 'draft', now, now),
    bindings.DB.prepare('INSERT INTO outfits (id,user_id,name,status,created_at,updated_at) VALUES (?,?,?,?,?,?)')
      .bind('foreign-look', other.id, 'Foreign look', 'draft', now, now),
  ])
  await bindings.DB.prepare('INSERT INTO outfit_items (id,outfit_id,item_id,user_id,role) VALUES (?,?,?,?,?)')
    .bind('look-top', 'look', 'top', owner.id, 'top').run()
})

describe('private share links', () => {
  it('requires owner authentication and rejects unsupported scopes and foreign outfits', async () => {
    currentUser = null
    expect((await request('/api/share-links')).status).toBe(401)
    expect((await request('/api/share-links', 'POST', { scope: 'closet' })).status).toBe(401)
    expect((await request('/api/share-links/unknown', 'PATCH', { rotate: true })).status).toBe(401)
    expect((await request('/api/share-links/unknown', 'DELETE')).status).toBe(401)
    currentUser = owner
    expect((await request('/api/share-links', 'POST', { scope: 'packing' })).status).toBe(400)
    expect((await request('/api/share-links', 'POST', { scope: 'closet', outfitId: 'look' })).status).toBe(400)
    expect((await request('/api/share-links', 'POST', { scope: 'outfit', outfitId: 'foreign-look' })).status).toBe(404)
  })

  it('creates unguessable links, keeps repeated creation idempotent, and isolates link management', async () => {
    const first = await create()
    expect(first.path).toMatch(/^\/s\/[a-f0-9]{64}$/)
    expect((await create()).path).toBe(first.path)
    const looks = await create('outfit', 'look')
    expect(looks.path).not.toBe(first.path)
    currentUser = other
    expect(await (await request('/api/share-links')).json()).toEqual({ links: [] })
    expect((await request('/api/share-links/' + first.id, 'PATCH', { rotate: true })).status).toBe(404)
    expect((await request('/api/share-links/' + first.id, 'DELETE')).status).toBe(404)
    currentUser = null
    expect((await request(publicPath(first.path))).status).toBe(200)
  })

  it('exposes only the chosen collection and public metadata, never account or private fields', async () => {
    const link = await create('wardrobe')
    await bindings.DB.prepare('UPDATE wardrobe_items SET season = ? WHERE id = ?').bind('Spring,Summer', 'top').run()
    currentUser = null
    const response = await request(publicPath(link.path))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    expect(response.headers.get('x-robots-tag')).toContain('noindex')
    const body = await response.json() as { items: Array<Record<string, unknown>>; outfits: unknown[] }
    expect(body.items.map((item) => item.id).sort()).toEqual(['coat', 'top'])
    expect(body.outfits).toEqual([])
    expect(body.items[0].description).toBe('Saved item description')
    expect(body.items.find(item => item.id === 'top')?.season).toBe('Spring,Summer')
    expect(Object.keys(body.items[0]).sort()).toEqual(['category', 'color', 'description', 'id', 'media', 'name', 'season', 'subcategory'])
    expect(JSON.stringify(body)).not.toMatch(/private|email|userId|notes|packing|objectKey|createdAt/)
    expect((await request('/api/wardrobe/items')).status).toBe(401)
    expect((await request('/api/shared/' + owner.id)).status).toBe(404)
    expect((await request('/api/shared/' + '0'.repeat(64))).status).toBe(404)
  })

  it('uses the current account name and ignores legacy gallery text', async () => {
    const link = await create()
    await bindings.DB.prepare('UPDATE share_links SET title = ?, display_name = ?, caption = ? WHERE id = ?')
      .bind('Old gallery', 'Old display name', 'Old caption', link.id).run()
    const read = async () => (await request(publicPath(link.path))).json()
    expect(await read()).toMatchObject({ title: "Alex's Sardrobe", displayName: 'Alex', caption: '' })
    await bindings.DB.prepare('UPDATE user SET name = ? WHERE id = ?').bind('Alex Morgan', owner.id).run()
    currentUser = null
    expect(await read()).toMatchObject({ title: "Alex Morgan's Sardrobe", displayName: 'Alex Morgan', caption: '' })
    currentUser = owner
    expect((await request('/api/share-links/' + link.id, 'PATCH', { title: 'Custom gallery' })).status).toBe(400)
  })

  it('persists anonymous sharing without exposing account identity for galleries or single outfits', async () => {
    const link = await create()
    expect((await (await request('/api/share-links')).json() as { links: Array<{ anonymous: boolean }> }).links[0].anonymous).toBe(false)
    expect((await request('/api/share-links/' + link.id, 'PATCH', { anonymous: 'true' })).status).toBe(400)
    expect((await request('/api/share-links/' + link.id, 'PATCH', { anonymous: true })).status).toBe(200)
    currentUser = null
    const anonymous = await (await request(publicPath(link.path))).json()
    expect(anonymous).toMatchObject({ title: 'Shared Sardrobe', displayName: '' })
    expect(JSON.stringify(anonymous)).not.toMatch(/Alex|private@example|share-owner/)
    currentUser = owner
    const rotated = await (await request('/api/share-links/' + link.id, 'PATCH', { rotate: true })).json() as { link: { path: string; anonymous: boolean } }
    expect(rotated.link.anonymous).toBe(true)
    expect(await (await request(publicPath(rotated.link.path))).json()).toMatchObject({ title: 'Shared Sardrobe', displayName: '' })
    await request('/api/share-links/' + link.id, 'PATCH', { anonymous: false })
    expect(await (await request(publicPath(rotated.link.path))).json()).toMatchObject({ title: "Alex's Sardrobe", displayName: 'Alex' })
    const single = await request('/api/share-links', 'POST', { scope: 'outfit', outfitId: 'look', anonymous: true })
    expect(single.status).toBe(201)
    const body = await single.json() as { link: { path: string; anonymous: boolean } }
    expect(body.link.anonymous).toBe(true)
    currentUser = null
    const outfit = await (await request(publicPath(body.link.path))).json()
    expect(outfit).toMatchObject({ title: 'The first look', displayName: '' })
    expect(JSON.stringify(outfit)).not.toMatch(/Alex|private@example|share-owner/)
  })

  it('shares wardrobe and outfits together only when both were selected', async () => {
    const link = await create('closet')
    await bindings.DB.prepare('UPDATE outfits SET description = ? WHERE id = ?').bind('Saved outfit description', 'look').run()
    currentUser = null
    const body = await (await request(publicPath(link.path))).json() as { items: Array<{ id: string }>; outfits: Array<{ id: string; description: string }> }
    expect(body.items.map((item) => item.id).sort()).toEqual(['coat', 'top'])
    expect(body.outfits.map((outfit) => outfit.id)).toEqual(['look'])
    expect(body.outfits[0].description).toBe('Saved outfit description')
    expect(JSON.stringify(body)).not.toMatch(/private|email|userId|notes|packing|objectKey/)
  })

  it('changes the existing gallery scope without leaving a broader link active', async () => {
    const link = await create('closet')
    expect((await create('outfits')).path).toBe(link.path)
    expect((await request(publicPath(link.path) + '/media/media-coat')).status).toBe(200)
    const changed = await request('/api/share-links/' + link.id, 'PATCH', { scope: 'outfits' })
    expect(changed.status).toBe(200)
    expect((await changed.json() as { link: { path: string } }).link.path).toBe(link.path)
    currentUser = null
    const body = await (await request(publicPath(link.path))).json() as { items: unknown[]; outfits: unknown[] }
    expect(body.items).toEqual([])
    expect(body.outfits).toHaveLength(1)
    expect((await request(publicPath(link.path) + '/media/media-coat')).status).toBe(404)
    expect((await request(publicPath(link.path) + '/media/media-top')).status).toBe(200)
    currentUser = owner
    const single = await create('outfit', 'look')
    expect((await request('/api/share-links/' + single.id, 'PATCH', { scope: 'closet' })).status).toBe(400)
    expect((await request('/api/share-links/' + link.id, 'PATCH', { scope: 'wardrobe' })).status).toBe(200)
    expect((await request(publicPath(link.path) + '/media/media-coat')).status).toBe(200)
  })

  it.each(['outfit', 'outfits'] as const)('limits %s media to pieces actually in the shared looks', async (scope) => {
    const link = await create(scope, scope === 'outfit' ? 'look' : undefined)
    currentUser = null
    const path = publicPath(link.path)
    const response = await request(path)
    const body = await response.json() as { items: unknown[]; outfits: Array<{ id: string; items: Array<{ id: string }> }> }
    expect(body.items).toEqual([])
    expect(body.outfits.map((outfit) => outfit.id)).toEqual(['look'])
    expect(body.outfits[0].items.map((item) => item.id)).toEqual(['top'])
    expect(JSON.stringify(body)).not.toMatch(/private outfit|private source|private wardrobe|private description/)
    const image = await request(path + '/media/media-top')
    expect(image.status).toBe(200)
    expect(image.headers.get('cache-control')).toContain('no-store')
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
    expect((await request(path + '/media/media-coat')).status).toBe(404)
    expect((await request(path + '/media/media-foreign')).status).toBe(404)
    expect((await request('/api/wardrobe/media/media-top')).status).toBe(401)
  })

  it('invalidates both data and images immediately when a link is replaced or revoked', async () => {
    const link = await create()
    const original = publicPath(link.path)
    const replacement = await request('/api/share-links/' + link.id, 'PATCH', { rotate: true })
    expect(replacement.status).toBe(200)
    const updated = (await replacement.json() as { link: { path: string } }).link
    expect(updated.path).not.toBe(link.path)
    expect((await request(original)).status).toBe(404)
    expect((await request(original + '/media/media-top')).status).toBe(404)
    expect((await request(publicPath(updated.path))).status).toBe(200)
    expect((await request('/api/share-links/' + link.id, 'DELETE')).status).toBe(200)
    currentUser = null
    expect((await request(publicPath(updated.path))).status).toBe(404)
    expect((await request(publicPath(updated.path) + '/media/media-top')).status).toBe(404)
  })

  it('does not send query parameters or bearer tokens to diagnostics on a database failure', async () => {
    const link = await create()
    const token = link.path.split('/').at(-1)!
    const capture = vi.spyOn(Sentry, 'captureException').mockReturnValue('event-id')
    await bindings.DB.exec('ALTER TABLE share_links RENAME TO temporarily_hidden_links')
    try {
      currentUser = null
      expect((await request(publicPath(link.path))).status).toBe(500)
      expect(capture).toHaveBeenCalledOnce()
      const [error, context] = capture.mock.calls[0]
      expect(error).toBeInstanceOf(Error)
      expect((error as Error).message).toBe('Sharing request failed')
      expect(JSON.stringify(context)).not.toContain(token)
    } finally {
      await bindings.DB.exec('ALTER TABLE temporarily_hidden_links RENAME TO share_links')
      capture.mockRestore()
    }
  })

  it('keeps shared collections current and removes links when their outfit or owner disappears', async () => {
    const closet = await create()
    const look = await create('outfit', 'look')
    await bindings.DB.prepare('UPDATE wardrobe_items SET name = ? WHERE id = ?').bind('Updated top', 'top').run()
    expect(JSON.stringify(await (await request(publicPath(closet.path))).json())).toContain('Updated top')
    expect((await request('/api/outfits/look', 'DELETE')).status).toBe(200)
    expect((await request(publicPath(look.path))).status).toBe(404)
    await bindings.DB.prepare('DELETE FROM user WHERE id = ?').bind(owner.id).run()
    expect((await request(publicPath(closet.path))).status).toBe(404)
  })
})


const comment = (fields: Record<string, unknown> = {}) => ({ requestId: crypto.randomUUID(), authorName: 'Sam', body: 'Try this with the jacket.', targetType: 'gallery', ...fields })
const suggestion = (itemId = 'top') => ({ name: 'Work outfit', items: [{ itemId, role: 'top', x: .5, y: .4, scale: 1, rotation: 0, zIndex: 300 }] })

describe('visitor feedback', () => {
  it('accepts anonymous comments and outfit suggestions, keeps retries idempotent, and gives the owner an inbox', async () => {
    const link = await create()
    const path = publicPath(link.path) + '/feedback'
    currentUser = null
    const data = comment()
    expect((await request(path, 'POST', data)).status).toBe(201)
    expect((await request(path, 'POST', data)).status).toBe(201)
    expect((await request(path, 'POST', comment({ targetType: 'item', targetId: 'top' }))).status).toBe(201)
    expect((await request(path, 'POST', comment({ targetType: 'outfit', targetId: 'look' }))).status).toBe(201)
    expect((await request(path, 'POST', comment({ suggestion: suggestion() }))).status).toBe(201)
    const publicPage = await (await request(path)).json() as { feedback: Array<{ authorName: string; suggestion: { items: Array<{ id: string }> } | null }> }
    expect(publicPage.feedback).toHaveLength(4)
    expect(publicPage.feedback.every((entry) => entry.authorName === 'Sam')).toBe(true)
    expect((await (await request(path + '?targetType=gallery')).json() as { feedback: unknown[] }).feedback).toHaveLength(2)
    expect(publicPage.feedback.find((entry) => entry.suggestion)?.suggestion?.items[0].id).toBe('top')
    expect(JSON.stringify(publicPage)).not.toMatch(/private|email|userId|objectKey|notes|requestId|shareLinkId/)
    expect((await (await request(path + '?targetType=item&targetId=top')).json() as { feedback: unknown[] }).feedback).toHaveLength(1)
    expect((await request('/api/share-feedback')).status).toBe(401)
    currentUser = owner
    expect((await (await request('/api/share-feedback')).json() as { feedback: unknown[] }).feedback).toHaveLength(4)
    currentUser = other
    expect((await (await request('/api/share-feedback')).json() as { feedback: unknown[] }).feedback).toEqual([])
  })

  it('rejects foreign, hidden, duplicate and malformed pieces and targets', async () => {
    const link = await create('outfit', 'look')
    const path = publicPath(link.path) + '/feedback'
    currentUser = null
    for (const fields of [
      { targetType: 'item', targetId: 'coat' }, { targetType: 'outfit', targetId: 'foreign-look' },
      { suggestion: suggestion('foreign') }, { suggestion: suggestion('coat') },
      { suggestion: { name: 'Duplicate', items: [...suggestion().items, ...suggestion().items] } },
      { targetType: 'gallery', targetId: 'top' }, { targetType: 'item' }, { body: '   ' },
      { authorName: 'x'.repeat(61) }, { body: 'x'.repeat(2001) }, { userId: other.id },
      { suggestion: { ...suggestion(), items: [{ ...suggestion().items[0], x: 99 }] } },
    ]) expect((await request(path, 'POST', comment(fields))).status).toBe(400)
    expect((await request(path, 'POST', comment({ body: 'x'.repeat(9000) }))).status).toBe(413)
    const crossOrigin = await app.fetch(new Request('http://sardrobe.test' + path, { method: 'POST', headers: { origin: 'https://another-site.test', 'content-type': 'application/json' }, body: JSON.stringify(comment()) }), bindings)
    expect(crossOrigin.status).toBe(403)
    expect((await app.fetch(new Request('http://sardrobe.test' + path, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(comment()) }), bindings)).status).toBe(415)
    expect((await app.fetch(new Request('https://sardrobe-backend.internal' + path, { method: 'POST', headers: { origin: 'https://sardrobe.test', 'x-forwarded-host': 'sardrobe.test', 'x-forwarded-proto': 'https', 'content-type': 'application/json' }, body: JSON.stringify(comment()) }), bindings)).status).toBe(201)
    expect((await request('/api/shared/' + '0'.repeat(64) + '/feedback', 'POST', comment())).status).toBe(404)
    const limited = createBackendApp({ resolveUser: async () => null, writeRateLimiter: { limit: async () => ({ success: false }) } })
    expect((await limited.fetch(new Request('http://sardrobe.test' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(comment()) }), bindings)).status).toBe(429)
  })

  it('hides feedback outside a narrowed scope while keeping it available to its owner', async () => {
    const link = await create()
    const path = publicPath(link.path) + '/feedback'
    await request(path, 'POST', comment({ targetType: 'item', targetId: 'coat' }))
    await request(path, 'POST', comment({ suggestion: suggestion('coat') }))
    await request('/api/share-links/' + link.id, 'PATCH', { scope: 'outfits' })
    currentUser = null
    expect((await (await request(path)).json() as { feedback: unknown[] }).feedback).toEqual([])
    expect((await (await request(path + '?targetType=item&targetId=coat')).json() as { feedback: unknown[] }).feedback).toEqual([])
    currentUser = owner
    expect((await (await request('/api/share-feedback')).json() as { feedback: unknown[] }).feedback).toHaveLength(2)
  })

  it('lets only the owner close submissions and moderate feedback', async () => {
    const link = await create()
    const path = publicPath(link.path) + '/feedback'
    await request(path, 'POST', comment())
    const row = (await (await request('/api/share-feedback')).json() as { feedback: Array<{ id: string }> }).feedback[0]
    await request('/api/share-links/' + link.id, 'PATCH', { feedbackEnabled: false })
    currentUser = null
    expect((await request(path, 'POST', comment())).status).toBe(403)
    expect((await (await request(path)).json() as { feedback: unknown[] }).feedback).toHaveLength(1)
    expect((await request('/api/share-feedback/' + row.id, 'DELETE')).status).toBe(401)
    currentUser = other
    expect((await request('/api/share-feedback/' + row.id, 'DELETE')).status).toBe(404)
    currentUser = owner
    expect((await request('/api/share-feedback/' + row.id, 'DELETE')).status).toBe(200)
    expect((await (await request(path)).json() as { feedback: unknown[] }).feedback).toHaveLength(0)
  })

  it('preserves owner feedback through rotation and revocation and removes it with the account', async () => {
    const link = await create()
    const path = publicPath(link.path) + '/feedback'
    await request(path, 'POST', comment())
    const rotated = await (await request('/api/share-links/' + link.id, 'PATCH', { rotate: true })).json() as { link: { path: string } }
    expect((await request(path)).status).toBe(404)
    expect((await request(path, 'POST', comment())).status).toBe(404)
    expect((await (await request(publicPath(rotated.link.path) + '/feedback')).json() as { feedback: unknown[] }).feedback).toHaveLength(1)
    await request('/api/share-links/' + link.id, 'DELETE')
    const fresh = await create()
    expect((await (await request(publicPath(fresh.path) + '/feedback')).json() as { feedback: unknown[] }).feedback).toEqual([])
    expect((await (await request('/api/share-feedback')).json() as { feedback: unknown[] }).feedback).toHaveLength(1)
    await bindings.DB.prepare('DELETE FROM user WHERE id = ?').bind(owner.id).run()
    expect((await bindings.DB.prepare('SELECT count(*) AS total FROM share_feedback').first<{ total: number }>())?.total).toBe(0)
  })

  it('paginates feedback without losing entries that share a timestamp', async () => {
    const link = await create()
    const path = publicPath(link.path) + '/feedback'
    for (let index = 0; index < 32; index++) await request(path, 'POST', comment({ body: 'Comment ' + index }))
    await bindings.DB.prepare('UPDATE share_feedback SET created_at = ?').bind(Date.now()).run()
    const first = await (await request(path)).json() as { feedback: Array<{ id: string }>; nextCursor: string }
    expect(first.feedback).toHaveLength(30)
    // Moderating the page's final entry must not make the next page repeat.
    await request('/api/share-feedback/' + first.feedback[29].id, 'DELETE')
    const second = await (await request(path + '?before=' + first.nextCursor)).json() as { feedback: Array<{ id: string }>; nextCursor: null }
    expect(second.feedback).toHaveLength(2)
    expect(second.nextCursor).toBeNull()
    expect(new Set([...first.feedback, ...second.feedback].map((row) => row.id)).size).toBe(32)
  })
})

async function submitForReview(fields: Record<string, unknown> = {}) {
  const link = await create()
  await request(publicPath(link.path) + '/feedback', 'POST', comment(fields))
  const page = await (await request('/api/share-feedback')).json() as { feedback: Array<{ id: string }> }
  return { id: page.feedback[0].id, link, path: publicPath(link.path) + '/feedback' }
}
const review = (id: string, action: string, fields: Record<string, unknown> = {}) => request('/api/share-feedback/' + id, 'PATCH', { action, ...fields, ...(typeof fields.reply === 'string' && action !== 'reply' && !fields.requestId ? { requestId: crypto.randomUUID() } : {}) })

describe('visitor conversation replies', () => {
  it('keeps visitor and owner replies in one immutable thread and deduplicates retries', async () => {
    const entry = await submitForReview({ targetType: 'item', targetId: 'top' })
    const path = entry.path + '/' + entry.id + '/replies'
    const message = { requestId: crypto.randomUUID(), authorName: 'Stylist', body: 'Would you wear it with the jacket open?' }
    currentUser = null
    const responses = await Promise.all([request(path, 'POST', message), request(path, 'POST', message)])
    expect(responses.map(response => response.status)).toEqual([201, 201])
    expect((await request(path, 'POST', { ...message, body: 'Changed text' })).status).toBe(409)
    expect((await request(path, 'POST', { ...message, requestId: crypto.randomUUID(), author: 'owner' })).status).toBe(400)
    currentUser = owner
    await review(entry.id, 'send', { requestId: crypto.randomUUID(), reply: 'Yes, I will try that.' })
    currentUser = null
    await request(path, 'POST', { ...message, requestId: crypto.randomUUID(), body: 'Then compare it with the long skirt.' })
    const page = await (await request(entry.path)).json() as { feedback: Array<{ id: string; replies: Array<{ author: string; authorName?: string; body: string }> }> }
    expect(page.feedback).toHaveLength(1)
    expect(page.feedback[0].id).toBe(entry.id)
    expect(page.feedback[0].replies.map(reply => reply.author)).toEqual(['visitor', 'owner', 'visitor'])
    expect(page.feedback[0].replies[0]).toMatchObject({ authorName: 'Stylist', body: message.body })
    expect(page.feedback[0].replies[1].body).toBe('Yes, I will try that.')
  })

  it('enforces the current link, scope, feedback setting, origin and review state for every reply', async () => {
    const entry = await submitForReview({ targetType: 'item', targetId: 'coat' })
    const path = entry.path + '/' + entry.id + '/replies'
    const payload = () => ({ requestId: crypto.randomUUID(), authorName: 'Stylist', body: 'Another thought.' })
    const otherLink = await create('outfit', 'look')
    expect((await request(publicPath(otherLink.path) + '/feedback/' + entry.id + '/replies', 'POST', payload())).status).toBe(404)
    expect((await app.fetch(new Request('http://sardrobe.test' + path, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://other.test' }, body: JSON.stringify(payload()) }), bindings)).status).toBe(403)
    await request('/api/share-links/' + entry.link.id, 'PATCH', { feedbackEnabled: false })
    expect((await request(path, 'POST', payload())).status).toBe(403)
    await request('/api/share-links/' + entry.link.id, 'PATCH', { feedbackEnabled: true, scope: 'outfits' })
    expect((await request(path, 'POST', payload())).status).toBe(404)
    await request('/api/share-links/' + entry.link.id, 'PATCH', { scope: 'closet' })
    await review(entry.id, 'resolve')
    expect((await request(path, 'POST', payload())).status).toBe(404)
    await review(entry.id, 'reopen')
    expect((await request(path, 'POST', payload())).status).toBe(201)
    await request('/api/share-links/' + entry.link.id, 'PATCH', { rotate: true })
    expect((await request(path, 'POST', payload())).status).toBe(404)
  })
})

describe('owner comment review', () => {
  it('restricts replies and review actions to the owner and validates the action for each entry', async () => {
    const entry = await submitForReview()
    currentUser = null
    expect((await review(entry.id, 'resolve')).status).toBe(401)
    expect((await request('/api/share-feedback/summary')).status).toBe(401)
    currentUser = other
    expect((await review(entry.id, 'send', { reply: 'Hijacked' })).status).toBe(404)
    expect(await (await request('/api/share-feedback/summary')).json()).toEqual({ pending: 0 })
    currentUser = owner
    expect((await review(entry.id, 'approve')).status).toBe(400)
    expect((await review(entry.id, 'decline')).status).toBe(400)
    expect((await review(entry.id, 'send', { reply: 'x'.repeat(2001) })).status).toBe(400)
    expect((await review(entry.id, 'resolve', { userId: other.id })).status).toBe(400)
    expect((await request('/api/share-feedback?status=unknown')).status).toBe(400)
    expect((await request(entry.path, 'POST', comment({ reviewStatus: 'approved' }))).status).toBe(400)
  })

  it('appends owner messages without losing legacy replies and deduplicates concurrent retries', async () => {
    const entry = await submitForReview()
    const requestId = crypto.randomUUID()
    currentUser = other
    expect((await review(entry.id, 'send', { requestId, reply: 'Not mine' })).status).toBe(404)
    currentUser = owner
    expect((await review(entry.id, 'send', { requestId, reply: '' })).status).toBe(400)
    expect((await review(entry.id, 'send', { requestId: 'bad', reply: 'Hello' })).status).toBe(400)
    await bindings.DB.prepare('UPDATE share_feedback SET owner_reply=?,replied_at=? WHERE id=?').bind('Original reply', Date.now(), entry.id).run()
    expect((await review(entry.id, 'reply', { reply: 'Changed legacy text' })).status).toBe(400)
    expect((await review(entry.id, 'reply', { reply: '' })).status).toBe(400)
    const responses = await Promise.all([
      review(entry.id, 'send', { requestId, reply: 'Another thought' }),
      review(entry.id, 'send', { requestId, reply: 'Another thought' }),
      review(entry.id, 'send', { requestId: crypto.randomUUID(), reply: 'A third message' }),
    ])
    expect(responses.map(response => response.status)).toEqual([200, 200, 200])
    expect((await review(entry.id, 'send', { requestId, reply: 'Changed payload' })).status).toBe(409)
    const saved = await (await request('/api/share-feedback/' + entry.id)).json() as { feedback: { replies: Array<{ id: string; body: string }> } }
    expect(saved.feedback.replies).toHaveLength(3)
    expect(saved.feedback.replies.map(message => message.body)).toEqual(expect.arrayContaining(['Original reply', 'Another thought', 'A third message']))
    expect(saved.feedback.replies.filter(message => message.id === requestId)).toHaveLength(1)
    const visible = await (await request(entry.path)).json() as { feedback: Array<{ replies: Array<{ body: string }> }> }
    expect(visible.feedback[0].replies).toEqual(saved.feedback.replies)
    await request('/api/share-feedback/' + entry.id, 'DELETE')
    expect((await request('/api/share-feedback/' + entry.id)).status).toBe(404)
  })

  it('persists owner replies, resolves and reopens general comments, and updates the review count', async () => {
    const entry = await submitForReview()
    expect(await (await request('/api/share-feedback/summary')).json()).toEqual({ pending: 1 })
    expect((await review(entry.id, 'send', { reply: 'Thanks. I will try the jacket.' })).status).toBe(200)
    expect((await review(entry.id, 'resolve')).status).toBe(200)
    expect((await review(entry.id, 'resolve')).status).toBe(200)
    expect(await (await request('/api/share-feedback/summary')).json()).toEqual({ pending: 0 })
    expect((await (await request('/api/share-feedback?status=pending')).json() as { feedback: unknown[] }).feedback).toEqual([])
    currentUser = null
    const page = await (await request(entry.path)).json() as { feedback: Array<{ ownerReply: string; reviewStatus: string; repliedAt: string; reviewedAt: string; approvedOutfitId?: string }> }
    expect(page.feedback).toEqual([])
    currentUser = owner
    const archived = await (await request('/api/share-feedback/' + entry.id)).json() as { feedback: { replies: Array<{ body: string; createdAt: string }>; reviewStatus: string; reviewedAt: string } }
    expect(archived.feedback.replies[0].body).toBe('Thanks. I will try the jacket.')
    expect(archived.feedback.reviewStatus).toBe('resolved')
    expect(archived.feedback.replies[0].createdAt).toBeTruthy()
    expect(archived.feedback.reviewedAt).toBeTruthy()
    await request('/api/share-links/' + entry.link.id, 'DELETE')
    expect((await review(entry.id, 'reopen')).status).toBe(200)
    expect((await review(entry.id, 'reply', { reply: '' })).status).toBe(400)
    const ownerPage = await (await request('/api/share-feedback?status=pending')).json() as { feedback: Array<{ replies: Array<{ body: string }>; reviewStatus: string }> }
    expect(ownerPage.feedback[0].replies[0].body).toBe('Thanks. I will try the jacket.')
    expect(ownerPage.feedback[0].reviewStatus).toBe('pending')
  })

  it('returns safe thread context and atomically saves replies with decisions', async () => {
    const entry = await submitForReview({ targetType: 'item', targetId: 'top' })
    const thread = await (await request('/api/share-feedback/' + entry.id)).json()
    expect(thread).toMatchObject({ feedback: { context: { id: 'top', name: 'top', description: 'Saved item description' } } })
    expect(JSON.stringify(thread)).not.toMatch(/private|email|userId|notes|objectKey/)
    currentUser = other
    expect((await request('/api/share-feedback/' + entry.id)).status).toBe(404)
    currentUser = owner
    const resolved = await review(entry.id, 'resolve', { reply: 'Thanks, I will try that.' })
    expect(resolved.status).toBe(200)
    expect(await resolved.json()).toMatchObject({ feedback: { reviewStatus: 'resolved', replies: [{ body: 'Thanks, I will try that.' }] } })
    expect((await review(entry.id, 'decline', { reply: 'Should not be saved.' })).status).toBe(400)
    expect(await (await request('/api/share-feedback/' + entry.id)).json()).toMatchObject({ feedback: { replies: [{ body: 'Thanks, I will try that.' }] } })
    const suggested = await submitForReview({ suggestion: suggestion() })
    expect(await (await review(suggested.id, 'approve', { reply: 'Saved this outfit.' })).json()).toMatchObject({ feedback: { reviewStatus: 'approved', replies: [{ body: 'Saved this outfit.' }], approvedOutfitId: suggested.id } })
  })

  it('atomically approves a suggestion once even when approval requests race or are retried', async () => {
    const entry = await submitForReview({ suggestion: suggestion() })
    const responses = await Promise.all([review(entry.id, 'approve'), review(entry.id, 'approve')])
    expect(responses.map((response) => response.status)).toEqual([200, 200])
    const approved = await responses[0].json() as { feedback: { reviewStatus: string; approvedOutfitId: string } }
    expect(approved.feedback.reviewStatus).toBe('approved')
    expect(approved.feedback.approvedOutfitId).toBe(entry.id)
    expect((await review(entry.id, 'approve')).status).toBe(200)
    expect((await review(entry.id, 'decline')).status).toBe(409)
    expect((await review(entry.id, 'reopen')).status).toBe(409)
    const saved = await (await request('/api/outfits/' + entry.id)).json() as { outfit: { name: string; description: string; items: Array<{ id: string; x: number; scale: number }> } }
    expect(saved.outfit.name).toBe('Work outfit')
    expect(saved.outfit.description).toBe('Try this with the jacket.')
    expect(saved.outfit.items).toHaveLength(1)
    expect(saved.outfit.items[0]).toMatchObject({ id: 'top', x: .5, scale: 1 })
    expect(await bindings.DB.prepare('SELECT count(*) AS total FROM outfits WHERE user_id=?').bind(owner.id).first()).toEqual({ total: 2 })
    expect(await (await request('/api/share-feedback/summary')).json()).toEqual({ pending: 0 })
    expect((await request('/api/outfits/' + entry.id, 'DELETE')).status).toBe(200)
    const afterDelete = await (await review(entry.id, 'approve')).json() as { feedback: { reviewStatus: string; approvedOutfitId: null } }
    expect(afterDelete.feedback).toMatchObject({ reviewStatus: 'approved', approvedOutfitId: null })
    expect((await request('/api/outfits/' + entry.id)).status).toBe(404)
  })

  it('declines without saving, supports reconsideration, and prevents approval of removed pieces', async () => {
    const entry = await submitForReview({ suggestion: suggestion() })
    expect((await review(entry.id, 'resolve')).status).toBe(400)
    expect((await review(entry.id, 'decline')).status).toBe(200)
    expect((await review(entry.id, 'decline')).status).toBe(200)
    expect((await request('/api/outfits/' + entry.id)).status).toBe(404)
    expect((await review(entry.id, 'approve')).status).toBe(409)
    expect((await review(entry.id, 'reopen')).status).toBe(200)
    await request('/api/wardrobe/items/top', 'DELETE')
    expect((await review(entry.id, 'approve')).status).toBe(409)
    expect((await request('/api/outfits/' + entry.id)).status).toBe(404)
    expect(await (await request('/api/share-feedback/summary')).json()).toEqual({ pending: 1 })
  })

  it('rolls back the outfit and approval state if any part of saving the suggestion fails', async () => {
    const entry = await submitForReview({ suggestion: suggestion() })
    await bindings.DB.exec("CREATE TRIGGER reject_suggested_piece BEFORE INSERT ON outfit_items BEGIN SELECT RAISE(ABORT, 'test failure'); END")
    try {
      expect((await review(entry.id, 'approve', { reply: 'Do not save on failure.' })).status).toBe(500)
      expect((await request('/api/outfits/' + entry.id)).status).toBe(404)
      expect(await bindings.DB.prepare('SELECT review_status,owner_reply,reply_messages FROM share_feedback WHERE id=?').bind(entry.id).first()).toEqual({ review_status: 'pending', owner_reply: null, reply_messages: '[]' })
    } finally { await bindings.DB.exec('DROP TRIGGER reject_suggested_piece') }
    expect((await review(entry.id, 'approve')).status).toBe(200)
    await request('/api/share-feedback/' + entry.id, 'DELETE')
    expect((await request('/api/outfits/' + entry.id)).status).toBe(200)
  })
})

it('keeps pending review separate from all completed comments and suggestions', async () => {
  currentUser = owner
  const link = await create()
  async function add(body: string, extra: Record<string, unknown> = {}) {
    expect((await request(publicPath(link.path) + '/feedback', 'POST', comment({ body, ...extra }))).status).toBe(201)
    const page = await (await request('/api/share-feedback')).json() as { feedback: Array<{ id: string; body: string }> }
    return page.feedback.find((entry) => entry.body === body)!.id
  }
  const pending = await add('Pending comment')
  const resolved = await add('Resolved comment')
  const approved = await add('Approved suggestion', { suggestion: suggestion() })
  const declined = await add('Declined suggestion', { suggestion: suggestion('coat') })
  await review(resolved, 'resolve')
  await review(approved, 'approve')
  await review(declined, 'decline')
  const completedPage = await (await request('/api/share-feedback?status=completed')).json() as { feedback: Array<{ id: string; reviewStatus: string }> }
  expect(completedPage.feedback.map((entry) => entry.id).sort()).toEqual([resolved, approved, declined].sort())
  currentUser = null
  const visitorPage = await (await request(publicPath(link.path) + '/feedback')).json() as { feedback: Array<{ id: string }> }
  expect(visitorPage.feedback.map(entry => entry.id)).toEqual([pending])
  currentUser = owner

  expect(completedPage.feedback.map((entry) => entry.reviewStatus).sort()).toEqual(['approved', 'declined', 'resolved'])
  const pendingPage = await (await request('/api/share-feedback?status=pending')).json() as { feedback: Array<{ id: string }> }
  expect(pendingPage.feedback.map((entry) => entry.id)).toEqual([pending])
  await review(resolved, 'reopen')
  expect((await (await request('/api/share-feedback?status=completed')).json() as { feedback: Array<{ id: string }> }).feedback.map((entry) => entry.id).sort()).toEqual([approved, declined].sort())
  currentUser = other
  expect((await (await request('/api/share-feedback?status=completed')).json() as { feedback: unknown[] }).feedback).toEqual([])
})
