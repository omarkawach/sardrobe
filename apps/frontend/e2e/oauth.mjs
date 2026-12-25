import assert from 'node:assert/strict'
import { chromium, expect, webkit } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { startApplication } from './application.mjs'

const app = await startApplication({ frontendWorker: true, port: 4391 })
const { origin } = app
const engine = process.argv.includes('--webkit') ? webkit : chromium
let browser
try {
  browser = await engine.launch()
  for (const [width, height, colorScheme] of [[1280, 800, 'light'], [375, 812, 'dark']]) {
    const context = await browser.newContext({ viewport: { width, height }, colorScheme, reducedMotion: 'reduce' })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('dialog', dialog => { errors.push('Unexpected dialog'); void dialog.dismiss() })
    const notice = page.locator('#sign-in-notice')
    const retry = page.getByRole('button', { name: 'Try again with Google' })
    const reason = page.locator('#sign-in-reason')
    const start = '**/api/auth/sign-in/social'
    const recovery = origin + '/auth/error/'
    const response = await page.goto(origin + '/api/auth/callback/google')
    assert.equal(response.status(), 200)
    assert.equal(response.headers()['referrer-policy'], 'no-referrer')
    assert.match(response.headers()['cache-control'], /no-store/)
    assert.match(response.headers()['x-robots-tag'], /noindex/)
    await expect(page).toHaveURL(recovery)
    await expect(reason).toContainText('expired')
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    await expect(retry).toBeInViewport({ ratio: 1 })
    await page.getByRole('button', { name: /Switch to .* theme/ }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme === 'dark' ? 'light' : 'dark')
    await page.getByRole('button', { name: /Switch to .* theme/ }).click()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    const { violations } = await new AxeBuilder({ page }).analyze()
    assert.deepEqual(violations.map(v => v.id), [])
    await page.goto(recovery + '?error=constructor&error_description=%3Cscript%3Eprivate&next=https://other.example')
    await expect(page).toHaveURL(recovery)
    await expect(reason).toContainText('didn’t finish')
    await expect(page.locator('body')).not.toContainText('private')
    await expect(page.getByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/')

    // Keep the real state and cookie exchange local. Only Google is simulated.
    await page.route('https://accounts.google.com/**', route => {
      const url = new URL(route.request().url())
      const callback = new URL(origin + '/api/auth/callback/google')
      callback.searchParams.set('state', url.searchParams.get('state'))
      callback.searchParams.set('error', 'access_denied')
      callback.searchParams.set('error_description', 'private')
      return route.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(callback.href)})</script>` })
    })
    await page.waitForLoadState('networkidle')
    await retry.focus()
    await expect(retry).toBeFocused()
    const started = page.waitForRequest(start)
    await page.keyboard.press('Enter')
    const payload = (await started).postDataJSON()
    assert.equal(payload.callbackURL, '/app/')
    assert.equal(payload.errorCallbackURL, '/auth/error/')
    await expect(page).toHaveURL(origin + '/')
    await expect(notice).toContainText('wasn’t completed')
    await expect(page.locator('body')).not.toContainText('private')
    await page.waitForLoadState('networkidle')
    await page.reload()
    await expect(notice).toBeEmpty()

    const header = page.locator('.site-header__cta')
    const hero = page.locator('.hero__action')
    await page.route(start, route => route.fulfill({ status: 429, json: { message: 'private' } }), { times: 1 })
    await header.click()
    await expect(notice).toContainText('Couldn’t start')
    await expect(header).toBeEnabled()
    await page.route(start, route => route.abort(), { times: 1 })
    await hero.click()
    await expect(hero).toBeEnabled()
    await expect(notice).toContainText('Couldn’t start')
    await expect(page.locator('body')).not.toContainText('private')
    await hero.click()
    await expect(notice).toContainText('wasn’t completed')
    await page.waitForLoadState('networkidle')
    assert.deepEqual(errors, [])
    console.log(engine.name(), width, colorScheme, 'OAuth recovery passed')
    await context.close()
  }
} finally {
  await browser?.close()
  await app.close()
}
