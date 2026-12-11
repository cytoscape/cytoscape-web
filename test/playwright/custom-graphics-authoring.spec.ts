import fs from 'fs'
import path from 'path'

import type { Page } from '@playwright/test'

import {
  expect,
  getWorkspaceNetworkCount,
  gotoAndWaitReady,
  test,
} from './fixtures'

// Authoring custom graphics in the Style panel, against the real bundle and a
// real Cytoscape.js:
//
//   1. Slot 1 alone is listed for a style without custom graphics. Add Custom
//      Graphic Slot lists slot 2; a LineChart authored there and a
//      LinearGradient authored in slot 1 draw as two stacked layers.
//   2. A stacked BarChart authored in slot 1 is the node's size while Lock
//      Size to Node is checked. Unchecked, with Position set to node NE /
//      graphic SW, it is drawn outside the node.
//
// The network is gal-filtered-chart.valid.cx2 with every custom graphics
// property removed, which leaves its numeric node columns. The cy instance is
// reached through `window.debug.cy`.

const CX2_FIXTURE = path.resolve(
  __dirname,
  '../fixtures/cx2/valid/gal-filtered-chart.valid.cx2',
)
const IMPORT_URL = 'https://fixtures.invalid/custom-graphics-authoring.cx2'

type DebugGlobals = { debug?: Record<string, any> }
type Aspect = Record<string, any>

const stripCustomGraphics = (record: Record<string, unknown> | undefined) => {
  Object.keys(record ?? {}).forEach((key) => {
    if (key.startsWith('NODE_CUSTOMGRAPHICS')) {
      delete record![key]
    }
  })
}

/** The fixture without custom graphics, and three of its numeric columns. */
const buildNetwork = (): { cx2: string; columns: string[] } => {
  const aspects: Aspect[] = JSON.parse(fs.readFileSync(CX2_FIXTURE, 'utf8'))
  const find = (name: string) =>
    aspects.find((aspect) => aspect[name] !== undefined)?.[name]

  const style = find('visualProperties')[0]
  stripCustomGraphics(style.default?.node)
  stripCustomGraphics(style.nodeMapping)
  ;(find('nodeBypasses') ?? []).forEach((bypass: Aspect) =>
    stripCustomGraphics(bypass.v),
  )

  const declarations: Record<string, { d?: string }> = find(
    'attributeDeclarations',
  )[0].nodes
  const doubles = Object.keys(declarations).filter(
    (name) => declarations[name].d === 'double',
  )
  const expression = doubles.filter((name) => /exp$/i.test(name))
  const columns = (expression.length >= 3 ? expression : doubles).slice(0, 3)
  return { cx2: JSON.stringify(aspects), columns }
}

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The Default box of a Style panel row. */
const defaultBox = (page: Page, vpName: string) =>
  page
    .locator(`[data-testid="vp-row-${vpName}"] > div`)
    .first()
    .locator('> div')
    .first()

/** The first node's custom graphics layers. */
const readLayers = (page: Page) =>
  page.evaluate(() => {
    const node = (window as unknown as DebugGlobals).debug!.cy.nodes()[0]
    const list = (prop: string): string[] => {
      const value = String(node.style(prop) ?? '')
      return value === '' || value === 'none' ? [] : value.split(' ')
    }
    return {
      width: node.width() as number,
      height: node.height() as number,
      images: list('background-image').map((url) => decodeURIComponent(url)),
      // 'none' is a real clip value here, not an empty list
      clip: String(node.style('background-clip') ?? '').split(' '),
      positionX: list('background-position-x'),
      positionY: list('background-position-y'),
      layerWidth: list('background-width'),
    }
  })

test.describe('Custom graphics authoring', () => {
  let columns: string[] = []

  test.beforeEach(async ({ page }) => {
    const network = buildNetwork()
    columns = network.columns
    expect(columns).toHaveLength(3)
    await page.route(IMPORT_URL, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: {
          'access-control-allow-origin': '*',
          'content-length': String(Buffer.byteLength(network.cx2)),
        },
        body: route.request().method() === 'HEAD' ? undefined : network.cx2,
      }),
    )
    await page.addInitScript(() => {
      localStorage.setItem('cyweb-debug-enabled', 'true')
    })
    await gotoAndWaitReady(page, `/?import=${encodeURIComponent(IMPORT_URL)}`)
    await expect
      .poll(() => getWorkspaceNetworkCount(page), { timeout: 15000 })
      .toBe(1)
    await page.waitForFunction(
      () =>
        ((window as unknown as DebugGlobals).debug?.cy?.nodes().length ?? 0) >
        0,
      undefined,
      { timeout: 30_000 },
    )
    await page
      .locator('[data-testid="network-browser-panel-style-tab"]')
      .click()
    await page.locator('[data-testid="vizmapper-nodes-tab"]').click()
    await page.getByTestId('custom-graphics-section').scrollIntoViewIfNeeded()
  })

  /** In the open wizard: pick `kind`, then the first `count` fixture columns. */
  const pickChart = async (page: Page, kind: string, count: number) => {
    await page.getByTestId(`custom-graphic-kind-${kind}`).click()
    await page.getByRole('button', { name: 'Next' }).click()
    for (const column of columns.slice(0, count)) {
      await page
        .getByText(new RegExp(`^\\d+\\. ${escapeRegExp(column)}$`))
        .first()
        .click()
    }
    await page
      .locator('[aria-label="Move selected to Selected Attributes"] button')
      .click()
    // Colors, then Properties
    await page.getByRole('button', { name: 'Next' }).click()
    await page.getByRole('button', { name: 'Next' }).click()
  }

  test('adds slot 2 and stacks a line chart over a gradient', async ({
    page,
  }) => {
    await expect(page.getByTestId('vp-row-nodeImageChart1')).toBeVisible()
    await expect(page.getByTestId('vp-row-nodeImageChart2')).toHaveCount(0)
    expect((await readLayers(page)).images).toHaveLength(0)

    await page.getByTestId('add-custom-graphic-slot').click()
    await expect(page.getByTestId('vp-row-nodeImageChart2')).toBeVisible()

    // Slot 2: a line chart of two columns
    await defaultBox(page, 'nodeImageChart2').click()
    await pickChart(page, 'line', 2)
    await expect(page.getByTestId('custom-graphic-preview-svg')).toBeVisible()
    await page.getByRole('button', { name: 'Confirm' }).click()
    await expect
      .poll(async () => (await readLayers(page)).images.length)
      .toBe(1)

    // Slot 1: a linear gradient
    await defaultBox(page, 'nodeImageChart1').click()
    await page.getByTestId('custom-graphic-kind-linearGradient').click()
    await page.getByRole('button', { name: 'Next' }).click()
    await page.getByTestId('custom-graphic-gradient-angle').fill('90')
    await page.getByRole('button', { name: 'Confirm' }).click()

    await expect
      .poll(async () => (await readLayers(page)).images.length)
      .toBe(2)
    const layers = await readLayers(page)
    // Slot order is layer order: the gradient under the line chart
    expect(layers.images[0]).toContain('<linearGradient')
    expect(layers.images[1]).not.toContain('<linearGradient')
    expect(layers.images[1]).toContain('<svg')

    // Both rows show what they draw
    await expect(
      page
        .getByTestId('vp-row-nodeImageChart1')
        .getByTestId('custom-graphic-render-svg'),
    ).toBeVisible()
    await expect(
      page
        .getByTestId('vp-row-nodeImageChart2')
        .getByTestId('custom-graphic-render-svg'),
    ).toBeVisible()
  })

  test('authors a stacked bar chart, unlocks its size and anchors it outside the node', async ({
    page,
  }) => {
    await defaultBox(page, 'nodeImageChart1').click()
    await pickChart(page, 'bar', 3)
    await page.getByTestId('custom-graphic-bar-type').selectOption('STACKED')
    await page.getByRole('button', { name: 'Confirm' }).click()

    await expect
      .poll(async () => (await readLayers(page)).images.length)
      .toBe(1)
    const locked = await readLayers(page)
    expect(locked.images[0]).toContain('<rect')
    // Lock Size to Node: the graphic fills the node box ('auto' size), so it
    // follows the node's size
    expect(locked.layerWidth[0]).toBe('auto')

    // Size and Position sit behind the slot's toggle. Size is not editable
    // while the lock is on.
    await page.getByTestId('custom-graphic-slot-1-placement-toggle').click()
    await expect(page.getByTestId('vp-row-nodeImageChartSize1')).toBeVisible()
    await page
      .getByTestId('custom-graphics-size-sync-checkbox')
      .locator('input')
      .uncheck()
    // The graphic is now Image/Chart Size 1 square (default 50)
    await expect
      .poll(async () => parseFloat((await readLayers(page)).layerWidth[0]))
      .toBe(50)

    await defaultBox(page, 'nodeImageChartPosition1').click()
    await page.getByTestId('cg-position-entity-anchor-NE').click()
    await page.getByTestId('cg-position-graphics-anchor-SW').click()
    await page
      .getByTestId('cg-position-picker')
      .getByRole('button', { name: 'Confirm' })
      .click()

    // The graphic's bottom left corner meets the node's top right corner
    await expect
      .poll(async () => parseFloat((await readLayers(page)).positionX[0]))
      .toBeCloseTo(locked.width, 0)
    const placed = await readLayers(page)
    expect(parseFloat(placed.positionY[0])).toBeCloseTo(-50, 0)
    expect(placed.clip[0]).toBe('none')
  })
})
