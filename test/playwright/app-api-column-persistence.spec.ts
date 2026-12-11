import path from 'path'

import { type Page } from '@playwright/test'

import {
  expect,
  getWorkspaceNetworkCount,
  gotoAndWaitReady,
  test,
} from './fixtures'

// #685: a column created through window.CyWebApi reached cyTables, but its
// tableDisplayConfiguration entry was written to UiStateStore in memory only,
// and the Table Browser listed only the configured columns, so the column
// disappeared on the next reload. #1039 made the Table Browser list every
// table column itself, and the API stopped writing the configuration: the
// column must show, last, before and after a reload, with no entry stored.
//
// The network has to come from CX2: only the extractor builds a
// tableDisplayConfiguration, and without one the Table Browser lists
// Table.columns anyway and the defect cannot show.

const CX2_FIXTURE = path.resolve(
  __dirname,
  '../fixtures/cx2/valid/small-network.valid.cx2',
)

const NEW_COLUMN = 'MCODE_Cluster'

/** The fixture is a 20-node / 30-edge network. */
const FIXTURE_NODE_COUNT = 20

/**
 * Read one row out of `cyweb-db` with the raw IndexedDB API, so nothing in
 * the page's own persistence path can mask a missing write. Returns null when
 * the row is absent.
 */
const idbGet = async (
  page: Page,
  store: string,
  key: string,
): Promise<unknown> =>
  await page.evaluate(
    async ([storeName, rowKey]: string[]) =>
      await new Promise<unknown>((resolve) => {
        const open = indexedDB.open('cyweb-db')
        open.onerror = () => resolve(null)
        open.onsuccess = () => {
          const db = open.result
          const done = (value: unknown): void => {
            db.close()
            resolve(value)
          }
          let request: IDBRequest
          try {
            request = db
              .transaction(storeName, 'readonly')
              .objectStore(storeName)
              .get(rowKey)
          } catch {
            done(null)
            return
          }
          request.onerror = () => done(null)
          request.onsuccess = () => done(request.result ?? null)
        }
      }),
    [store, key],
  )

/** Narrow one step down an unknown object graph; undefined when absent. */
const prop = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined

/**
 * Node column names in the `uiState` row as it exists in IndexedDB — the row
 * the app reloads from. Returns an empty list when the row, the network's
 * entry, or the configuration is absent or malformed.
 */
const persistedNodeColumns = async (
  page: Page,
  networkId: string,
): Promise<string[]> => {
  const row = await idbGet(page, 'uiState', 'uistate')
  const columns = [
    'visualStyleOptions',
    networkId,
    'visualEditorProperties',
    'tableDisplayConfiguration',
    'nodeTable',
    'columnConfiguration',
  ].reduce(prop, row as unknown)
  if (!Array.isArray(columns)) return []
  return columns
    .map((c) => prop(c, 'attributeName'))
    .filter((name): name is string => typeof name === 'string')
}

/**
 * Has the whole network reached IndexedDB yet?
 *
 * Reloading before it has is the #665 failure: the writes are debounced, and
 * losing that race brings the app back up with "not found in cache" and an
 * empty store. These are exactly the four rows `getCyNetworkFromDb` throws
 * `CyNetworkCacheMissError` over; checking only the first two still let
 * Firefox reload into a miss. Every reload in this spec waits on this.
 */
const NETWORK_ROW_STORES = [
  'cyNetworks',
  'cyTables',
  'cyStyleBindings',
  'cyNetworkViews',
]

const networkPersisted = async (
  page: Page,
  networkId: string,
): Promise<boolean> => {
  for (const store of NETWORK_ROW_STORES) {
    if ((await idbGet(page, store, networkId)) === null) return false
  }
  return true
}

const currentNetworkId = async (page: Page): Promise<string> =>
  await page.evaluate(() => {
    const api = (window as any).CyWebApi
    return api.workspace.getCurrentNetworkId().data.networkId as string
  })

/**
 * Wait out a boot: app shell painted, CyWebApi ready, and the current
 * network's node table populated from IndexedDB.
 *
 * The table rows are the part that matters. `cywebapi:ready` fires when the
 * workspace is set, which is well before `loadCurrentNetworkById` has run —
 * and that function's first act is
 * `setVisualStyleOptions(networkId, <the copy read from IndexedDB>)`, which
 * persists. An App API write that lands while a load is still in flight is
 * therefore overwritten by the stale DB copy: on WebKit the import's own
 * second load reliably arrived ~200 ms after `createColumn` and wiped it,
 * which is why this spec drives the API from a reloaded, quiet page. The node
 * table is added a few statements after the visual style options in the same
 * function, so rows in the store mean that load has passed the write.
 */
const waitLoaded = async (page: Page, nodeCount: number): Promise<void> => {
  await expect(page.locator('[data-testid="app-shell"]')).toBeVisible({
    timeout: 30000,
  })
  await page.waitForFunction(
    () => (window as unknown as { __cywebReady?: boolean }).__cywebReady,
    undefined,
    { timeout: 30_000 },
  )
  await expect
    .poll(
      async () =>
        await page.evaluate(() => {
          const api = (window as any).CyWebApi
          const id = api.workspace.getCurrentNetworkId().data?.networkId
          if (id === undefined || id === '') return -1
          const result = api.table.getTable(id, 'node')
          return result.success ? result.data.rows.length : -1
        }),
      { timeout: 30000 },
    )
    .toBe(nodeCount)
}

const reloadWhenDurable = async (
  page: Page,
  networkId: string,
): Promise<void> => {
  await expect
    .poll(async () => await networkPersisted(page, networkId), {
      timeout: 30000,
    })
    .toBe(true)
  await page.reload()
  await waitLoaded(page, FIXTURE_NODE_COUNT)
}

/**
 * The last column header of the node Table Browser. Headers are painted into
 * the grid's canvas, so walk the header row and read the header tooltip (see
 * table-browser-header-tooltip.spec.ts). Returns undefined when no header
 * opens a tooltip.
 *
 * The tooltip opens only after the pointer rests on one header for
 * HEADER_TOOLTIP_DELAY_MS, and a move to another header hides it first. So
 * each step leaves the grid, waits for the tooltip to close, hovers the next
 * spot and waits for it to open before reading the title. The walk ends at
 * the first spot where none opens: the empty space past the last column.
 */
const lastNodeTableHeader = async (page: Page): Promise<string | undefined> => {
  const consent = page.locator('[data-testid="cookie-consent-accept-button"]')
  if (await consent.isVisible()) await consent.click()

  const grid = page.locator('[data-testid="table-browser-node-editor"]')
  await expect(grid).toBeVisible()
  const width = (await grid.boundingBox())?.width ?? 0
  const outside = page.locator('[data-testid="table-browser-nodes-tab"]')
  const title = page.locator('[data-testid="table-header-tooltip-title"]')
  let last: string | undefined
  // Start past the row markers (35px) and the ID column (120px). A column is
  // at least 80px wide (MIN_COLUMN_WIDTH), so a 60px step hits every one.
  for (let x = 170; x < width; x += 60) {
    await outside.hover()
    await expect(title).toBeHidden()
    await grid.hover({ position: { x, y: 15 } })
    try {
      await title.waitFor({ state: 'visible', timeout: 2000 })
    } catch {
      break
    }
    last = (await title.innerText()).trim()
  }
  return last
}

test.describe('App API column shows in the Table Browser across a reload', () => {
  test('a CyWebApi-created column is listed last, before and after reload', async ({
    page,
  }) => {
    // An import, two reloads and two header walks of ~400ms per column
    test.slow()

    await gotoAndWaitReady(page)

    // Import the CX2 fixture through Data ▸ Import ▸ Network from File...
    await page.locator('[data-testid="toolbar-data-menu-menu-button"]').click()
    await page.getByRole('menuitem', { name: 'Import' }).click()
    const fromFileItem = page.getByRole('menuitem', {
      name: 'Network from File...',
    })
    await expect(fromFileItem).toBeVisible()
    await fromFileItem.click()
    await expect(
      page.locator('[data-testid="file-upload-dropzone"]'),
    ).toBeVisible()
    await page
      .locator('[data-testid="file-upload-dropzone"] input[type="file"]')
      .setInputFiles(CX2_FIXTURE)

    await expect
      .poll(() => getWorkspaceNetworkCount(page), { timeout: 15000 })
      .toBe(1)

    const networkId = await currentNetworkId(page)

    // Reload before touching the App API, so the import's second load cannot
    // race the write (see waitLoaded). It is also what an app run looks like
    // in practice: a network already open, then the app does its work.
    await reloadWhenDurable(page, networkId)

    // Precondition: the network has a display configuration in the persisted
    // row. Without it the rest of the test proves nothing. The fixture
    // declares node attributes n / type / score.
    await expect
      .poll(async () => await persistedNodeColumns(page, networkId), {
        timeout: 15000,
      })
      .toContain('score')

    // What an App API app (mcode) does: create a column and stop.
    const created = await page.evaluate(
      ([id, column]) => {
        const api = (window as any).CyWebApi
        return api.table.createColumn(id, 'node', column, 'integer', 0)
      },
      [networkId, NEW_COLUMN],
    )
    expect(created).toEqual(expect.objectContaining({ success: true }))

    await expect
      .poll(async () => await lastNodeTableHeader(page), { timeout: 45000 })
      .toBe(NEW_COLUMN)

    // The load path on the way back up lists it again, from the table alone:
    // the stored configuration never named it.
    await reloadWhenDurable(page, networkId)
    await expect
      .poll(async () => await lastNodeTableHeader(page), { timeout: 45000 })
      .toBe(NEW_COLUMN)
    expect(await persistedNodeColumns(page, networkId)).not.toContain(
      NEW_COLUMN,
    )
  })
})
