import { readFile } from 'fs/promises'

import type { Page } from '@playwright/test'

import { expect, gotoAndWaitReady, test } from './fixtures'

// Networks of config.json's `webglMinElements` (10,000) or more draw with
// Cytoscape.js's WebGL renderer (cyjsWebgl.ts). Unit tests run in jsdom,
// which has no WebGL, so this is the only test that draws, picks and exports
// on that renderer. The threshold is lowered to 1 through the window
// property `src/boot/benchLimits.ts` reads, so a seven-element network takes
// the same path a large one does.

type ApiWindow = { CyWebApi?: any }
type CyContainer = HTMLElement & { _cyreg?: { cy?: any } }
type HoverWindow = { __webglHovered?: string[] }
type Point = { x: number; y: number }

const RENDERER = '[data-testid="cyjs-renderer"]'

// alpha - beta - gamma - delta, laid out left to right
const seedNetwork = async (page: Page): Promise<string> => {
  const networkId = await page.evaluate(() => {
    const api = (window as unknown as ApiWindow).CyWebApi
    api.network.createNetworkFromEdgeList({
      name: 'WebGL network',
      edgeList: [
        ['alpha', 'beta'],
        ['beta', 'gamma'],
        ['gamma', 'delta'],
      ],
      addToWorkspace: true,
    })
    const id = api.workspace.getCurrentNetworkId().data.networkId as string
    // Apart, so the pointer lands on the node it aims at (an edge list
    // network starts with every node at the origin)
    const positions: Record<string, [number, number]> = {}
    api.element
      .getNodeIds(id)
      .data.nodeIds.forEach((nodeId: string, i: number) => {
        positions[nodeId] = [i * 150, (i % 2) * 100]
      })
    api.viewport.updateNodePositions(id, positions)
    return id
  })
  expect(networkId).toBeTruthy()
  return networkId
}

/** What Cytoscape.js holds, and whether its WebGL canvas has a live context */
const rendererState = (page: Page) =>
  page.evaluate((selector) => {
    const container = document.querySelector(selector) as CyContainer | null
    const cy = container?._cyreg?.cy
    if (container === null || cy === undefined) return null
    const canvas = container.querySelector<HTMLCanvasElement>(
      'canvas[data-id$="-webgl"]',
    )
    // getContext returns the context Cytoscape.js created, or null when the
    // canvas has another kind
    const gl = canvas?.getContext('webgl2') ?? null
    return {
      nodes: cy.nodes().length as number,
      edges: cy.edges().length as number,
      webgl: gl !== null && !gl.isContextLost(),
    }
  }, RENDERER)

const nodeIdByName = (page: Page, networkId: string, name: string) =>
  page.evaluate(
    ({ id, wanted }) => {
      const api = (window as unknown as ApiWindow).CyWebApi
      const rows: { id: string; name: string }[] = api.table.getTable(
        id,
        'node',
      ).data.rows
      return String(rows.find((row) => row.name === wanted)!.id)
    },
    { id: networkId, wanted: name },
  )

/** Fits the view, then returns the node's position inside the renderer */
const fitAndLocate = (page: Page, nodeId: string): Promise<Point | null> =>
  page.evaluate(
    ({ selector, id }) => {
      const container = document.querySelector(selector) as CyContainer | null
      const cy = container?._cyreg?.cy
      if (cy === undefined) return null
      cy.fit(undefined, 100)
      const rendered = cy.getElementById(id).renderedPosition()
      return { x: rendered.x as number, y: rendered.y as number }
    },
    { selector: RENDERER, id: nodeId },
  )

/** RGBA of each point of a PNG, and its size; a point may be negative-indexed */
const readPng = (page: Page, png: Buffer, points: Point[]) =>
  page.evaluate(
    async ({ base64, at }) => {
      const blob = await (await fetch(`data:image/png;base64,${base64}`)).blob()
      const bitmap = await createImageBitmap(blob)
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(bitmap, 0, 0)
      const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data
      const corner = Array.from(data.slice(0, 4))
      let differing = 0
      for (let i = 0; i < data.length; i += 4) {
        if (
          Math.abs(data[i] - corner[0]) +
            Math.abs(data[i + 1] - corner[1]) +
            Math.abs(data[i + 2] - corner[2]) +
            Math.abs(data[i + 3] - corner[3]) >
          30
        ) {
          differing++
        }
      }
      return {
        width: bitmap.width,
        height: bitmap.height,
        // Pixels that differ from the top-left corner, which is background
        differing,
        pixels: at.map(({ x, y }) => {
          const offset = (Math.round(y) * bitmap.width + Math.round(x)) * 4
          return Array.from(data.slice(offset, offset + 4))
        }),
      }
    },
    { base64: png.toString('base64'), at: points },
  )

const colorDistance = (a: number[], b: number[]): number =>
  a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0)

test.describe('WebGL renderer', () => {
  // One browser is the ticket's scope, and headless Firefox and WebKit do
  // not reliably provide WebGL 2 on CI machines.
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'WebGL renderer coverage runs in Chromium only',
  )

  test('a network at the WebGL threshold loads, hovers, selects and exports to PNG', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      ;(window as unknown as Record<string, unknown>).__cywebBenchLimits = {
        webglMinElements: 1,
      }
    })
    await gotoAndWaitReady(page)
    const networkId = await seedNetwork(page)

    // --- Load: every element is in a Cytoscape.js instance drawing on WebGL
    await expect
      .poll(() => rendererState(page))
      .toEqual({ nodes: 4, edges: 3, webgl: true })

    const betaId = await nodeIdByName(page, networkId, 'beta')
    const beta = await fitAndLocate(page, betaId)
    expect(beta).not.toBeNull()

    // The node is on screen: its centre differs from the background corner
    const renderer = page.locator(RENDERER).first()
    await expect
      .poll(async () => {
        const shot = await renderer.screenshot({ scale: 'css' })
        const { pixels } = await readPng(page, shot, [{ x: 5, y: 5 }, beta!])
        return colorDistance(pixels[0], pixels[1])
      })
      .toBeGreaterThan(30)

    // --- Hover: the WebGL hit test finds the node under the pointer
    await page.evaluate((selector) => {
      const hovered: string[] = []
      ;(window as unknown as HoverWindow).__webglHovered = hovered
      const container = document.querySelector(selector) as CyContainer
      container._cyreg!.cy.on('mouseover', 'node', (event: any) => {
        hovered.push(String(event.target.id()))
      })
    }, RENDERER)
    const box = (await renderer.boundingBox())!
    const onPage = { x: box.x + beta!.x, y: box.y + beta!.y }
    await page.mouse.move(box.x + 5, box.y + 5)
    await page.mouse.move(onPage.x, onPage.y, { steps: 10 })
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as HoverWindow).__webglHovered ?? [],
        ),
      )
      .toContain(betaId)
    // WebGL instances skip the `hover` class (CyjsRenderer.md, Renderer choice)
    expect(
      await page.evaluate(
        ({ selector, id }) => {
          const container = document.querySelector(selector) as CyContainer
          return container._cyreg!.cy.getElementById(id).hasClass('hover')
        },
        { selector: RENDERER, id: betaId },
      ),
    ).toBe(false)

    // --- Select: a click on the node reaches the stores
    await page.mouse.click(onPage.x, onPage.y)
    await expect
      .poll(() =>
        page.evaluate((id) => {
          const api = (window as unknown as ApiWindow).CyWebApi
          const selection = api.selection.getSelection(id)
          return selection.success
            ? (selection.data.selectedNodes as string[]).map(String)
            : null
        }, networkId),
      )
      .toEqual([betaId])

    // --- PNG export: the file is a PNG with the network drawn in it
    await page.getByTestId('toolbar-data-menu-menu-button').click()
    await page.getByRole('menuitem', { name: 'Export' }).click()
    await page.getByText('Network to Image...', { exact: true }).click()
    const dialog = page.getByTestId('export-network-to-image-dialog')
    await expect(dialog).toBeVisible()
    await dialog
      .getByTestId('export-network-to-image-file-type-select')
      .getByRole('combobox')
      .click()
    await page.getByRole('option', { name: 'PNG', exact: true }).click()
    const downloading = page.waitForEvent('download')
    await page.getByTestId('export-network-to-image-confirm-button').click()
    const png = await readFile(await (await downloading).path())

    expect(png.subarray(1, 4).toString('latin1')).toBe('PNG')
    const exported = await readPng(page, png, [])
    expect(exported.width).toBeGreaterThan(0)
    expect(exported.height).toBeGreaterThan(0)
    expect(exported.differing).toBeGreaterThan(0)

    // The export did not cost the instance its WebGL context
    expect(await rendererState(page)).toEqual({
      nodes: 4,
      edges: 3,
      webgl: true,
    })
  })

  test('a lost WebGL context rebuilds the network on the canvas renderer', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      ;(window as unknown as Record<string, unknown>).__cywebBenchLimits = {
        webglMinElements: 1,
      }
    })
    await gotoAndWaitReady(page)
    await seedNetwork(page)
    await expect
      .poll(() => rendererState(page))
      .toEqual({ nodes: 4, edges: 3, webgl: true })

    // What a GPU reset does: the browser drops the context
    await page.evaluate((selector) => {
      document
        .querySelector(selector)!
        .querySelector<HTMLCanvasElement>('canvas[data-id$="-webgl"]')!
        .getContext('webgl2')!
        .getExtension('WEBGL_lose_context')!
        .loseContext()
    }, RENDERER)

    await expect
      .poll(() => rendererState(page))
      .toEqual({ nodes: 4, edges: 3, webgl: false })
    await expect(
      page.getByText(/drawn without WebGL until you reload/),
    ).toBeVisible()
  })
})

// A chain of `edges` edges: edges + 1 nodes
const seedChain = (page: Page, edges: number): Promise<string> =>
  page.evaluate((count) => {
    const api = (window as unknown as ApiWindow).CyWebApi
    const edgeList: [string, string][] = []
    for (let i = 0; i < count; i++) edgeList.push([`n${i}`, `n${i + 1}`])
    api.network.createNetworkFromEdgeList({
      name: 'Large network',
      edgeList,
      addToWorkspace: true,
    })
    return api.workspace.getCurrentNetworkId().data.networkId as string
  }, edges)

test.describe('Renderer without WebGL 2', () => {
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'WebGL renderer coverage runs in Chromium only',
  )

  const collectErrors = (page: Page): string[] => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    return errors
  }

  test('a large network opens on the canvas renderer, and a small one after it', async ({
    page,
  }) => {
    // A browser with WebGL disabled: no canvas gets a webgl2 context
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        type: string,
        ...rest: unknown[]
      ) {
        if (type === 'webgl2' || type === 'webgl') return null
        return (original as any).call(this, type, ...rest)
      } as any
    })
    const errors = collectErrors(page)
    await gotoAndWaitReady(page)

    // 5,001 nodes and 5,000 edges: past the 10,000 element threshold
    await seedChain(page, 5_000)
    await expect
      .poll(() => rendererState(page), { timeout: 30_000 })
      .toEqual({ nodes: 5_001, edges: 5_000, webgl: false })
    await expect(page.locator(RENDERER).first()).toBeVisible()

    await seedNetwork(page)
    await expect
      .poll(() => rendererState(page))
      .toEqual({ nodes: 4, edges: 3, webgl: false })
    expect(errors).toEqual([])
  })

  test('a WebGL renderer that fails to start falls back to the canvas renderer', async ({
    page,
  }) => {
    // The support probe gets a context; every later webgl2 request fails, as
    // when the GPU process gives up between the two
    await page.addInitScript(() => {
      ;(window as unknown as Record<string, unknown>).__cywebBenchLimits = {
        webglMinElements: 1,
      }
      const original = HTMLCanvasElement.prototype.getContext
      let webgl2Requests = 0
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        type: string,
        ...rest: unknown[]
      ) {
        if (type === 'webgl2' && webgl2Requests++ > 0) return null
        return (original as any).call(this, type, ...rest)
      } as any
    })
    const errors = collectErrors(page)
    await gotoAndWaitReady(page)

    await seedNetwork(page)
    await expect
      .poll(() => rendererState(page))
      .toEqual({ nodes: 4, edges: 3, webgl: false })
    await expect(page.locator(RENDERER).first()).toBeVisible()

    await seedChain(page, 3)
    await expect
      .poll(() => rendererState(page))
      .toEqual({ nodes: 4, edges: 3, webgl: false })
    expect(errors).toEqual([])
  })
})
