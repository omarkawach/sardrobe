import { describe, expect, it } from 'vitest'
import { scrubEvent, sentryOptions } from '../src/observability'

describe('Sentry privacy scrubbing', () => {
  it('removes request, user, and span data while preserving route context', () => {
    const event = {
      request: {
        headers: { cookie: 'session=secret', referer: 'https://sardrobe.com/app?search=private' },
        cookies: { session: 'secret' },
        data: { notes: 'private' },
        query_string: 'search=private',
        url: 'https://sardrobe.com/api/wardrobe/items?search=private',
      },
      user: {
        id: 'user-1',
        email: 'user@example.com',
        ip_address: '192.0.2.1',
        username: 'private',
      },
      spans: [
        {
          data: { 'http.query': 'search=private' },
          description: 'https://sardrobe.com/api/wardrobe/items?search=private',
        },
      ],
    }

    scrubEvent(event)

    expect(event.request).toEqual({
      url: 'https://sardrobe.com/api/wardrobe/items',
    })
    expect(event.user).toEqual({ id: 'user-1' })
    expect(event.spans).toEqual([
      {
        data: {},
        description: 'https://sardrobe.com/api/wardrobe/items',
      },
    ])
  })

  it('removes share tokens from absolute request URLs and relative span names', () => {
    const token = 'a'.repeat(64)
    const event = { request: { url: 'https://sardrobe.com/api/shared/' + token + '?anything=private' } }
    scrubEvent(event)
    expect(event.request.url).toBe('https://sardrobe.com/api/shared/:token')
    const span = sentryOptions({}).beforeSendSpan({ name: 'GET /s/' + token, attributes: { url: '/s/' + token } })
    expect(span).toEqual({ name: 'GET /s/:token', attributes: {} })
    expect(JSON.stringify([event, span])).not.toContain(token)
  })

  it('scrubs errors and streamed spans and keeps personal data collection disabled', () => {
    const options = sentryOptions({ APP_ENV: 'test' })

    expect(options.beforeSend).toBe(scrubEvent)
    expect(options.beforeSendSpan({
      name: 'https://sardrobe.com/api/wardrobe?private=1',
      attributes: { 'http.request.body': 'private' },
    })).toEqual({ name: 'https://sardrobe.com/api/wardrobe', attributes: {} })
    expect(options.dataCollection).toEqual({
      userInfo: false,
      cookies: false,
      httpHeaders: { request: false, response: false },
      httpBodies: [],
      urlQueryParams: false,
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      graphQL: { document: false, variables: false },
    })
  })
})
