import { expect, type Page } from '@playwright/test'

const NODE_GRID = '[data-testid="table-browser-node-editor"]'

/**
 * Open a node column's menu from its header. The headers are painted on the
 * grid's canvas; hovering one brings the menu button to it, and the button's
 * label names the column. Walks the header row in steps narrower than the
 * narrowest column (80px).
 */
export const openColumnMenu = async (
  page: Page,
  column: string,
): Promise<void> => {
  const grid = page.locator(NODE_GRID)
  const button = page.locator('[data-testid="table-column-menu-button"]')
  const width = (await grid.boundingBox())?.width ?? 0
  let found = false
  for (let x = 50; x < width && !found; x += 60) {
    await grid.hover({ position: { x, y: 15 } })
    // The button moves to the header a render after the hover
    await page.waitForTimeout(100)
    found =
      (await button.getAttribute('aria-label')) ===
      `Actions for column "${column}"`
  }
  expect(found, `header ${column}`).toBe(true)
  await button.click()
  await expect(page.getByRole('menu')).toBeVisible()
}

/** Open a node column's menu and choose an item, by its test id's suffix */
export const chooseColumnMenuItem = async (
  page: Page,
  column: string,
  item:
    | 'sort-asc'
    | 'sort-desc'
    | 'copy-values'
    | 'rename'
    | 'duplicate'
    | 'delete',
): Promise<void> => {
  await openColumnMenu(page, column)
  await page.locator(`[data-testid="table-column-menu-${item}"]`).click()
  // The menu covers the page until it has faded out
  await expect(page.getByRole('menu', { includeHidden: true })).toHaveCount(0)
}
