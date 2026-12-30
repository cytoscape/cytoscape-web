import { type Page } from '@playwright/test'

import { expect, gotoAndSeedNetwork, gotoAndWaitReady, test } from './fixtures'

// The grid used to get its row count from the range of element ids, so an
// empty table had one blank row that could be selected and opened for editing,
// and a table narrowed to the selected elements had many.

const APPLY_BUTTON =
  '[data-testid="table-toolbar-apply-value-to-column-button"]'
const HEADER_HEIGHT = 36
const ROW_HEIGHT = 34

const acceptCookies = async (page: Page): Promise<void> => {
  const accept = page.locator('[data-testid="cookie-consent-accept-button"]')
  if (await accept.isVisible()) {
    await accept.click()
    await expect(page.locator('[data-testid="cookie-consent"]')).toBeHidden()
  }
}

/** Clicks and double-clicks the `name` cell of a row, past the ID column */
const tryToEdit = async (
  page: Page,
  testId: string,
  row: number,
  x: number,
): Promise<void> => {
  const position = { x, y: HEADER_HEIGHT + ROW_HEIGHT * (row + 0.5) }
  const grid = page.locator(`[data-testid="${testId}"]`)
  await grid.click({ position })
  await grid.dblclick({ position })
}

test.describe('Table Browser has no rows without an element (#1169)', () => {
  // The panel takes a share of the window: tall enough here for several rows
  test.use({ viewport: { width: 1280, height: 1600 } })

  test('an empty network has no cell to select or edit', async ({ page }) => {
    await gotoAndWaitReady(page)
    await acceptCookies(page)
    await page.locator('[data-testid="toolbar-data-menu-menu-button"]').click()
    await page.getByTestId('new-network-submenu').click()
    await page.getByTestId('new-network-empty').click()

    for (const [tab, testId, x] of [
      ['nodes', 'table-browser-node-editor', 190],
      ['edges', 'table-browser-edge-editor', 450],
    ] as const) {
      await page.click(`[data-testid="table-browser-${tab}-tab"]`)
      await expect(
        page.locator(`[data-testid="${testId}"] .dvn-scroller`),
      ).toBeVisible()
      await tryToEdit(page, testId, 0, x)
      await expect(page.locator(APPLY_BUTTON)).toBeHidden()
      await expect(page.locator('.gdg-input')).toHaveCount(0)

      // Glide selects a cell on Select all even when there are no rows
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.press('Enter')
      await expect(page.locator(APPLY_BUTTON)).toBeHidden()
      await expect(page.locator('.gdg-input')).toHaveCount(0)
    }
  })

  test('a table narrowed to one node has one row', async ({ page }) => {
    await gotoAndSeedNetwork(page)
    await acceptCookies(page)
    await page.evaluate(() => {
      const api = (window as any).CyWebApi
      const { networkId } = api.workspace.getCurrentNetworkId().data
      for (let i = 0; i < 60; i++) {
        api.element.createNode(networkId, [i, i], { autoSelect: false })
      }
    })
    const testId = 'table-browser-node-editor'
    const grid = page.locator(`[data-testid="${testId}"]`)
    const scroller = grid.locator('.dvn-scroller')

    // Scrolled down, so the row that stays is above the ones in view
    await expect
      .poll(() => scroller.evaluate((el) => el.scrollHeight))
      .toBeGreaterThan(60 * ROW_HEIGHT)
    await scroller.evaluate((el) => el.scrollTo(0, el.scrollHeight))
    await page.evaluate(() => {
      const api = (window as any).CyWebApi
      const { networkId } = api.workspace.getCurrentNetworkId().data
      const { nodeIds } = api.element.getNodeIds(networkId).data
      api.selection.exclusiveSelect(networkId, [nodeIds[0]], [])
    })
    await expect(page.getByTestId('table-browser-nodes-tab')).toContainText(
      '(1)',
    )
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(0)
    // The grid itself shrank: one row leaves nothing to scroll. The checks
    // below pass on blank rows too, as their cells are read-only
    await expect
      .poll(() => scroller.evaluate((el) => el.scrollHeight - el.clientHeight))
      .toBe(0)

    await tryToEdit(page, testId, 1, 190)
    await expect(page.locator(APPLY_BUTTON)).toBeHidden()
    await expect(page.locator('.gdg-input')).toHaveCount(0)

    // The real row still works
    await tryToEdit(page, testId, 0, 190)
    await expect(page.locator(APPLY_BUTTON)).toBeVisible()
    await expect(page.locator('.gdg-input')).toHaveCount(1)
  })
})
