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
const details = { title: "Alex's wardrobe", displayName: 'Alex', caption: 'Clothes for work.' }
async function create(scope: 'closet' | 'wardrobe' | 'outfits' | 'outfit' = 'closet', outfitId?: string) {
  const response = await request('/api/share-links', 'POST', { ...details, scope, ...(outfitId ? { outfitId } : {}) })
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
    expect((await request('/api/share-links', 'POST', { ...details, scope: 'closet' })).status).toBe(401)
    expect((await request('/api/share-links/unknown', 'PATCH', { title: 'Changed' })).status).toBe(401)
    expect((await request('/api/share-links/unknown', 'DELETE')).status).toBe(401)
    currentUser = owner
    expect((await request('/api/share-links', 'POST', { ...details, scope: 'packing' })).status).toBe(400)
    expect((await request('/api/share-links', 'POST', { ...details, scope: 'closet', outfitId: 'look' })).status).toBe(400)
    expect((await request('/api/share-links', 'POST', { ...details, scope: 'outfit', outfitId: 'foreign-look' })).status).toBe(404)
  })

  it('creates unguessable links, keeps repeated creation idempotent, and isolates link management', async () => {
    const first = await create()
    expect(first.path).toMatch(/^\/s\/[a-f0-9]{64}$/)
    expect((await create()).path).toBe(first.path)
    const looks = await create('outfit', 'look')
    expect(looks.path).not.toBe(first.path)
    currentUser = other
    expect(await (await request('/api/share-links')).json()).toEqual({ links: [] })
    expect((await request('/api/share-links/' + first.id, 'PATCH', { title: 'Hijacked', rotate: true })).status).toBe(404)
    expect((await request('/api/share-links/' + first.id, 'DELETE')).status).toBe(404)
    currentUser = null
    expect((await request(publicPath(first.path))).status).toBe(200)
  })

  it('exposes only the chosen collection and public metadata, never account or private fields', async () => {
    const link = await create('wardrobe')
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
    expect(Object.keys(body.items[0]).sort()).toEqual(['category', 'color', 'description', 'id', 'media', 'name', 'subcategory'])
    expect(JSON.stringify(body)).not.toMatch(/private|email|userId|notes|packing|objectKey|createdAt/)
    expect((await request('/api/wardrobe/items')).status).toBe(401)
    expect((await request('/api/shared/' + owner.id)).status).toBe(404)
    expect((await request('/api/shared/' + '0'.repeat(64))).status).toBe(404)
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
    const replacement = await request('/api/share-links/' + link.id, 'PATCH', { rotate: true, title: 'A new edit' })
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
