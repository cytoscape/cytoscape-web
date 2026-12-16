import { type Page } from '@playwright/test'

import { expect, gotoAndSeedNetwork, test } from './fixtures'

/**
 * Favorite styles (#1070): a workspace style marked as a favorite moves to
 * the Favorites section of the Styles dialog, gets a star, and is still a
 * favorite after a reload. Open Workspace from NDEx keeps it even when the tab
 * stops halfway (src/data/db/keptStyles.ts).
 */

/** The id of the style the current network uses, read through the App API. */
const currentStyleId = async (page: Page): Promise<string> =>
  await page.evaluate(() => {
    const api = (
      window as unknown as {
        CyWebApi: {
          workspace: {
            getCurrentNetworkId: () => { data?: { networkId?: string } }
          }
          visualStyle: {
            getAssignedStyle: (networkId: string) => {
              data?: { styleId: string }
            }
          }
        }
      }
    ).CyWebApi
    const networkId = api.workspace.getCurrentNetworkId().data?.networkId ?? ''
    return api.visualStyle.getAssignedStyle(networkId).data?.styleId ?? ''
  })

/** One row of a database of the page's origin, read without the app. */
const styleRow = async (
  page: Page,
  database: string,
  store: string,
  id: string,
): Promise<{ favorite?: boolean } | undefined> =>
  await page.evaluate(
    async ([database, store, id]) =>
      await new Promise<{ favorite?: boolean } | undefined>(
        (resolve, reject) => {
          const request = indexedDB.open(database)
          request.onerror = () => reject(request.error)
          request.onsuccess = () => {
            const db = request.result
            const get = db
              .transaction(store, 'readonly')
              .objectStore(store)
              .get(id)
            get.onsuccess = () => {
              db.close()
              resolve(get.result)
            }
            get.onerror = () => {
              db.close()
              reject(get.error)
            }
          }
        },
      ),
    [database, store, id],
  )

test.describe('Favorite styles', () => {
  test('a style added to Favorites is starred, listed under Favorites and kept after a reload', async ({
    page,
  }) => {
    await gotoAndSeedNetwork(page)
    await page
      .locator('[data-testid="network-browser-panel-style-tab"]')
      .click()

    // A style of the network's own, made through the style bar's menu
    await page.locator('[data-testid="style-manager-menu-button"]').click()
    await page.locator('[data-testid="style-manager-new-menu-item"]').click()
    await page.locator('[data-testid="style-name-input"]').fill('Lab style')
    await page.locator('[data-testid="style-name-confirm-button"]').click()
    await expect(
      page.locator('[data-testid="style-manager-active-name"]'),
    ).toHaveText('Lab style')
    const styleId = await currentStyleId(page)
    expect(styleId).not.toBe('')

    // Add it to Favorites from its tile in the Styles dialog
    await page.locator('[data-testid="style-manager-active-name"]').click()
    const dialog = page.locator('[data-testid="style-picker-dialog"]')
    await expect(dialog).toBeVisible()
    await page
      .locator(`[data-testid="style-picker-workspace-${styleId}"]`)
      .hover()
    await page
      .locator(`[data-testid="style-picker-workspace-${styleId}-menu-button"]`)
      .click()
    await page
      .locator(
        `[data-testid="style-picker-workspace-${styleId}-action-Add to Favorites"]`,
      )
      .click()

    const favorites = page.locator(
      '[data-testid="style-picker-section-favorites"]',
    )
    await expect(
      favorites.locator(`[data-testid="style-picker-favorite-${styleId}"]`),
    ).toBeVisible()
    await expect(
      page.locator(
        `[data-testid="style-picker-favorite-${styleId}-favorite-star"]`,
      ),
    ).toBeVisible()
    await page.locator('[data-testid="style-picker-close-button"]').click()
    await expect(
      page.locator('[data-testid="style-manager-favorite-star"]'),
    ).toBeVisible()

    // Writes are fire-and-forget: wait until the database has the favorite
    // before reloading, or the reload can abort the write
    await expect
      .poll(
        async () =>
          (await styleRow(page, 'cyweb-db', 'cyStyles', styleId))?.favorite,
        {
          timeout: 10_000,
        },
      )
      .toBe(true)

    await page.reload()
    await page
      .locator('[data-testid="network-browser-panel-style-tab"]')
      .click()
    await expect(
      page.locator('[data-testid="style-manager-favorite-star"]'),
    ).toBeVisible({ timeout: 15_000 })
    await page.locator('[data-testid="style-manager-active-name"]').click()
    await expect(
      page.locator(
        `[data-testid="style-picker-section-favorites"] [data-testid="style-picker-favorite-${styleId}"]`,
      ),
    ).toBeVisible()
  })

  // What a tab closed between "delete cyweb-db" and "put the styles back"
  // leaves: no cyStyles row, and the copy in the profile database
  test('a favorite left behind by an interrupted Open Workspace comes back at the next start', async ({
    page,
  }) => {
    await gotoAndSeedNetwork(page)
    await page
      .locator('[data-testid="network-browser-panel-style-tab"]')
      .click()
    await page.locator('[data-testid="style-manager-menu-button"]').click()
    await page.locator('[data-testid="style-manager-new-menu-item"]').click()
    await page.locator('[data-testid="style-name-input"]').fill('Lab style')
    await page.locator('[data-testid="style-name-confirm-button"]').click()
    const styleId = await currentStyleId(page)
    await page.locator('[data-testid="style-manager-menu-button"]').click()
    await page
      .locator('[data-testid="style-manager-favorite-menu-item"]')
      .click()
    await expect
      .poll(
        async () =>
          (await styleRow(page, 'cyweb-db', 'cyStyles', styleId))?.favorite,
        { timeout: 10_000 },
      )
      .toBe(true)

    await page.evaluate(async (id) => {
      const open = async (name: string): Promise<IDBDatabase> =>
        await new Promise((resolve, reject) => {
          const request = indexedDB.open(name)
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
      const done = async (tx: IDBTransaction): Promise<void> =>
        await new Promise((resolve, reject) => {
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        })
      const workspaceDb = await open('cyweb-db')
      const row = await new Promise((resolve, reject) => {
        const get = workspaceDb
          .transaction('cyStyles', 'readonly')
          .objectStore('cyStyles')
          .get(id)
        get.onsuccess = () => resolve(get.result)
        get.onerror = () => reject(get.error)
      })
      const profileDb = await open('cyweb-profile-db')
      const copy = profileDb.transaction('styles', 'readwrite')
      copy.objectStore('styles').put(row)
      await done(copy)
      const remove = workspaceDb.transaction('cyStyles', 'readwrite')
      remove.objectStore('cyStyles').delete(id)
      await done(remove)
      workspaceDb.close()
      profileDb.close()
    }, styleId)

    await page.reload()
    await page
      .locator('[data-testid="network-browser-panel-style-tab"]')
      .click()
    await page.locator('[data-testid="style-manager-active-name"]').click()
    await expect(
      page.locator(
        `[data-testid="style-picker-section-favorites"] [data-testid="style-picker-favorite-${styleId}"]`,
      ),
    ).toBeVisible({ timeout: 15_000 })
    await expect
      .poll(
        async () => await styleRow(page, 'cyweb-profile-db', 'styles', styleId),
        { timeout: 10_000 },
      )
      .toBeUndefined()
  })
})
