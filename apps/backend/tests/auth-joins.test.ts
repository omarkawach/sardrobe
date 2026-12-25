import { env } from 'cloudflare:workers'
import { getAuth, initDatabase } from '@sardrobe/data-ops'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => { vi.restoreAllMocks() })

it('loads the correct session owner and Google accounts in one D1 read per lookup', async () => {
  const now = Date.now()
  for (const id of ['first', 'second']) {
    await env.DB.batch([
      env.DB.prepare('INSERT INTO user (id, email, name, email_verified) VALUES (?, ?, ?, 1)')
        .bind(id, id + '@example.com', id),
      env.DB.prepare('INSERT INTO session (id, user_id, token, expires_at, updated_at) VALUES (?, ?, ?, ?, ?)')
        .bind(id, id, 'session-' + id, now + 3600000, now),
      env.DB.prepare('INSERT INTO account (id, user_id, provider_id, account_id, issuer, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(id, id, 'google', 'google-' + id, 'https://accounts.google.com', now),
    ])
  }

  initDatabase(env.DB)
  const auth = await getAuth(env)
  const { internalAdapter } = await auth.$context
  const prepare = vi.spyOn(env.DB, 'prepare')
  const session = await internalAdapter.findSession('session-second')
  expect(session?.user).toMatchObject({ id: 'second', emailVerified: true, createdAt: expect.any(Date) })
  expect(session?.session).toMatchObject({ userId: 'second', expiresAt: expect.any(Date) })
  expect(prepare).toHaveBeenCalledTimes(1)

  prepare.mockClear()
  const account = await internalAdapter.findUserByEmail('first@example.com', { includeAccounts: true })
  expect(account?.accounts).toMatchObject([{ accountId: 'google-first', userId: 'first' }])
  expect(prepare).toHaveBeenCalledTimes(1)

  prepare.mockClear()
  const owner = await internalAdapter.findAccountOwnerByKey({ providerId: 'google', accountId: 'google-second' })
  expect(owner).toMatchObject({ kind: 'owned', user: { id: 'second' }, account: { userId: 'second' } })
  expect(prepare).toHaveBeenCalledTimes(1)

  prepare.mockClear()
  const owners = await internalAdapter.findSessions(['session-second', 'session-first'])
  expect(owners.map(owner => owner.user.id)).toEqual(['second', 'first'])
  expect(prepare).toHaveBeenCalledTimes(1)

  await env.DB.prepare('UPDATE session SET expires_at = ? WHERE id = ?').bind(now - 1000, 'second').run()
  const active = await internalAdapter.findSessions(['session-second', 'session-first'], { onlyActiveSessions: true })
  expect(active.map(owner => owner.user.id)).toEqual(['first'])
  await internalAdapter.deleteSession('session-first')
  expect(await internalAdapter.findSession('session-first')).toBeNull()
})
