import assert from 'node:assert/strict'
import { mkdir, readdir, writeFile, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { chromium, expect } from '@playwright/test'
import { startApplication } from './application.mjs'

// Default: two deterministic precut fixtures, no model downloads.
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
    const result = await call(name, { ...input, maxWidth: 384 })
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
      return { total: rgba.length / 4, visible, red, blue }
    }, image)
    assert.ok(pixels.visible / pixels.total > 0.02, name + ' returned an empty or nearly transparent image')
    for (const color of expectedColors) {
      assert.ok(pixels[color] > 32, name + ' lost the ' + color + ' fixture')
    }
  }
  const readPlan = (id) => call('packing_plans', { action: 'get', planId: id }).then((result) => result.plan)
  const readItem = (id) => call('wardrobe_items', { action: 'get', itemId: id }).then((result) => result.item)

  await page.goto(app.origin)
  assert.equal(await page.evaluate(() => globalThis.__nativeWebMcp), false)
  assert.equal((await call('sardrobe_overview')).site.name, 'Sardrobe')
  assert.equal((await context.request.get(app.origin + '/api/wardrobe/items')).status(), 401)
  await context.addCookies([app.cookie])
  await page.goto(app.origin + '/app/#upload')
  await waitTool('import_drafts')

  let files
  let fixtureColors = []
  if (imageDirectory) {
    files = (await readdir(imageDirectory)).filter((name) => /\.(png|jpe?g|webp)$/i.test(name)).sort()
      .map((name) => resolve(imageDirectory, name))
    assert.ok(files.length >= 2, 'The demo diagnostic needs at least two images')
  } else {
    fixtureColors = ['red', 'blue']
    const pngs = await page.evaluate(() => ['#e02020', '#2020e0'].map((color) => {
      const canvas = document.createElement('canvas')
      canvas.width = 96
      canvas.height = 128
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(24, 16, 48, 96)
      return canvas.toDataURL('image/png').split(',')[1]
    }))
    files = pngs.map((png, i) => ({ name: fixtureColors[i] + '.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') }))
  }
  await page.locator('input[type=file]').setInputFiles(files)
  await expect.poll(async () => {
    const result = await call('import_drafts', { action: 'list' })
    assert.deepEqual(result.drafts.filter((draft) => draft.status === 'failed'), [])
    return result.drafts.filter((draft) => draft.status === 'ready').length
  }, { timeout: imageDirectory ? 600000 : 30000 }).toBe(files.length)

  const drafts = (await call('import_drafts', { action: 'list' })).drafts
  const saved = []
  for (const [index, draft] of drafts.entries()) {
    const colors = imageDirectory ? [] : [draft.fileName.replace('.png', '')]
    await inspectImage('import_draft_image', { draftId: draft.id }, colors)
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
  for (const [index, item] of saved.entries()) {
    const stored = await readItem(item.id)
    assert.equal(stored.metadata.name.value, drafts[index].fileName)
    assert.equal(stored.metadata.notes.value, 'Integration fixture')
    await inspectImage('wardrobe_item_image', { itemId: item.id }, item.colors)
  }
  await call('wardrobe_item_mutate', { action: 'update', itemId: saved[0].id, fields: { notes: 'Persist this edit', season: ['Winter'] } })
  await rejectedWithoutWrite('wardrobe_item_mutate', { action: 'update', itemId: saved[0].id, fields: { category: 'Invented' } })
  const stored = await readItem(saved[0].id)
  assert.equal(stored.metadata.category.value, 'Tops')
  assert.equal(stored.metadata.notes.value, 'Persist this edit')
  assert.deepEqual(stored.metadata.season.values, ['Winter'])
  console.log('Import, image pixels, persistence and rejected writes verified')

  const items = [{ itemId: saved[0].id, role: 'top' }, { itemId: saved[1].id, role: 'bottom' }]
  const outfit = (await call('outfit_mutate', { action: 'create', name: 'Integration outfit', items })).outfit
  const getOutfit = () => call('outfits', { action: 'get', outfitId: outfit.id }).then((result) => result.outfit)
  assert.deepEqual((await getOutfit()).items.map((item) => [item.id, item.role.value]).sort(), items.map((item) => [item.itemId, item.role]).sort())
  await inspectImage('outfit_image', { outfitId: outfit.id }, fixtureColors)
  await rejectedWithoutWrite('outfit_mutate', { action: 'update', outfitId: outfit.id, name: 'Replacement', items: [items[0]] })
  assert.equal((await getOutfit()).items.length, 2)
  await call('outfit_mutate', { action: 'update', outfitId: outfit.id, name: 'Updated outfit', items, confirm: true })
  await page.reload()
  assert.equal((await getOutfit()).name, 'Updated outfit')
  await inspectImage('outfit_image', { outfitId: outfit.id }, fixtureColors)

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
