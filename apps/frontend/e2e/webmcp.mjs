import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readdir, writeFile, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { chromium, expect } from '@playwright/test'
import { startApplication } from './application.mjs'

// Default: deterministic precut fixtures, no model downloads.
// Optional diagnostic: pass a directory of real images to exercise processing too.
// This covers the built client + backend Worker, not the frontend Worker or OAuth.
const imageDirectory = process.argv[2] ?? process.env.SARDROBE_DEMO_IMAGES
const output = resolve(process.env.SARDROBE_E2E_OUTPUT_DIR ?? 'test-results/webmcp')
await mkdir(output, { recursive: true })
const app = await startApplication({ allowRemoteModels: Boolean(imageDirectory) })
let browser
let page
const errors = []
const writes = []
const report = { passed: false, mode: imageDirectory ? 'demo diagnostic' : 'integration' }

try {
  browser = await chromium.launch({ headless: true, args: ['--disable-features=WebMCP'] })
  const context = await browser.newContext()
  await context.addInitScript(() => { globalThis.__nativeWebMcp = document.modelContext !== undefined })
  page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (/Could not register/.test(message.text())) errors.push(message.text())
  })
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/') && !['GET', 'HEAD'].includes(request.method())) {
      writes.push(request.method() + ' ' + request.url())
    }
  })
  page.on('response', (response) => {
    if (new URL(response.url()).pathname.startsWith('/api/') && response.status() >= 400) {
      errors.push(response.status() + ' ' + response.url())
    }
  })

  async function waitTool(name) {
    await expect.poll(() => page.evaluate(async (name) =>
      (await document.modelContext?.getTools() ?? []).some((tool) => tool.name === name), name),
    { timeout: 15000 }).toBe(true)
  }
  async function call(name, input = {}) {
    await waitTool(name)
    const result = await page.evaluate(async ({ name, input }) => {
      const context = document.modelContext
      const tool = (await context.getTools()).find((tool) => tool.name === name)
      try { return { value: JSON.parse(await context.executeTool(tool, input)) } }
      catch (error) { return { error: { name: error.name, message: error.message } } }
    }, { name, input })
    if (result.error) throw Object.assign(new Error(result.error.message), { name: result.error.name })
    return result.value
  }
  // The spec intentionally hides callback errors behind OperationError. Verify
  // that name, that no write was attempted, and unchanged state at each call site.
  async function rejectedWithoutWrite(name, input) {
    const before = writes.length
    await assert.rejects(call(name, input), { name: 'OperationError' })
    assert.equal(writes.length, before, 'Rejected input must not reach a mutation endpoint')
  }
  async function inspectImage(name, input, expectedColors = []) {
    const result = await call(name, { action: 'image', ...input, maxWidth: 384 })
    if (input.action === 'compare') {
      const meta = JSON.parse(result.content.find(block => block.type === 'text').text)
      assert.equal(meta.kind, 'wardrobe.comparison')
      assert.deepEqual(meta.rows, input.rows)
      assert.ok(meta.width <= 384 && meta.height <= 384)
      assert.doesNotMatch(JSON.stringify(meta), /notes|email|https?:/)
    }
    const image = result.content.find((block) => block.type === 'image')
    assert.ok(image, name + ' must return image content')
    const pixels = await page.evaluate(async ({ data, mimeType }) => {
      const bitmap = await createImageBitmap(await (await fetch('data:' + mimeType + ';base64,' + data)).blob())
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(bitmap, 0, 0)
      bitmap.close()
      const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      let visible = 0, red = 0, blue = 0
      for (let i = 0; i < rgba.length; i += 4) {
        if (rgba[i + 3] < 32) continue
        visible++
        if (rgba[i] > rgba[i + 2] + 80 && rgba[i] > rgba[i + 1] + 80) red++
        if (rgba[i + 2] > rgba[i] + 80 && rgba[i + 2] > rgba[i + 1] + 80) blue++
      }
      return { total: rgba.length / 4, visible, red, blue, corner: [...rgba.slice(0, 4)] }
    }, image)
    if (input.format) assert.equal(image.mimeType, input.format)
    if (input.format === 'image/jpeg') assert.ok(pixels.corner.slice(0, 3).every(value => value > 220))
    assert.ok(pixels.visible / pixels.total > 0.02, name + ' returned an empty or nearly transparent image')
    for (const color of expectedColors) {
      assert.ok(pixels[color] > 32, name + ' lost the ' + color + ' fixture')
    }
  }
  const readPlan = (id) => call('packing_plans', { action: 'get', planId: id }).then((result) => result.plan)
  const readItem = (id) => call('wardrobe_items', { action: 'get', itemId: id }).then((result) => result.item)

  await page.goto(app.origin)
  assert.equal(await page.evaluate(() => globalThis.__nativeWebMcp), false)
  const overview = await call('sardrobe_overview')
  assert.equal(overview.site.name, 'Sardrobe')

  // Discover and verify the skill as a signed-out client before entering the app.
  async function publicFile(path, mime) {
    const response = await context.request.get(app.origin + path, { maxRedirects: 0 })
    assert.equal(response.status(), 200, path)
    assert.equal(response.headers()['content-type'].split(';')[0], mime)
    return response.body()
  }
  const index = JSON.parse(await publicFile('/.well-known/agent-skills/index.json', 'application/json'))
  assert.equal(index.$schema, 'https://schemas.agentskills.io/discovery/0.2.0/schema.json')
  assert.equal(index.skills.length, 1)
  const [skill] = index.skills
  assert.equal(skill.name, 'sardrobe')
  assert.equal(skill.type, 'skill-md')
  assert.equal(skill.url, '/.well-known/agent-skills/sardrobe/SKILL.md')
  const markdown = await publicFile(skill.url, 'text/markdown')
  assert.equal(skill.digest, 'sha256:' + createHash('sha256').update(markdown).digest('hex'))
  assert.ok(markdown.toString().startsWith(`---\nname: ${skill.name}\ndescription: ${skill.description}\n---\n`))
  assert.deepEqual(await publicFile('/.well-known/sardrobe-agent-guide.md', 'text/markdown'), markdown)
  assert.equal(overview.webmcp.agentGuideUrl, skill.url)
  await expect(page.getByRole('link', { name: 'Open agent instructions' })).toHaveAttribute('href', skill.url)
  await page.evaluate(() => {
    navigator.clipboard.writeText = async text => { globalThis.copiedSkill = text }
  })
  const copyGuide = page.getByRole('button', { name: 'Copy agent instructions' })
  await copyGuide.click()
  await expect(page.getByRole('button', { name: 'Copied agent instructions' })).toHaveText('Copied')
  await expect(page.getByRole('status').filter({ hasText: 'Copied agent instructions' })).toHaveClass(/sr-only/)
  assert.equal(await page.evaluate(() => globalThis.copiedSkill), markdown.toString())
  await expect(copyGuide).toHaveText('Copy')

  assert.equal((await context.request.get(app.origin + '/api/wardrobe/items')).status(), 401)
  await context.addCookies([app.cookie])
  await page.goto(app.origin + '/app/#upload')
  await waitTool('import_drafts')
  const guide = await call('sardrobe_overview')
  assert.equal(guide.page, 'import')
  assert.equal(guide.agentGuideUrl, skill.url)
  assert.equal(guide.tools.length, 11)
  assert.equal(guide.labels, undefined)
  const { labels } = await call('sardrobe_overview', { includeLabels: true })
  assert.ok(labels.subcategories.Tops.includes('Polo'))
  assert.ok(!labels.subcategories.Bottoms.includes('Polo'))
  assert.ok(labels.colors.includes('Burgundy'))
  assert.ok(guide.tools.every(name => !name.endsWith('_image')))

  // Check the real menu without fetching model weights in CI.
  const modelWorker = '**/_astro/worker-*.js'
  await page.route(modelWorker, async route => route.fulfill({
    response: await route.fetch(),
    contentType: 'text/javascript',
    body: 'self.onmessage = ({data}) => self.postMessage(data.load ? {type:"ready"} : {type:"answer", id:data.id, text:"Red shirt with long sleeves."})',
  }))
  const menu = page.getByRole('button', { name: /Open account menu/ })
  const off = page.getByRole('menuitemradio', { name: 'Off', exact: true })
  const small = page.getByRole('menuitemradio', { name: /Small and quick/ })
  const large = page.getByRole('menuitemradio', { name: /Large and detailed/ })
  await menu.click()
  await expect(off).toBeChecked()
  await expect(small).not.toBeChecked()
  await expect(large).not.toBeChecked()
  await large.press('Enter')
  await expect(large).toBeChecked()
  await off.click()
  await expect(off).toBeChecked()
  await small.click()
  await expect(small).toBeChecked()
  await off.click()
  await expect(off).toBeChecked()
  await off.press('Escape')

  const editStyle = async () => {
    await menu.click()
    await page.getByRole('menuitem', { name: 'My style', exact: true }).press('Enter')
  }
  const styleDialog = page.getByRole('dialog', { name: 'My style' })
  const preference = styleDialog.getByRole('textbox')
  await editStyle()
  await expect(preference).toHaveValue('')
  await preference.fill('  Casual chic  ')
  await styleDialog.getByRole('button', { name: 'Save style' }).click()
  await expect(styleDialog).toBeHidden()
  const empty = await call('wardrobe_items', { action: 'list', compact: true })
  assert.equal(empty.count, 0)
  assert.equal(empty.stylePreference, 'Casual chic')
  assert.doesNotMatch(JSON.stringify(await call('sardrobe_overview')), /Casual chic/)

  let files
  let fixtureColors = []
  if (imageDirectory) {
    files = (await readdir(imageDirectory)).filter((name) => /\.(png|jpe?g|webp)$/i.test(name)).sort()
      .map((name) => resolve(imageDirectory, name))
    assert.ok(files.length >= 2, 'The demo diagnostic needs at least two images')
  } else {
    fixtureColors = ['red', 'blue', 'red']
    const pngs = await page.evaluate(() => ['#e02020', '#2020e0', '#a02020'].map((color) => {
      const canvas = document.createElement('canvas')
      canvas.width = 96
      canvas.height = 128
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(24, 16, 48, 96)
      return canvas.toDataURL('image/png').split(',')[1]
    }))
    files = pngs.map((png, i) => ({ name: fixtureColors[i] + '-' + i + '.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') }))
  }
  await page.locator('input[type=file]').setInputFiles(files)
  await expect.poll(async () => {
    const result = await call('import_drafts', { action: 'list' })
    assert.deepEqual(result.drafts.filter((draft) => draft.status === 'failed'), [])
    return result.drafts.filter((draft) => draft.status === 'ready').length
  }, { timeout: imageDirectory ? 600000 : 30000 }).toBe(files.length)

  const drafts = (await call('import_drafts', { action: 'list' })).drafts
  if (!imageDirectory) {
    // Exercise the preview, cancellation and approval boundaries without
    // downloading segmentation weights or sending a photo off-device in CI.
    await page.route('**/_astro/cleanup.worker-*.js', async route => route.fulfill({
      response: await route.fetch(),
      contentType: 'text/javascript',
      body: `let passes = 0
        self.onmessage = () => self.postMessage({
          worn: true, issue: ++passes === 2 ? 'outfit' : undefined,
          alpha: new Uint8ClampedArray(256 * 256).fill(255)
        })`,
    }))
    const cleanup = page.getByRole('dialog', { name: 'Edit cutout' })
    const before = writes.length
    await rejectedWithoutWrite('import_draft_mutate', { action: 'cleanup', draftId: drafts[0].id })
    await expect(cleanup).toBeHidden()
    const edit = page.getByRole('button', { name: 'Edit cutout' })
    await edit.press('Enter')
    await expect(cleanup.locator('img')).toHaveCount(1)
    await expect(cleanup.getByText('Preview')).toHaveCount(0)
    await expect(cleanup.getByRole('button', { name: 'Apply changes' })).toHaveCount(0)
    await rejectedWithoutWrite('import_draft_mutate', { draftId: drafts[0].id, action: 'discard', confirm: true })
    await page.keyboard.press('Escape')
    await expect(cleanup).toBeHidden()
    await page.getByRole('button', { name: 'Edit cutout' }).click()
    await cleanup.getByRole('button', { name: 'Flip horizontally' }).click()
    await expect(cleanup.locator('img')).toHaveCount(2)
    await cleanup.getByRole('button', { name: 'Apply changes' }).click()
    await expect(cleanup).toBeHidden()
    assert.equal(writes.length, before)
    assert.equal((await app.media.list()).objects.length, 0)
    await menu.click()
    await small.click()
    await expect(page.locator('.site-user-menu__ai-status')).toHaveText('Ready on this device')
    await small.press('Escape')
    await page.getByRole('tab', { name: 'Review ' + drafts.length }).click()
    const editor = page.locator('.closet-draft-editor')
    const queue = page.locator('#import-status')
    await expect(queue).toContainText('Queue status')
    await expect(queue.locator('.closet-process-status__dot')).toHaveCount(0)
    const checkReviewText = async () => {
      const labels = editor.locator('.closet-draft-editor__status, figcaption')
      await expect(labels).toHaveCount(3)
      for (const label of await labels.all()) await expect(label).toHaveCSS('font-weight', '400')
    }
    await expect(queue).toHaveCSS('font-weight', '400')
    await expect(queue.getByText('Queue status')).toHaveCSS('text-transform', 'none')
    for (const label of await queue.locator('.closet-process-status__copy > span').all()) {
      await expect(label).toHaveCSS('font-weight', '400')
    }
    await expect(page.locator('.closet-draft-card__name').first()).toHaveCSS('font-weight', '400')
    await checkReviewText()
    await expect(editor.getByRole('textbox', { name: 'Private notes' })).toHaveCount(0)
    await editor.getByRole('button', { name: 'Autofill from photo' }).click()
    const undo = editor.getByRole('button', { name: 'Undo', exact: true })
    await expect(undo).toBeVisible()
    await page.setViewportSize({ width: 320, height: 820 })
    await expect(page.locator('#photo-guide')).toContainText('flat on a plain, contrasting surface')
    await page.getByRole('tab', { name: 'Review', exact: true }).click()
    await checkReviewText()
    const filled = editor.getByRole('status').filter({ hasText: 'Details autofilled' })
    const messageBox = await filled.boundingBox(), undoBox = await undo.boundingBox()
    assert.ok(Math.abs(messageBox.y + messageBox.height / 2 - undoBox.y - undoBox.height / 2) < 2)
    const description = editor.getByRole('textbox', { name: 'Description' })
    await description.fill('Keep this manual edit')
    await undo.press('Enter')
    await expect(description).toHaveValue('Keep this manual edit')
    await expect(editor.getByRole('button', { name: 'Autofill from photo' })).toBeVisible()
    await page.setViewportSize({ width: 1280, height: 720 })
    await menu.click()
    await off.click()
    await off.press('Escape')
  }
  await page.unroute(modelWorker)
  const saved = []
  for (const [index, draft] of drafts.entries()) {
    const colors = imageDirectory ? [] : [draft.fileName.split('-')[0]]
    await inspectImage('import_drafts', { draftId: draft.id }, colors)
    await call('import_draft_mutate', { action: 'update', draftId: draft.id, fields: {
      name: draft.fileName, category: index === 0 ? 'Tops' : 'Bottoms', notes: 'Integration fixture',
    } })
    if (index === 0) {
      await rejectedWithoutWrite('import_draft_mutate', { action: 'submit', draftId: draft.id })
      assert.equal((await call('wardrobe_items', { action: 'list' })).count, 0)
      assert.equal((await app.media.list()).objects.length, 0)
      assert.equal((await call('import_drafts', { action: 'get', draftId: draft.id })).draft.status, 'ready')
    }
    const result = await call('import_draft_mutate', { action: 'submit', draftId: draft.id, confirm: true })
    saved.push({ id: result.itemId, colors })
  }
  assert.equal((await call('import_drafts', { action: 'list' })).count, 0)
  assert.equal((await app.media.list()).objects.length, files.length)
  await page.reload()
  assert.equal((await call('wardrobe_items', { action: 'list' })).count, files.length)
  const first = await call('wardrobe_items', { action: 'list', compact: true, limit: 1 })
  assert.equal(first.stylePreference, 'Casual chic')
  assert.equal((await call('wardrobe_items', { action: 'list' })).stylePreference, 'Casual chic')
  assert.doesNotMatch(JSON.stringify(first.items), /Casual chic/)
  assert.equal(first.totalMatches, files.length)
  assert.equal(first.count, 1)
  if (!imageDirectory) {
    const itemId = saved[0].id
    const original = await readItem(itemId)
    const before = writes.length
    const cleanup = page.getByRole('dialog', { name: 'Edit cutout' })
    assert.equal((await call('wardrobe_item_mutate', { action: 'cleanup', itemId, confirm: true })).saved, false)
    await expect(cleanup.getByRole('button', { name: 'Replace cutout' })).toBeEnabled()
    await rejectedWithoutWrite('wardrobe_item_mutate', { action: 'delete', itemId, confirm: true })
    assert.equal(writes.length, before)
    await cleanup.getByRole('button', { name: 'Replace cutout' }).click()
    await expect(cleanup).toBeHidden()
    const updated = await readItem(itemId)
    assert.notEqual(updated.media.reference.id, original.media.reference.id)
    assert.deepEqual(updated.metadata, original.metadata)
    assert.equal((await app.media.list()).objects.length, files.length)
  }
  assert.ok(first.nextCursor)
  assert.ok(!('authenticatedUser' in first) && !('notes' in first.items[0]))
  const rest = await call('wardrobe_items', { action: 'list', compact: true, cursor: first.nextCursor, limit: 500 })
  assert.equal(rest.stylePreference, undefined)
  await editStyle()
  await expect(preference).toHaveValue('Casual chic')
  await styleDialog.getByRole('button', { name: 'Clear' }).click()
  await styleDialog.getByRole('button', { name: 'Remove style' }).click()
  await expect(styleDialog).toBeHidden()
  assert.equal((await call('wardrobe_items', { action: 'list' })).stylePreference, undefined)
  assert.equal(rest.items.length, files.length - 1)
  assert.equal(rest.nextCursor, null)
  assert.ok(rest.items.every(item => item.id !== first.items[0].id))
  await rejectedWithoutWrite('wardrobe_items', { action: 'list', cursor: 'missing' })
  for (const [index, item] of saved.entries()) {
    const stored = await readItem(item.id)
    assert.equal(stored.metadata.name.value, drafts[index].fileName)
    assert.equal(stored.metadata.notes.value, 'Integration fixture')
    await inspectImage('wardrobe_items', { itemId: item.id }, item.colors)
  }
  const beforePreview = writes.length
  const rows = [[saved[0].id, saved[1].id], [saved[1].id, saved[0].id]]
  await inspectImage('wardrobe_items', { action: 'compare', rows }, fixtureColors.slice(0, 2))
  assert.equal(writes.length, beforePreview)
  for (const invalid of [[], [[]], [['not-a-saved-id']], Array(5).fill(rows[0]), [Array(8).fill(saved[0].id)]]) {
    await rejectedWithoutWrite('wardrobe_items', { action: 'compare', rows: invalid })
  }
  const compact = [...first.items, ...rest.items]
  assert.equal(compact.find(item => item.id === saved[0].id).outfitRole, 'top')
  assert.equal(compact.find(item => item.id === saved[1].id).outfitRole, 'bottom')
  if (!imageDirectory) await inspectImage('wardrobe_items', { itemId: saved[0].id, format: 'image/jpeg' }, saved[0].colors)
  await call('wardrobe_item_mutate', { action: 'update', itemId: saved[0].id, fields: {
    notes: '', subcategory: 'Shirt', description: 'A shirt', season: ['Winter'], occasion: ['Work'], color: 'Red',
  } })
  const gaps = await call('wardrobe_items', { action: 'list', compact: true, missingOnly: true, limit: 500 })
  assert.ok(!gaps.items.some(item => item.id === saved[0].id))
  assert.ok(gaps.items.some(item => item.id === saved[1].id))
  assert.deepEqual((await readItem(saved[0].id)).metadataGaps, [])
  await call('wardrobe_item_mutate', { action: 'update', itemId: saved[0].id, fields: { notes: 'Persist this edit', season: ['Winter'] } })
  await rejectedWithoutWrite('wardrobe_item_mutate', { action: 'update', itemId: saved[0].id, fields: { category: 'Invented' } })
  const stored = await readItem(saved[0].id)
  assert.equal(stored.metadata.category.value, 'Tops')
  assert.equal(stored.metadata.notes.value, 'Persist this edit')
  assert.deepEqual(stored.metadata.season.values, ['Winter'])
  await call('wardrobe_item_mutate', { action: 'update', itemId: saved[0].id, fields: { subcategory: 'Shirt' } })
  await call('wardrobe_item_mutate', { action: 'update', itemId: saved[0].id, fields: { category: 'Bags' } })
  assert.equal((await readItem(saved[0].id)).metadata.subcategory.value, null)
  await call('wardrobe_item_mutate', { action: 'update', itemId: saved[0].id, fields: { category: 'Tops' } })
  console.log('Import, image pixels, persistence and rejected writes verified')

  const items = [{ itemId: saved[0].id, role: 'top' }, { itemId: saved[1].id, role: 'bottom', rotation: 12, scale: 0.9 }]
  const outfit = (await call('outfit_mutate', { action: 'create', name: 'Integration outfit', items })).outfit
  const getOutfit = () => call('outfits', { action: 'get', outfitId: outfit.id }).then((result) => result.outfit)
  assert.deepEqual((await getOutfit()).items.map((item) => [item.id, item.role.value]).sort(), items.map((item) => [item.itemId, item.role]).sort())
  await inspectImage('outfits', { outfitId: outfit.id }, fixtureColors.slice(0, 2))
  await rejectedWithoutWrite('outfit_mutate', { action: 'update', outfitId: outfit.id, name: 'Replacement', items: [items[0]] })
  assert.equal((await getOutfit()).items.length, 2)
  await call('outfit_mutate', { action: 'update', outfitId: outfit.id, name: 'Updated outfit', items, confirm: true })
  await page.reload()
  assert.equal((await getOutfit()).name, 'Updated outfit')
  await inspectImage('outfits', { outfitId: outfit.id }, fixtureColors.slice(0, 2))

  if (!imageDirectory) {
    const original = await getOutfit()
    const bottom = original.items.find(item => item.role.value === 'bottom')
    const button = name => page.getByRole('button', { name, exact: true })
    await button('Open outfit Updated outfit, 2 pieces').click()
    await button('Try variations').click()
    await expect(button('Review as new')).toBeDisabled()
    await page.getByRole('radio', { name: drafts[0].fileName }).check()
    await expect(page.getByText(/No other pieces match/)).toBeVisible()
    await page.getByRole('radio', { name: drafts[1].fileName }).check()
    await button('Use ' + drafts[2].fileName).press('Enter')
    await button('Review as new').click()
    await expect(button('Delete')).toHaveCount(0)
    await button('Save').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const looks = await call('outfits', { action: 'list', compact: true })
    assert.equal(looks.count, 2)
    const copy = looks.outfits.find(look => look.id !== outfit.id)
    assert.equal(copy.name, 'Updated outfit — ' + drafts[2].fileName)
    const variation = (await call('outfits', { action: 'get', outfitId: copy.id })).outfit
    assert.deepEqual(variation.items.find(item => item.id === saved[2].id).placement, bottom.placement)
    assert.deepEqual((await getOutfit()).items, original.items)
    await call('outfit_mutate', { action: 'delete', outfitId: copy.id, confirm: true })
  }

  const plan = (await call('packing_plan_mutate', { action: 'create', name: 'Integration trip', startDate: '2027-01-03', endDate: '2027-01-06', itemIds: [saved[0].id], outfitIds: [outfit.id] })).plan
  const changePlan = (input) => call('packing_plan_mutate', { planId: plan.id, ...input })
  await changePlan({ action: 'update', notes: 'Notes-only update' })
  let detail = await readPlan(plan.id)
  assert.deepEqual([detail.plan, detail.startDate, detail.endDate, detail.status, detail.notes],
    [plan.plan, plan.startDate, plan.endDate, plan.status, 'Notes-only update'])
  assert.deepEqual(detail.items.map((row) => row.item.id), [saved[0].id])
  assert.deepEqual(detail.outfits.map((row) => row.outfit.id), [outfit.id])
  await changePlan({ action: 'set_item_packed', rowId: detail.items[0].id, packed: true })
  await changePlan({ action: 'set_outfit_packed', rowId: detail.outfits[0].id, packed: true })
  await page.reload()
  detail = await readPlan(plan.id)
  assert.deepEqual([detail.status, detail.packedCount, detail.totalCount], ['packed', 2, 2])
  assert.ok(detail.items[0].packedAt && detail.outfits[0].packedAt)
  await changePlan({ action: 'set_item_packed', rowId: detail.items[0].id, packed: false })
  detail = await readPlan(plan.id)
  assert.deepEqual([detail.status, detail.packedCount, detail.items[0].packedAt], ['planning', 1, null])
  await changePlan({ action: 'add_items', itemIds: [saved[1].id] })
  detail = await readPlan(plan.id)
  assert.deepEqual(detail.items.map((row) => row.item.id).sort(), saved.slice(0, 2).map((item) => item.id).sort())
  await changePlan({ action: 'remove_item', rowId: detail.items.find((row) => row.item.id === saved[1].id).id })
  await changePlan({ action: 'remove_outfit', rowId: detail.outfits[0].id })
  detail = await readPlan(plan.id)
  assert.deepEqual(detail.items.map((row) => row.item.id), [saved[0].id])
  assert.deepEqual(detail.outfits, [])
  await changePlan({ action: 'add_outfits', outfitIds: [outfit.id] })
  assert.deepEqual((await readPlan(plan.id)).outfits.map((row) => row.outfit.id), [outfit.id])
  console.log('Outfit composition, partial updates and checklist state verified')

  await rejectedWithoutWrite('packing_plan_mutate', { planId: plan.id, action: 'delete' })
  assert.equal((await readPlan(plan.id)).id, plan.id)
  await changePlan({ action: 'delete', confirm: true })
  assert.equal((await call('packing_plans', { action: 'list' })).count, 0)
  await call('outfit_mutate', { action: 'delete', outfitId: outfit.id, confirm: true })
  assert.equal((await call('outfits', { action: 'list' })).count, 0)
  const mediaKey = (await app.db.prepare('SELECT object_key FROM wardrobe_item_media WHERE item_id = ?').bind(saved[0].id).first()).object_key
  await rejectedWithoutWrite('wardrobe_item_mutate', { itemId: saved[0].id, action: 'delete' })
  assert.ok(await app.media.head(mediaKey))
  await call('wardrobe_item_mutate', { itemId: saved[0].id, action: 'delete', confirm: true })
  assert.equal(await app.media.head(mediaKey), null)
  assert.equal((await app.db.prepare('SELECT id FROM wardrobe_items WHERE id = ?').bind(saved[0].id).first()), null)
  assert.deepEqual((await call('wardrobe_items', { action: 'list' })).items.map((item) => item.id).sort(), saved.slice(1).map((item) => item.id).sort())
  if (!imageDirectory) {
    // Check automatic cleanup independently of optional planning AI.
    await page.setViewportSize({ width: 390, height: 740 })
    await page.goto(app.origin + '/app/#upload')
    const photo = await page.evaluate(() => {
      Object.defineProperty(navigator, 'hardwareConcurrency', { value: 8 })
      Object.defineProperty(navigator, 'deviceMemory', { value: 8 })
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 256
      canvas.getContext('2d').fillRect(40, 25, 176, 200)
      return canvas.toDataURL().split(',')[1]
    })
    const sample = { name: 'sample.png', mimeType: 'image/png', buffer: Buffer.from(photo, 'base64') }
    const beforeCleanup = writes.length
    await page.locator('input[type=file]').setInputFiles(sample)
    await expect.poll(async () => (await call('import_drafts', { action: 'list' })).drafts[0]?.cleanupApplied).toBe(true)
    await page.getByRole('tab', { name: 'Review', exact: true }).click()
    await page.getByRole('button', { name: 'Undo edit' }).click()
    const [restored] = (await call('import_drafts', { action: 'list' })).drafts
    assert.equal(restored.cleanupApplied, false)
    assert.equal(writes.length, beforeCleanup)
    await call('import_draft_mutate', { action: 'discard', draftId: restored.id, confirm: true })

    // Only the second inference on the same worker returns an outfit.
    await page.locator('input[type=file]').setInputFiles({ ...sample, name: 'outfit.png' })
    await expect.poll(async () => (await call('import_drafts', { action: 'list' })).drafts[0]?.message)
      .toContain('separate photo')
    const [outfitDraft] = (await call('import_drafts', { action: 'list' })).drafts
    assert.equal(outfitDraft.cleanupApplied, false)
    await expect(page.locator('.closet-draft-editor__status')).toContainText('separate photo')
    await expect(page.locator('.closet-draft-editor .cutout-cleanup')).toHaveCount(0)
    await rejectedWithoutWrite('import_draft_mutate', { action: 'cleanup', draftId: outfitDraft.id })
    await expect(page.getByRole('dialog')).toHaveCount(0)
    assert.equal(writes.length, beforeCleanup)
    await call('import_draft_mutate', { action: 'discard', draftId: outfitDraft.id, confirm: true })

    // Exercise the real reconstruction worker on a one-sleeved cutout.
    const shirt = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 360
      canvas.height = 440
      const ctx = canvas.getContext('2d')
      ctx.fillRect(90, 20, 180, 400)
      ctx.fillRect(25, 35, 65, 160)
      return canvas.toDataURL().split(',')[1]
    })
    const modelRequests = []
    const trackModel = request => {
      if (new URL(request.url()).pathname.startsWith('/models/')) modelRequests.push(request.url())
    }
    page.on('request', trackModel)
    await page.locator('input[type=file]').setInputFiles({ ...sample, name: 'shirt.png', buffer: Buffer.from(shirt, 'base64') })
    const current = page.locator('.closet-preview--cutout img')
    const undoRepair = page.getByRole('button', { name: 'Undo repair' })
    await expect(undoRepair).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByText(/reconstruct/i)).toHaveCount(0)
    const [automatic] = (await call('import_drafts', { action: 'list' })).drafts
    assert.equal(automatic.status, 'ready')
    assert.equal(automatic.sleeveRepaired, true)
    await inspectImage('import_drafts', { draftId: automatic.id })
    const repaired = await current.getAttribute('src')
    await current.evaluate(img => img.decode())
    assert.ok(await current.evaluate(img => img.naturalWidth > img.naturalHeight))
    await undoRepair.press('Enter')
    await expect(current).not.toHaveAttribute('src', repaired)
    const restoredShirt = await call('import_drafts', { action: 'get', draftId: automatic.id })
    assert.equal(restoredShirt.draft.sleeveRepaired, false)
    await page.getByRole('button', { name: 'Redo repair' }).click()
    await expect(current).toHaveAttribute('src', repaired)
    page.off('request', trackModel)
    assert.deepEqual(modelRequests, [])
    assert.equal(writes.length, beforeCleanup)
    const [shirtDraft] = (await call('import_drafts', { action: 'list' })).drafts
    await call('import_draft_mutate', { action: 'discard', draftId: shirtDraft.id, confirm: true })

    // A failed repair must keep the isolated cutout ready and usable.
    await page.evaluate(() => {
      const NativeWorker = window.Worker
      let attempts = 0
      window.Worker = class extends NativeWorker {
        constructor(url, options) {
          super(url, options)
          if (String(url).includes('reconstruct.worker-')) {
            this.postMessage = () => {
              if (++attempts === 1) this.dispatchEvent(new MessageEvent('message', { data: { error: 'shape' } }))
              else window.Worker = NativeWorker
            }
          }
        }
      }
    })
    const repairFixture = { ...sample, name: 'repair.png', buffer: Buffer.from(shirt, 'base64') }
    await page.locator('input[type=file]').setInputFiles(repairFixture)
    await expect(page.locator('.closet-draft-editor__status')).toContainText('sleeve may be missing')
    const [fallback] = (await call('import_drafts', { action: 'list' })).drafts
    assert.equal(fallback.status, 'ready')
    assert.equal(fallback.sleeveRepaired, false)
    await inspectImage('import_drafts', { draftId: fallback.id })
    await call('import_draft_mutate', { action: 'discard', draftId: fallback.id, confirm: true })

    // A pending repair cannot be saved. Discarding it releases the queue.
    await page.locator('input[type=file]').setInputFiles(repairFixture)
    await expect(page.locator('.closet-draft-editor__status')).toContainText('Filling in')
    const [pending] = (await call('import_drafts', { action: 'list' })).drafts
    assert.equal(pending.status, 'processing')
    assert.equal(pending.canSave, false)
    await rejectedWithoutWrite('import_draft_mutate', { action: 'submit', draftId: pending.id, confirm: true })
    await call('import_draft_mutate', { action: 'discard', draftId: pending.id, confirm: true })
    assert.equal(writes.length, beforeCleanup)

    // Reproduce Safari's silent PNG fallback when the canvas is asked for WebP.
    await page.evaluate(() => {
      const nativeExport = HTMLCanvasElement.prototype.toBlob
      HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
        nativeExport.call(this, callback, type === 'image/webp' ? 'image/png' : type, quality)
      }
    })
    await page.locator('input[type=file]').setInputFiles(files[0])
    await expect.poll(async () => {
      const { drafts } = await call('import_drafts', { action: 'list' })
      return drafts[0]?.status
    }, { timeout: 15000 }).toBe('ready')
    const [draft] = (await call('import_drafts', { action: 'list' })).drafts
    await call('import_draft_mutate', { action: 'update', draftId: draft.id, fields: { category: 'Tops' } })
    await page.getByRole('tab', { name: 'Review', exact: true }).click()
    await page.getByRole('button', { name: 'Save selected', exact: true }).click()
    await expect(page.getByRole('tab', { name: 'Gallery' })).toHaveAttribute('aria-selected', 'true')
    const [created] = (await call('wardrobe_items', { action: 'list' })).items.filter(item => !saved.some(previous => previous.id === item.id))
    const row = await app.db.prepare('SELECT object_key FROM wardrobe_item_media WHERE item_id = ?').bind(created.id).first()
    const file = await app.media.get(row.object_key)
    const bytes = Buffer.from(await file.arrayBuffer())
    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP')
    await page.reload()
    await inspectImage('wardrobe_items', { itemId: created.id, format: 'image/png' }, [fixtureColors[0]])
    console.log('Verified WebP fallback, mobile queue reset and persisted cutout')
  }
  assert.deepEqual(errors, [])
  report.passed = true
  console.log('Confirmed deletion removes the exact item and its stored media')
} catch (error) {
  report.error = error.stack
  await page?.screenshot({ path: join(output, 'failure.png'), fullPage: true }).catch(() => {})
  console.error(error)
  process.exitCode = 1
} finally {
  if (report.passed) await rm(join(output, 'failure.png'), { force: true })
  report.errors = errors
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2))
  await browser?.close()
  await app.close()
}
