import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { chromium, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { startApplication } from './application.mjs'

const output = resolve('test-results/sharing')
await mkdir(output, { recursive: true })
const app = await startApplication({ frontendWorker: true, port: 4345 })
let browser
let ownerPage
const errors = []
const report = { passed: false }
try {
  browser = await chromium.launch({ headless: true })
  const owner = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'] })
  const guest = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
  await owner.addCookies([app.cookie])
  ownerPage = await owner.newPage()
  const guestPage = await guest.newPage()
  for (const page of [ownerPage, guestPage]) page.on('pageerror', (error) => errors.push(error.message))
  await ownerPage.goto(app.origin + '/app/#wardrobe')
  await expect(ownerPage.getByRole('heading', { name: 'Wardrobe', exact: true })).toBeVisible()
  const photos = await ownerPage.evaluate(() => ['#d02020', '#2020d0'].map((color) => {
    const canvas = document.createElement('canvas')
    canvas.width = 96; canvas.height = 128
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = color; ctx.fillRect(24, 12, 48, 104)
    return canvas.toDataURL('image/webp').split(',')[1]
  }))
  const items = []
  for (const [index, photo] of photos.entries()) {
    const response = await owner.request.post(app.origin + '/api/wardrobe/items', { multipart: {
      name: index ? 'Blue trousers' : 'Red top', category: index ? 'Bottoms' : 'Tops', color: index ? 'Blue' : 'Red',
      description: index ? 'Wide-leg trousers, worn with flat shoes.' : 'A cotton top with a round neckline.',
      notes: 'PRIVATE ITEM NOTES', status: 'owned',
      cutout: { name: 'fixture.webp', mimeType: 'image/webp', buffer: Buffer.from(photo, 'base64') },
    } })
    assert.equal(response.status(), 201)
    items.push((await response.json()).item)
  }
  const looks = []
  for (const [index, item] of items.entries()) {
    const response = await owner.request.post(app.origin + '/api/outfits', { data: {
      name: index ? 'Blue outfit' : 'Red outfit', description: index ? 'An outfit for a weekend walk.' : 'An outfit for work.',
      notes: 'PRIVATE OUTFIT NOTES', source: 'PRIVATE SOURCE',
      items: [{ itemId: item.id, role: index ? 'bottom' : 'top' }],
    } })
    assert.equal(response.status(), 201)
    looks.push((await response.json()).outfit)
  }
  await ownerPage.reload()
  await expect(ownerPage.getByText('2 saved items', { exact: true })).toBeVisible()
  const itemDescription = 'A cotton top with a round neckline. Sized for a relaxed fit.'
  const outfitDescription = 'An outfit for work. Wear with a jacket on cooler days.'
  await ownerPage.getByRole('button', { name: 'View details for Red top', exact: true }).click()
  const itemEditor = ownerPage.getByRole('dialog')
  await itemEditor.getByRole('textbox', { name: 'Description', exact: true }).fill(itemDescription)
  await itemEditor.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(itemEditor.getByRole('status').filter({ hasText: /saved/i })).toBeVisible()
  await itemEditor.getByRole('button', { name: 'Close', exact: true }).click()
  await ownerPage.getByRole('button', { name: 'Outfits', exact: true }).click()
  await ownerPage.getByRole('button', { name: 'Open outfit Red outfit, 1 piece', exact: true }).click()
  const outfitEditor = ownerPage.getByRole('dialog')
  await outfitEditor.getByRole('textbox', { name: 'Description', exact: true }).fill(outfitDescription)
  await outfitEditor.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(outfitEditor).toHaveCount(0)
  await ownerPage.getByRole('button', { name: 'Wardrobe', exact: true }).click()
  await ownerPage.getByRole('button', { name: 'Share', exact: true }).click()
  const sharing = ownerPage.getByRole('dialog')
  await expect(sharing.getByRole('combobox', { name: 'Shared content' })).toContainText('Wardrobe and outfits')
  await sharing.getByLabel('Gallery name', { exact: true }).fill("Alex's wardrobe")
  await sharing.getByLabel('Displayed name', { exact: true }).fill('Alex')
  await sharing.getByLabel('Description', { exact: false }).fill('Clothes and outfits for my next styling appointment.')
  await sharing.getByRole('button', { name: 'Create link', exact: true }).click()
  const linkInput = sharing.getByRole('textbox', { name: 'Shareable link' })
  await expect(linkInput).toBeVisible()
  const originalUrl = await linkInput.inputValue()
  assert.match(new URL(originalUrl).pathname, /^\/s\/[a-f0-9]{64}$/)
  await audit(ownerPage, '.share-dialog')
  await sharing.getByRole('button', { name: 'Copy link', exact: true }).click()
  assert.equal(await ownerPage.evaluate(() => navigator.clipboard.readText()), originalUrl)
  const links = (await (await owner.request.get(app.origin + '/api/share-links')).json()).links
  const link = links.find((value) => new URL(originalUrl).pathname === value.path)
  const apiPath = '/api/shared/' + new URL(originalUrl).pathname.split('/').at(-1)
  assert.equal((await guest.request.get(app.origin + '/api/share-links')).status(), 401)
  assert.equal((await guest.request.get(app.origin + '/api/wardrobe/items')).status(), 401)
  const htmlResponse = await guestPage.goto(originalUrl)
  assert.equal(htmlResponse.status(), 200)
  assert.match(htmlResponse.headers()['cache-control'], /no-store/)
  assert.equal(htmlResponse.headers()['referrer-policy'], 'no-referrer')
  assert.match(htmlResponse.headers()['x-robots-tag'], /noindex/)
  assert.match(htmlResponse.headers()['content-security-policy'], /connect-src 'self'/)
  assert.doesNotMatch(htmlResponse.headers()['content-security-policy'], /https:/)
  await expect(guestPage.getByRole('heading', { name: "Alex's wardrobe", exact: true })).toBeVisible()
  await expect(guestPage.getByRole('button', { name: /^Red top/ })).toBeVisible()
  await expect(guestPage.getByText(itemDescription, { exact: true })).toBeVisible()
  const payload = await (await guest.request.get(app.origin + apiPath)).json()
  assert.equal(payload.items.length, 2); assert.equal(payload.outfits.length, 2)
  assert.doesNotMatch(JSON.stringify(payload), /PRIVATE|email|userId|objectKey|packing/)
  const mediaPath = payload.items[0].media.url
  const image = await guest.request.get(app.origin + mediaPath)
  assert.equal(image.status(), 200); assert.match(image.headers()['cache-control'], /no-store/)

  async function audit(page, selector) {
    const builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    const result = await (selector ? builder.include(selector) : builder).analyze()
    assert.deepEqual(result.violations.map((violation) => ({ id: violation.id, targets: violation.nodes.map((node) => node.target), details: violation.nodes.map((node) => node.failureSummary) })), [])
  }
  await audit(guestPage)
  const darkPage = await guest.newPage()
  await darkPage.addInitScript(() => localStorage.setItem('sardrobe-theme-preference', 'dark'))
  await darkPage.goto(originalUrl)
  await expect(darkPage.getByRole('heading', { name: "Alex's wardrobe", exact: true })).toBeVisible()
  await expect(darkPage.locator('html')).toHaveAttribute('data-theme', 'dark')
  await audit(darkPage)
  await darkPage.close()
  await guestPage.getByRole('button', { name: 'Bottoms', exact: true }).click()
  await expect(guestPage.getByRole('button', { name: /^Blue trousers/ })).toBeVisible()
  await expect(guestPage.getByRole('button', { name: /^Red top/ })).toHaveCount(0)
  await guestPage.getByRole('button', { name: 'All', exact: true }).click()
  await guestPage.getByRole('textbox', { name: 'Search wardrobe' }).fill('round neckline')
  await expect(guestPage.locator('.shared-card')).toHaveCount(1)
  await guestPage.getByRole('button', { name: /^Red top/ }).click()
  await expect(guestPage.getByRole('dialog').getByRole('heading', { name: 'Red top', exact: true })).toBeVisible()
  await expect(guestPage.getByRole('dialog')).toContainText(itemDescription)
  await audit(guestPage, '.shared-lightbox')
  await guestPage.keyboard.press('Escape')
  await expect(guestPage.getByRole('button', { name: /^Red top/ })).toBeFocused()
  await guestPage.getByRole('button', { name: 'Clear search', exact: true }).click()
  await guestPage.getByRole('button', { name: 'Outfits 2', exact: true }).click()
  await expect(guestPage.getByRole('button', { name: /^Red outfit/ })).toBeVisible()
  await expect(guestPage.getByText(outfitDescription, { exact: true })).toBeVisible()
  await audit(guestPage)
  await guestPage.setViewportSize({ width: 390, height: 844 })
  assert.ok(await guestPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  await guestPage.getByRole('button', { name: /^Red outfit/ }).click()
  await expect(guestPage.getByRole('dialog').getByRole('heading', { name: 'Red outfit', exact: true })).toBeVisible()
  const frame = await guestPage.locator('.shared-lightbox__image').boundingBox()
  await guestPage.mouse.move(frame.x + frame.width * 0.8, frame.y + frame.height * 0.5)
  await guestPage.mouse.down()
  await guestPage.mouse.move(frame.x + frame.width * 0.2, frame.y + frame.height * 0.5, { steps: 8 })
  await guestPage.mouse.up()
  await expect(guestPage.getByRole('dialog').getByRole('heading', { name: 'Blue outfit', exact: true })).toBeVisible()
  await audit(guestPage, '.shared-lightbox')
  await guestPage.keyboard.press('Escape')
  await guestPage.screenshot({ path: join(output, 'mobile-gallery.png'), fullPage: true })
  console.log('Guest access, saved descriptions, gallery browsing and mobile accessibility verified')

  await sharing.getByLabel('Gallery name', { exact: true }).fill('Updated gallery')
  await sharing.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(sharing.getByRole('status')).toContainText('Changes saved.')
  await guestPage.goto(originalUrl)
  await expect(guestPage.getByRole('heading', { name: 'Updated gallery', exact: true })).toBeVisible()
  await sharing.getByRole('button', { name: 'Replace link', exact: true }).click()
  await sharing.getByRole('group', { name: 'Confirm link change' }).getByRole('button', { name: 'Replace link', exact: true }).click()
  await expect.poll(() => linkInput.inputValue()).not.toBe(originalUrl)
  const replacementUrl = await linkInput.inputValue()
  assert.equal((await guest.request.get(app.origin + apiPath)).status(), 404)
  assert.equal((await guest.request.get(app.origin + mediaPath)).status(), 404)
  await guestPage.reload()
  await expect(guestPage.getByRole('heading', { name: 'This link is no longer available', exact: true })).toBeVisible()
  await guestPage.goto(replacementUrl)
  await expect(guestPage.getByRole('heading', { name: 'Updated gallery', exact: true })).toBeVisible()
  await sharing.getByRole('button', { name: 'Stop sharing', exact: true }).click()
  await sharing.getByRole('group', { name: 'Confirm link change' }).getByRole('button', { name: 'Stop sharing', exact: true }).click()
  await expect(linkInput).toHaveCount(0)
  await guestPage.reload()
  await expect(guestPage.getByRole('heading', { name: 'This link is no longer available', exact: true })).toBeVisible()
  assert.equal((await guest.request.get(app.origin + '/api/shared/' + new URL(replacementUrl).pathname.split('/').at(-1))).status(), 404)
  assert.ok(!(await (await owner.request.get(app.origin + '/api/share-links')).json()).links.some((candidate) => candidate.id === link.id))

  await sharing.getByRole('combobox', { name: 'Shared content' }).click()
  await ownerPage.getByRole('option', { name: 'Wardrobe only', exact: true }).click()
  await expect(sharing.getByRole('combobox', { name: 'Shared content' })).toContainText('Wardrobe only')
  await sharing.getByRole('button', { name: 'Create link', exact: true }).click()
  await expect(linkInput).toBeVisible()
  const wardrobeUrl = await linkInput.inputValue()
  await guestPage.goto(wardrobeUrl)
  await expect(guestPage.getByRole('button', { name: /^Red top/ })).toBeVisible()
  await expect(guestPage.getByRole('group', { name: 'Gallery section', exact: true })).toHaveCount(0)
  const wardrobeData = await (await guest.request.get(app.origin + '/api/shared/' + new URL(wardrobeUrl).pathname.split('/').at(-1))).json()
  assert.deepEqual(wardrobeData.outfits, [])
  await sharing.getByRole('combobox', { name: 'Shared content' }).click()
  await ownerPage.getByRole('option', { name: 'Outfits only', exact: true }).click()
  await sharing.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(sharing.getByRole('status')).toContainText('Changes saved.')
  const outfitsUrl = await linkInput.inputValue()
  assert.equal(outfitsUrl, wardrobeUrl)
  await guestPage.goto(outfitsUrl)
  await expect(guestPage.getByRole('button', { name: /^Red outfit/ })).toBeVisible()
  await expect(guestPage.getByRole('group', { name: 'Gallery section', exact: true })).toHaveCount(0)
  await sharing.getByRole('combobox', { name: 'Shared content' }).click()
  await ownerPage.getByRole('option', { name: 'Wardrobe only', exact: true }).click()
  await sharing.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(sharing.getByRole('status')).toContainText('Changes saved.')
  await sharing.getByRole('button', { name: 'Close sharing', exact: true }).click()
  await ownerPage.getByRole('button', { name: 'Outfits', exact: true }).click()
  await ownerPage.getByRole('button', { name: 'Share Red outfit', exact: true }).click()
  await sharing.getByLabel('Displayed name', { exact: true }).fill('Alex')
  await sharing.getByRole('button', { name: 'Create link', exact: true }).click()
  await expect(linkInput).toBeVisible()
  const singleUrl = await linkInput.inputValue()
  const singleLink = { path: new URL(singleUrl).pathname }
  await sharing.getByRole('button', { name: 'Close sharing', exact: true }).click()

  /* Single-outfit content must always use the saved name and description. */
  await guestPage.goto(app.origin + singleLink.path)
  await expect(guestPage.getByRole('heading', { name: 'Red outfit', exact: true })).toBeVisible()
  await expect(guestPage.getByText(outfitDescription, { exact: true })).toBeVisible()
  const singleApi = '/api/shared/' + singleLink.path.split('/').at(-1)
  assert.equal((await guest.request.get(app.origin + singleApi + '/media/' + items[1].media.id)).status(), 404)
  await audit(guestPage)
  for (const item of items) assert.equal((await owner.request.delete(app.origin + '/api/wardrobe/items/' + item.id)).status(), 200)
  await guestPage.goto(wardrobeUrl)
  await expect(guestPage.getByText('No wardrobe items yet', { exact: true })).toBeVisible()
  assert.equal((await owner.request.delete(app.origin + '/api/outfits/' + looks[0].id)).status(), 200)
  assert.equal((await guest.request.get(app.origin + singleApi)).status(), 404)
  await audit(guestPage)
  assert.deepEqual(errors, [])
  report.passed = true
  console.log('Owner link creation, editing, replacement, revocation, scope and empty states verified')
} catch (error) {
  report.error = error.stack
  await writeFile(join(output, 'failure-dom.txt'), await ownerPage.locator('body').ariaSnapshot()).catch(() => {})
  await ownerPage?.screenshot({ path: join(output, 'failure.png'), fullPage: true }).catch(() => {})
  console.error(error)
  process.exitCode = 1
} finally {
  report.errors = errors
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2))
  await browser?.close()
  await app.close()
}
