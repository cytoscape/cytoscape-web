import type { Page } from '@playwright/test'

import {
  expect,
  getWorkspaceNetworkCount,
  gotoAndWaitReady,
  test,
} from './fixtures'

// #1141: a tab reloaded while it drew a new network lost that network.
// Drawing a large one keeps the main thread busy for seconds, and IndexedDB
// writes nothing meanwhile. A new network is now saved before it is drawn, so
// a reload at the first sign of drawing (the progress card) must find it.

// Together above FRAMED_LOAD_MIN_ELEMENTS (20,000), so the card is shown
const NODE_COUNT = 7_000
const EDGE_COUNT = 14_000

/** Ids of the edges' ends: every node has edges. */
const endsOf = (edge: number): [string, string] => [
  `n${edge % NODE_COUNT}`,
  `n${(edge * 7 + 1) % NODE_COUNT}`,
]

/** Reloads as soon as the canvas starts to fill, and expects the network. */
const reloadWhileDrawing = async (page: Page): Promise<void> => {
  await page.getByTestId('cyjs-load-progress').waitFor({ timeout: 60_000 })
  await gotoAndWaitReady(page)

  expect(await getWorkspaceNetworkCount(page)).toBe(1)
  // Its data loads and draws again
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const api = (window as any).CyWebApi
          const networkId = api.workspace.getNetworkIds().data.networkIds[0]
          const nodes = api.element.getNodeIds(networkId)
          const edges = api.element.getEdgeIds(networkId)
          return nodes.success && edges.success
            ? [nodes.data.nodeIds.length, edges.data.edgeIds.length]
            : 'not loaded'
        }),
      { timeout: 60_000 },
    )
    .toEqual([NODE_COUNT, EDGE_COUNT])
}

test.describe('Reloading while a new network is drawn', () => {
  test.setTimeout(150_000)

  test('keeps a network created through the App API', async ({ page }) => {
    await gotoAndWaitReady(page)
    const edgeList = Array.from({ length: EDGE_COUNT }, (_, i) => endsOf(i))
    await page.evaluate((edges) => {
      ;(window as any).CyWebApi.network.createNetworkFromEdgeList({
        name: 'Large New Network',
        edgeList: edges,
      })
    }, edgeList)

    await reloadWhileDrawing(page)
  })

  test('keeps a network imported from a file', async ({ page }) => {
    await gotoAndWaitReady(page)
    const sif = Array.from({ length: EDGE_COUNT }, (_, i) =>
      endsOf(i).join('\tpp\t'),
    ).join('\n')
    await page.locator('[data-testid="toolbar-data-menu-menu-button"]').click()
    await page.getByRole('menuitem', { name: 'Import' }).click()
    await page.getByRole('menuitem', { name: 'Network from File...' }).click()
    await page
      .locator('[data-testid="file-upload-dropzone"] input[type="file"]')
      .setInputFiles({
        name: 'large.sif',
        mimeType: 'text/plain',
        buffer: Buffer.from(sif),
      })

    await reloadWhileDrawing(page)
  })
})
