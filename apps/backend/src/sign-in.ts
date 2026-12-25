import { AUTH_ERROR_PATH } from '@sardrobe/data-ops/auth'
import { auditEvent } from './observability'

// Only forward codes understood by the recovery page. Provider descriptions
// can contain account details and must stay out of URLs and audit events.
const knownErrors = new Set([
  'access_denied', 'state_not_found', 'state_mismatch', 'invalid_code',
  'email_not_found', 'unable_to_create_session',
])

export function handleSignInResponse(request: Request, response: Response) {
  const path = new URL(request.url).pathname.replace(/\/$/, '')
  if (path === '/api/auth/sign-in/social' && !response.ok) {
    auditEvent('auth.sign_in_start_failed', { provider: 'google' })
  }

  // Better Auth first turns form POST callbacks into a GET with the OAuth state.
  const callback = path === '/api/auth/callback/google' && request.method === 'GET'
  if (!callback && path !== '/api/auth/error') return response
  if (callback && response.headers.get('set-cookie')?.includes('better-auth.session_token=')) {
    auditEvent('auth.sign_in', { provider: 'google' })
    return response
  }

  const location = response.headers.get('location')
  const destination = location && URL.canParse(location, request.url)
    ? new URL(location, request.url) : null
  if (response.ok || (destination && !destination.searchParams.has('error'))) return response

  const code = destination?.searchParams.get('error') ?? ''
  const category = knownErrors.has(code) ? code : 'unknown'
  const denied = category === 'access_denied'
  if (callback) {
    auditEvent(denied ? 'auth.sign_in_denied' : 'auth.sign_in_failed', { provider: 'google', category })
  }

  // Preserve Set-Cookie headers that clear the state cookie, even on failure.
  const headers = new Headers(response.headers)
  headers.set('Location', denied ? '/#sign-in-denied' : AUTH_ERROR_PATH + '?error=' + category)
  headers.set('Cache-Control', 'private, no-store')
  headers.set('Referrer-Policy', 'no-referrer')
  headers.delete('Content-Length')
  return new Response(null, { status: 302, headers })
}
