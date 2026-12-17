import assert from 'node:assert/strict'
import AxeBuilder from '@axe-core/playwright'
import { chromium, expect } from '@playwright/test'
import { startApplication } from './application.mjs'

const app = await startApplication({ frontendWorker: true, port: 4347 })
const browser = await chromium.launch({ headless: true, args: ['--disable-features=WebMCP'] })
const errors = []
try {
  const owner = await browser.newContext(), guest = await browser.newContext()
  await owner.addCookies([app.cookie])
  const page = await owner.newPage(), stylist = await guest.newPage()
  for (const tab of [page, stylist]) {
    tab.on('pageerror', error => errors.push(error.message))
    tab.on('console', message => { if (/Could not register/.test(message.text())) errors.push(message.text()) })
  }
  async function call(tab, name, input) {
    await expect.poll(() => tab.evaluate(async name => (await document.modelContext?.getTools() ?? []).some(tool => tool.name === name), name)).toBe(true)
    const result = await tab.evaluate(async ({ name, input }) => {
      const context = document.modelContext
      const tool = (await context.getTools()).find(tool => tool.name === name)
      try { return { value: JSON.parse(await context.executeTool(tool, input)) } }
      catch (error) { return { error: { name: error.name, message: error.message } } }
    }, { name, input })
    if (result.error) throw Object.assign(new Error(result.error.message), { name: result.error.name })
    return result.value
  }
  const names = tab => tab.evaluate(async () => (await document.modelContext.getTools()).map(tool => tool.name).sort())
  await page.goto(app.origin + '/app/#comments')
  const styleSave = await owner.request.put(app.origin + '/api/me/style', { data: { stylePreference: 'PRIVATE STYLE' } })
  assert.equal(styleSave.status(), 200)
  assert.equal((await call(page, 'wardrobe_items', { action: 'list' })).stylePreference, 'PRIVATE STYLE')
  const pixels = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 80; canvas.height = 100
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#d02020'; ctx.fillRect(10, 10, 60, 80)
    return canvas.toDataURL('image/webp').split(',')[1]
  })
  const pieces = []
  for (const name of ['Cotton top', 'Wide trousers', 'Unshared coat', 'Ankle boots', 'Cropped jacket']) {
    const response = await owner.request.post(app.origin + '/api/wardrobe/items', { multipart: {
      name, category: name === 'Ankle boots' ? 'Shoes' : name === 'Wide trousers' ? 'Bottoms' : name === 'Unshared coat' || name === 'Cropped jacket' ? 'Outerwear' : 'Tops', color: 'Red', description: 'Saved description', notes: 'PRIVATE ITEM NOTES', season: name === 'Ankle boots' ? 'Winter' : 'Spring,Summer', status: 'owned',
      cutout: { name: 'fixture.webp', mimeType: 'image/webp', buffer: Buffer.from(pixels, 'base64') },
    } })
    assert.equal(response.status(), 201, await response.text()); pieces.push((await response.json()).item)
  }
  const outfitResponse = await owner.request.post(app.origin + '/api/outfits', { data: {
    name: 'Everyday outfit', description: 'Saved outfit description', notes: 'PRIVATE OUTFIT NOTES', items: [{ itemId: pieces[0].id, role: 'top' }, { itemId: pieces[1].id, role: 'bottom' }, { itemId: pieces[3].id, role: 'shoes' }],
  } })
  const look = (await outfitResponse.json()).outfit
  const layered = await call(page, 'outfit_mutate', { action: 'create', name: 'Layering regression', items: [{ itemId: pieces[0].id, role: 'top' }, { itemId: pieces[4].id, role: 'outerwear' }] })
  assert.ok(layered.outfit.items.find(piece => piece.role.value === 'outerwear').placement.zIndex > layered.outfit.items.find(piece => piece.role.value === 'top').placement.zIndex, 'WebMCP defaults must put the jacket over the top')
  const custom = await call(page, 'outfit_mutate', { action: 'create', name: 'Custom layers', items: [{ itemId: pieces[0].id, role: 'top', zIndex: 800 }, { itemId: pieces[4].id, role: 'outerwear', zIndex: 10 }] })
  assert.equal(custom.outfit.items.find(piece => piece.role.value === 'top').placement.zIndex, 800)
  await expect(page.getByRole('heading', { name: 'Custom layers', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Close builder', exact: true }).click()
  await page.getByRole('button', { name: /^Comments/ }).click()

  await assert.rejects(call(page, 'sharing', { action: 'save', scope: 'outfit', outfitId: look.id }), { name: 'OperationError' })
  assert.equal((await call(page, 'sharing', { action: 'read' })).links.length, 0)
  const { link } = await call(page, 'sharing', { action: 'save', scope: 'outfit', outfitId: look.id, anonymous: true, confirm: true })
  assert.ok(link.url); assert.equal(link.anonymous, true)
  assert.equal((await call(page, 'sharing', { action: 'save', scope: 'outfit', outfitId: look.id, anonymous: true, confirm: true })).link.id, link.id)
  const visitorAi = []
  stylist.on('worker', worker => visitorAi.push(worker.url()))
  stylist.on('request', request => {
    if (/huggingface\.co|\/models\/|\/vendor\/transformers\//.test(request.url())) visitorAi.push(request.url())
  })
  await stylist.addInitScript(() => localStorage.setItem('sardrobe-on-device-ai', 'large'))
  await stylist.goto(link.url)
  await call(stylist, 'wardrobe_items', { action: 'list' })
  assert.deepEqual(await names(stylist), ['outfits', 'sardrobe_overview', 'sharing_feedback', 'wardrobe_items'])
  const visitorGuide = await call(stylist, 'sardrobe_overview', { includeLabels: true })
  assert.equal(visitorGuide.page, 'shared')
  assert.equal(visitorGuide.agentGuideUrl, '/.well-known/agent-skills/sardrobe/SKILL.md')
  assert.equal(visitorGuide.labels, undefined)
  assert.doesNotMatch(JSON.stringify(visitorGuide), /PRIVATE STYLE|stylePreference/)
  const visible = await call(stylist, 'wardrobe_items', { action: 'list' })
  assert.deepEqual(visible.items.map(item => item.id).sort(), [pieces[0], pieces[1], pieces[3]].map(item => item.id).sort())
  assert.deepEqual((await call(stylist, 'wardrobe_items', { action: 'list', season: 'Winter' })).items.map(item => item.id), [pieces[3].id])
  assert.doesNotMatch(JSON.stringify(visible), /PRIVATE|email|userId|notes|webmcp-e2e@example/)
  await assert.rejects(call(stylist, 'wardrobe_items', { action: 'get', itemId: pieces[2].id }), { name: 'OperationError' })
  await assert.rejects(call(stylist, 'wardrobe_items', { action: 'image', itemId: pieces[2].id }), { name: 'OperationError' })
  assert.doesNotMatch(JSON.stringify(visible), /\/api\/shared\//)
  assert.doesNotMatch(JSON.stringify(await call(stylist, 'outfits', { action: 'list' })), /\/api\/shared\//)
  assert.equal(visible.items.find(item => item.id === pieces[3].id).outfitRole, 'shoes')
  const compare = { action: 'compare', rows: [[pieces[0].id, pieces[1].id, pieces[3].id], [pieces[0].id, pieces[3].id]] }
  await assert.rejects(call(stylist, 'wardrobe_items', { action: 'compare', rows: [[pieces[2].id]] }), { name: 'OperationError' })
  const preview = await call(stylist, 'wardrobe_items', compare)
  assert.deepEqual(JSON.parse(preview.content[0].text).rows, compare.rows)
  assert.doesNotMatch(preview.content[0].text, /PRIVATE|stylePreference|notes|https?:/)
  assert.equal((await call(stylist, 'outfits', { action: 'get', outfitId: look.id })).outfit.name, 'Everyday outfit')
  for (const [name, input] of [['wardrobe_items', compare], ['wardrobe_items', { action: 'image', itemId: pieces[0].id }], ['outfits', { action: 'image', outfitId: look.id }]]) {
    const result = await call(stylist, name, { ...input, maxWidth: 256 })
    const image = result.content.find(block => block.type === 'image'); assert.ok(image)
    const nonempty = await stylist.evaluate(async image => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(image.data), c => c.charCodeAt(0))], { type: image.mimeType }))
      const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height
      const ctx = canvas.getContext('2d'); ctx.drawImage(bitmap, 0, 0); bitmap.close()
      return ctx.getImageData(0, 0, canvas.width, canvas.height).data.some((value, i) => i % 4 === 3 && value > 100)
    }, image)
    assert.equal(nonempty, true)
  }
  const critique = { action: 'submit', requestId: crypto.randomUUID(), authorName: 'Test stylist', body: 'Try tucking this top into the trousers.', targetType: 'item', targetId: pieces[0].id }
  const comment = await call(stylist, 'sharing_feedback', critique)
  assert.equal((await call(stylist, 'sharing_feedback', critique)).feedbackId, comment.feedbackId)
  await assert.rejects(call(stylist, 'sharing_feedback', { action: 'review', feedbackId: comment.feedbackId, decision: 'resolve' }), { name: 'OperationError' })
  await assert.rejects(call(stylist, 'sharing_feedback', { ...critique, requestId: crypto.randomUUID(), targetId: pieces[2].id }), { name: 'OperationError' })
  const suggestion = await call(stylist, 'sharing_feedback', { action: 'submit', requestId: crypto.randomUUID(), authorName: 'Test stylist', body: 'A simple combination for work.', suggestion: { name: 'Stylist work outfit', items: [{ itemId: pieces[0].id, role: 'top' }, { itemId: pieces[1].id, role: 'bottom' }, { itemId: pieces[3].id, role: 'shoes' }] } })
  const discussions = await call(stylist, 'sharing_feedback', { action: 'read' })
  assert.equal(discussions.feedback.length, 2)
  assert.doesNotMatch(JSON.stringify(discussions), /\/api\/shared\/|PRIVATE STYLE|PRIVATE ITEM NOTES/)
  assert.equal((await call(stylist, 'sharing_feedback', { action: 'read', targetType: 'item', targetId: pieces[0].id })).feedback.length, 1)
  await stylist.getByRole('button', { name: 'Leave a comment', exact: true }).click()
  const openVisitorComments = stylist.getByRole('dialog', { name: 'Leave a comment', exact: true })
  await expect(openVisitorComments.getByRole('heading', { name: 'Stylist work outfit', exact: true })).toBeVisible()
  await openVisitorComments.getByRole('textbox', { name: 'Comment', exact: true }).fill('An unsent follow-up note.')

  await page.reload()
  assert.ok((await call(page, 'sharing_feedback', { action: 'read' })).feedback.some(entry => entry.id === comment.feedbackId))
  await page.getByRole('navigation', { name: 'Comment threads', exact: true }).getByRole('button').filter({ hasText: 'Stylist work outfit' }).click()
  const thumbnail = page.locator('article').filter({ has: page.getByRole('heading', { name: 'Stylist work outfit', exact: true }) }).locator('.owner-comment-media')
  await expect(thumbnail.locator('img')).toHaveCount(3)
  await expect.poll(() => thumbnail.locator('img').evaluateAll(images => images.every(image => image.complete && image.naturalWidth > 0))).toBe(true)
  async function checkThumbnailFits() {
    const clipped = await thumbnail.evaluate(frame => {
      const bounds = frame.querySelector('.shared-outfit-image').getBoundingClientRect()
      return [...frame.querySelectorAll('img')].filter(image => {
        const r = image.getBoundingClientRect(), piece = image.parentElement.getBoundingClientRect()
        return r.top < bounds.top - .5 || r.bottom > bounds.bottom + .5 || r.left < bounds.left - .5 || r.right > bounds.right + .5
          || r.top < piece.top - .5 || r.bottom > piece.bottom + .5
      }).map(image => image.alt)
    })
    assert.deepEqual(clipped, [], 'Every garment, including the small footwear image, should fit inside its piece and thumbnail')
  }
  await checkThumbnailFits()
  await page.setViewportSize({ width: 390, height: 844 })
  await checkThumbnailFits()
  await page.setViewportSize({ width: 1280, height: 900 })
  const thread = await call(page, 'sharing_feedback', { action: 'read', feedbackId: comment.feedbackId })
  assert.equal(thread.feedback.context.id, pieces[0].id)
  await page.getByRole('navigation', { name: 'Comment threads', exact: true }).getByRole('button').filter({ hasText: critique.body }).click()
  const referencedPiece = page.getByRole('button', { name: 'View Cotton top', exact: true })
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await referencedPiece.click()
    const preview = page.getByRole('dialog', { name: 'Cotton top', exact: true })
    await expect(preview.getByRole('img', { name: 'Cotton top', exact: true })).toBeVisible()
    await expect(preview.getByText(critique.body, { exact: true })).toBeVisible()
    await expect(preview.getByText('Saved description', { exact: true })).toBeVisible()
    const bounds = await preview.boundingBox()
    // Classic scrollbars reserve space under scrollbar-gutter: stable (Linux CI),
    // while overlay scrollbars do not (macOS). clientWidth can include a reserved
    // gutter while scroll-locked, so use the rendered root layout box instead.
    const layoutWidth = await page.evaluate(() => document.documentElement.getBoundingClientRect().width)
    assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= layoutWidth && bounds.y + bounds.height <= 844)
    if (width === 390) {
      assert.equal(Math.round(bounds.x), 0, 'The mobile preview should start at the layout viewport edge')
      assert.equal(Math.round(bounds.width), layoutWidth, 'The mobile preview should fill the available layout width')
    }
    assert.deepEqual((await new AxeBuilder({ page }).include('.owner-comment-preview').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()).violations, [])
    await page.keyboard.press('Escape')
    await expect(referencedPiece).toBeFocused()
  }
  await page.setViewportSize({ width: 1280, height: 900 })

  const messageRequest = { action: 'send', feedbackId: comment.feedbackId, reply: 'A follow-up message from the owner.', requestId: crypto.randomUUID() }
  await call(page, 'sharing_feedback', messageRequest)
  await call(page, 'sharing_feedback', messageRequest)
  const conversation = await call(page, 'sharing_feedback', { action: 'read', feedbackId: comment.feedbackId })
  assert.equal(conversation.feedback.replies.length, 1, 'Retrying Send must not duplicate a message')
  assert.equal(conversation.feedback.replies[0].body, messageRequest.reply)
  const visitorReplyRequest = { action: 'reply', feedbackId: comment.feedbackId, requestId: crypto.randomUUID(), authorName: 'Test stylist', body: 'Try the jacket open, then compare the silhouette.' }
  await call(stylist, 'sharing_feedback', visitorReplyRequest)
  await call(stylist, 'sharing_feedback', visitorReplyRequest)
  const exchange = await call(page, 'sharing_feedback', { action: 'read', feedbackId: comment.feedbackId })
  assert.equal(exchange.feedback.replies.length, 2, 'A visitor reply must stay in the original thread and be safe to retry')
  assert.equal(exchange.feedback.replies[1].author, 'visitor')
  assert.equal(exchange.feedback.replies[1].authorName, 'Test stylist')

  await assert.rejects(call(page, 'sharing_feedback', { action: 'review', feedbackId: comment.feedbackId, reply: 'Replace the sent reply' }), { name: 'OperationError' })
  assert.equal((await call(stylist, 'sharing_feedback', { action: 'read', targetType: 'item', targetId: pieces[0].id })).feedback[0].replies[0].body, messageRequest.reply)
  const resolved = await call(page, 'sharing_feedback', { action: 'review', feedbackId: comment.feedbackId, reply: 'Thanks, I will try that.', requestId: crypto.randomUUID(), decision: 'resolve' })
  assert.ok(resolved.feedback.replies.some(message => message.body === 'Thanks, I will try that.')); assert.equal(resolved.feedback.reviewStatus, 'resolved')
  await expect(page.getByText(critique.body, { exact: true })).toHaveCount(0)
  const approved = await call(page, 'sharing_feedback', { action: 'review', feedbackId: suggestion.feedbackId, decision: 'approve', reply: 'Saved it.', requestId: crypto.randomUUID() })
  assert.equal(approved.feedback.approvedOutfitId, suggestion.feedbackId)
  assert.equal((await call(page, 'sharing_feedback', { action: 'review', feedbackId: suggestion.feedbackId, decision: 'approve' })).feedback.approvedOutfitId, suggestion.feedbackId)
  const saved = await call(page, 'outfits', { action: 'get', outfitId: suggestion.feedbackId })
  assert.equal(saved.outfit.items.length, 3)
  await expect(page.getByText('Nothing waiting for review.', { exact: true })).toBeVisible()
  assert.equal((await call(page, 'sharing_feedback', { action: 'read', status: 'completed' })).feedback.length, 2)
  await page.getByRole('button', { name: 'Resolved', exact: true }).click()
  await page.getByRole('navigation', { name: 'Comment threads', exact: true }).getByRole('button').filter({ hasText: critique.body }).click()
  await expect(page.getByText('Thanks, I will try that.', { exact: true })).toBeVisible()
  assert.equal((await call(stylist, 'sharing_feedback', { action: 'read' })).feedback.length, 0)
  await stylist.bringToFront()
  await stylist.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(openVisitorComments.getByRole('heading', { name: 'Stylist work outfit', exact: true })).toHaveCount(0)
  await expect(openVisitorComments.getByRole('textbox', { name: 'Comment', exact: true })).toHaveValue('An unsent follow-up note.')
  await openVisitorComments.getByRole('button', { name: 'Close feedback', exact: true }).click()

  await assert.rejects(call(page, 'sharing_feedback', { action: 'remove', feedbackId: comment.feedbackId }), { name: 'OperationError' })
  await call(page, 'sharing_feedback', { action: 'review', feedbackId: comment.feedbackId, decision: 'reopen' })
  assert.equal((await call(page, 'sharing_feedback', { action: 'read' })).feedback.length, 1)
  assert.equal((await call(stylist, 'sharing_feedback', { action: 'read' })).feedback[0].id, comment.feedbackId)
  await call(page, 'sharing_feedback', { action: 'remove', feedbackId: comment.feedbackId, confirm: true })
  await call(stylist, 'sharing_feedback', { action: 'submit', requestId: crypto.randomUUID(), authorName: 'Test stylist', body: 'Compare this complete outfit with a lighter layer.', targetType: 'outfit', targetId: look.id })
  await page.getByRole('button', { name: 'To review', exact: true }).click()
  const referencedOutfit = page.getByRole('button', { name: 'View Everyday outfit', exact: true })
  await expect(referencedOutfit.locator('img')).toHaveCount(3)
  await referencedOutfit.click()
  const outfitPreview = page.getByRole('dialog', { name: 'Everyday outfit', exact: true })
  await expect(outfitPreview.getByRole('img', { name: 'Everyday outfit', exact: true })).toBeVisible()
  await expect(outfitPreview.getByText('Compare this complete outfit with a lighter layer.', { exact: true })).toBeVisible()
  await expect(outfitPreview.locator('.owner-comment-preview__image img')).toHaveCount(3)
  await outfitPreview.getByRole('button', { name: 'Close preview', exact: true }).click()
  await call(page, 'sharing', { action: 'save', linkId: link.id, feedbackEnabled: false, confirm: true })
  await assert.rejects(call(stylist, 'sharing_feedback', { ...critique, requestId: crypto.randomUUID() }), { name: 'OperationError' })
  const replaced = (await call(page, 'sharing', { action: 'replace', linkId: link.id, confirm: true })).link
  await assert.rejects(call(stylist, 'wardrobe_items', { action: 'list' }), { name: 'OperationError' })
  await stylist.goto(replaced.url)
  await call(stylist, 'wardrobe_items', { action: 'list' })
  await call(page, 'sharing', { action: 'revoke', linkId: link.id, confirm: true })
  await assert.rejects(call(stylist, 'outfits', { action: 'image', outfitId: look.id }), { name: 'OperationError' })
  await assert.rejects(call(stylist, 'wardrobe_items', compare), { name: 'OperationError' })
  assert.deepEqual(visitorAi, [])
  // Same signed-in tab changing to a visitor page must lose every owner mutation tool.
  const gallery = (await call(page, 'sharing', { action: 'save', scope: 'closet', confirm: true })).link
  await page.goto(gallery.url)
  await call(page, 'wardrobe_items', { action: 'list' })
  assert.deepEqual(await names(page), await names(stylist))
  assert.deepEqual(errors, [])
  console.log('Sharing WebMCP: scoped reads/images, stylist submissions, retries, owner combined reviews, approval persistence, UI refresh, confirmations, disabled/revoked links and registration cleanup verified')
} finally { await browser.close(); await app.close() }
