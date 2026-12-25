import type { Page } from '@playwright/test'

import {
  expect,
  getWorkspaceNetworkCount,
  gotoAndSeedNetwork,
  gotoAndWaitReady,
  test,
} from './fixtures'

/** The stores of cyweb-db that do not hold the seeded network yet. */
const storesWithoutNetwork = async (page: Page): Promise<string[]> =>
  await page.evaluate(
    async () =>
      await new Promise<string[]>((resolve, reject) => {
        const id: string = (window as any).CyWebApi.workspace.getNetworkIds()
          .data.networkIds[0]
        const open = indexedDB.open('cyweb-db')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const own = [
            'cyNetworks',
            'summaries',
            'cyTables',
            'cyNetworkViews',
            'cyStyleBindings',
          ]
          const tx = db.transaction([...own, 'workspace'], 'readonly')
          const missing: string[] = []
          for (const store of own) {
            const key = tx.objectStore(store).getKey(id)
            key.onsuccess = () => {
              if (key.result === undefined) missing.push(store)
            }
          }
          const workspaces = tx.objectStore('workspace').getAll()
          workspaces.onsuccess = () => {
            const listed = workspaces.result.flatMap((row) => row.networkIds)
            if (!listed.includes(id)) missing.push('workspace')
          }
          tx.oncomplete = () => {
            db.close()
            resolve(missing)
          }
          tx.onerror = () => reject(tx.error)
        }
      }),
  )

// #600 e2e gap: IndexedDB persistence round-trip.
// A network created in one page load must survive a reload: store writes
// (some immediate, some coalesced by the persistence scheduler) land in
// cyweb-db, and AppShell rehydrates the workspace from it at next boot.

test.describe('Workspace Persistence', () => {
  test('a created network survives a page reload', async ({ page }) => {
    await gotoAndSeedNetwork(page)
    expect(await getWorkspaceNetworkCount(page)).toBe(1)

    // Leaving the page cancels the writes that are still open. They run one
    // after the other, so one row says nothing about the rest: wait for every
    // row of the network, and for the workspace row that lists it.
    await expect
      .poll(async () => await storesWithoutNetwork(page), { timeout: 15000 })
      .toEqual([])

    // Reload: boot rehydrates the workspace from IndexedDB
    await gotoAndWaitReady(page)

    await expect
      .poll(() => getWorkspaceNetworkCount(page), { timeout: 15000 })
      .toBe(1)
    await expect(page.getByText('Test Network').first()).toBeVisible({
      timeout: 15000,
    })
  })
})
