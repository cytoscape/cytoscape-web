import { type Page } from '@playwright/test'

import { expect, gotoAndSeedNetwork, test } from './fixtures'

// A click on a column's header border used to shrink the column to the
// minimum width: Glide 5 ends every press on a border as a resize, and a press
// that never moved reports the minimum. Now a click keeps the width and a
// double-click fits the column to its name and the rows in view, up to 320px
// (`useColumnAutoFit`).
//
// The columns this spec adds come last, so their right border is the end of
// the grid's content: Glide's scroll spacer is as wide as every column plus
// the row markers and `overscrollX`.

const NODE_GRID = '[data-testid="table-browser-node-editor"]'
const OVERSCROLL_X = 10
const HEADER_Y = 15

// Glide's default theme; the Table Browser overrides colors only
const HEADER_FONT =
  '600 13px Inter, Roboto, -apple-system, BlinkMacSystemFont, avenir next, avenir, segoe ui, helvetica neue, helvetica, Ubuntu, noto, arial, sans-serif'
const CELL_PADDING = 8
// Room for the header's menu button (HEADER_MENU_SPACE in columnFit.ts)
const MENU_SPACE = 30

const MIN_WIDTH = 80
const MAX_AUTO_WIDTH = 320

const acceptCookies = async (page: Page): Promise<void> => {
  const accept = page.locator('[data-testid="cookie-consent-accept-button"]')
  if (await accept.isVisible()) {
    await accept.click()
    await expect(page.locator('[data-testid="cookie-consent"]')).toBeHidden()
  }
}

/**
 * Close every message snackbar. They sit bottom-center, over the header
 * borders this spec clicks, and never hide while the pointer is on them (a
 * dev server without the fixture remote shows "apps failed to load").
 */
const closeMessages = async (page: Page): Promise<void> => {
  const list = page.locator('[data-testid="snackbar-message-list"]')
  const close = list.getByRole('button', { name: 'Close', exact: true })
  // A message slides in and out, so a click can land while it moves or
  // after it is gone; retry until none is left
  for (let i = 0; i < 10 && (await close.count()) > 0; i++) {
    await close
      .first()
      .click({ timeout: 2000 })
      .catch(() => undefined)
  }
  await expect(close).toHaveCount(0)
}

const currentNetworkId = async (page: Page): Promise<string> =>
  await page.evaluate(
    () =>
      (window as any).CyWebApi.workspace.getCurrentNetworkId().data
        .networkId as string,
  )

/** Width of everything the grid draws, from Glide's scroll spacer */
const contentWidth = async (page: Page): Promise<number> =>
  await page
    .locator(`${NODE_GRID} .dvn-stack > div`)
    .first()
    .evaluate((el) => el.getBoundingClientRect().width)

/**
 * Wait until the content width holds still. Glide draws a new auto-sized
 * column at a default width first and measures it a moment later, so a
 * border read too early is not where the column ends up.
 */
const contentWidthSettled = async (page: Page): Promise<void> => {
  let previous = -1
  await expect
    .poll(
      async () => {
        await page.waitForTimeout(300)
        const width = await contentWidth(page)
        const same = width === previous
        previous = width
        return same
      },
      { timeout: 10000 },
    )
    .toBe(true)
}

/** x of the last column's right border, from the grid's left edge */
const lastBorderX = async (page: Page): Promise<number> =>
  (await contentWidth(page)) - OVERSCROLL_X

/** Seed a network and add a String column, last, holding `value` */
const seedColumn = async (
  page: Page,
  name: string,
  value: string,
): Promise<string> => {
  await gotoAndSeedNetwork(page)
  await acceptCookies(page)
  const networkId = await currentNetworkId(page)
  const created = await page.evaluate(
    ([id, column, v]) =>
      (window as any).CyWebApi.table.createColumn(
        id,
        'node',
        column,
        'string',
        v,
      ).success,
    [networkId, name, value],
  )
  expect(created).toBe(true)
  await expect(page.locator(NODE_GRID)).toBeVisible()
  await contentWidthSettled(page)
  await closeMessages(page)
  return networkId
}

/** The column's width as saved in IndexedDB, undefined when none is saved */
const persistedWidth = async (
  page: Page,
  networkId: string,
  column: string,
): Promise<number | undefined> =>
  await page.evaluate(
    async ([id, name]) =>
      await new Promise<number | undefined>((resolve) => {
        const open = indexedDB.open('cyweb-db')
        open.onerror = () => resolve(undefined)
        open.onsuccess = () => {
          const db = open.result
          try {
            const request = db
              .transaction('uiState', 'readonly')
              .objectStore('uiState')
              .get('uistate')
            request.onerror = () => {
              db.close()
              resolve(undefined)
            }
            request.onsuccess = () => {
              db.close()
              const columns =
                request.result?.visualStyleOptions?.[id]?.visualEditorProperties
                  ?.tableDisplayConfiguration?.nodeTable?.columnConfiguration
              const entry = Array.isArray(columns)
                ? columns.find((c: any) => c?.attributeName === name)
                : undefined
              resolve(entry?.columnWidth)
            }
          } catch {
            db.close()
            resolve(undefined)
          }
        }
      }),
    [networkId, column],
  )

/** The width that shows `title` in full in a header with no icon */
const headerFit = async (page: Page, title: string): Promise<number> => {
  const textWidth = await page.evaluate(
    ([text, font]) => {
      const ctx = document.createElement('canvas').getContext('2d')!
      ctx.font = font
      return ctx.measureText(text).width
    },
    [title, HEADER_FONT],
  )
  const width = Math.ceil(CELL_PADDING + textWidth + MENU_SPACE)
  return Math.min(MAX_AUTO_WIDTH, Math.max(MIN_WIDTH, width))
}

test.describe('Table Browser column border clicks', () => {
  test('a click keeps the width and a double-click fits the name', async ({
    page,
  }) => {
    const column = 'a_rather_long_column_name_to_fit'
    const networkId = await seedColumn(page, column, 'v')
    const grid = page.locator(NODE_GRID)

    const before = await contentWidth(page)
    const border = await lastBorderX(page)

    // A click: Glide used to report the minimum width here
    await grid.click({ position: { x: border - 2, y: HEADER_Y } })
    // Past the 300 ms persistence coalescer
    await page.waitForTimeout(1000)
    expect(await contentWidth(page)).toBe(before)
    expect(await persistedWidth(page, networkId, column)).toBeUndefined()

    // An auto-sized column already fits its name: narrow it first
    const expected = await headerFit(page, column)
    await page.mouse.move(0, 0)
    const box = (await grid.boundingBox())!
    await page.mouse.move(box.x + border - 2, box.y + HEADER_Y)
    await page.mouse.down()
    await page.mouse.move(box.x + border - 102, box.y + HEADER_Y, { steps: 5 })
    await page.mouse.up()
    await expect
      .poll(() => persistedWidth(page, networkId, column), { timeout: 10000 })
      .toBeLessThan(expected)

    const narrowed = await lastBorderX(page)
    await grid.dblclick({ position: { x: narrowed - 2, y: HEADER_Y } })
    await expect
      .poll(() => persistedWidth(page, networkId, column), { timeout: 10000 })
      .toBe(expected)
    // The automatic width was this fit
    expect(await contentWidth(page)).toBe(before)
  })

  test('a drag resizes the column as the pointer moves', async ({ page }) => {
    const column = 'live_width'
    const networkId = await seedColumn(page, column, 'v')
    const grid = page.locator(NODE_GRID)

    const before = await contentWidth(page)
    const border = await lastBorderX(page)
    await page.mouse.move(0, 0)
    const box = (await grid.boundingBox())!
    const y = box.y + HEADER_Y
    await page.mouse.move(box.x + border - 2, y)
    await page.mouse.down()

    // Glide measures the new width from the column's left edge, so pressing
    // 2px inside the border costs 2px; allow a pixel of rounding either way
    const near = (target: number) => async () => {
      const width = await contentWidth(page)
      return Math.abs(width - target) <= 3 ? target : width
    }
    await page.mouse.move(box.x + border + 58, y, { steps: 5 })
    await expect.poll(near(before + 58), { timeout: 5000 }).toBe(before + 58)
    await page.mouse.move(box.x + border + 98, y, { steps: 5 })
    await expect.poll(near(before + 98), { timeout: 5000 }).toBe(before + 98)
    // Nothing is saved until the release
    await page.waitForTimeout(500)
    expect(await persistedWidth(page, networkId, column)).toBeUndefined()

    const dragged = await contentWidth(page)
    await page.mouse.up()
    await expect
      .poll(() => persistedWidth(page, networkId, column), { timeout: 10000 })
      .toBeDefined()
    // The saved width replaced the live one where it was
    expect(await contentWidth(page)).toBe(dragged)
  })

  test('a click on the border of a selected column keeps every width', async ({
    page,
  }) => {
    // Glide's release reports the other selected columns at the minimum
    // width even when nothing moved; they must not be shown at it
    const first = 'a_long_column_name_selected_first'
    const second = 'a_long_column_name_selected_last'
    const networkId = await seedColumn(page, first, 'v')
    const firstBorder = await lastBorderX(page)
    const created = await page.evaluate(
      ([id, column]) =>
        (window as any).CyWebApi.table.createColumn(
          id,
          'node',
          column,
          'string',
          'v',
        ).success,
      [networkId, second],
    )
    expect(created).toBe(true)
    await contentWidthSettled(page)
    const grid = page.locator(NODE_GRID)
    const border = await lastBorderX(page)

    await grid.click({ position: { x: firstBorder - 60, y: HEADER_Y } })
    await grid.click({
      position: { x: border - 60, y: HEADER_Y },
      modifiers: ['Shift'],
    })
    const before = await contentWidth(page)

    await grid.click({ position: { x: border - 2, y: HEADER_Y } })
    await page.waitForTimeout(1000)
    expect(await contentWidth(page)).toBe(before)
    expect(await persistedWidth(page, networkId, first)).toBeUndefined()
  })

  test('a double-click fits a long value up to the maximum width', async ({
    page,
  }) => {
    const column = 'long_values'
    const networkId = await seedColumn(page, column, 'x'.repeat(200))
    const grid = page.locator(NODE_GRID)

    // A drag still resizes: narrow the column first
    const border = await lastBorderX(page)
    await page.mouse.move(0, 0)
    const box = (await grid.boundingBox())!
    await page.mouse.move(box.x + border - 2, box.y + HEADER_Y)
    await page.mouse.down()
    await page.mouse.move(box.x + border - 102, box.y + HEADER_Y, {
      steps: 5,
    })
    await page.mouse.up()
    await expect
      .poll(() => persistedWidth(page, networkId, column), { timeout: 10000 })
      .toBeLessThan(MAX_AUTO_WIDTH)

    const narrowed = await lastBorderX(page)
    await grid.dblclick({ position: { x: narrowed - 2, y: HEADER_Y } })
    await expect
      .poll(() => persistedWidth(page, networkId, column), { timeout: 10000 })
      .toBe(MAX_AUTO_WIDTH)
  })
})
