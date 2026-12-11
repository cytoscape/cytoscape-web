import fs from 'fs'
import path from 'path'

import {
  expect,
  getWorkspaceNetworkCount,
  gotoAndWaitReady,
  test,
} from './fixtures'

// The nine custom graphics slots in the real bundle and a real Cytoscape.js:
//
//   1. gal-filtered-chart.valid.cx2 fills all nine slots (Bar, HeatMap, Pie,
//      Ring, Box, Line, Bar, image, LinearGradient). Every slot draws as one
//      background-image layer, and slot 6's LineChart sits at its NW/SE
//      anchors, outside the node, inside the node's bounds expansion.
//   2. A render hook image replaces those layers with one centred,
//      node-clipped image, and clearing the hook restores them.
//
// The cy instance is reached through `window.debug.cy` (registerDebugTool in
// CyjsRenderer), enabled by seeding the debug localStorage override.

const CX2_FIXTURE = path.resolve(
  __dirname,
  '../fixtures/cx2/valid/gal-filtered-chart.valid.cx2',
)
const IMPORT_URL = 'https://fixtures.invalid/custom-graphics-slots.cx2'

/** Slot 6's LineChart, found by its `cy_axisColor`. */
const LINE_AXIS = 'stroke="#41ab5d"'

type DebugGlobals = { debug?: Record<string, any>; CyWebApi?: any }

interface NodeLayers {
  readonly id: string
  readonly width: number
  readonly height: number
  readonly lists: Record<string, string[]>
  readonly boundsExpansion: string
}

test.describe('Custom graphics slots', () => {
  test.beforeEach(async ({ page }) => {
    const cx2 = fs.readFileSync(CX2_FIXTURE, 'utf8')
    await page.route(IMPORT_URL, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: {
          'access-control-allow-origin': '*',
          'content-length': String(Buffer.byteLength(cx2)),
        },
        body: route.request().method() === 'HEAD' ? undefined : cx2,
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
  })

  /** The first node's layer lists, one entry per layer. */
  const readLayers = (page: import('@playwright/test').Page) =>
    page.evaluate((): NodeLayers => {
      const node = (window as unknown as DebugGlobals).debug!.cy.nodes()[0]
      const props = [
        'background-image',
        'background-fit',
        'background-image-containment',
        'background-image-opacity',
        'background-width',
        'background-height',
        'background-position-x',
        'background-position-y',
        'background-clip',
      ]
      return {
        id: node.id(),
        width: node.width(),
        height: node.height(),
        lists: Object.fromEntries(
          props.map((prop) => [prop, String(node.style(prop)).split(' ')]),
        ),
        boundsExpansion: String(node.style('bounds-expansion')),
      }
    })

  test('draws all nine slots as stacked layers, with slot 6 overhanging', async ({
    page,
  }) => {
    await expect
      .poll(
        async () => (await readLayers(page)).lists['background-image'].length,
      )
      .toBe(9)

    const layers = await readLayers(page)
    // Equal-length lists: one entry per layer in every property
    Object.entries(layers.lists).forEach(([prop, list]) => {
      expect([prop, list.length]).toEqual([prop, 9])
    })

    const at = layers.lists['background-image'].findIndex((url) =>
      decodeURIComponent(url).includes(LINE_AXIS),
    )
    expect(at).toBeGreaterThanOrEqual(0)
    expect(layers.lists['background-fit'][at]).toBe('none')
    expect(layers.lists['background-clip'][at]).toBe('none')
    expect(layers.lists['background-position-x'][at]).toBe(`${-layers.width}px`)
    expect(layers.lists['background-position-y'][at]).toBe(
      `${-layers.height}px`,
    )
    expect(parseFloat(layers.boundsExpansion)).toBeGreaterThanOrEqual(
      layers.width,
    )
  })

  test('a render hook image replaces the layers, and clearing it restores them', async ({
    page,
  }) => {
    await expect
      .poll(
        async () => (await readLayers(page)).lists['background-image'].length,
      )
      .toBe(9)

    const registered = await page.evaluate(() =>
      (window as unknown as DebugGlobals).CyWebApi.nodeGraphics.setRenderHook(
        () => 'https://example.com/hook.png',
      ),
    )
    expect(registered.success).toBe(true)

    await expect
      .poll(async () => (await readLayers(page)).lists['background-image'])
      .toEqual(['https://example.com/hook.png'])
    const hooked = await readLayers(page)
    expect(hooked.lists['background-width']).toEqual(['auto'])
    expect(hooked.lists['background-height']).toEqual(['auto'])
    expect(hooked.lists['background-position-x']).toEqual(['50%'])
    expect(hooked.lists['background-position-y']).toEqual(['50%'])
    expect(hooked.lists['background-clip']).toEqual(['node'])

    const cleared = await page.evaluate(() =>
      (
        window as unknown as DebugGlobals
      ).CyWebApi.nodeGraphics.clearRenderHook(),
    )
    expect(cleared.success).toBe(true)
    await expect
      .poll(
        async () => (await readLayers(page)).lists['background-image'].length,
      )
      .toBe(9)
  })
})
