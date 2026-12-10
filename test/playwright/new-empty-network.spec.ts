import type { Page } from '@playwright/test'

import { expect, gotoAndWaitReady, test } from './fixtures'

/**
 * Data → New Network → Empty (#1075). The hook's unit tests cover the stores;
 * this covers what they cannot: the menu works with no network loaded, the
 * renderer mounts a network with no nodes, and that network survives a reload.
 */

type ApiWindow = { CyWebApi: any }

const openNewNetworkMenu = async (page: Page): Promise<void> => {
  await page.locator('[data-testid="toolbar-data-menu-menu-button"]').click()
  await page.getByRole('menuitem', { name: 'New Network' }).click()
  await expect(page.getByTestId('new-network-empty')).toBeVisible()
}

const createEmptyNetwork = async (page: Page): Promise<void> => {
  await openNewNetworkMenu(page)
  await page.getByTestId('new-network-empty').click()
}

/** The current network, read through the public API */
const currentNetwork = (page: Page) =>
  page.evaluate(() => {
    const api = (window as unknown as ApiWindow).CyWebApi
    const id = api.workspace.getCurrentNetworkId()?.data?.networkId
    if (id === undefined) return null
    return {
      name: api.workspace.getNetworkSummary(id).data?.name,
      nodes: api.element.getNodeIds(id).data?.nodeIds.length,
      style: api.visualStyle.getAssignedStyle(id).data?.name,
    }
  })

/** Whether every row the current network is loaded from is in cyweb-db */
const isPersisted = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    const id = (
      window as unknown as ApiWindow
    ).CyWebApi.workspace.getCurrentNetworkId().data.networkId
    return new Promise<boolean>((resolve) => {
      const open = indexedDB.open('cyweb-db')
      open.onerror = () => resolve(false)
      open.onsuccess = () => {
        const db = open.result
        const stores = [
          'cyNetworks',
          'cyTables',
          'cyStyleBindings',
          'cyNetworkViews',
          'summaries',
        ]
        const tx = db.transaction(stores, 'readonly')
        const rows = stores.map((name) => tx.objectStore(name).count(id))
        tx.oncomplete = () => {
          db.close()
          resolve(rows.every((row) => row.result > 0))
        }
        tx.onabort = () => {
          db.close()
          resolve(false)
        }
      }
    })
  })

test.describe('New Network > Empty', () => {
  test('is right after Duplicate Network, and works in an empty workspace', async ({
    page,
  }) => {
    await gotoAndWaitReady(page)
    await openNewNetworkMenu(page)

    const labels = await page.getByRole('menuitem').allInnerTexts()
    const trimmed = labels.map((label) => label.trim())
    const duplicate = trimmed.indexOf('Duplicate Network')
    expect(duplicate).toBeGreaterThanOrEqual(0)
    expect(trimmed[duplicate + 1]).toBe('Empty')

    await page.getByTestId('new-network-empty').click()

    await expect
      .poll(() => currentNetwork(page))
      .toEqual({ name: 'Network', nodes: 0, style: 'Minimal' })
    await expect(page.getByTestId('cyjs-renderer').first()).toBeVisible()

    await createEmptyNetwork(page)
    await expect
      .poll(() => currentNetwork(page))
      .toEqual({ name: 'Network 1', nodes: 0, style: 'Minimal' })

    await openNewNetworkMenu(page)
    await page.getByRole('menuitem', { name: 'Duplicate Network' }).click()
    await expect
      .poll(() => currentNetwork(page))
      .toEqual({ name: 'Copy of Network 1', nodes: 0, style: 'Minimal' })
  })

  test('opens again after a reload, and accepts a node', async ({ page }) => {
    await gotoAndWaitReady(page)
    await createEmptyNetwork(page)
    await expect(page.getByTestId('cyjs-renderer').first()).toBeVisible()
    await expect.poll(() => isPersisted(page), { timeout: 15000 }).toBe(true)

    await gotoAndWaitReady(page, page.url())

    await expect(page.getByTestId('cyjs-renderer').first()).toBeVisible({
      timeout: 15000,
    })
    await expect
      .poll(() => currentNetwork(page))
      .toEqual({ name: 'Network', nodes: 0, style: 'Minimal' })

    await page.locator('[data-testid="toolbar-edit-menu-menu-button"]').click()
    await page.getByRole('menuitem', { name: 'Create Node' }).click()
    await expect
      .poll(() => currentNetwork(page))
      .toEqual({ name: 'Network', nodes: 1, style: 'Minimal' })
  })
})
