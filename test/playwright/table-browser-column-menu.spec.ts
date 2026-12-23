import { type Page } from '@playwright/test'

import { chooseColumnMenuItem, openColumnMenu } from './columnMenu'
import { expect, gotoAndSeedNetwork, test } from './fixtures'

// Every column header has a menu button, shown on hover or keyboard focus,
// that selects the column and opens its actions. The toolbar's Delete button
// deletes every selected column as one edit.

const NODE_GRID = '[data-testid="table-browser-node-editor"]'

/** A seeded network (nodes `a` and `b`) with extra string node columns */
const seed = async (page: Page, names: string[]): Promise<void> => {
  await gotoAndSeedNetwork(page)
  const accept = page.locator('[data-testid="cookie-consent-accept-button"]')
  if (await accept.isVisible()) {
    await accept.click()
    await expect(page.locator('[data-testid="cookie-consent"]')).toBeHidden()
  }
  await page.evaluate((columns) => {
    const api = (window as any).CyWebApi
    const id = api.workspace.getCurrentNetworkId().data.networkId
    for (const name of columns) {
      api.table.createColumn(id, 'node', name, 'string', name)
    }
  }, names)
  await expect(page.locator(NODE_GRID)).toBeVisible()
}

const columnNames = async (page: Page): Promise<string[]> =>
  await page.evaluate(() => {
    const api = (window as any).CyWebApi
    const id = api.workspace.getCurrentNetworkId().data.networkId
    return api.table.getColumns(id, 'node').data.columns.map((c: any) => c.name)
  })

const deleteColumnByApi = async (page: Page, name: string): Promise<void> => {
  await page.evaluate((column) => {
    const api = (window as any).CyWebApi
    const id = api.workspace.getCurrentNetworkId().data.networkId
    api.table.deleteColumn(id, 'node', column)
  }, name)
}

const headerSelected = async (page: Page, name: string): Promise<boolean> =>
  (await page
    .locator(`${NODE_GRID} [role="columnheader"]`, { hasText: name })
    .getAttribute('aria-selected')) === 'true'

test.describe('Table Browser column menu', () => {
  test('selects only its column', async ({ page }) => {
    await seed(page, ['alpha', 'beta'])

    await openColumnMenu(page, 'alpha')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu', { includeHidden: true })).toHaveCount(0)
    await openColumnMenu(page, 'beta')

    await expect.poll(() => headerSelected(page, 'beta')).toBe(true)
    expect(await headerSelected(page, 'alpha')).toBe(false)
  })

  test('copies the values in the order shown', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text: string) => {
            ;(window as any).copiedText = text
          },
        },
      })
    })
    const copied = () => page.evaluate(() => (window as any).copiedText)
    await seed(page, [])

    await chooseColumnMenuItem(page, 'name', 'sort-desc')
    await chooseColumnMenuItem(page, 'name', 'copy-values')
    await expect.poll(copied).toBe('b\na')

    await chooseColumnMenuItem(page, 'name', 'sort-asc')
    await chooseColumnMenuItem(page, 'name', 'copy-values')
    await expect.poll(copied).toBe('a\nb')
  })

  test('sorts by the read-only ID column', async ({ page }) => {
    await seed(page, [])
    const firstCell = page
      .locator(`${NODE_GRID} [role="gridcell"][aria-colindex="2"]`)
      .first()
    await expect(firstCell).not.toHaveText('')
    // Not innerText: Firefox returns '' for it inside a canvas
    const lowest = (await firstCell.textContent()) ?? ''

    await chooseColumnMenuItem(page, 'ID', 'sort-desc')
    await expect(firstCell).not.toHaveText(lowest)
    await chooseColumnMenuItem(page, 'ID', 'sort-asc')
    await expect(firstCell).toHaveText(lowest)
  })

  test('renames the column', async ({ page }) => {
    await seed(page, ['alpha'])

    await chooseColumnMenuItem(page, 'alpha', 'rename')
    await page
      .locator('[data-testid="edit-table-column-name-input"] input')
      .fill('omega')
    await page
      .locator('[data-testid="edit-table-column-confirm-button"]')
      .click()

    await expect.poll(() => columnNames(page)).toContain('omega')
    expect(await columnNames(page)).not.toContain('alpha')
  })

  test('opens from the keyboard', async ({ page }) => {
    await seed(page, ['alpha'])
    const button = page.locator('[data-testid="table-column-menu-button"]')
    await page.locator('[data-testid="table-browser-nodes-tab"]').hover()

    await page.locator('[data-testid="import-table-button"]').focus()
    await page.keyboard.press('Tab')
    await expect(button).toBeFocused()
    await expect(button).toHaveCSS('opacity', '1')
    await page.keyboard.press('ArrowRight')
    await expect(button).toHaveAttribute(
      'aria-label',
      'Actions for column "name"',
    )
    await page.keyboard.press('Enter')
    await expect(page.getByRole('menu')).toBeVisible()
    await expect.poll(() => headerSelected(page, 'name')).toBe(true)
  })

  // #1134 review: an app can change the table while a menu or dialog is open
  test('acts on its column after another one is deleted', async ({ page }) => {
    await seed(page, ['alpha', 'beta', 'gamma'])
    await openColumnMenu(page, 'beta')
    await deleteColumnByApi(page, 'alpha')
    await page.locator('[data-testid="table-column-menu-delete"]').click()
    await page
      .locator('[data-testid="delete-table-column-confirm-button"]')
      .click()
    await expect.poll(() => columnNames(page)).not.toContain('beta')
    expect(await columnNames(page)).toContain('gamma')
  })

  test('closes the dialog when its column is deleted', async ({ page }) => {
    await seed(page, ['alpha', 'beta'])
    await chooseColumnMenuItem(page, 'alpha', 'delete')
    const dialog = page.locator('[data-testid="delete-table-column-dialog"]')
    await expect(dialog).toBeVisible()
    await deleteColumnByApi(page, 'alpha')
    await expect(dialog).toBeHidden()
    expect(await columnNames(page)).toContain('beta')
  })

  test('the toolbar deletes every selected column, and one undo restores them', async ({
    page,
  }) => {
    await seed(page, ['alpha', 'beta', 'gamma'])
    const before = await columnNames(page)
    const deleteButton = page.locator('[data-testid="delete-column-button"]')
    await expect(deleteButton).toBeDisabled()

    // Click alpha's header, left of its menu button, then extend to beta:
    // its header is one minimum column width (80px) further right
    await openColumnMenu(page, 'alpha')
    const box = (await page
      .locator('[data-testid="table-column-menu-button"]')
      .boundingBox())!
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu', { includeHidden: true })).toHaveCount(0)
    await page.mouse.click(box.x - 20, box.y + box.height / 2)
    await page.keyboard.down('Shift')
    await page.mouse.click(box.x + 45, box.y + box.height / 2)
    await page.keyboard.up('Shift')

    await deleteButton.click()
    const dialog = page.locator('[data-testid="delete-table-column-dialog"]')
    await expect(dialog.getByRole('listitem')).toHaveText(['alpha', 'beta'])
    await page
      .locator('[data-testid="delete-table-column-confirm-button"]')
      .click()
    await expect
      .poll(() => columnNames(page))
      .toEqual(before.filter((name) => name !== 'alpha' && name !== 'beta'))
    await expect(deleteButton).toBeDisabled()

    await page.locator('[data-testid="toolbar-edit-menu-menu-button"]').click()
    await page
      .getByRole('menuitem', { name: 'Undo - Delete 2 node columns' })
      .click()
    await expect.poll(() => columnNames(page)).toEqual(before)
  })
})
