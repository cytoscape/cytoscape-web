import { type Page } from '@playwright/test'

import { expect, gotoAndSeedNetwork, test } from './fixtures'

/**
 * Favorite styles (#1070): a workspace style marked as a favorite moves to
 * the Favorites section of the Styles dialog, gets a star, and is kept in
 * cyweb-profile-db, so it is still a favorite after a reload.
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

    // Writes are fire-and-forget: wait until the profile database has the
    // favorite before reloading, or the reload can abort the write
    await expect
      .poll(
        async () =>
          await page.evaluate(
            async (id) =>
              await new Promise<boolean>((resolve) => {
                const request = indexedDB.open('cyweb-profile-db')
                request.onsuccess = () => {
                  const db = request.result
                  if (!db.objectStoreNames.contains('styles')) {
                    db.close()
                    resolve(false)
                    return
                  }
                  const get = db
                    .transaction('styles', 'readonly')
                    .objectStore('styles')
                    .get(id)
                  get.onsuccess = () => {
                    db.close()
                    resolve(get.result?.favorite === true)
                  }
                  get.onerror = () => {
                    db.close()
                    resolve(false)
                  }
                }
                request.onerror = () => resolve(false)
              }),
            styleId,
          ),
        { timeout: 10_000 },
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
})
