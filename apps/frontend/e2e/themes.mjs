import assert from 'node:assert/strict'
import { expect } from '@playwright/test'

// Axe checks text contrast. Also measure the actual rendered control edges against
// the surrounding surface, compositing nested translucent backgrounds in the browser.
async function checkFieldEdges(page, scope) {
  const edges = await page.locator(scope).locator('.input, textarea, [role="combobox"], .checkbox').evaluateAll(fields => {
    const ctx = document.createElement('canvas').getContext('2d')
    function luminance() {
      const channels = Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3), v => v / 255)
      const [r, g, b] = channels.map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
      return .2126 * r + .7152 * g + .0722 * b + .05
    }
    function paint(color) {
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
    }
    return fields.filter(field => field.checkVisibility() && !field.matches(':disabled')).map(field => {
      const parents = []
      for (let el = field.parentElement; el; el = el.parentElement) parents.unshift(el)
      ctx.clearRect(0, 0, 1, 1)
      for (const parent of parents) paint(getComputedStyle(parent).backgroundColor)
      const surface = luminance()
      const style = getComputedStyle(field)
      paint(style.backgroundColor)
      if (parseFloat(style.borderTopWidth)) paint(style.borderTopColor)
      const edge = luminance()
      return { name: field.className || field.tagName, ratio: Math.max(edge, surface) / Math.min(edge, surface) }
    })
  })
  assert.ok(edges.length, scope)
  for (const { name, ratio } of edges) assert.ok(ratio >= 3, name + ' boundary contrast ' + ratio)
}

export async function checkThemes(browser, app, galleryUrl, audit) {
  const context = await browser.newContext({ colorScheme: 'dark', reducedMotion: 'reduce', hasTouch: true })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const trigger = page.getByRole('combobox', { name: 'Theme' })
  const toggle = page.getByRole('banner').getByRole('button', { name: /^Switch to (light|dark) theme$/ })
  const option = name => page.getByRole('menuitemradio', { name, exact: true })
  const account = page.getByRole('button', { name: /^Open account menu/ })
  async function cancelDeletion(label) {
    const start = page.getByRole('button', { name: 'Delete', exact: true })
    await start.click()
    const prompt = page.getByRole('group', { name: /^Delete this/ })
    await expect(prompt.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await expect(prompt.getByRole('button', { name: label })).toBeInViewport({ ratio: 1 })
    await expect(start).toHaveCount(0)
    await prompt.getByRole('button', { name: 'Cancel' }).click()
    await expect(start).toBeVisible()
  }

  async function scheme(tab, theme, preference = 'system') {
    const root = tab.locator('html')
    await expect(root).toHaveAttribute('data-theme', theme)
    await expect(root).toHaveAttribute('data-theme-preference', preference)
    await expect(root).toHaveCSS('color-scheme', theme)
    await expect(root).toHaveClass(new RegExp('sardrobe-' + theme))
  }

  try {
    await page.goto(app.origin)
    await scheme(page, 'dark')
    await audit(page)
    await page.emulateMedia({ colorScheme: 'light' })
    await scheme(page, 'light')
    await audit(page)
    await expect(trigger).toHaveCount(0)
    await expect(toggle).toHaveAccessibleName('Switch to dark theme')
    await page.setViewportSize({ width: 320, height: 568 })
    await expect(toggle).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('banner').getByRole('button', { name: 'Sign in with Google' })).toBeInViewport({ ratio: 1 })
    await toggle.press('Enter')
    await scheme(page, 'dark', 'dark')
    await expect(toggle).toHaveAccessibleName('Switch to light theme')
    await expect(toggle).toBeFocused()
    await expect(page.locator('footer').getByRole('button')).toHaveCount(0)
    await toggle.click()
    await scheme(page, 'light', 'light')
    await toggle.click()
    await page.reload()
    await scheme(page, 'dark', 'dark')
    await expect(toggle).toHaveAccessibleName('Switch to light theme')
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.getByRole('link', { name: 'Privacy', exact: true }).click()
    await expect(page).toHaveURL(app.origin + '/privacy/')
    await scheme(page, 'dark', 'dark')
    await expect(trigger).toHaveValue('dark')
    await expect(page.locator('footer astro-island')).toHaveCount(0)

    const gallery = await context.newPage()
    await gallery.goto(galleryUrl)
    await scheme(gallery, 'dark', 'dark')
    await gallery.setViewportSize({ width: 390, height: 740 })
    await gallery.getByRole('button', { name: 'Search wardrobe' }).click()
    await expect(gallery.getByRole('textbox', { name: 'Search wardrobe' })).toHaveCSS('font-size', '16px')
    await gallery.getByRole('button', { name: 'Close search' }).click()
    await expect(gallery.getByRole('combobox', { name: 'Theme' })).toHaveCount(0)
    await gallery.getByRole('button', { name: 'Switch to light theme' }).click()
    await expect(gallery.getByRole('button', { name: 'Switch to dark theme' })).toBeVisible()
    await scheme(gallery, 'light', 'light')
    await scheme(page, 'light', 'light')
    await expect(trigger).toHaveValue('light')
    await page.emulateMedia({ colorScheme: 'dark' })
    await scheme(page, 'light', 'light')

    await context.addCookies([app.cookie])
    await page.goto(app.origin)
    await expect(account).toBeVisible()
    await expect(toggle).toHaveAccessibleName('Switch to dark theme')
    await toggle.click()
    await scheme(page, 'dark', 'dark')
    await account.click()
    await expect(option('Dark')).toBeChecked()
    await option('Light').click()
    await page.keyboard.press('Escape')
    await expect(toggle).toHaveAccessibleName('Switch to dark theme')
    await page.goto(app.origin + '/app/#wardrobe')
    await account.press('Enter')
    await expect(option('System')).toBeFocused()
    await expect(option('Light')).toBeChecked()
    await page.keyboard.press('ArrowRight')
    await expect(option('Light')).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(option('Dark')).toBeFocused()
    await page.keyboard.press('Space')
    await scheme(page, 'dark', 'dark')
    await expect(option('Dark')).toBeChecked()
    await expect(option('Dark')).toHaveCSS('outline-style', 'solid')
    await audit(page, '.site-user-menu__popup')
    await option('System').click()
    await scheme(page, 'dark')
    await scheme(gallery, 'dark')
    await page.keyboard.press('Escape')
    await expect(account).toBeFocused()
    await gallery.close()

    await page.getByRole('button', { name: 'View details for Red top' }).click()
    await page.getByRole('combobox', { name: 'Season', exact: true }).click()
    const seasons = page.getByRole('listbox', { name: 'Season' })
    const check = seasons.locator('[aria-selected=true] svg').first()
    await expect(check).toBeVisible()
    const mark = await check.evaluate(icon => {
      const box = getComputedStyle(icon.closest('.closet-multiselect__checkbox'))
      return { color: getComputedStyle(icon).color, expected: box.color, fill: box.backgroundColor }
    })
    assert.equal(mark.color, mark.expected)
    assert.notEqual(mark.color, mark.fill)
    await audit(page, '.closet-multiselect__popup')
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
    await page.getByRole('button', { name: 'Outfits', exact: true }).click()
    await page.getByRole('button', { name: /Open outfit Red outfit/ }).click()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Remove Red top from outfit' })).toHaveAttribute('aria-pressed', 'true')
    await audit(page, '.closet-builder__picker')

    const plan = await context.request.post(app.origin + '/api/packing-plans', {
      data: { plan: 'Weekend', status: 'planning', startDate: null, endDate: null, notes: null },
    })
    assert.equal(plan.status(), 201)
    await page.goto(app.origin + '/app/#packing')
    await expect(page.locator('.closet-packing-plan-card--active')).toContainText('Weekend')
    for (const colorScheme of ['dark', 'light']) {
      await page.emulateMedia({ colorScheme })
      await scheme(page, colorScheme)
      await audit(page)
      await checkFieldEdges(page, '.closet-packing-detail')
      await page.getByRole('button', { name: 'Add wardrobe items' }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await audit(page, '.closet-packing-add-dialog')
      await checkFieldEdges(page, '.closet-packing-add-dialog')
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
    }
    await page.setViewportSize({ width: 320, height: 480 })
    await account.click()
    await expect(option('System')).toBeChecked()
    await audit(page, '.site-user-menu__popup')
    for (const label of ['System', 'Light', 'Dark']) {
      await expect(option(label)).toBeInViewport({ ratio: 1 })
      const rect = await option(label).boundingBox()
      assert.ok(rect.height >= 44 && rect.width >= 44)
    }
    // Check the surfaces iOS Safari samples, including after a live switch.
    const nav = page.locator('.closet-mobile-nav')
    for (const theme of ['Dark', 'Light']) {
      await option(theme).click()
      await scheme(page, theme.toLowerCase(), theme.toLowerCase())
      const canvas = await page.locator('body').evaluate(body => getComputedStyle(body).backgroundColor)
      await expect(page.locator('html')).toHaveCSS('background-color', canvas)
      await expect(nav).toHaveCSS('backdrop-filter', 'none')
      await expect(nav).toHaveCSS('background-color', theme === 'Dark' ? 'rgb(34, 34, 32)' : 'rgb(255, 255, 255)')
    }
    await option('System').click()
    await page.emulateMedia({ forcedColors: 'active' })
    await expect(option('System')).toHaveCSS('outline-style', 'solid')
    await page.keyboard.press('Escape')
    await page.emulateMedia({ forcedColors: 'none', colorScheme: 'dark' })
    await page.setViewportSize({ width: 390, height: 740 })
    await page.getByRole('tab', { name: 'Checklist' }).click()
    const dates = page.locator('.closet-packing-date-input')
    await expect(dates).toHaveCount(2)
    assert.ok(await dates.evaluateAll(inputs => inputs.every(input =>
      input.getBoundingClientRect().right <= input.parentElement.getBoundingClientRect().right + 1)))
    await cancelDeletion('Delete plan')
    await page.goto(app.origin + '/app/#wardrobe')
    await page.getByRole('button', { name: 'Search wardrobe' }).click()
    await page.getByRole('textbox', { name: 'Search wardrobe' }).fill('Red')
    await expect(page.getByRole('button', { name: 'Open filters, 1 active' })).toBeVisible()
    await audit(page, '.closet-mobile-header')
    await page.getByRole('button', { name: 'View details for Red top' }).click()
    await cancelDeletion('Delete item')
    await page.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(page.locator('.closet-detail-drawer')).toHaveCount(0)
    await page.goto(app.origin + '/app/#outfits')
    await page.getByRole('button', { name: /Open outfit Red outfit/ }).click()
    await cancelDeletion('Delete outfit')
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    const piece = page.locator('.closet-builder__piece--interactive').first()
    await piece.click()
    for (let i = 0; i < 12; i++) await page.getByRole('button', { name: 'Shrink' }).click()
    const target = await piece.boundingBox()
    assert.ok(target.width >= 24 && target.height >= 24, 'Scaled pieces retain a usable touch target')

    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Denied', 'SecurityError') } })
    })
    await page.goto(app.origin + '/terms/')
    await scheme(page, 'dark')
    await trigger.selectOption('light')
    await scheme(page, 'light', 'light')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}
