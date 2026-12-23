import type { Page } from '@playwright/test'

import { expect, gotoAndWaitReady, test } from './fixtures'

/**
 * Regression (#1050): the URL is the only thing that loads a network, and the
 * App API has no router. After a page reload a workspace network is only a
 * summary until it is opened, so `switchCurrentNetwork` to one made it current
 * and never loaded it: the canvas said "Loading network data..." for good,
 * `network:loaded` never fired, every read failed with APP1, and opening a
 * mapping in the Style panel sent the app to its error page (#1110).
 */

interface ApiWindow {
  CyWebApi: any
  __loadedNetworkIds: string[]
}

const LOADING = 'Loading network data...'

/** Rows `getCyNetworkFromDb` needs; a reload before they exist is a cache miss */
const NETWORK_ROW_STORES = [
  'cyNetworks',
  'cyTables',
  'cyStyleBindings',
  'cyNetworkViews',
]

const callApi = async (
  page: Page,
  domain: string,
  fn: string,
  ...args: unknown[]
): Promise<{ success: boolean; data?: any }> =>
  await page.evaluate(
    ([d, f, a]) =>
      (window as unknown as ApiWindow).CyWebApi[d as string][f as string](
        ...(a as unknown[]),
      ),
    [domain, fn, args] as const,
  )

const createNetwork = async (page: Page, name: string): Promise<string> => {
  const result = await callApi(page, 'network', 'createNetworkFromEdgeList', {
    name,
    edgeList: [
      ['a', 'b'],
      ['b', 'c'],
    ],
    addToWorkspace: true,
  })
  expect(result.success).toBe(true)
  return result.data.networkId
}

/** Whether IndexedDB holds everything a reload needs to load the network */
const isPersisted = async (page: Page, networkId: string): Promise<boolean> =>
  await page.evaluate(
    async ({ stores, id }) =>
      await new Promise<boolean>((resolve, reject) => {
        const open = indexedDB.open('cyweb-db')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction([...stores, 'workspace'], 'readonly')
          const rows = stores.map((name) => tx.objectStore(name).get(id))
          const workspaces = tx.objectStore('workspace').getAll()
          tx.oncomplete = () => {
            db.close()
            const listed = (
              workspaces.result as { networkIds?: string[] }[]
            ).some((row) => row.networkIds?.includes(id))
            resolve(listed && rows.every((row) => row.result != null))
          }
          tx.onerror = () => {
            db.close()
            reject(tx.error)
          }
        }
      }),
    { stores: NETWORK_ROW_STORES, id: networkId },
  )

/**
 * A load is done once it records the tab's network. Calling the App API before
 * that would race the load's own setCurrentNetworkId.
 */
const waitForLoadSettled = async (
  page: Page,
  networkId: string,
): Promise<void> => {
  await page.waitForFunction(
    (id) => window.sessionStorage.getItem('cyweb.tab.networkId') === id,
    networkId,
    { timeout: 30_000 },
  )
}

const columnsReadable = async (page: Page, id: string): Promise<boolean> =>
  (await callApi(page, 'table', 'getColumns', id, 'node')).success

const currentNetworkId = async (page: Page): Promise<string> =>
  (await callApi(page, 'workspace', 'getWorkspaceInfo')).data.currentNetworkId

const loadedNetworkIds = async (page: Page): Promise<string[]> =>
  await page.evaluate(() => (window as unknown as ApiWindow).__loadedNetworkIds)

const urlOf = (networkId: string): RegExp =>
  new RegExp(`/networks/${networkId}`)

/**
 * Alpha open and loaded, Beta only a summary: the state a reload leaves a
 * workspace of two networks in.
 */
const reloadOnAlpha = async (
  page: Page,
): Promise<{ alphaId: string; betaId: string }> => {
  // Runs on every page load, so it records the reloaded page only
  await page.addInitScript(() => {
    const w = window as unknown as ApiWindow
    w.__loadedNetworkIds = []
    window.addEventListener('network:loaded', (e) => {
      w.__loadedNetworkIds.push(
        (e as CustomEvent<{ networkId: string }>).detail.networkId,
      )
    })
  })
  await gotoAndWaitReady(page)
  const alphaId = await createNetwork(page, 'Switch Alpha')
  const betaId = await createNetwork(page, 'Switch Beta')

  await page.getByTestId(`workspace-network-${alphaId}`).click()
  await expect(page).toHaveURL(urlOf(alphaId))
  await waitForLoadSettled(page, alphaId)
  // Store writes are not awaited, and a reload aborts one still in flight
  for (const id of [alphaId, betaId]) {
    await expect
      .poll(async () => await isPersisted(page, id), { timeout: 30_000 })
      .toBe(true)
  }

  // sessionStorage survives the reload and would end the wait below at once
  await page.evaluate(() =>
    window.sessionStorage.removeItem('cyweb.tab.networkId'),
  )
  await gotoAndWaitReady(page, page.url())
  await waitForLoadSettled(page, alphaId)

  // The premise: without it the switch below would prove nothing
  expect(await columnsReadable(page, alphaId)).toBe(true)
  expect(await columnsReadable(page, betaId)).toBe(false)
  return { alphaId, betaId }
}

test.describe('App API switchCurrentNetwork loads the network (#1050)', () => {
  test('loads a network not opened since the reload', async ({ page }) => {
    const { alphaId, betaId } = await reloadOnAlpha(page)

    expect(
      (await callApi(page, 'workspace', 'switchCurrentNetwork', betaId))
        .success,
    ).toBe(true)

    await expect(page).toHaveURL(urlOf(betaId))
    await waitForLoadSettled(page, betaId)
    expect(await currentNetworkId(page)).toBe(betaId)
    expect(await loadedNetworkIds(page)).toContain(betaId)
    expect(await columnsReadable(page, betaId)).toBe(true)
    const nodes = await callApi(page, 'element', 'getNodeIds', betaId)
    expect(nodes.data.nodeIds).toHaveLength(3)
    await expect(
      page.locator('[data-testid="cyjs-renderer"] canvas').first(),
    ).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(LOADING)).toHaveCount(0)

    // The Style panel reads the table of the network switched to (#1110)
    await page.getByTestId('network-browser-panel-style-tab').click()
    await page.getByTestId('vizmapper-nodes-tab').click()
    // Rows have no test id; the row is the one labelled by the property
    await page
      .locator('[data-testid="vizmapper"] div:has(> :text-is("Label"))')
      .getByTestId('mapping-form-view-box')
      .click()
    await expect(page.getByTestId('mapping-form-column-select')).toBeVisible()
    await page.getByTestId('mapping-form-close-button').click()

    // The switch added a history entry, as a click on the network does
    await page.goBack()
    await expect(page).toHaveURL(urlOf(alphaId))
    await waitForLoadSettled(page, alphaId)
    expect(await currentNetworkId(page)).toBe(alphaId)
  })

  // Switching to a loaded network leaves the URL alone, so Beta's load still
  // matched the URL when it settled and made Beta current again.
  test('a load does not undo a later switch to a loaded network', async ({
    page,
  }) => {
    const { alphaId, betaId } = await reloadOnAlpha(page)

    const switched = await page.evaluate(
      ([beta, alpha]) => {
        const { workspace } = (window as unknown as ApiWindow).CyWebApi
        return [
          workspace.switchCurrentNetwork(beta).success,
          workspace.switchCurrentNetwork(alpha).success,
        ]
      },
      [betaId, alphaId],
    )
    expect(switched).toEqual([true, true])

    // Beta still loads, in the background
    await expect
      .poll(() => columnsReadable(page, betaId), { timeout: 30_000 })
      .toBe(true)
    await page.waitForTimeout(500)
    expect(await currentNetworkId(page)).toBe(alphaId)
  })

  // A URL load reads IndexedDB over the stores, so for a network already
  // loaded it would replace what an app writes right after switching.
  test('only makes a loaded network current', async ({ page }) => {
    const { alphaId, betaId } = await reloadOnAlpha(page)
    await page.getByTestId(`workspace-network-${betaId}`).click()
    await expect(page).toHaveURL(urlOf(betaId))
    await waitForLoadSettled(page, betaId)

    expect(
      (await callApi(page, 'workspace', 'switchCurrentNetwork', alphaId))
        .success,
    ).toBe(true)

    expect(await currentNetworkId(page)).toBe(alphaId)
    // Give a navigation or a load time to show up
    await page.waitForTimeout(1000)
    await expect(page).toHaveURL(urlOf(betaId))
    expect(await currentNetworkId(page)).toBe(alphaId)
    expect(await columnsReadable(page, alphaId)).toBe(true)
  })
})
