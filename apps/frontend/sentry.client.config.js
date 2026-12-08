import * as Sentry from '@sentry/astro'

function scrubUrl(url) {
  if (!url) return url
  try {
    const parsed = new URL(url)
    return parsed.origin + parsed.pathname.replace(/(\/api\/shared\/|\/s\/)[^/]+/, '$1:token')
  } catch {
    return url.split('?')[0].replace(/(\/api\/shared\/|\/s\/)[^/]+/, '$1:token')
  }
}

function scrubSpan(span) {
  if (span.data) span.data = {}
  if (span.description) span.description = scrubUrl(span.description)
  if (span.attributes) span.attributes = {}
  if (span.name) span.name = scrubUrl(span.name)
  return span
}

function scrubEvent(event) {
  if (event.request) {
    delete event.request.headers
    delete event.request.cookies
    delete event.request.data
    delete event.request.query_string
    event.request.url = scrubUrl(event.request.url)
  }
  if (event.user) {
    delete event.user.ip_address
    delete event.user.email
    delete event.user.username
  }
  event.spans?.forEach(scrubSpan)
  return event
}

// Shared links carry a bearer token. Do not initialize browser telemetry on these pages.
const sharedPage = typeof window !== 'undefined' && (window.location.pathname.startsWith('/s/') || window.location.pathname.startsWith('/shared'))
if (!sharedPage) Sentry.init({
  dsn: import.meta.env.PUBLIC_SENTRY_DSN,
  environment: import.meta.env.APP_ENV ?? import.meta.env.MODE,
  dataCollection: {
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
  },
  tracesSampleRate: 0.15,
  replaysSessionSampleRate: 0,
  replaysOnErrorSampleRate: 0,
  // Errors thrown inside Cloudflare's auto-injected RUM beacon are not actionable here.
  denyUrls: [/static\.cloudflareinsights\.com/, /\/cdn-cgi\//],
  integrations: [Sentry.browserTracingIntegration()],
  beforeSend: scrubEvent,
  beforeSendSpan: scrubSpan,
})
