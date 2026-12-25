import { env } from 'cloudflare:workers'
import { sign } from 'hono/jwt'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBackendApp, type BackendBindings } from '../src/index'
import * as telemetry from '../src/observability'

const app = createBackendApp()
const origin = 'https://sardrobe.test'
const bindings = env as BackendBindings
const request = (path: string, init?: RequestInit) =>
  app.fetch(new Request('https://sardrobe-backend.internal/api/auth/' + path, {
    ...init,
    headers: { 'x-forwarded-host': 'sardrobe.test', 'x-forwarded-proto': 'https', ...init?.headers },
  }), bindings)
const start = (errorCallbackURL = '/auth/error/') => request('sign-in/social', {
  method: 'POST',
  headers: { origin, 'content-type': 'application/json' },
  body: JSON.stringify({ provider: 'google', callbackURL: '/app/', errorCallbackURL }),
})

async function beginOAuth() {
  const response = await start()
  expect(response.status).toBe(200)
  const { url } = await response.json<{ url: string }>()
  const params = new URL(url).searchParams
  expect(params.get('redirect_uri')).toBe(origin + '/api/auth/callback/google')
  const state = params.get('state')!
  const cookie = response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  return { state, cookie }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Google OAuth recovery', () => {
  it('handles a missing state and removes raw provider text and unrecognized codes', async () => {
    const missing = await request('callback/google')
    expect(missing.headers.get('location')).toBe('/auth/error/?error=state_not_found')
    const response = await request('error?error=private-value&error_description=secret')
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('/auth/error/?error=unknown')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    expect(response.headers.get('cache-control')).toContain('no-store')
  })

  it('distinguishes a verified denial from a missing cookie', async () => {
    const audit = vi.spyOn(telemetry, 'auditEvent')
    const { state, cookie } = await beginOAuth()
    const denied = await request('callback/google?state=' + state + '&error=access_denied&error_description=private', {
      headers: { cookie },
    })
    expect(denied.headers.get('location')).toBe('/#sign-in-denied')
    expect(denied.headers.get('set-cookie')).toContain('Max-Age=0')
    expect(audit).toHaveBeenCalledWith('auth.sign_in_denied', { provider: 'google', category: 'access_denied' })
    const fresh = await beginOAuth()
    const mismatch = await request('callback/google?state=' + fresh.state + '&error=access_denied')
    expect(mismatch.headers.get('location')).toBe('/auth/error/?error=state_mismatch')
    expect(audit).toHaveBeenCalledWith('auth.sign_in_failed', { provider: 'google', category: 'state_mismatch' })
    expect(JSON.stringify(audit.mock.calls)).not.toContain('private')
  })

  it('rejects external and local development callbacks on the deployed origin', async () => {
    const audit = vi.spyOn(telemetry, 'auditEvent')
    for (const target of ['https://other.example/', 'http://localhost:4321/', 'http://127.0.0.1:4321/']) {
      expect((await start(target)).status).toBe(403)
    }
    expect(audit).toHaveBeenCalledWith('auth.sign_in_start_failed', { provider: 'google' })
  })

  it('keeps the wardrobe redirect and session after a successful test provider exchange', async () => {
    const audit = vi.spyOn(telemetry, 'auditEvent')
    const { state, cookie } = await beginOAuth()
    const keys = await crypto.subtle.generateKey({
      name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256',
    }, true, ['sign', 'verify'])
    const publicKey = await crypto.subtle.exportKey('jwk', keys.publicKey)
    const now = Math.floor(Date.now() / 1000)
    const token = await sign({
      sub: 'test-user', name: 'Test user', email: 'test@example.com', email_verified: true,
      iss: 'https://accounts.google.com', aud: env.GOOGLE_CLIENT_ID, iat: now, exp: now + 300,
    }, keys.privateKey, 'RS256')
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input)
      if (url === 'https://www.googleapis.com/oauth2/v3/certs') return Response.json({ keys: [publicKey] })
      if (url === 'https://oauth2.googleapis.com/token') return Response.json({
        access_token: 'test-token', id_token: token, token_type: 'Bearer', expires_in: 300,
      })
      throw new Error('Unexpected provider request')
    })
    const success = await request('callback/google?state=' + state + '&code=test', { headers: { cookie } })
    expect(success.headers.get('location')).toBe('/app/')
    expect(success.headers.get('set-cookie')).toContain('better-auth.session_token=')
    const sessionCookie = success.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
    const session = await request('get-session', { headers: { cookie: sessionCookie } })
    expect(await session.json()).toMatchObject({ user: { email: 'test@example.com' } })
    expect(audit).toHaveBeenCalledWith('auth.sign_in', { provider: 'google' })
  })
})
