import { type Page } from '@playwright/test'

import { expect, gotoAndSeedNetwork, test } from './fixtures'

// #1051: Edit ▸ Undo of a column delete brought the column back last in the
// Table Browser. Both delete paths drop the column's entry from the stored
// display configuration, and the undo restored only the table, so the column
// was one the configuration did not name — and those are listed last. Undo
// now puts the entry back at its index; redo drops it again.
//
// Headers are painted into the grid's canvas; the header tooltip (see
// table-browser-header-tooltip.spec.ts) is the way to read them.

const NODE_GRID = '[data-testid="table-browser-node-editor"]'

const acceptCookies = async (page: Page): Promise<void> => {
  const accept = page.locator('[data-testid="cookie-consent-accept-button"]')
  if (await accept.isVisible()) {
    await accept.click()
    await expect(page.locator('[data-testid="cookie-consent"]')).toBeHidden()
  }
}

const currentNetworkId = async (page: Page): Promise<string> =>
  await page.evaluate(
    () =>
      (window as any).CyWebApi.workspace.getCurrentNetworkId().data
        .networkId as string,
  )

/** A seeded network with string node columns added at the end */
const seedNetwork = async (page: Page, names: string[]): Promise<string> => {
  await gotoAndSeedNetwork(page)
  await acceptCookies(page)
  const networkId = await currentNetworkId(page)
  const results = await page.evaluate(
    ([id, columns]) => {
      const api = (window as any).CyWebApi
      return (columns as string[]).map(
        (name) =>
          api.table.createColumn(id, 'node', name, 'string', name).success,
      )
    },
    [networkId, names] as const,
  )
  expect(results.every(Boolean)).toBe(true)
  await expect(page.locator(NODE_GRID)).toBeVisible()
  return networkId
}

/** The name of the column whose header is at `x`, from its tooltip */
const headerAt = async (page: Page, x: number): Promise<string | undefined> => {
  const grid = page.locator(NODE_GRID)
  const title = page.locator('[data-testid="table-header-tooltip-title"]')
  await page.locator('[data-testid="table-browser-nodes-tab"]').hover()
  await expect(title).toBeHidden()
  await grid.hover({ position: { x, y: 15 } })
  try {
    await title.waitFor({ state: 'visible', timeout: 2000 })
  } catch {
    return undefined
  }
  return (await title.innerText()).trim()
}

/**
 * Header names left to right, one per column: the step is narrower than the
 * narrowest column, so a column can be read twice but never skipped.
 */
const headers = async (page: Page): Promise<string[]> => {
  const width = (await page.locator(NODE_GRID).boundingBox())?.width ?? 0
  const names: string[] = []
  for (let x = 170; x < width; x += 60) {
    const name = await headerAt(page, x)
    if (name === undefined) break
    if (names.at(-1) !== name) names.push(name)
  }
  return names
}

/** Select a column by clicking its header and delete it from the toolbar */
const deleteFromToolbar = async (page: Page, name: string): Promise<void> => {
  const width = (await page.locator(NODE_GRID).boundingBox())?.width ?? 0
  let x: number | undefined
  for (let at = 170; at < width && x === undefined; at += 60) {
    if ((await headerAt(page, at)) === name) x = at
  }
  expect(x, `header ${name}`).toBeDefined()
  await page.locator(NODE_GRID).click({ position: { x: x!, y: 15 } })
  await page
    .locator('[data-testid="table-toolbar-delete-column-button"]')
    .click()
  await page
    .locator('[data-testid="delete-table-column-confirm-button"]')
    .click()
  await expect(
    page.locator('[data-testid="delete-table-column-dialog"]'),
  ).toBeHidden()
}

const clickEditMenuItem = async (page: Page, name: RegExp): Promise<void> => {
  await page.locator('[data-testid="toolbar-edit-menu-menu-button"]').click()
  const item = page.getByRole('menuitem', { name })
  await expect(item).toBeVisible()
  await item.click()
  // The MUI menu does not always close on item click; dismiss it so the
  // next pointer action is not blocked by its backdrop
  await page.keyboard.press('Escape')
  await expect(item).not.toBeVisible()
}

const lastHeaders = async (page: Page, count: number): Promise<string[]> =>
  (await headers(page)).slice(-count)

test.describe('Undo of a column delete keeps its place (#1051)', () => {
  test('Table Browser delete: undo puts the column back, redo deletes it again', async ({
    page,
  }) => {
    await seedNetwork(page, ['alpha', 'beta', 'gamma'])
    expect(await lastHeaders(page, 3)).toEqual(['alpha', 'beta', 'gamma'])

    await deleteFromToolbar(page, 'beta')
    await expect
      .poll(() => lastHeaders(page, 2), { timeout: 30000 })
      .toEqual(['alpha', 'gamma'])

    await clickEditMenuItem(page, /^Undo - /)
    await expect
      .poll(() => lastHeaders(page, 3), { timeout: 30000 })
      .toEqual(['alpha', 'beta', 'gamma'])

    await clickEditMenuItem(page, /^Redo - /)
    await expect
      .poll(() => lastHeaders(page, 2), { timeout: 30000 })
      .toEqual(['alpha', 'gamma'])
  })

  test('table.deleteColumn: undo puts the column back', async ({ page }) => {
    const networkId = await seedNetwork(page, [
      'alpha',
      'beta',
      'gamma',
      'delta',
    ])
    // A toolbar delete stores the display configuration, so the App API
    // delete below has an entry to drop
    await deleteFromToolbar(page, 'delta')
    await expect
      .poll(() => lastHeaders(page, 3), { timeout: 30000 })
      .toEqual(['alpha', 'beta', 'gamma'])

    const result = await page.evaluate(
      (id) => (window as any).CyWebApi.table.deleteColumn(id, 'node', 'beta'),
      networkId,
    )
    expect(result).toEqual({ success: true, data: undefined })
    await expect
      .poll(() => lastHeaders(page, 2), { timeout: 30000 })
      .toEqual(['alpha', 'gamma'])

    await clickEditMenuItem(page, /^Undo - /)
    await expect
      .poll(() => lastHeaders(page, 3), { timeout: 30000 })
      .toEqual(['alpha', 'beta', 'gamma'])
  })
})
