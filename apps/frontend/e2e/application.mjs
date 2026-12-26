import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { execFileSync } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, relative, extname } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'

// Fresh local storage and a real session, with no authentication bypass in app code.
// Sharing tests also run the frontend Worker (routing, headers and service binding).
export async function startApplication({ allowRemoteModels = false, frontendWorker = false, port = Number(process.env.SARDROBE_E2E_PORT ?? 4344) } = {}) {
  const root = fileURLToPath(new URL('../../../', import.meta.url))
  const temporary = await mkdtemp(join(tmpdir(), 'sardrobe-webmcp-'))
  const origin = 'http://localhost:' + port
  const secret = randomBytes(32).toString('hex')
  const token = randomBytes(32).toString('hex')
  const signature = createHmac('sha256', secret).update(token).digest('base64')
  const cookie = { name: 'better-auth.session_token', value: encodeURIComponent(token + '.' + signature), url: origin, httpOnly: true, sameSite: 'Lax' }
  let mf
  let server
  const close = async () => {
    server?.closeAllConnections()
    if (server?.listening) await new Promise((done) => server.close(done))
    await mf?.dispose()
    await rm(temporary, { recursive: true, force: true })
  }
  async function serveAssets(request) {
    const directory = resolve(root, 'apps/frontend/dist')
    let pathname = decodeURIComponent(new URL(request.url).pathname)
    if (!extname(pathname)) pathname = pathname.replace(/\/?$/, '/index.html')
    const file = resolve(directory, '.' + pathname)
    if (relative(directory, file).startsWith('..')) return new Response('Not found', { status: 404 })
    const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.md': 'text/markdown; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.xml': 'application/xml', '.woff2': 'font/woff2' }
    try {
      return new Response(request.method === 'HEAD' ? null : await readFile(file), { headers: { 'content-type': mime[extname(file)] ?? 'application/octet-stream' } })
    } catch { return new Response('Not found', { status: 404 }) }
  }
  try {
    async function bundle(name) {
      execFileSync('pnpm', ['--filter', '@sardrobe/' + name, 'exec', 'wrangler', 'deploy', '--dry-run', '--outdir', join(temporary, name)], {
        cwd: root, stdio: 'pipe', env: { ...process.env, WRANGLER_LOG_PATH: join(temporary, 'wrangler.log') },
      })
      return readFile(join(temporary, name, 'index.js'), 'utf8')
    }
    const workers = [{
      name: 'backend', modules: true, script: await bundle('backend'),
      compatibilityDate: '2026-08-22', compatibilityFlags: ['nodejs_compat'],
      bindings: {
        APP_ENV: 'test', BETTER_AUTH_URL: origin, BETTER_AUTH_SECRET: secret,
        GOOGLE_CLIENT_ID: 'local-test-client', GOOGLE_CLIENT_SECRET: 'local-test-secret', SENTRY_DSN: '',
      },
      d1Databases: ['DB'], r2Buckets: ['WARDROBE_MEDIA'], images: { binding: 'IMAGES' },
      ratelimits: { WRITE_RATE_LIMITER: { namespace_id: '1', simple: { limit: 10000, period: 60 } } },
    }]
    if (frontendWorker) workers.push({
      name: 'frontend', modules: true, script: await bundle('frontend'),
      compatibilityDate: '2026-08-22', compatibilityFlags: ['nodejs_compat'],
      bindings: { APP_ENV: 'test', PUBLIC_APP_URL: origin, SENTRY_DSN: '' },
      serviceBindings: { BACKEND_SERVICE: 'backend', ASSETS: serveAssets },
      r2Buckets: ['MODEL_ASSETS'],
    })
    mf = new Miniflare(convertV4MiniflareOptions({ port: 0, workers }))
    await mf.ready
    const fetcher = await mf.getWorker(frontendWorker ? 'frontend' : 'backend')
    const db = await mf.getD1Database('DB', 'backend')
    const migrations = resolve(root, 'packages/data-ops/drizzle')
    for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) {
      for (const statement of (await readFile(join(migrations, name), 'utf8')).split('--> statement-breakpoint').filter((text) => text.trim())) {
        await db.prepare(statement).run()
      }
    }
    const now = Date.now()
    await db.prepare('INSERT INTO user (id,name,email,email_verified,created_at,updated_at) VALUES (?,?,?,?,?,?)')
      .bind('webmcp-e2e', 'WebMCP Test', 'webmcp-e2e@example.test', 1, now, now).run()
    await db.prepare('INSERT INTO session (id,token,user_id,expires_at,created_at,updated_at) VALUES (?,?,?,?,?,?)')
      .bind('webmcp-e2e-session', token, 'webmcp-e2e', now + 3600000, now, now).run()

    server = createServer(async (incoming, outgoing) => {
      try {
        const url = new URL(incoming.url, origin)
        let response
        if (allowRemoteModels && url.pathname.startsWith('/models/')) {
          response = await fetch(new URL(url.pathname + url.search, 'https://sardrobe.com'))
        } else if (frontendWorker || url.pathname.startsWith('/api/')) {
          response = await fetcher.fetch(url.toString(), {
            method: incoming.method, headers: incoming.headers, redirect: 'manual',
            ...(!['GET', 'HEAD'].includes(incoming.method) ? { body: Readable.toWeb(incoming), duplex: 'half' } : {}),
          })
        } else if (url.pathname.startsWith('/models/')) {
          response = new Response('Model downloads are disabled in the integration test', { status: 503 })
        } else { response = await serveAssets(new Request(url)) }
        const headers = Object.fromEntries(response.headers)
        delete headers['content-encoding']
        delete headers['content-length']
        if (!frontendWorker) {
          headers['cross-origin-opener-policy'] = 'same-origin'
          headers['cross-origin-embedder-policy'] = 'credentialless'
        }
        outgoing.writeHead(response.status, headers)
        if (response.body) Readable.fromWeb(response.body).pipe(outgoing)
        else outgoing.end()
      } catch (error) {
        outgoing.writeHead(500)
        outgoing.end(String(error))
      }
    })
    await new Promise((done, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', done) })
    console.log('Local application ready at ' + origin)
    return { origin, cookie, close, db, models: frontendWorker ? await mf.getR2Bucket('MODEL_ASSETS', 'frontend') : null, media: await mf.getR2Bucket('WARDROBE_MEDIA', 'backend') }
  } catch (error) { await close(); throw error }
}
