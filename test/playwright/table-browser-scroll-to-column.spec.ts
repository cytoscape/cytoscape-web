import { type Page } from '@playwright/test'

import { expect, gotoAndSeedNetwork, test } from './fixtures'

// #1042: a column added to a table comes last in the Table Browser (a
// duplicate comes right after its original), so when the browser is narrow
// it lands outside the viewport. Insert new column and
// Table from File scroll to the column they add, and `table.scrollToColumn`
// lets an app do the same. None of them opens a collapsed Table Browser.
//
// The seeded network gets enough extra columns to overflow the grid, so the
// last column starts out of view. Headers are painted into the grid's canvas;
// the header tooltip (see table-browser-header-tooltip.spec.ts) is the way to
// read which column sits at a given spot.

const FILLER_COLUMNS = Array.from(
  { length: 20 },
  (_, i) => `filler_${String(i + 1).padStart(2, '0')}`,
)

const NODE_GRID = '[data-testid="table-browser-node-editor"]'

const acceptCookies = async (page: Page): Promise<void> => {
  const accept = page.locator('[data-testid="cookie-consent-accept-button"]')
  if (await accept.isVisible()) {
    await accept.click()
    await expect(page.locator('[data-testid="cookie-consent"]')).toBeHidden()
  }
}

const currentNetworkId = async (page: Page): Promise<string> =>
  await page.evaluate(
    () =>
      (window as any).CyWebApi.workspace.getCurrentNetworkId().data
        .networkId as string,
  )

/** A seeded network whose node table is wider than the Table Browser */
const seedWideNetwork = async (page: Page): Promise<string> => {
  await gotoAndSeedNetwork(page)
  await acceptCookies(page)
  const networkId = await currentNetworkId(page)
  const results = await page.evaluate(
    ([id, names]) => {
      const api = (window as any).CyWebApi
      return (names as string[]).map(
        (name) =>
          api.table.createColumn(id, 'node', name, 'integer', 0).success,
      )
    },
    [networkId, FILLER_COLUMNS] as const,
  )
  expect(results.every(Boolean)).toBe(true)
  await expect(page.locator(NODE_GRID)).toBeVisible()
  return networkId
}

/** Horizontal scroll offset of the node grid */
const scrollLeft = async (page: Page): Promise<number> =>
  await page
    .locator(`${NODE_GRID} .dvn-scroller`)
    .evaluate((el) => el.scrollLeft)

/**
 * The name of the column whose header is at `x` (from the grid's left edge),
 * read from the header tooltip; undefined when none opens there.
 */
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

/**
 * Is the column's header in view? Walks the header row from the grid's right
 * edge leftwards, one step narrower than the narrowest column (80px), and
 * stops at the first header named `name`.
 *
 * Glide draws whole columns from the first one in view and leaves any space
 * after the last column blank, so neither `scrollLeft` nor the right edge
 * says which column a scroll landed on; the header tooltip does.
 */
const columnInView = async (page: Page, name: string): Promise<boolean> => {
  const width = (await page.locator(NODE_GRID).boundingBox())?.width ?? 0
  for (let x = width - 20; x > 160; x -= 60) {
    if ((await headerAt(page, x)) === name) return true
  }
  return false
}

test.describe('Table Browser scrolls to a column (#1042)', () => {
  test('Insert new column adds the column last and scrolls to it', async ({
    page,
  }) => {
    await seedWideNetwork(page)
    expect(await scrollLeft(page)).toBe(0)

    await page.click('[data-testid="insert-column-button"]')
    await page.fill(
      '[data-testid="create-table-column-name-input"] input',
      'Inserted Column',
    )
    await page.fill(
      '[data-testid="create-table-column-default-value-input"] input',
      'x',
    )
    await page.click('[data-testid="create-table-column-confirm-button"]')
    await expect(
      page.locator('[data-testid="create-table-column-dialog"]'),
    ).toBeHidden()

    // Listed first, the column would already be in view and nothing would
    // scroll; listed last, after the 20 fillers, the grid has to scroll
    await expect.poll(() => scrollLeft(page)).toBeGreaterThan(0)
    await expect
      .poll(() => columnInView(page, 'Inserted Column'), { timeout: 30000 })
      .toBe(true)
  })

  test('table.scrollToColumn scrolls only when the column is out of view', async ({
    page,
  }) => {
    const networkId = await seedWideNetwork(page)
    expect(await scrollLeft(page)).toBe(0)

    const scrollTo = async (column: string) =>
      await page.evaluate(
        ([id, name]) =>
          (window as any).CyWebApi.table.scrollToColumn(id, 'node', name),
        [networkId, column],
      )

    // A column already in view: the grid does not move
    expect(await scrollTo('name')).toEqual({ success: true, data: undefined })
    await page.waitForTimeout(300)
    expect(await scrollLeft(page)).toBe(0)

    expect(await scrollTo('filler_20')).toEqual({
      success: true,
      data: undefined,
    })
    await expect.poll(() => scrollLeft(page)).toBeGreaterThan(0)
    await expect
      .poll(() => columnInView(page, 'filler_20'), { timeout: 30000 })
      .toBe(true)

    // Asked again, the column is in view now: the grid stays where it is
    const before = await scrollLeft(page)
    await scrollTo('filler_20')
    // Give a scroll, were there one, the time to land
    await page.waitForTimeout(300)
    expect(await scrollLeft(page)).toBe(before)

    // An unknown column fails with APP10
    const missing = await scrollTo('no-such-column')
    expect(missing.success).toBe(false)
    expect(missing.error.code).toBe('APP10')
  })

  test('table.scrollToColumn leaves a collapsed Table Browser collapsed', async ({
    page,
  }) => {
    const networkId = await seedWideNetwork(page)

    await page
      .getByTestId('table-browser')
      .getByTestId('network-browser-panel-close-button')
      .click()
    const closed = page.locator(
      '[data-testid="workspace-editor-bottom-panel-closed"]',
    )
    await expect(closed).toBeVisible()

    const result = await page.evaluate(
      (id) =>
        (window as any).CyWebApi.table.scrollToColumn(id, 'node', 'filler_20'),
      networkId,
    )
    expect(result).toEqual({ success: true, data: undefined })
    await page.waitForTimeout(300)
    await expect(closed).toBeVisible()

    // Not remembered either: opened again, the grid starts at the left
    await closed.click()
    await expect(page.locator(NODE_GRID)).toBeVisible()
    await page.waitForTimeout(300)
    expect(await scrollLeft(page)).toBe(0)
  })

  // The documented sequence for an app: open the panel, then scroll, with
  // nothing in between. The browser mounts on the open and first renders the
  // grid at the window's width, and Glide lays the grid out a frame or more
  // later; the scroll has to wait for that layout at the pane's width. On
  // WebKit the scroll used to run first and was a silent no-op.
  test('panel.open followed at once by table.scrollToColumn shows the column', async ({
    page,
  }) => {
    const networkId = await seedWideNetwork(page)
    await page
      .getByTestId('table-browser')
      .getByTestId('network-browser-panel-close-button')
      .click()
    await expect(
      page.locator('[data-testid="workspace-editor-bottom-panel-closed"]'),
    ).toBeVisible()

    const results = await page.evaluate((id) => {
      const api = (window as any).CyWebApi
      return [
        api.panel.open('bottom', 'nodes').success,
        api.table.scrollToColumn(id, 'node', 'filler_20').success,
      ]
    }, networkId)
    expect(results).toEqual([true, true])

    await expect(page.locator(NODE_GRID)).toBeVisible()
    await expect.poll(() => scrollLeft(page)).toBeGreaterThan(0)
    await expect
      .poll(() => columnInView(page, 'filler_20'), { timeout: 30000 })
      .toBe(true)
  })

  // The same sequence with every ResizeObserver callback held back, as on a
  // slow machine: Glide measures itself through one, and renders no scroller
  // until it has, so a scroll asked for as soon as the pane is measured is a
  // no-op. CI's Linux WebKit lost this race every time; delaying the
  // observer forces it in every browser.
  test('panel.open + table.scrollToColumn waits for the grid to lay out', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const Native = window.ResizeObserver
      window.ResizeObserver = class extends Native {
        constructor(callback: ResizeObserverCallback) {
          super((entries, observer) => {
            setTimeout(() => callback(entries, observer), 250)
          })
        }
      }
    })
    const networkId = await seedWideNetwork(page)
    await page
      .getByTestId('table-browser')
      .getByTestId('network-browser-panel-close-button')
      .click()
    await expect(
      page.locator('[data-testid="workspace-editor-bottom-panel-closed"]'),
    ).toBeVisible()

    const results = await page.evaluate((id) => {
      const api = (window as any).CyWebApi
      return [
        api.panel.open('bottom', 'nodes').success,
        api.table.scrollToColumn(id, 'node', 'filler_20').success,
      ]
    }, networkId)
    expect(results).toEqual([true, true])

    await expect(page.locator(NODE_GRID)).toBeVisible()
    await expect.poll(() => scrollLeft(page)).toBeGreaterThan(0)
    await expect
      .poll(() => columnInView(page, 'filler_20'), { timeout: 30000 })
      .toBe(true)
  })

  test('Table from File scrolls to the first column it added', async ({
    page,
  }) => {
    await seedWideNetwork(page)
    expect(await scrollLeft(page)).toBe(0)

    await page.click('[data-testid="import-table-button"]')
    await page
      .locator('[data-testid="join-table-upload-dropzone"] input[type="file"]')
      .setInputFiles({
        name: 'join.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('key,joined_first,joined_second\na,1,x\nb,2,y\n'),
      })

    // The network key column defaults to `name`, which holds a and b. Make
    // the file's `key` column the key; the other two stay attributes.
    await page.getByRole('button', { name: 'Edit column key' }).click()
    await page.locator('.MuiPopover-paper [aria-label="Key"] button').click()
    await page.keyboard.press('Escape')
    await expect(page.locator('.MuiPopover-paper')).toBeHidden()

    await page
      .locator('[data-testid="table-column-append-confirm-button"]')
      .click()
    await expect(
      page.locator('[data-testid="table-column-append-confirm-button"]'),
    ).toBeHidden()

    await expect.poll(() => scrollLeft(page)).toBeGreaterThan(0)
    await expect
      .poll(() => columnInView(page, 'joined_first'), { timeout: 30000 })
      .toBe(true)
  })

  test('Duplicate puts the copy right after the original', async ({ page }) => {
    await gotoAndSeedNetwork(page)
    await acceptCookies(page)
    const networkId = await currentNetworkId(page)
    await page.evaluate((id) => {
      const api = (window as any).CyWebApi
      for (const name of ['alpha', 'beta', 'gamma']) {
        api.table.createColumn(id, 'node', name, 'string', name)
      }
    }, networkId)
    await expect(page.locator(NODE_GRID)).toBeVisible()

    // Header names left to right, one per column: the step is narrower than
    // the narrowest column, so a column can be read twice but never skipped
    const headers = async (): Promise<string[]> => {
      const width = (await page.locator(NODE_GRID).boundingBox())?.width ?? 0
      const names: string[] = []
      for (let x = 170; x < width; x += 60) {
        const name = await headerAt(page, x)
        if (name === undefined) break
        if (names.at(-1) !== name) names.push(name)
      }
      return names
    }

    const before = await headers()
    expect(before.slice(-3)).toEqual(['alpha', 'beta', 'gamma'])

    // Select alpha by its header, then duplicate it
    const width = (await page.locator(NODE_GRID).boundingBox())?.width ?? 0
    let alphaX: number | undefined
    for (let x = 170; x < width && alphaX === undefined; x += 60) {
      if ((await headerAt(page, x)) === 'alpha') alphaX = x
    }
    expect(alphaX).toBeDefined()
    await page.locator(NODE_GRID).click({ position: { x: alphaX!, y: 15 } })
    await page
      .locator('[data-testid="table-toolbar-duplicate-column-button"]')
      .click()

    await expect
      .poll(async () => (await headers()).slice(-4), { timeout: 30000 })
      .toEqual([
        'alpha',
        expect.stringMatching(/^alpha_copy_/),
        'beta',
        'gamma',
      ])
  })
})
