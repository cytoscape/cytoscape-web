import path from 'path'

import {
  expect,
  getWorkspaceNetworkCount,
  gotoAndWaitReady,
  test,
} from './fixtures'
import type { Locator, Page } from '@playwright/test'

// Regression: #675 — annotation canvases from earlier renders were orphaned.
// `renderNetwork` called `cyCanvas()` on every render, which appends a new
// canvas and never reuses one, and `cy.removeAllListeners()` dropped the redraw
// handlers of the older sets. Those canvases kept their last-painted pixels and
// stayed fixed while the network zoomed and panned under them.

const ANNOTATED_CX2 = path.resolve(
  __dirname,
  '../fixtures/ndex/2496d8c5-5c74-11ec-b3be-0ac135e8bacf.valid.cx2',
)

const ANNOTATED_NETWORK_NAME =
  'WP5049 - Glycolysis in senescence - Homo sapiens'

const PLAIN_CX2 = path.resolve(
  __dirname,
  '../fixtures/cx2/valid/small-network.valid.cx2',
)

const PLAIN_NETWORK_NAME = 'Test Network 20 nodes'

// One background shape annotation and one node.
const EDIT_CX2 = path.resolve(
  __dirname,
  '../fixtures/annotations/custom-shape-background.valid.cx2',
)
const EDIT_UUID = '6723bbfb-39e1-49b5-83a3-b31b33426b53'
const EDIT_X = 300

// Cytoscape's own three layers plus one annotation set: background (z-index
// -2), bottom (-1) and top (1).
const EXPECTED_CANVAS_COUNT = 6

// The annotation layer the fixture's shape annotation is drawn on: its
// `canvas=background` property puts it on the bottom annotation layer.
const ANNOTATION_CANVAS_Z_INDEX = '-1'

// Signature of a canvas with nothing painted on it.
const BLANK_SIGNATURE = '0:0'

const importNetworkFile = async (page: Page, file: string): Promise<void> => {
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
    .setInputFiles(file)
}

const countCanvases = (page: Page): Promise<number> =>
  page.locator('#cy-container canvas').count()

/**
 * Open a network by clicking its entry in the workspace panel — the same path
 * the bug report takes. `workspace.switchCurrentNetwork` would not do for a
 * network already loaded: it makes it current without moving the URL.
 */
const openNetwork = async (page: Page, name: string): Promise<void> => {
  await page
    .locator('[data-testid="network-browser-panel"]')
    .getByText(name)
    .first()
    .click()
}

/**
 * Wait until a network with no stored positions has its initial layout and fit.
 *
 * G6 layouts run in a Web Worker, so the positions and the fit land after the
 * canvases attach. A test that reads the camera before then works in stale view
 * coordinates, and the late fit moves the camera under it. The Apply Layout
 * button stays disabled while a layout runs; the camera check then waits out
 * the fit.
 */
const waitForInitialLayout = async (page: Page): Promise<void> => {
  await expect(page.getByTestId('apply-layout-button')).toBeEnabled({
    timeout: 30000,
  })
  const camera = (): Promise<string> =>
    page.evaluate(() => {
      const canvas = Array.from(
        document.querySelectorAll<HTMLCanvasElement>('#cy-container canvas'),
      ).find((c) => c.style.zIndex === '1')
      const t = canvas?.getContext('2d')?.getTransform()
      return t === undefined ? '' : [t.a, t.e, t.f].join(',')
    })
  let previous: string | undefined
  await expect
    .poll(
      async () => {
        const current = await camera()
        const stable = current !== '' && current === previous
        previous = current
        return stable
      },
      { intervals: [300], timeout: 10000 },
    )
    .toBe(true)
}

/**
 * Wait until the renderer has put canvases on screen.
 *
 * A file import can reach the workspace before its network row is readable from
 * IndexedDB. `useLoadCyNetwork` then shows "Failed to load network data" and
 * never retries, so a reload is the only way forward. That race is unrelated to
 * #675; handling it here keeps this spec independent of it.
 */
const waitForRenderedNetwork = async (page: Page): Promise<void> => {
  for (let attempt = 0; attempt < 4; attempt++) {
    const rendered = await page
      .locator('#cy-container canvas')
      .nth(EXPECTED_CANVAS_COUNT - 1)
      .waitFor({ state: 'attached', timeout: 10000 })
      .then(() => true)
      .catch(() => false)

    // The error panel can replace a renderer that already put canvases up, so
    // the state only counts once it has held for a moment. Waiting on the
    // error locator itself (rather than sleeping a flat 1500ms) keeps the
    // guard while bounding the cost: the failed Dexie read that triggers the
    // panel resolves within tens of milliseconds of the canvases attaching.
    if (rendered) {
      const loadFailed = await page
        .getByText('Failed to load network data')
        .first()
        .waitFor({ state: 'visible', timeout: 500 })
        .then(() => true)
        .catch(() => false)
      const stillRendered = (await countCanvases(page)) >= EXPECTED_CANVAS_COUNT
      if (!loadFailed && stillRendered) {
        await waitForInitialLayout(page)
        return
      }
    }

    await page.reload()
    await page.waitForFunction(
      () => (window as unknown as { __cywebReady?: boolean }).__cywebReady,
      undefined,
      { timeout: 30000 },
    )
  }
  throw new Error(
    `the network never rendered ${EXPECTED_CANVAS_COUNT} canvases`,
  )
}

interface Box {
  x: number
  y: number
  width: number
  height: number
}

/**
 * The selection outline of annotation `uuid`, in page coordinates.
 *
 * The edit overlay rebuilds its outline rects after every paint of the
 * annotation layers, and a selection change can bring a few paints in a row.
 * `locator.boundingBox()` finds a rect and measures it in two protocol calls;
 * when a paint replaces the rect in between, WebKit measures a detached node
 * and returns null. Finding and measuring in one page step always reads the
 * current rect. The overlay `<svg>` itself lives as long as the editor.
 */
const outlineBox = async (
  overlay: Locator,
  uuid: string | null,
): Promise<Box> => {
  if (uuid === null || uuid === '') throw new Error('nothing selected')
  let found = null as Box | null
  await expect
    .poll(
      async () => {
        found = await overlay.evaluate((svg, id) => {
          const rect = svg
            .querySelector(`rect[data-annotation="${CSS.escape(id)}"]`)
            ?.getBoundingClientRect()
          return rect === undefined
            ? null
            : { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
        }, uuid)
        return found !== null
      },
      { message: `no selection outline for ${uuid}`, timeout: 10000 },
    )
    .toBe(true)
  return found as Box
}

/**
 * Cheap fingerprint of every canvas under `#cy-container`, keyed by the inline
 * z-index the layer was created with. Sampled rather than hashed in full: the
 * test only needs "did these pixels change".
 */
const canvasSignatures = (page: Page): Promise<Record<string, string>> =>
  page.evaluate(() => {
    const signatures: Record<string, string> = {}
    const canvases = Array.from(
      document.querySelectorAll<HTMLCanvasElement>('#cy-container canvas'),
    )
    canvases.forEach((canvas, index) => {
      const ctx = canvas.getContext('2d')
      if (ctx === null || canvas.width === 0) return
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
      let sum = 0
      let painted = 0
      // Alpha channel of every pixel: a stroke a sparser sample would miss is
      // still counted, and weighting by position makes a translation show up.
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] !== 0) {
          painted++
          sum = (sum + i) % 2147483647
        }
      }
      const zIndex = canvas.style.zIndex || 'none'
      signatures[`${zIndex}#${index}`] = `${sum}:${painted}`
    })
    return signatures
  })

test.describe('Annotation canvas lifecycle', () => {
  test('keeps one annotation canvas set across re-renders and network switches', async ({
    page,
  }) => {
    // Recovering the import race below can cost several reloads.
    test.setTimeout(120000)

    await gotoAndWaitReady(page)
    await importNetworkFile(page, ANNOTATED_CX2)

    await expect
      .poll(() => getWorkspaceNetworkCount(page), { timeout: 30000 })
      .toBe(1)
    await waitForRenderedNetwork(page)
    await expect
      .poll(() => countCanvases(page), { timeout: 30000 })
      .toBe(EXPECTED_CANVAS_COUNT)

    // A second network to switch to and back from.
    await importNetworkFile(page, PLAIN_CX2)
    await expect
      .poll(() => getWorkspaceNetworkCount(page), { timeout: 30000 })
      .toBe(2)

    for (let i = 0; i < 3; i++) {
      await openNetwork(page, PLAIN_NETWORK_NAME)
      await waitForRenderedNetwork(page)
      await expect
        .poll(() => countCanvases(page), { timeout: 30000 })
        .toBe(EXPECTED_CANVAS_COUNT)

      await openNetwork(page, ANNOTATED_NETWORK_NAME)
      await waitForRenderedNetwork(page)
      await expect
        .poll(() => countCanvases(page), { timeout: 30000 })
        .toBe(EXPECTED_CANVAS_COUNT)
    }
  })

  test('repaints every annotation layer on zoom', async ({ page }) => {
    test.setTimeout(120000)

    await gotoAndWaitReady(page)
    await importNetworkFile(page, ANNOTATED_CX2)

    await expect
      .poll(() => getWorkspaceNetworkCount(page), { timeout: 30000 })
      .toBe(1)
    await waitForRenderedNetwork(page)

    /** Keys of the annotation layers that currently hold painted pixels. */
    const paintedAnnotationKeys = async (): Promise<string[]> => {
      const signatures = await canvasSignatures(page)
      return Object.keys(signatures).filter(
        (key) =>
          key.startsWith(`${ANNOTATION_CANVAS_Z_INDEX}#`) &&
          signatures[key] !== BLANK_SIGNATURE,
      )
    }

    // Capture the container box, the painted layers and their signatures in one
    // step: the panel remounts while the network settles, and a value read
    // before a remount does not describe the canvases that follow it.
    let box: { x: number; y: number; width: number; height: number } | null =
      null
    let keys: string[] = []
    let before: Record<string, string> = {}

    await expect
      .poll(
        async () => {
          // Bounded: the config sets no action timeout, so an unbounded
          // boundingBox() on a briefly detached container blocks the test out.
          const measured = await page
            .locator('#cy-container')
            .boundingBox({ timeout: 2000 })
            .catch(() => null)
          if (measured === null) return false
          const painted = await paintedAnnotationKeys()
          if (painted.length === 0) return false
          box = measured
          keys = painted
          before = await canvasSignatures(page)
          return true
        },
        { timeout: 60000 },
      )
      .toBe(true)

    // Zoom with the wheel over the network, the way a user does.
    const { x, y, width, height } = box as unknown as {
      x: number
      y: number
      width: number
      height: number
    }
    await page.mouse.move(x + width / 2, y + height / 2)
    for (let i = 0; i < 5; i++) {
      await page.mouse.wheel(0, -120)
    }

    // Every painted annotation layer must have moved with the network. A layer
    // that keeps its signature is a frozen layer — the #675 symptom.
    await expect
      .poll(
        async () => {
          const after = await canvasSignatures(page)
          return keys.filter((key) => after[key] === before[key])
        },
        { timeout: 30000 },
      )
      .toEqual([])
  })

  test('selects an annotation by a click with no Annotate toggle, moves it, undoes it, nudges it with the arrow keys, and keeps the move through export and re-import', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120000)

    await gotoAndWaitReady(page)
    await importNetworkFile(page, EDIT_CX2)
    await expect
      .poll(() => getWorkspaceNetworkCount(page), { timeout: 30000 })
      .toBe(1)
    await waitForRenderedNetwork(page)

    /** The annotation's `x` in the current network, through the App API. */
    const annotationX = (): Promise<number | undefined> =>
      page.evaluate((uuid) => {
        const api = (window as unknown as { CyWebApi: any }).CyWebApi
        const current = api.workspace.getCurrentNetworkId()
        if (!current.success) return undefined
        const found = api.annotation.getAnnotation(current.data.networkId, uuid)
        return found.success ? Number(found.data.fields.x) : undefined
      }, EDIT_UUID)
    await expect.poll(annotationX, { timeout: 30000 }).toBe(EDIT_X)

    const container = page.locator('#cy-container')
    const box = await container.boundingBox({ timeout: 10000 })
    if (box === null) throw new Error('no renderer on screen')

    // The fit frames the node alone, so it fills the view and the shape
    // starts off screen. A node over a background annotation takes the press
    // (Desktop), so move the node's centre to the lower-right corner (still
    // visible: the renderer re-fits a view with no node in it) and put the
    // shape in the free upper-left, both through the App API, reading the
    // view from the bottom annotation canvas's transform (pan and zoom ×
    // pixel ratio).
    const placed = await page.evaluate((uuid) => {
      const container = document.querySelector('#cy-container')
      const canvas = Array.from(
        document.querySelectorAll<HTMLCanvasElement>('#cy-container canvas'),
      ).find((c) => c.style.zIndex === '-1')
      const t = canvas?.getContext('2d')?.getTransform()
      if (container === null || t === undefined) return undefined
      const ratio = window.devicePixelRatio || 1
      const zoom = t.a / ratio
      const left = -t.e / ratio / zoom
      const top = -t.f / ratio / zoom
      const width = container.clientWidth / zoom
      const height = container.clientHeight / zoom
      const api = (window as unknown as { CyWebApi: any }).CyWebApi
      const networkId = api.workspace.getCurrentNetworkId().data.networkId
      const nodes = api.viewport.getNodePositions(networkId)
      if (!nodes.success) return undefined
      const away: Record<string, [number, number]> = {}
      for (const nodeId of Object.keys(nodes.data.positions)) {
        away[nodeId] = [left + width * 0.95, top + height * 0.95]
      }
      if (!api.viewport.updateNodePositions(networkId, away).success) {
        return undefined
      }
      const fields = {
        x: Math.round(left + width * 0.06),
        y: Math.round(top + height * 0.06),
        width: Math.round(width * 0.25),
        height: Math.round(height * 0.25),
      }
      const result = api.annotation.updateAnnotation(networkId, uuid, {
        fields,
      })
      return result.success ? fields.x : undefined
    }, EDIT_UUID)
    if (placed === undefined) throw new Error('could not place the shape')
    await expect.poll(annotationX, { timeout: 10000 }).toBe(placed)

    // No Annotate toggle. A click on the shape selects it (the shape
    // spans 6%-31% of the view), and a click on empty canvas clears it.
    await expect(page.locator('[data-testid="annotate-button"]')).toHaveCount(0)
    const overlay = page.locator('[data-testid="annotation-edit-overlay"]')
    await page.mouse.click(
      box.x + box.width * 0.185,
      box.y + box.height * 0.185,
    )
    await expect(overlay).toHaveAttribute('data-selected', EDIT_UUID)
    await expect(
      page.locator('[data-testid="annotation-selection-hint"]'),
    ).toContainText('Shift- or Ctrl/⌘-drag')
    await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.3)
    await expect(overlay).toHaveAttribute('data-selected', '')

    // Shift-drag a rubber band over the whole view: it selects the shape.
    await page.mouse.move(box.x + 20, box.y + 20)
    await page.keyboard.down('Shift')
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
      steps: 4,
    })
    await page.mouse.move(box.x + box.width - 20, box.y + box.height - 20, {
      steps: 4,
    })
    await page.mouse.up()
    await page.keyboard.up('Shift')
    await expect(overlay).toHaveAttribute('data-selected', EDIT_UUID)

    // Drag the shape by its centre.
    const shapeBox = await outlineBox(overlay, EDIT_UUID)
    const cx = shapeBox.x + shapeBox.width / 2
    const cy = shapeBox.y + shapeBox.height / 2
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    await page.mouse.move(cx + 30, cy + 20, { steps: 5 })
    await page.mouse.move(cx + 60, cy + 40, { steps: 5 })
    await page.mouse.up()

    await expect.poll(annotationX, { timeout: 10000 }).toBeGreaterThan(placed)
    const movedX = (await annotationX()) as number

    // One undo puts it back; one redo moves it again.
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(annotationX, { timeout: 10000 }).toBe(placed)
    await page.keyboard.press('ControlOrMeta+Shift+z')
    await expect.poll(annotationX, { timeout: 10000 }).toBe(movedX)

    // Arrow keys nudge 2 screen px, 15 with Shift; the burst is one undo.
    const zoom = await page.evaluate(() => {
      const canvas = Array.from(
        document.querySelectorAll<HTMLCanvasElement>('#cy-container canvas'),
      ).find((c) => c.style.zIndex === '-1')
      const t = canvas?.getContext('2d')?.getTransform()
      return t === undefined ? undefined : t.a / (window.devicePixelRatio || 1)
    })
    if (zoom === undefined) throw new Error('no annotation canvas')
    /** Selects the shape by a click on its centre (undo clears selection). */
    const selectShape = async (): Promise<void> => {
      const centre = await page.evaluate((uuid) => {
        const canvas = Array.from(
          document.querySelectorAll<HTMLCanvasElement>('#cy-container canvas'),
        ).find((c) => c.style.zIndex === '-1')
        const t = canvas?.getContext('2d')?.getTransform()
        const api = (window as unknown as { CyWebApi: any }).CyWebApi
        const networkId = api.workspace.getCurrentNetworkId().data.networkId
        const found = api.annotation.getAnnotation(networkId, uuid)
        if (t === undefined || !found.success) return undefined
        const ratio = window.devicePixelRatio || 1
        const f = found.data.fields
        const mx = Number(f.x) + Number(f.width) / 2
        const my = Number(f.y) + Number(f.height) / 2
        return { x: (t.a * mx + t.e) / ratio, y: (t.d * my + t.f) / ratio }
      }, EDIT_UUID)
      if (centre === undefined) throw new Error('no shape to select')
      await page.mouse.click(box.x + centre.x, box.y + centre.y)
      await expect(overlay).toHaveAttribute('data-selected', EDIT_UUID)
    }
    await selectShape()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Shift+ArrowRight')
    await expect
      .poll(async () => ((await annotationX()) as number) - movedX, {
        timeout: 10000,
      })
      .toBeCloseTo(19 / zoom, 3)
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(annotationX, { timeout: 10000 }).toBe(movedX)
    await selectShape()
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await expect
      .poll(async () => ((await annotationX()) as number) - movedX, {
        timeout: 10000,
      })
      .toBeCloseTo(-4 / zoom, 3)
    const nudgedX = (await annotationX()) as number

    // Export, re-import: the copy keeps the nudged position.
    await page.locator('[data-testid="toolbar-data-menu-menu-button"]').click()
    await page.getByRole('menuitem', { name: 'Export' }).click()
    const downloading = page.waitForEvent('download')
    await page
      .getByRole('menuitem', { name: 'Download Network File (.cx2)' })
      .click()
    const download = await downloading
    const file = testInfo.outputPath('moved-annotation.cx2')
    await download.saveAs(file)
    await page.keyboard.press('Escape')

    await importNetworkFile(page, file)
    await expect
      .poll(() => getWorkspaceNetworkCount(page), { timeout: 30000 })
      .toBe(2)
    await expect.poll(annotationX, { timeout: 30000 }).toBe(nudgedX)
  })

  test('reorders the selected annotation with Ctrl/⌘+] and [, with Shift for front and back, and undo restores the order', async ({
    page,
  }) => {
    test.setTimeout(120000)

    await gotoAndWaitReady(page)
    await importNetworkFile(page, PLAIN_CX2)
    await expect
      .poll(() => getWorkspaceNetworkCount(page), { timeout: 30000 })
      .toBe(1)
    await waitForRenderedNetwork(page)

    const box = await page
      .locator('#cy-container')
      .boundingBox({ timeout: 10000 })
    if (box === null) throw new Error('no renderer on screen')

    // Two foreground shapes, B overlapping the right half of A, added through
    // the App API in view coordinates read from the annotation canvas's
    // transform (pan and zoom × pixel ratio). B is added last, so it paints
    // in front.
    const added = await page.evaluate(() => {
      const container = document.querySelector('#cy-container')
      const canvas = Array.from(
        document.querySelectorAll<HTMLCanvasElement>('#cy-container canvas'),
      ).find((c) => c.style.zIndex === '1')
      const t = canvas?.getContext('2d')?.getTransform()
      if (container === null || t === undefined) return undefined
      const ratio = window.devicePixelRatio || 1
      const zoom = t.a / ratio
      const left = -t.e / ratio / zoom
      const top = -t.f / ratio / zoom
      const width = container.clientWidth / zoom
      const height = container.clientHeight / zoom
      const api = (window as unknown as { CyWebApi: any }).CyWebApi
      const networkId = api.workspace.getCurrentNetworkId().data.networkId
      const shape = (name: string, x: number) => ({
        type: 'Shape',
        canvas: 'foreground',
        fields: {
          name,
          x: Math.round(left + width * x),
          y: Math.round(top + height * 0.3),
          width: Math.round(width * 0.25),
          height: Math.round(height * 0.25),
          shapeType: 'RECTANGLE',
        },
      })
      const a = api.annotation.addAnnotation(networkId, shape('A', 0.1))
      const b = api.annotation.addAnnotation(networkId, shape('B', 0.22))
      return a.success && b.success
        ? { a: a.data.uuid as string, b: b.data.uuid as string }
        : undefined
    })
    if (added === undefined) throw new Error('could not add the shapes')

    /** The current network's annotation uuids, back-most first. */
    const order = (): Promise<string[]> =>
      page.evaluate(() => {
        const api = (window as unknown as { CyWebApi: any }).CyWebApi
        const current = api.workspace.getCurrentNetworkId()
        if (!current.success) return []
        const painted = api.annotation.getPaintOrder(
          current.data.networkId,
          'foreground',
        )
        return painted.success ? painted.data : []
      })
    const backToFront = [added.a, added.b]
    const frontToBack = [added.b, added.a]
    /** Presses `key` (if any) and waits for the paint order to become `want`. */
    const pressAndExpect = async (
      key: string | undefined,
      want: string[],
    ): Promise<void> => {
      if (key !== undefined) await page.keyboard.press(key)
      await expect
        .poll(order, { timeout: 10000, message: `order after ${key}` })
        .toEqual(want)
    }
    await pressAndExpect(undefined, backToFront)

    // Select A by a click on the part B does not cover.
    const overlay = page.locator('[data-testid="annotation-edit-overlay"]')
    const selectA = async (): Promise<void> => {
      await page.mouse.click(
        box.x + box.width * 0.15,
        box.y + box.height * 0.42,
      )
      await expect(overlay).toHaveAttribute('data-selected', added.a)
    }
    await selectA()

    // Record the bracket keydowns the page receives: a browser may keep
    // Ctrl/⌘+Shift+[ and ] for tab switching.
    await page.evaluate(() => {
      const w = window as unknown as { bracketKeys: string[] }
      w.bracketKeys = []
      window.addEventListener('keydown', (e) => {
        if (e.code.startsWith('Bracket')) {
          w.bracketKeys.push(`${e.shiftKey ? 'Shift+' : ''}${e.code}`)
        }
      })
    })

    // Bring Forward, then one Undo restores the order.
    await pressAndExpect('ControlOrMeta+BracketRight', frontToBack)
    await pressAndExpect('ControlOrMeta+z', backToFront)
    // Undo clears the annotation selection (as Desktop does); select A again.
    await selectA()

    // Shift for front and back; Ctrl/⌘+[ sends it backward.
    await pressAndExpect('ControlOrMeta+Shift+BracketRight', frontToBack)
    await pressAndExpect('ControlOrMeta+BracketLeft', backToFront)
    await pressAndExpect('ControlOrMeta+BracketRight', frontToBack)
    await pressAndExpect('ControlOrMeta+Shift+BracketLeft', backToFront)
    expect(
      await page.evaluate(
        () => (window as unknown as { bracketKeys: string[] }).bracketKeys,
      ),
    ).toEqual([
      'BracketRight',
      'Shift+BracketRight',
      'BracketLeft',
      'BracketRight',
      'Shift+BracketLeft',
    ])

    // With nothing selected the keys reorder nothing.
    await page.mouse.click(box.x + box.width * 0.9, box.y + box.height * 0.9)
    await expect(overlay).toHaveAttribute('data-selected', '')
    await page.keyboard.press('ControlOrMeta+BracketRight')
    await page.waitForTimeout(300)
    expect(await order()).toEqual(backToFront)
  })

  test('deletes the selected annotation from the empty canvas menu', async ({
    page,
  }) => {
    await gotoAndWaitReady(page)
    await importNetworkFile(page, PLAIN_CX2)
    await expect
      .poll(() => getWorkspaceNetworkCount(page), { timeout: 30000 })
      .toBe(1)
    await waitForRenderedNetwork(page)
    const box = await page.locator('#cy-container').boundingBox()
    if (box === null) throw new Error('no renderer on screen')

    const overlay = page.locator('[data-testid="annotation-edit-overlay"]')
    const deleteItem = page.locator(
      '[data-testid="context-delete-annotations"]',
    )
    const count = (): Promise<number> =>
      page.evaluate(() => {
        const api = (window as unknown as { CyWebApi: any }).CyWebApi
        const { networkId } = api.workspace.getCurrentNetworkId().data
        const listed = api.annotation.listAnnotations(networkId)
        // A failed read must not pass for an empty list
        if (!listed.success) throw new Error(listed.error.message)
        return listed.data.length
      })

    // Nothing selected yet: the item is there, disabled.
    await page.mouse.click(box.x + 60, box.y + 60, { button: 'right' })
    await expect(deleteItem).toHaveAttribute('aria-disabled', 'true')
    await page.locator('[data-testid="context-add-annotation-Shape"]').click()
    await expect.poll(count).toBe(1)
    await expect(overlay).not.toHaveAttribute('data-selected', '')
    await expect(page.getByRole('menu', { includeHidden: true })).toHaveCount(0)

    // A right-click on empty canvas, off the new shape, keeps it selected.
    await page.mouse.click(box.x + 60, box.y + box.height * 0.85, {
      button: 'right',
    })
    await deleteItem.click()
    await expect.poll(count).toBe(0)
  })

  test('copies a shape pair and its arrow with Ctrl/⌘+C, pastes with Ctrl/⌘+V as one undo step, duplicates with Ctrl/⌘+D, and keeps each copied arrow on its copied shapes through export and re-import', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120000)

    await gotoAndWaitReady(page)
    await importNetworkFile(page, PLAIN_CX2)
    await expect
      .poll(() => getWorkspaceNetworkCount(page), { timeout: 30000 })
      .toBe(1)
    await waitForRenderedNetwork(page)

    const box = await page
      .locator('#cy-container')
      .boundingBox({ timeout: 10000 })
    if (box === null) throw new Error('no renderer on screen')

    // Nodes to the lower-right corner, then shapes A and B in the upper-left
    // and an arrow from A to B, in view coordinates read from the annotation
    // canvas's transform (pan and zoom × pixel ratio).
    const added = await page.evaluate(() => {
      const container = document.querySelector('#cy-container')
      const canvas = Array.from(
        document.querySelectorAll<HTMLCanvasElement>('#cy-container canvas'),
      ).find((c) => c.style.zIndex === '1')
      const t = canvas?.getContext('2d')?.getTransform()
      if (container === null || t === undefined) return undefined
      const ratio = window.devicePixelRatio || 1
      const zoom = t.a / ratio
      const left = -t.e / ratio / zoom
      const top = -t.f / ratio / zoom
      const width = container.clientWidth / zoom
      const height = container.clientHeight / zoom
      const api = (window as unknown as { CyWebApi: any }).CyWebApi
      const networkId = api.workspace.getCurrentNetworkId().data.networkId
      const nodes = api.viewport.getNodePositions(networkId)
      if (!nodes.success) return undefined
      const away: Record<string, [number, number]> = {}
      for (const nodeId of Object.keys(nodes.data.positions)) {
        away[nodeId] = [left + width * 0.95, top + height * 0.95]
      }
      if (!api.viewport.updateNodePositions(networkId, away).success) {
        return undefined
      }
      const shape = (name: string, x: number) => ({
        type: 'Shape',
        canvas: 'foreground',
        fields: {
          name,
          x: Math.round(left + width * x),
          y: Math.round(top + height * 0.1),
          width: Math.round(width * 0.1),
          height: Math.round(height * 0.1),
          shapeType: 'RECTANGLE',
        },
      })
      const a = api.annotation.addAnnotation(networkId, shape('A', 0.08))
      const b = api.annotation.addAnnotation(networkId, shape('B', 0.3))
      if (!a.success || !b.success) return undefined
      const arrow = api.annotation.addAnnotation(networkId, {
        type: 'Arrow',
        canvas: 'foreground',
        fields: {
          name: 'A to B',
          x: Math.round(left + width * 0.18),
          y: Math.round(top + height * 0.15),
          sourceAnnotation: a.data.uuid,
          targetAnnotation: b.data.uuid,
        },
      })
      return arrow.success
        ? [a.data.uuid, b.data.uuid, arrow.data.uuid].sort()
        : undefined
    })
    if (added === undefined) throw new Error('could not add the annotations')

    interface Listed {
      uuid: string
      type: string
      fields: Record<string, unknown>
    }
    /** The current network's annotations. */
    const annotations = (): Promise<Listed[]> =>
      page.evaluate(() => {
        const api = (window as unknown as { CyWebApi: any }).CyWebApi
        const current = api.workspace.getCurrentNetworkId()
        if (!current.success) return []
        const listed = api.annotation.listAnnotations(current.data.networkId)
        return listed.success
          ? listed.data.map((a: Listed) => ({
              uuid: a.uuid,
              type: a.type,
              fields: { ...a.fields },
            }))
          : []
      })
    const count = async (): Promise<number> => (await annotations()).length
    await expect.poll(count, { timeout: 10000 }).toBe(3)

    // Shift-drag a rubber band over the upper-left: it selects all three.
    const overlay = page.locator('[data-testid="annotation-edit-overlay"]')
    await page.mouse.move(box.x + box.width * 0.02, box.y + box.height * 0.02)
    await page.keyboard.down('Shift')
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3, {
      steps: 4,
    })
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5, {
      steps: 4,
    })
    await page.mouse.up()
    await page.keyboard.up('Shift')
    await expect
      .poll(async () =>
        ((await overlay.getAttribute('data-selected')) ?? '').split(',').sort(),
      )
      .toEqual(added)

    // Copy, paste; one undo removes the paste; paste again.
    await page.keyboard.press('ControlOrMeta+c')
    await page.keyboard.press('ControlOrMeta+v')
    await expect.poll(count, { timeout: 10000 }).toBe(6)
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(count, { timeout: 10000 }).toBe(3)
    await page.keyboard.press('ControlOrMeta+v')
    await expect.poll(count, { timeout: 10000 }).toBe(6)

    /** Each arrow's source and target names, and whether all three are copies. */
    const arrows = async (originals: Set<string> | undefined) => {
      const list = await annotations()
      const byUuid = new Map(list.map((a) => [a.uuid.toLowerCase(), a]))
      const named = (ref: unknown) =>
        byUuid.get(String(ref).toLowerCase())?.fields['name']
      return list
        .filter((a) => a.type === 'Arrow')
        .map((a) => ({
          source: named(a.fields['sourceAnnotation']),
          target: named(a.fields['targetAnnotation']),
          copy:
            originals === undefined
              ? undefined
              : [
                  a.uuid,
                  String(a.fields['sourceAnnotation']),
                  String(a.fields['targetAnnotation']),
                ].every((u) => !originals.has(u.toLowerCase())),
        }))
        .sort((x, y) => Number(x.copy) - Number(y.copy))
    }
    const originals = new Set(added.map((u) => u.toLowerCase()))
    expect(await arrows(originals)).toEqual([
      { source: 'A', target: 'B', copy: false },
      { source: 'A', target: 'B', copy: true },
    ])

    // Ctrl/⌘+D duplicates the pasted set, which is still selected; one undo
    // removes every duplicate.
    const pasted = (await overlay.getAttribute('data-selected')) ?? ''
    expect(pasted.split(',')).toHaveLength(3)
    await page.keyboard.press('ControlOrMeta+d')
    await expect.poll(count, { timeout: 10000 }).toBe(9)
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(count, { timeout: 10000 }).toBe(6)
    await page.keyboard.press('ControlOrMeta+Shift+z')
    await expect.poll(count, { timeout: 10000 }).toBe(9)
    expect(await arrows(originals)).toEqual([
      { source: 'A', target: 'B', copy: false },
      { source: 'A', target: 'B', copy: true },
      { source: 'A', target: 'B', copy: true },
    ])

    // Export, re-import: all three sets come back, each arrow on its own pair.
    await page.locator('[data-testid="toolbar-data-menu-menu-button"]').click()
    await page.getByRole('menuitem', { name: 'Export' }).click()
    const downloading = page.waitForEvent('download')
    await page
      .getByRole('menuitem', { name: 'Download Network File (.cx2)' })
      .click()
    const download = await downloading
    const file = testInfo.outputPath('pasted-annotations.cx2')
    await download.saveAs(file)
    await page.keyboard.press('Escape')

    await importNetworkFile(page, file)
    await expect
      .poll(() => getWorkspaceNetworkCount(page), { timeout: 30000 })
      .toBe(2)
    await expect.poll(count, { timeout: 30000 }).toBe(9)
    expect(await arrows(originals)).toEqual([
      { source: 'A', target: 'B', copy: false },
      { source: 'A', target: 'B', copy: true },
      { source: 'A', target: 'B', copy: true },
    ])
  })

  test('edits the fill of two selected shapes at once from Modify Annotation..., one undo step each, and keeps it through export and re-import', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120000)

    await gotoAndWaitReady(page)
    await importNetworkFile(page, PLAIN_CX2)
    await expect
      .poll(() => getWorkspaceNetworkCount(page), { timeout: 30000 })
      .toBe(1)
    await waitForRenderedNetwork(page)

    const box = await page
      .locator('#cy-container')
      .boundingBox({ timeout: 10000 })
    if (box === null) throw new Error('no renderer on screen')

    // Nodes to the lower-right corner, then a red shape A and a blue shape B
    // in the upper-left, in view coordinates read from the annotation
    // canvas's transform (pan and zoom × pixel ratio).
    const RED = -65536
    const BLUE = -16776961
    const GREEN = -16711936
    const added = await page.evaluate(
      ({ red, blue }) => {
        const container = document.querySelector('#cy-container')
        const canvas = Array.from(
          document.querySelectorAll<HTMLCanvasElement>('#cy-container canvas'),
        ).find((c) => c.style.zIndex === '1')
        const t = canvas?.getContext('2d')?.getTransform()
        if (container === null || t === undefined) return undefined
        const ratio = window.devicePixelRatio || 1
        const zoom = t.a / ratio
        const left = -t.e / ratio / zoom
        const top = -t.f / ratio / zoom
        const width = container.clientWidth / zoom
        const height = container.clientHeight / zoom
        const api = (window as unknown as { CyWebApi: any }).CyWebApi
        const networkId = api.workspace.getCurrentNetworkId().data.networkId
        const nodes = api.viewport.getNodePositions(networkId)
        if (!nodes.success) return undefined
        const away: Record<string, [number, number]> = {}
        for (const nodeId of Object.keys(nodes.data.positions)) {
          away[nodeId] = [left + width * 0.95, top + height * 0.95]
        }
        if (!api.viewport.updateNodePositions(networkId, away).success) {
          return undefined
        }
        const shape = (name: string, x: number, fillColor: number) => ({
          type: 'Shape',
          canvas: 'foreground',
          fields: {
            name,
            x: Math.round(left + width * x),
            y: Math.round(top + height * 0.1),
            width: Math.round(width * 0.1),
            height: Math.round(height * 0.1),
            shapeType: 'RECTANGLE',
            fillColor,
          },
        })
        const a = api.annotation.addAnnotation(networkId, shape('A', 0.08, red))
        const b = api.annotation.addAnnotation(networkId, shape('B', 0.3, blue))
        return a.success && b.success
          ? [a.data.uuid, b.data.uuid].sort()
          : undefined
      },
      { red: RED, blue: BLUE },
    )
    if (added === undefined) throw new Error('could not add the annotations')

    /** Each current annotation's name and fill, by name. */
    const fills = (): Promise<Record<string, unknown>> =>
      page.evaluate(() => {
        const api = (window as unknown as { CyWebApi: any }).CyWebApi
        const current = api.workspace.getCurrentNetworkId()
        if (!current.success) return {}
        const listed = api.annotation.listAnnotations(current.data.networkId)
        if (!listed.success) return {}
        return Object.fromEntries(
          listed.data.map((a: { fields: Record<string, unknown> }) => [
            a.fields['name'],
            a.fields['fillColor'],
          ]),
        )
      })
    await expect.poll(fills, { timeout: 10000 }).toEqual({ A: RED, B: BLUE })

    // Shift-drag a rubber band over the upper-left: it selects both.
    const overlay = page.locator('[data-testid="annotation-edit-overlay"]')
    await page.mouse.move(box.x + box.width * 0.02, box.y + box.height * 0.02)
    await page.keyboard.down('Shift')
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3, {
      steps: 4,
    })
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5, {
      steps: 4,
    })
    await page.mouse.up()
    await page.keyboard.up('Shift')
    await expect
      .poll(async () =>
        ((await overlay.getAttribute('data-selected')) ?? '').split(',').sort(),
      )
      .toEqual(added)

    // Right-click shape A: the selection stays, and Modify Annotation...
    // opens the panel on both.
    await page.mouse.click(
      box.x + box.width * 0.13,
      box.y + box.height * 0.15,
      {
        button: 'right',
      },
    )
    await page.locator('[data-testid="annotation-menu-modify"]').click()
    const panel = page.locator('[data-testid="annotation-properties"]')
    await expect(panel).toBeVisible()
    await expect(panel).toContainText('2 Shape Annotations')
    await expect(
      panel.locator('[data-testid="annotation-prop-name"]'),
    ).toHaveCount(0)
    const mode = page.locator('[data-testid="annotation-prop-fillMode"]')
    await expect(mode).toHaveText('mixed')

    // Colour, then green: two undo steps, each over both shapes.
    await mode.click()
    await page
      .getByRole('option', { name: 'Colour', includeHidden: true })
      .click()
    const grey = await page.evaluate(() => {
      const api = (window as unknown as { CyWebApi: any }).CyWebApi
      const id = api.workspace.getCurrentNetworkId().data.networkId
      return api.annotation.listAnnotations(id).data[0].fields['fillColor']
    })
    await expect.poll(fills, { timeout: 5000 }).toEqual({ A: grey, B: grey })
    await page
      .locator('[data-testid="annotation-prop-fillColor"]')
      .evaluate((input: HTMLInputElement) => {
        input.value = '#00ff00'
        input.dispatchEvent(new Event('change'))
      })
    await expect.poll(fills, { timeout: 5000 }).toEqual({ A: GREEN, B: GREEN })

    await page.locator('[data-testid="annotation-properties-close"]').click()
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(fills, { timeout: 5000 }).toEqual({ A: grey, B: grey })
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(fills, { timeout: 5000 }).toEqual({ A: RED, B: BLUE })
    await page.keyboard.press('ControlOrMeta+Shift+z')
    await page.keyboard.press('ControlOrMeta+Shift+z')
    await expect.poll(fills, { timeout: 5000 }).toEqual({ A: GREEN, B: GREEN })

    // Export, re-import: both shapes come back green.
    await page.locator('[data-testid="toolbar-data-menu-menu-button"]').click()
    await page.getByRole('menuitem', { name: 'Export' }).click()
    const downloading = page.waitForEvent('download')
    await page
      .getByRole('menuitem', { name: 'Download Network File (.cx2)' })
      .click()
    const download = await downloading
    const file = testInfo.outputPath('multi-modify.cx2')
    await download.saveAs(file)
    await page.keyboard.press('Escape')

    const currentId = (): Promise<string> =>
      page.evaluate(
        () =>
          (
            window as unknown as { CyWebApi: any }
          ).CyWebApi.workspace.getCurrentNetworkId().data.networkId,
      )
    const exported = await currentId()
    await importNetworkFile(page, file)
    await expect
      .poll(() => getWorkspaceNetworkCount(page), { timeout: 30000 })
      .toBe(2)
    await expect.poll(currentId, { timeout: 30000 }).not.toBe(exported)
    await expect.poll(fills, { timeout: 30000 }).toEqual({ A: GREEN, B: GREEN })
  })

  test('creates Shape, Bounded Text, Arrow and Image annotations from the toolbar and context menu, edits text in place, and keeps them through export and re-import', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120000)

    await gotoAndWaitReady(page)
    await importNetworkFile(page, PLAIN_CX2)
    await expect
      .poll(() => getWorkspaceNetworkCount(page), { timeout: 30000 })
      .toBe(1)
    await waitForRenderedNetwork(page)

    /** Types and raw strings of the current network's annotations. */
    const annotations = (): Promise<{ type: string; raw: string }[]> =>
      page.evaluate(() => {
        const api = (window as unknown as { CyWebApi: any }).CyWebApi
        const current = api.workspace.getCurrentNetworkId()
        if (!current.success) return []
        const listed = api.annotation.listAnnotations(current.data.networkId)
        return listed.success
          ? listed.data.map((a: any) => ({ type: a.type, raw: a.raw }))
          : []
      })
    const types = async (): Promise<string[]> =>
      (await annotations()).map((a) => a.type)

    const box = await page
      .locator('#cy-container')
      .boundingBox({ timeout: 10000 })
    if (box === null) throw new Error('no renderer on screen')

    /** Picks a type from the toolbar menu and waits for the menu to close. */
    const pick = async (type: string): Promise<void> => {
      await page.locator('[data-testid="add-annotation-button"]').click()
      await page.locator(`[data-testid="add-annotation-${type}"]`).click()
      await expect(
        page.locator('[data-testid="add-annotation-menu"]'),
      ).toBeHidden()
      await expect(
        page.locator('[data-testid="annotation-create-hint"]'),
      ).toBeVisible()
    }
    // Empty canvas left and right of the fitted network, mid-height.
    const left = { x: box.x + 40, y: box.y + box.height * 0.45 }
    // Bottom-left: clear of the properties panel (top right) and the toolbar.
    const corner = { x: box.x + 40, y: box.y + box.height - 40 }

    // Toolbar: Shape, placed by one click.
    await pick('Shape')
    await page.mouse.click(left.x, left.y)
    await expect.poll(types, { timeout: 10000 }).toEqual(['Shape'])
    const overlay = page.locator('[data-testid="annotation-edit-overlay"]')
    const shapeUuid = await overlay.getAttribute('data-selected')
    const shapeBox = await outlineBox(overlay, shapeUuid)
    await expect(
      page.locator('[data-testid="annotation-create-hint"]'),
    ).toBeHidden()
    // The properties editor opens on the new annotation; there is no
    // Annotate toggle to turn on.
    await expect(
      page.locator('[data-testid="annotation-properties"]'),
    ).toBeVisible()
    await expect(page.locator('[data-testid="annotate-button"]')).toHaveCount(0)
    // Its fields work while the network tab is inactive (NetworkTab lets a
    // role="dialog" through); a committed field writes at once.
    // Fill mode Linear gradient: grey to white; then a stop edit turns the
    // second stop green. Export and re-import below keep the text.
    await page.locator('[data-testid="annotation-prop-fillMode"]').click()
    // The menu renders inside the panel (disablePortal), which the open
    // menu marks aria-hidden.
    await page
      .getByRole('option', { name: 'Linear gradient', includeHidden: true })
      .click()
    await expect
      .poll(async () => (await annotations())[0].raw, { timeout: 5000 })
      .toContain('fillColor=lingrad(0,0;1,0;0,-4144960;1,-1)')
    await expect(
      page.locator('[data-testid="annotation-prop-fillColor"]'),
    ).toHaveCount(0)
    await page
      .locator('[data-testid="annotation-prop-fillStop1Color"]')
      .fill('#00ff00')
    await expect
      .poll(async () => (await annotations())[0].raw, { timeout: 5000 })
      .toContain('fillColor=lingrad(0,0;1,0;0,-4144960;1,-16711936)')
    await page.locator('[data-testid="annotation-properties-close"]').click()
    await expect(
      page.locator('[data-testid="annotation-properties"]'),
    ).toBeHidden()

    // Esc cancels a pending create.
    await pick('Text')
    await page.keyboard.press('Escape')
    await expect(
      page.locator('[data-testid="annotation-create-hint"]'),
    ).toBeHidden()
    await page.mouse.click(corner.x, corner.y)
    await expect.poll(types, { timeout: 2000 }).toEqual(['Shape'])

    // That click on empty canvas cleared the annotation selection; a
    // click on the foreground shape selects it again, with no mode to enter.
    await expect(overlay).toHaveAttribute('data-selected', '')
    const shapeCentre = {
      x: shapeBox.x + shapeBox.width / 2,
      y: shapeBox.y + shapeBox.height / 2,
    }
    await page.mouse.click(shapeCentre.x, shapeCentre.y)
    await expect(overlay).toHaveAttribute('data-selected', shapeUuid as string)
    // One selected annotation shows the rotate handle.
    await expect(overlay.locator('[data-rotate-handle]')).toBeAttached()

    // A Bounded Text drawn by a click-drag takes the dragged size, and
    // its inline text box takes typing at once. Drawn below the shape.
    const textEditor = page.locator('[data-testid="annotation-text-editor"]')
    const drawFrom = { x: box.x + 40, y: box.y + box.height - 130 }
    await pick('BoundedText')
    await page.mouse.move(drawFrom.x, drawFrom.y)
    await page.mouse.down()
    await page.mouse.move(drawFrom.x + 80, drawFrom.y + 20, { steps: 4 })
    await page.mouse.move(drawFrom.x + 180, drawFrom.y + 60, { steps: 4 })
    await expect(overlay.locator('rect[data-create-box]')).toBeAttached()
    await page.mouse.up()
    await expect(textEditor).toBeFocused()
    expect(await types()).toEqual(['Shape'])
    await page.keyboard.type('Hello')
    await page.keyboard.press('Enter')
    await expect(textEditor).toHaveCount(0)
    await expect
      .poll(types, { timeout: 10000 })
      .toEqual(['Shape', 'BoundedText'])
    const boundedRaw = async (): Promise<string> => (await annotations())[1].raw
    const drawn = await boundedRaw()
    expect(drawn).toContain('text=Hello')
    const drawnWidth = Number(/\|width=([^|]+)/.exec(drawn)?.[1])
    const drawnHeight = Number(/\|height=([^|]+)/.exec(drawn)?.[1])
    // 180 × 60 screen pixels at any zoom, not the 100 × 40 default.
    expect(drawnWidth / drawnHeight).toBeCloseTo(3, 1)

    // Double-click edits the text in place; Esc keeps the old text, Enter
    // writes the new one as one undo entry.
    const boundedUuid = await overlay.getAttribute('data-selected')
    const boundedBox = await outlineBox(overlay, boundedUuid)
    const boundedCentre = {
      x: boundedBox.x + boundedBox.width / 2,
      y: boundedBox.y + boundedBox.height / 2,
    }
    await page.locator('[data-testid="annotation-properties-close"]').click()
    await page.mouse.dblclick(boundedCentre.x, boundedCentre.y)
    await expect(textEditor).toBeFocused()
    await expect(textEditor).toHaveValue('Hello')
    await page.keyboard.type('Dropped')
    await page.keyboard.press('Escape')
    await expect(textEditor).toHaveCount(0)
    expect(await boundedRaw()).toContain('text=Hello')
    await page.mouse.dblclick(boundedCentre.x, boundedCentre.y)
    await expect(textEditor).toBeFocused()
    await page.keyboard.type('Bye')
    await page.keyboard.press('Enter')
    await expect.poll(boundedRaw, { timeout: 10000 }).toContain('text=Bye')
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(boundedRaw, { timeout: 10000 }).toContain('text=Hello')

    // Arrow: a first click on empty canvas says why nothing happened; then
    // from the shape to a free point, two clicks.
    await pick('Arrow')
    await expect(
      page.locator('[data-testid="annotation-create-hint"]'),
    ).toContainText('Click a text, shape or image to start the arrow')
    await page.mouse.click(corner.x, corner.y)
    await expect(
      page.locator('[data-testid="annotation-create-miss"]'),
    ).toBeVisible()
    await page.mouse.move(shapeCentre.x, shapeCentre.y)
    await expect(
      overlay.locator(`rect[data-arrow-candidate="${shapeUuid}"]`),
    ).toBeAttached()
    await page.mouse.click(shapeCentre.x, shapeCentre.y)
    await expect(
      overlay.locator(`rect[data-arrow-source="${shapeUuid}"]`),
    ).toBeAttached()
    await page.mouse.click(corner.x, corner.y)
    await expect
      .poll(types, { timeout: 10000 })
      .toEqual(['Shape', 'BoundedText', 'Arrow'])
    const arrow = (await annotations())[2].raw
    expect(arrow).toContain(`sourceAnnotation=${shapeUuid}`)
    expect(arrow).toMatch(/targetPoint=|targetNode=/)

    // The arrow's properties panel sets a target head colour. The well
    // writes on `change`, which the native picker fires when it closes.
    await expect(
      page.locator('[data-testid="annotation-properties"]'),
    ).toBeVisible()
    await page
      .locator('[data-testid="annotation-prop-targetColor"]')
      .evaluate((input: HTMLInputElement) => {
        input.value = '#00ff00'
        input.dispatchEvent(new Event('change'))
      })
    // #00ff00 at the line's full alpha, as Desktop's signed ARGB int.
    await expect
      .poll(async () => (await annotations())[2].raw, { timeout: 5000 })
      .toContain('targetColor=-16711936')

    // Context menu on empty canvas: Image by URL. With no Annotate mode, a
    // right click off every annotation reaches the network menu.
    await page.mouse.click(box.x + 40, box.y + box.height * 0.2, {
      button: 'right',
    })
    await page.locator('[data-testid="context-add-annotation-Image"]').click()
    await page
      .locator('[data-testid="annotation-image-url"]')
      .fill('https://localhost:1/missing.png')
    await page.locator('[data-testid="annotation-image-insert"]').click()
    await expect
      .poll(types, { timeout: 15000 })
      .toEqual(['Shape', 'BoundedText', 'Arrow', 'Image'])

    // The image's properties panel sets brightness; Enter commits it.
    const brightness = page.locator(
      '[data-testid="annotation-prop-brightness"]',
    )
    await brightness.fill('30')
    await brightness.press('Enter')
    await expect
      .poll(async () => (await annotations())[3].raw, { timeout: 5000 })
      .toContain('brightness=30')
    const before = (await annotations()).map((a) => a.raw)
    expect(before[2]).toContain('targetColor=-16711936')
    expect(before[0]).toContain(
      'fillColor=lingrad(0,0;1,0;0,-4144960;1,-16711936)',
    )

    // Export, re-import: every created string comes back unchanged.
    await page.locator('[data-testid="toolbar-data-menu-menu-button"]').click()
    await page.getByRole('menuitem', { name: 'Export' }).click()
    const downloading = page.waitForEvent('download')
    await page
      .getByRole('menuitem', { name: 'Download Network File (.cx2)' })
      .click()
    const download = await downloading
    const file = testInfo.outputPath('created-annotations.cx2')
    await download.saveAs(file)
    await page.keyboard.press('Escape')

    await importNetworkFile(page, file)
    await expect
      .poll(() => getWorkspaceNetworkCount(page), { timeout: 30000 })
      .toBe(2)
    await expect
      .poll(async () => (await annotations()).map((a) => a.raw), {
        timeout: 30000,
      })
      .toEqual(before)
  })

  test('arrow to a node keeps its node across drag, export and re-import', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120000)

    await gotoAndWaitReady(page)
    await importNetworkFile(page, EDIT_CX2)
    await expect
      .poll(() => getWorkspaceNetworkCount(page), { timeout: 30000 })
      .toBe(1)
    await waitForRenderedNetwork(page)

    const box = await page
      .locator('#cy-container')
      .boundingBox({ timeout: 10000 })
    if (box === null) throw new Error('no renderer on screen')

    /** Screen coordinates of the background shape centre and the single node. */
    const targets = async (): Promise<{
      nodeId: string
      nodeModel: [number, number]
      nodeScreen: { x: number; y: number }
      shapeScreen: { x: number; y: number }
    } | null> =>
      page.evaluate(() => {
        const container = document.getElementById('cy-container')
        const canvas = Array.from(
          document.querySelectorAll<HTMLCanvasElement>('#cy-container canvas'),
        ).find((c) => c.style.zIndex === '-1')
        const t = canvas?.getContext('2d')?.getTransform()
        if (container === null || t === undefined) return null
        const rect = container.getBoundingClientRect()
        const ratio = window.devicePixelRatio || 1
        const zoom = t.a / ratio
        const panX = t.e / ratio
        const panY = t.f / ratio
        const toScreen = (mx: number, my: number) => ({
          x: rect.left + mx * zoom + panX,
          y: rect.top + my * zoom + panY,
        })
        const api = (window as unknown as { CyWebApi: any }).CyWebApi
        const current = api.workspace.getCurrentNetworkId()
        if (!current.success) return null
        const networkId = current.data.networkId
        const posRes = api.viewport.getNodePositions(networkId)
        const listRes = api.annotation.listAnnotations(networkId)
        if (!posRes.success || !listRes.success) return null
        const entries = Object.entries(posRes.data.positions) as Array<
          [string, [number, number]]
        >
        const shape = listRes.data.find((a: any) => a.type === 'Shape')
        if (entries.length === 0 || shape === undefined) return null
        const [nodeId, nodeModel] = entries[0]
        const sx = Number(shape.fields.x) + Number(shape.fields.width) / 2
        const sy = Number(shape.fields.y) + Number(shape.fields.height) / 2
        return {
          nodeId,
          nodeModel,
          nodeScreen: toScreen(nodeModel[0], nodeModel[1]),
          shapeScreen: toScreen(sx, sy),
        }
      })

    // Wait for the background shape to paint so the initial fit transform is settled.
    await expect
      .poll(async () => (await canvasSignatures(page))['-1'], {
        timeout: 15000,
      })
      .not.toBe(BLANK_SIGNATURE)

    const annotations = (): Promise<
      { type: string; raw: string; fields: Record<string, unknown> }[]
    > =>
      page.evaluate(() => {
        const api = (window as unknown as { CyWebApi: any }).CyWebApi
        const current = api.workspace.getCurrentNetworkId()
        if (!current.success) return []
        const listed = api.annotation.listAnnotations(current.data.networkId)
        return listed.success ? listed.data : []
      })

    // Create an Arrow from the background shape to the node.
    await page.locator('[data-testid="add-annotation-button"]').click()
    await page.locator('[data-testid="add-annotation-Arrow"]').click()
    await expect(
      page.locator('[data-testid="add-annotation-menu"]'),
    ).toBeHidden()
    await expect(
      page.locator('[data-testid="annotation-create-hint"]'),
    ).toBeVisible()

    const initial = await targets()
    if (initial === null) throw new Error('could not locate shape and node')

    await page.mouse.click(initial.shapeScreen.x, initial.shapeScreen.y)
    const overlay = page.locator('[data-testid="annotation-edit-overlay"]')
    await expect(
      overlay.locator(`rect[data-arrow-source="${EDIT_UUID}"]`),
    ).toBeAttached()
    await page.mouse.click(initial.nodeScreen.x, initial.nodeScreen.y)
    await expect
      .poll(async () => (await annotations()).map((a) => a.type), {
        timeout: 10000,
      })
      .toEqual(['Shape', 'Arrow'])
    expect((await annotations())[1].raw).toContain('targetNode=')

    // Close the properties editor and clear annotation selection before dragging the node.
    await page.locator('[data-testid="annotation-properties-close"]').click()
    await page.mouse.click(box.x + 15, box.y + 15)
    await expect(overlay).toHaveAttribute('data-selected', '')

    // Drag the node to a new position.
    const dragTo = {
      x: initial.nodeScreen.x + 120,
      y: initial.nodeScreen.y - 60,
    }
    await page.mouse.move(initial.nodeScreen.x, initial.nodeScreen.y)
    await page.mouse.down()
    await page.mouse.move(dragTo.x, dragTo.y, { steps: 10 })
    await page.mouse.up()

    // Wait for both the node position and the arrow's saved targetNode to update.
    await expect
      .poll(
        async () => {
          const cur = await targets()
          if (cur === null) return false
          return (
            Math.hypot(
              cur.nodeModel[0] - initial.nodeModel[0],
              cur.nodeModel[1] - initial.nodeModel[1],
            ) > 10
          )
        },
        { timeout: 10000 },
      )
      .toBe(true)

    const moved = await targets()
    if (moved === null) throw new Error('lost node after drag')
    const parseXY = (raw: unknown): [number, number] | null => {
      if (typeof raw !== 'string') return null
      const [x, y] = raw.split(',').map(Number)
      return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null
    }
    await expect
      .poll(
        async () => {
          const arrow = (await annotations()).find((a) => a.type === 'Arrow')
          const xy = parseXY(arrow?.fields['targetNode'])
          if (xy === null) return Infinity
          return Math.hypot(
            xy[0] - moved.nodeModel[0],
            xy[1] - moved.nodeModel[1],
          )
        },
        { timeout: 10000 },
      )
      .toBeLessThan(1e-3)

    // Export to CX2 and re-import as a new network.
    await page.locator('[data-testid="toolbar-data-menu-menu-button"]').click()
    await page.getByRole('menuitem', { name: 'Export' }).click()
    const downloading = page.waitForEvent('download')
    await page
      .getByRole('menuitem', { name: 'Download Network File (.cx2)' })
      .click()
    const download = await downloading
    const file = testInfo.outputPath('node-arrow-moved.cx2')
    await download.saveAs(file)
    await page.keyboard.press('Escape')

    await importNetworkFile(page, file)
    await expect
      .poll(() => getWorkspaceNetworkCount(page), { timeout: 30000 })
      .toBe(2)
    await waitForRenderedNetwork(page)

    const reloaded = await targets()
    if (reloaded === null) throw new Error('lost node after re-import')
    const reloadedArrow = (await annotations()).find((a) => a.type === 'Arrow')
    const reloadedXY = parseXY(reloadedArrow?.fields['targetNode'])
    expect(reloadedXY).not.toBeNull()
    expect(
      Math.hypot(
        reloadedXY![0] - reloaded.nodeModel[0],
        reloadedXY![1] - reloaded.nodeModel[1],
      ),
    ).toBeLessThan(1e-3)

    // The foreground annotation canvas (z-index 1) holds only the Arrow; it
    // must be painted after reload, not blank.
    await expect
      .poll(async () => (await canvasSignatures(page))['1'], { timeout: 10000 })
      .not.toBe(BLANK_SIGNATURE)
  })

  // The arrow used to keep a `targetNode` no node was at, so it stayed
  // in the list and the file but was not drawn.
  test('arrow to a deleted node stays drawn as a point arrow, and undo puts it back on the node', async ({
    page,
  }) => {
    test.setTimeout(120000)

    await gotoAndWaitReady(page)
    await importNetworkFile(page, EDIT_CX2)
    await expect
      .poll(() => getWorkspaceNetworkCount(page), { timeout: 30000 })
      .toBe(1)
    await waitForRenderedNetwork(page)

    // An arrow on the foreground canvas from the background shape to the node.
    const added = await page.evaluate((shapeUuid) => {
      const api = (window as unknown as { CyWebApi: any }).CyWebApi
      const current = api.workspace.getCurrentNetworkId()
      if (!current.success) return undefined
      const networkId = current.data.networkId
      const positions = api.viewport.getNodePositions(networkId)
      if (!positions.success) return undefined
      const [nodeId, at] = Object.entries(positions.data.positions)[0] as [
        string,
        [number, number],
      ]
      const arrow = api.annotation.addAnnotation(networkId, {
        type: 'Arrow',
        canvas: 'foreground',
        fields: {
          name: 'To node',
          x: 0,
          y: 0,
          sourceAnnotation: shapeUuid,
          targetNode: `${at[0]},${at[1]}`,
        },
      })
      return arrow.success
        ? { networkId, nodeId, at: `${at[0]},${at[1]}` }
        : undefined
    }, EDIT_UUID)
    if (added === undefined) throw new Error('could not add the arrow')

    const arrowTarget = (): Promise<{ node: unknown; point: unknown }> =>
      page.evaluate((networkId) => {
        const api = (window as unknown as { CyWebApi: any }).CyWebApi
        const listed = api.annotation.listAnnotations(networkId)
        const arrow = listed.success
          ? listed.data.find((a: any) => a.type === 'Arrow')
          : undefined
        return {
          node: arrow?.fields.targetNode ?? null,
          point: arrow?.fields.targetPoint ?? null,
        }
      }, added.networkId)

    /** Whether the foreground annotation canvas (z-index 1) has any pixel. */
    const arrowDrawn = async (): Promise<boolean> =>
      Object.entries(await canvasSignatures(page)).some(
        ([key, signature]) =>
          key.startsWith('1#') && signature !== BLANK_SIGNATURE,
      )

    await expect.poll(arrowTarget).toEqual({ node: added.at, point: null })
    await expect.poll(arrowDrawn, { timeout: 10000 }).toBe(true)

    // Select the node and delete it with the Delete key.
    const box = await page
      .locator('#cy-container')
      .boundingBox({ timeout: 10000 })
    if (box === null) throw new Error('no renderer on screen')
    await page.mouse.click(box.x + 15, box.y + 15)
    await page.evaluate(({ networkId, nodeId }) => {
      const api = (window as unknown as { CyWebApi: any }).CyWebApi
      api.selection.exclusiveSelect(networkId, [nodeId], [])
    }, added)
    await page.keyboard.press('Delete')

    // The arrow ends on the point the node was at, and still draws.
    await expect.poll(arrowTarget).toEqual({ node: null, point: added.at })
    await expect.poll(arrowDrawn, { timeout: 10000 }).toBe(true)

    // One undo brings the node back with the arrow on it.
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(arrowTarget).toEqual({ node: added.at, point: null })
    await expect
      .poll(() =>
        page.evaluate(({ networkId, nodeId }) => {
          const api = (window as unknown as { CyWebApi: any }).CyWebApi
          const positions = api.viewport.getNodePositions(networkId)
          return positions.success && nodeId in positions.data.positions
        }, added),
      )
      .toBe(true)
    await expect.poll(arrowDrawn, { timeout: 10000 }).toBe(true)
  })
})
