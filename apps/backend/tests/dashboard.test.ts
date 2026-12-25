import { env } from 'cloudflare:workers'
import { createHash } from 'node:crypto'
import { sign } from 'hono/jwt'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBackendApp, type BackendBindings } from '../src/index'

const app = createBackendApp()
const apiKey = 'local-test-dashboard'
const request = (path: string, bindings: Cloudflare.Env, token?: string) =>
  app.fetch(new Request(`http://sardrobe.test/api/auth/${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  }), bindings as BackendBindings)

afterEach(() => vi.unstubAllGlobals())

describe('signup dashboard', () => {
  it('keeps Dash optional and never reads its secret for normal sessions', async () => {
    expect((await request('dash/validate', env)).status).toBe(404)
    const get = vi.fn(async () => apiKey)
    const bindings = { ...env, BETTER_AUTH_API_KEY: { get } }
    expect((await request('get-session', bindings)).status).toBe(200)
    expect(get).not.toHaveBeenCalled()
    expect((await request('dash/validate', bindings)).status).toBe(401)
    expect(get).toHaveBeenCalledOnce()
    expect((await request('dash/user-stats', bindings)).status).toBe(401)
    expect((await request('dash/users', bindings)).status).toBe(404)
  })

  it('verifies a test dashboard and counts existing accounts without exporting their data', async () => {
    // Use an isolated local signing key and intercept the plugin's public key lookup.
    const keys = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
    )
    const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey)
    const fetchKeys = vi.fn(async () => Response.json({ keys: [jwk] }))
    vi.stubGlobal('fetch', fetchKeys)
    const token = await sign({
      iat: Math.floor(Date.now() / 1000),
      apiKeyHash: createHash('sha256').update(apiKey).digest('hex'),
    }, keys.privateKey, 'ES256')
    const bindings = { ...env, BETTER_AUTH_API_KEY: { get: async () => apiKey } }
    const validation = await request('dash/validate', bindings, token)
    expect(await validation.json()).toEqual({ valid: true })
    expect(fetchKeys).toHaveBeenCalledOnce()
    const other = { ...env, BETTER_AUTH_API_KEY: 'different-test-project' }
    expect((await request('dash/validate', other, token)).status).toBe(401)

    await env.DB.prepare('INSERT INTO user (id, name, email) VALUES (?, ?, ?)')
      .bind('fixture', 'Test user', 'fixture@example.com').run()
    const stats = await request('dash/user-stats', bindings, token)
    const body = await stats.json()
    expect(body).toMatchObject({ daily: { signUps: 1 }, total: 1 })
    expect(JSON.stringify(body)).not.toContain('fixture')
    const graph = await request('dash/user-graph-data?period=daily', bindings, token)
    expect(await graph.json()).toMatchObject({ data: expect.arrayContaining([
      expect.objectContaining({ newUsers: 1 }),
    ]) })
    const config = await request('dash/config', bindings, token)
    expect(config.status).toBe(200)
    const settings = await config.json()
    expect(settings).toMatchObject({
      insights: { hasErrorURLConfigured: true, hasJoinsEnabled: true },
    })
    expect(JSON.stringify(settings)).not.toContain(apiKey)
  })
})
