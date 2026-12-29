import type { Page } from '@playwright/test'

import {
  expect,
  getWorkspaceNetworkCount,
  gotoAndSeedNetwork,
  gotoAndWaitReady,
  test,
} from './fixtures'

/**
 * Data › Clear Workspace: removes the networks, styles and filters at once,
 * and keeps favorite styles and what belongs to the browser.
 */

const openDialog = async (page: Page): Promise<void> => {
  await page.locator('[data-testid="toolbar-data-menu-menu-button"]').click()
  await page.getByTestId('clear-workspace-menu-item').click()
  await expect(page.getByTestId('confirmation-dialog')).toBeVisible()
}

const createStyle = async (page: Page, name: string): Promise<void> => {
  await page.locator('[data-testid="style-manager-menu-button"]').click()
  await page.locator('[data-testid="style-manager-new-menu-item"]').click()
  await page.locator('[data-testid="style-name-input"]').fill(name)
  await page.locator('[data-testid="style-name-confirm-button"]').click()
  await expect(
    page.locator('[data-testid="style-manager-active-name"]'),
  ).toHaveText(name)
}

/** What the workspace database holds, read without the app. */
const stored = async (page: Page) =>
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('cyweb-db')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const rows = async (name: string): Promise<any[]> =>
      await new Promise((resolve, reject) => {
        const get = db.transaction(name, 'readonly').objectStore(name).getAll()
        get.onsuccess = () => resolve(get.result)
        get.onerror = () => reject(get.error)
      })
    const result = {
      networks: (await rows('cyNetworks')).length,
      styles: (await rows('cyStyles')).map((row) => row.name as string).sort(),
      bindings: (await rows('cyStyleBindings')).length,
      filters: (await rows('workspaceFilters')).length,
      styleOptions: (await rows('uiState')).flatMap((row) =>
        Object.keys(row.visualStyleOptions ?? {}),
      ).length,
    }
    db.close()
    return result
  })

const CLEARED = {
  networks: 0,
  styles: ['Fav style'],
  bindings: 0,
  filters: 0,
  styleOptions: 0,
}

/** A network with a plain style, a favorite one and a filter, all saved. */
const seedWorkspace = async (page: Page): Promise<void> => {
  await gotoAndSeedNetwork(page)
  await page.locator('[data-testid="network-browser-panel-style-tab"]').click()
  await createStyle(page, 'Fav style')
  await page.locator('[data-testid="style-manager-menu-button"]').click()
  await page.locator('[data-testid="style-manager-favorite-menu-item"]').click()
  await createStyle(page, 'Plain style')
  // The tab creates a first filter
  await page.locator('[data-testid="network-browser-panel-filter-tab"]').click()
  await expect
    .poll(async () => await stored(page), { timeout: 10_000 })
    .toMatchObject({
      networks: 1,
      styles: ['Fav style', 'Plain style'],
      bindings: 1,
      filters: 1,
    })
  // Left open, the FILTER tab would create a new, blank first filter
  await page
    .locator('[data-testid="network-browser-panel-workspace-tab"]')
    .click()
}

test.describe('Clear Workspace', () => {
  test('follows Remove All Networks, after a separator', async ({ page }) => {
    await gotoAndWaitReady(page)
    await page.locator('[data-testid="toolbar-data-menu-menu-button"]').click()
    const item = page.getByTestId('clear-workspace-menu-item')
    await expect(item).toBeEnabled()

    const before = await item.evaluate((el) => {
      const inOrder = [...document.querySelectorAll('[role="menuitem"], hr')]
      const at = inOrder.indexOf(el.closest('[role="menuitem"]')!)
      return [inOrder[at - 2]?.textContent, inOrder[at - 1]?.tagName]
    })
    expect(before).toEqual(['Remove All Networks', 'HR'])
  })

  test('asks first, and Cancel changes nothing', async ({ page }) => {
    await gotoAndSeedNetwork(page)
    await openDialog(page)
    await expect(
      page.getByText(
        'This will permanently delete all networks, styles and filters in this workspace. Your favorite styles, installed apps and settings are kept. This action cannot be undone.',
      ),
    ).toBeVisible()
    await page.getByTestId('confirmation-dialog-cancel').click()
    await expect(page.getByTestId('confirmation-dialog')).toBeHidden()
    expect(await getWorkspaceNetworkCount(page)).toBe(1)
  })

  test('clears networks, styles and filters for good, and keeps the rest', async ({
    page,
  }) => {
    await seedWorkspace(page)
    await page.evaluate(() => localStorage.setItem('cyweb-test-setting', 'on'))

    await openDialog(page)
    await page.getByTestId('confirmation-dialog-confirm').click()

    const panel = page.locator('[data-testid="empty-workspace-panel"]')
    await expect(panel).toBeVisible({ timeout: 15_000 })
    await expect
      .poll(async () => await stored(page), { timeout: 10_000 })
      .toEqual(CLEARED)

    await page.reload()
    await expect(panel).toBeVisible({ timeout: 30_000 })
    expect(await getWorkspaceNetworkCount(page)).toBe(0)
    expect((await stored(page)).styles).toEqual(['Fav style'])
    expect(
      await page.evaluate(() => localStorage.getItem('cyweb-test-setting')),
    ).toBe('on')
  })

  test('another open tab follows', async ({ page, context }) => {
    await seedWorkspace(page)
    const other = await context.newPage()
    await other.addInitScript(() => {
      localStorage.setItem(
        'cyweb.onboarding',
        JSON.stringify({
          hasSeenWelcome: true,
          completedTours: [],
          dismissedHints: [],
        }),
      )
    })
    await gotoAndWaitReady(other)
    expect(await getWorkspaceNetworkCount(other)).toBe(1)
    // Loading the network writes its style options after a delay; a tab still
    // loading can write them back, as with Remove All Networks
    await expect(
      other.locator('[data-testid="cyjs-renderer"] canvas').first(),
    ).toBeVisible({ timeout: 15_000 })
    await other.waitForTimeout(1000)

    await openDialog(page)
    await page.getByTestId('confirmation-dialog-confirm').click()

    await expect(
      other.locator('[data-testid="empty-workspace-panel"]'),
    ).toBeVisible({ timeout: 15_000 })
    // Nothing the other tab still held was written back
    await other.waitForTimeout(1000)
    expect(await stored(page)).toEqual(CLEARED)
  })
})
