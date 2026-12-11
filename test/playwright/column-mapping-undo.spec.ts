import { type Page } from '@playwright/test'

import { expect, gotoAndSeedNetwork, test } from './fixtures'

// #1053: Edit ▸ Undo of a column delete or rename did not restore the style
// mappings the edit changed. An undone delete left the style without them;
// an undone rename left them reading the new name, which no longer existed.
// The undo entry now records the mappings as they were.
//
// Mappings are read back through CyWebApi; headers are painted into the
// grid's canvas, so the toolbar test finds its column with the header
// tooltip (see table-browser-delete-column-undo.spec.ts).

const NODE_GRID = '[data-testid="table-browser-node-editor"]'

const acceptCookies = async (page: Page): Promise<void> => {
  const accept = page.locator('[data-testid="cookie-consent-accept-button"]')
  if (await accept.isVisible()) {
    await accept.click()
    await expect(page.locator('[data-testid="cookie-consent"]')).toBeHidden()
  }
}

/**
 * A seeded network with a node column `score` that Node Label reads through
 * a passthrough mapping and Node Fill Color through a discrete one.
 */
const seedMappedColumn = async (page: Page): Promise<string> => {
  await gotoAndSeedNetwork(page)
  await acceptCookies(page)
  const networkId = await page.evaluate(() => {
    const api = (window as any).CyWebApi
    const id = api.workspace.getCurrentNetworkId().data.networkId as string
    const results = [
      api.table.createColumn(id, 'node', 'score', 'string', 'a'),
      api.visualStyle.createPassthroughMapping(
        id,
        'nodeLabel',
        'score',
        'string',
      ),
      api.visualStyle.createDiscreteMapping(
        id,
        'nodeBackgroundColor',
        'score',
        'string',
        { a: '#FF0000' },
      ),
    ]
    if (!results.every((r: any) => r.success)) {
      throw new Error(JSON.stringify(results))
    }
    return id
  })
  await expect(page.locator(NODE_GRID)).toBeVisible()
  return networkId
}

interface MappingSummary {
  label?: string
  fill?: string
  fillA?: string
}

/** Which column each mapping reads, and the discrete value for 'a' */
const mappings = async (page: Page, id: string): Promise<MappingSummary> =>
  await page.evaluate((networkId) => {
    const api = (window as any).CyWebApi.visualStyle
    const label = api.getMapping(networkId, 'nodeLabel').data.mapping
    const fill = api.getMapping(networkId, 'nodeBackgroundColor').data.mapping
    const map = fill?.vpValueMap
    return {
      label: label?.attribute,
      fill: fill?.attribute,
      fillA: map instanceof Map ? map.get('a') : map?.a,
    }
  }, id)

const MAPPED = { label: 'score', fill: 'score', fillA: '#FF0000' }

const clickEditMenuItem = async (page: Page, name: RegExp): Promise<void> => {
  await page.locator('[data-testid="toolbar-edit-menu-menu-button"]').click()
  const item = page.getByRole('menuitem', { name })
  await expect(item).toBeVisible()
  await item.click()
  // The MUI menu does not always close on item click; dismiss it so the
  // next pointer action is not blocked by its backdrop
  await page.keyboard.press('Escape')
  await expect(item).not.toBeVisible()
}

/** The name of the column whose header is at `x`, from its tooltip */
const headerAt = async (page: Page, x: number): Promise<string | undefined> => {
  const grid = page.locator(NODE_GRID)
  const title = page.locator('[data-testid="table-header-tooltip-title"]')
  await page.locator('[data-testid="table-browser-nodes-tab"]').hover()
  await expect(title).toBeHidden()
  await grid.hover({ position: { x, y: 15 } })
  try {
    await title.waitFor({ state: 'visible', timeout: 2000 })
  } catch {
    return undefined
  }
  return (await title.innerText()).trim()
}

test.describe('Undo of a column edit restores its style mappings (#1053)', () => {
  test('table.deleteColumn: undo puts the mappings back, redo removes them', async ({
    page,
  }) => {
    const id = await seedMappedColumn(page)
    expect(await mappings(page, id)).toEqual(MAPPED)

    const result = await page.evaluate(
      (networkId) =>
        (window as any).CyWebApi.table.deleteColumn(networkId, 'node', 'score'),
      id,
    )
    expect(result.success).toBe(true)
    expect(await mappings(page, id)).toEqual({})

    await clickEditMenuItem(page, /^Undo - /)
    await expect.poll(() => mappings(page, id)).toEqual(MAPPED)

    await clickEditMenuItem(page, /^Redo - /)
    await expect.poll(() => mappings(page, id)).toEqual({})
  })

  test('table.renameColumn: undo points the mappings back at the old name', async ({
    page,
  }) => {
    const id = await seedMappedColumn(page)

    const result = await page.evaluate(
      (networkId) =>
        (window as any).CyWebApi.table.renameColumn(
          networkId,
          'node',
          'score',
          'weight',
        ),
      id,
    )
    expect(result.success).toBe(true)
    expect(await mappings(page, id)).toEqual({
      ...MAPPED,
      label: 'weight',
      fill: 'weight',
    })

    await clickEditMenuItem(page, /^Undo - /)
    await expect.poll(() => mappings(page, id)).toEqual(MAPPED)

    await clickEditMenuItem(page, /^Redo - /)
    await expect
      .poll(() => mappings(page, id))
      .toEqual({ ...MAPPED, label: 'weight', fill: 'weight' })
  })

  test('Table Browser delete with "Delete the style mapping(s)": undo restores them', async ({
    page,
  }) => {
    const id = await seedMappedColumn(page)

    const width = (await page.locator(NODE_GRID).boundingBox())?.width ?? 0
    let x: number | undefined
    for (let at = 170; at < width && x === undefined; at += 60) {
      if ((await headerAt(page, at)) === 'score') x = at
    }
    expect(x, 'header score').toBeDefined()
    await page.locator(NODE_GRID).click({ position: { x: x!, y: 15 } })
    await page
      .locator('[data-testid="table-toolbar-delete-column-button"]')
      .click()
    const dialog = page.locator('[data-testid="delete-table-column-dialog"]')
    await dialog.getByLabel('Delete the style mapping(s)').check()
    await page
      .locator('[data-testid="delete-table-column-confirm-button"]')
      .click()
    await expect(dialog).toBeHidden()
    await expect.poll(() => mappings(page, id)).toEqual({})

    await clickEditMenuItem(page, /^Undo - /)
    await expect.poll(() => mappings(page, id)).toEqual(MAPPED)
  })
})
