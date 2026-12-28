import { type Page } from '@playwright/test'

import { expect, gotoAndSeedNetwork, gotoAndWaitReady, test } from './fixtures'

/**
 * Styles saved in an NDEx workspace (#1072). Opening one needs a login, so this
 * starts from what it leaves in the database just before the page reloads: the
 * styles, and two networks that share one and have never been opened here.
 * NDEx is route-mocked.
 */

const NETWORK_A = 'e2e01072-0000-4000-8000-00000000000a'
const NETWORK_B = 'e2e01072-0000-4000-8000-00000000000b'
const CARRIED_OVER = 'e2e01072-favorite'
const NODE_COLOR = 'nodeBackgroundColor'

const summaryFor = (externalId: string) => ({
  externalId,
  name: externalId === NETWORK_A ? 'Network A' : 'Network B',
  description: '',
  version: '',
  properties: [],
  hasLayout: true,
  visibility: 'PUBLIC',
  ownerUUID: 'owner',
  owner: 'owner',
  isReadOnly: false,
  isValid: true,
  completed: true,
  isDeleted: false,
  creationTime: '2024-01-01T00:00:00.000Z',
  modificationTime: '2024-01-01T00:00:00.000Z',
  nodeCount: 2,
  edgeCount: 1,
})

/** Its own look differs from the shared style; node 1 has a bypass. */
const CX2 = [
  { CXVersion: '2.0', hasFragments: false },
  {
    metaData: [
      { name: 'nodes', elementCount: 2 },
      { name: 'edges', elementCount: 1 },
      { name: 'visualProperties', elementCount: 1 },
      { name: 'nodeBypasses', elementCount: 1 },
    ],
  },
  {
    nodes: [
      { id: 1, x: 0, y: 0, v: {} },
      { id: 2, x: 100, y: 0, v: {} },
    ],
  },
  { edges: [{ id: 1, s: 1, t: 2, v: {} }] },
  {
    visualProperties: [
      {
        default: { node: { NODE_BACKGROUND_COLOR: '#111111' } },
        nodeMapping: {},
        edgeMapping: {},
      },
    ],
  },
  { nodeBypasses: [{ id: 1, v: { NODE_BACKGROUND_COLOR: '#00FF00' } }] },
  { status: [{ success: true }] },
]

const mockNdex = async (page: Page): Promise<void> => {
  await page.route(/ndexbio\.org/, async (route) => {
    const request = route.request()
    const url = request.url()
    if (url.includes('batch/network/summary')) {
      const ids = (request.postDataJSON() ?? []) as string[]
      return route.fulfill({ json: ids.map(summaryFor) })
    }
    if (
      request.method() === 'GET' &&
      (url.includes(NETWORK_A) || url.includes(NETWORK_B))
    ) {
      return route.fulfill({ json: CX2 })
    }
    return route.fulfill({ status: 404, body: '' })
  })
}

const callStyleApi = async (
  page: Page,
  fn: string,
  ...args: unknown[]
): Promise<any> =>
  await page.evaluate(
    ([name, params]) => {
      const { visualStyle } = (window as any).CyWebApi
      const result = visualStyle[name as string](...(params as unknown[]))
      return result.success ? (result.data ?? true) : undefined
    },
    [fn, args] as const,
  )

/** Leave the database as opening the workspace does. Returns the style's id. */
const openedWorkspace = async (page: Page): Promise<string> => {
  await gotoAndSeedNetwork(page)
  await page.locator('[data-testid="network-browser-panel-style-tab"]').click()
  await page.locator('[data-testid="style-manager-menu-button"]').click()
  await page.locator('[data-testid="style-manager-new-menu-item"]').click()
  await page.locator('[data-testid="style-name-input"]').fill('Shared style')
  await page.locator('[data-testid="style-name-confirm-button"]').click()

  const { styles } = await callStyleApi(page, 'listStyles')
  const styleId = styles.find((s: any) => s.name === 'Shared style').id
  expect(styleId).toBeTruthy()

  const seed = async (): Promise<boolean> =>
    await page.evaluate(
      async ({ styleId, networkIds, carriedOver }) =>
        await new Promise<boolean>((resolve, reject) => {
          const request = indexedDB.open('cyweb-db')
          request.onerror = () => reject(request.error)
          request.onsuccess = () => {
            const db = request.result
            const tx = db.transaction(
              ['workspace', 'cyStyles', 'cyStyleBindings'],
              'readwrite',
            )
            const styles = tx.objectStore('cyStyles')
            const bindings = tx.objectStore('cyStyleBindings')
            const workspaces = tx.objectStore('workspace')
            let seeded = false
            const style = styles.get(styleId)
            const rows = workspaces.getAll()
            rows.onsuccess = () => {
              // Not stored yet: the caller tries again
              if (style.result === undefined || rows.result.length === 0) {
                return
              }
              styles.put({
                ...style.result,
                id: carriedOver,
                name: 'From elsewhere',
                favorite: true,
                carriedOver: true,
              })
              bindings.clear()
              for (const id of networkIds) {
                bindings.put({ id, styleId, bypasses: [], pending: true })
              }
              workspaces.put({
                ...rows.result[0],
                networkIds,
                currentNetworkId: networkIds[0],
                networkModified: {},
              })
              seeded = true
            }
            tx.oncomplete = () => {
              db.close()
              resolve(seeded)
            }
            tx.onerror = () => {
              db.close()
              reject(tx.error)
            }
          }
        }),
      {
        styleId,
        networkIds: [NETWORK_A, NETWORK_B],
        carriedOver: CARRIED_OVER,
      },
    )
  await expect.poll(seed, { timeout: 10_000 }).toBe(true)
  await gotoAndWaitReady(page, '/')
  return styleId
}

test('networks of an opened workspace share their style before and after they are opened', async ({
  page,
}) => {
  await mockNdex(page)
  const styleId = await openedWorkspace(page)

  await page.locator('[data-testid="network-browser-panel-style-tab"]').click()
  await expect(
    page.locator('[data-testid="style-manager-active-name"]'),
  ).toHaveText('Shared style', { timeout: 15_000 })

  // Network B counts although it was never opened, and the favorite that came
  // from another workspace is listed, unused
  await page.locator('[data-testid="style-manager-active-name"]').click()
  const tile = `[data-testid="style-picker-tile-${styleId}`
  const favorite = `[data-testid="style-picker-tile-${CARRIED_OVER}`
  await expect(page.locator(`${tile}-usage-badge"]`)).toHaveText('2')
  await expect(page.locator(`${favorite}-favorite-star"]`)).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(page.locator(`${favorite}-usage-badge"]`)).toHaveCount(0)
  await expect(
    page.locator('[data-testid="style-picker-unopened-note"]'),
  ).toHaveCount(0)
  await page.locator('[data-testid="style-picker-close-button"]').click()

  // An edit through A reaches B, which keeps its own bypass
  expect(
    await callStyleApi(page, 'setDefault', NETWORK_A, NODE_COLOR, '#ABCDEF'),
  ).toBeTruthy()
  await page
    .locator('[data-testid="network-browser-panel-workspace-tab"]')
    .click()
  await page.locator(`[data-testid="workspace-network-${NETWORK_B}"]`).click()

  await expect
    .poll(
      async () =>
        (await callStyleApi(page, 'getBypasses', NETWORK_B, NODE_COLOR))
          ?.bypasses['1'],
      { timeout: 15_000 },
    )
    .toBe('#00FF00')
  expect(await callStyleApi(page, 'getAssignedStyle', NETWORK_B)).toMatchObject(
    { styleId },
  )
  expect(await callStyleApi(page, 'getDefault', NETWORK_B, NODE_COLOR)).toEqual(
    { value: '#ABCDEF' },
  )
})
