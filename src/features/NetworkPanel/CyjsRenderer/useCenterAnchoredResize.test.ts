import { renderHook } from '@testing-library/react'
import type { Core } from 'cytoscape'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fitToNodePositions, fitToPositions } from './networkFit'
import {
  cancelPendingFit,
  panReferenceSize,
  setPanReferenceSize,
  useCenterAnchoredResize,
} from './useCenterAnchoredResize'

// ── ResizeObserver stub ───────────────────────────────────────────────────────
// jsdom has no ResizeObserver; this one records its instances so a test can
// notify the observed element of a size change.

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = []
  readonly observed: Element[] = []
  disconnected = false

  constructor(private readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.instances.push(this)
  }

  observe(target: Element): void {
    this.observed.push(target)
  }

  unobserve(): void {}

  disconnect(): void {
    this.disconnected = true
  }

  notify(): void {
    this.callback([], this as unknown as ResizeObserver)
  }
}

const latestObserver = (): FakeResizeObserver => {
  const observer = FakeResizeObserver.instances.at(-1)
  if (observer === undefined) throw new Error('No ResizeObserver created')
  return observer
}

// ── Cytoscape.js stand-in ─────────────────────────────────────────────────────
// Like the real instance, it caches the container size: width()/height()
// report the size as of the last resize(), not the container's current size.
// The pan is always relative to that cached size.

interface Size {
  width: number
  height: number
}

const createCy = (
  cached: Size,
  options: { destroyed?: boolean; invalidateSize?: boolean } = {},
) => {
  const container: Size = { ...cached }
  const size: Size = { ...cached }
  const render = vi.fn()
  const refresh = (): void => {
    size.width = container.width
    size.height = container.height
  }
  // Cytoscape.js's own resize: refreshes the cached size, never pans. The hook
  // replaces `resize` on the instance, so tests assert on this one.
  const nativeResize = vi.fn(refresh)
  return {
    container,
    width: vi.fn(() => size.width),
    height: vi.fn(() => size.height),
    resize: nativeResize as () => void,
    nativeResize,
    // Cytoscape.js's internal cache drop, which re-reads the container
    ...(options.invalidateSize === true ? { invalidateSize: refresh } : {}),
    panBy: vi.fn(),
    destroyed: vi.fn(() => options.destroyed === true),
    renderer: vi.fn(() => ({ render })),
    render,
  }
}

type FakeCy = ReturnType<typeof createCy>

const renderWith = (cy: object | null) => {
  const element = document.createElement('div')
  const containerRef = { current: element }
  const result = renderHook(
    ({ instance }) =>
      useCenterAnchoredResize(instance as unknown as Core | null, containerRef),
    { initialProps: { instance: cy } },
  )
  return { ...result, element }
}

/** Change the container's size and deliver the observer notification. */
const resizeTo = (
  cy: Pick<FakeCy, 'container'>,
  width: number,
  height: number,
): void => {
  cy.container.width = width
  cy.container.height = height
  latestObserver().notify()
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('useCenterAnchoredResize', () => {
  beforeEach(() => {
    FakeResizeObserver.instances = []
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('observes the container once the cy instance exists', () => {
    const { element } = renderWith(createCy({ width: 800, height: 600 }))

    expect(latestObserver().observed).toEqual([element])
  })

  it('does nothing before the cy instance exists', () => {
    renderWith(null)

    expect(FakeResizeObserver.instances).toHaveLength(0)
  })

  it('does not pan when the size matches the one cy already has', () => {
    const cy = createCy({ width: 800, height: 600 })
    renderWith(cy)

    latestObserver().notify()

    expect(cy.panBy).not.toHaveBeenCalled()
    expect(cy.render).not.toHaveBeenCalled()
  })

  it('pans by half the width lost when a side panel grows', () => {
    const cy = createCy({ width: 800, height: 600 })
    renderWith(cy)

    resizeTo(cy, 600, 600)

    expect(cy.panBy).toHaveBeenCalledWith({ x: -100, y: 0 })
    // The size must be updated before panning, or the pan is applied against
    // the stale canvas size.
    expect(cy.nativeResize.mock.invocationCallOrder[0]).toBeLessThan(
      cy.panBy.mock.invocationCallOrder[0],
    )
  })

  it('pans by half the height gained when the bottom panel shrinks', () => {
    const cy = createCy({ width: 800, height: 400 })
    renderWith(cy)

    resizeTo(cy, 800, 500)

    expect(cy.panBy).toHaveBeenCalledWith({ x: 0, y: 50 })
  })

  // Regression: a network switch that also opens or closes the right panel
  // (a hierarchy network does both). The new cy instance cached its size — and
  // the saved viewport was restored against it — before the panel moved, so the
  // container had already changed by the observer's first notification. Taking
  // that first notification as the baseline lost the change entirely.
  it('pans for a change that happened before the first notification', () => {
    const cy = createCy({ width: 250, height: 533 })
    cy.container.width = 574
    cy.container.height = 536
    renderWith(cy)

    latestObserver().notify()

    expect(cy.panBy).toHaveBeenCalledWith({ x: 162, y: 1.5 })
  })

  // Regression: Cytoscape.js resizes itself too — its own debounced
  // ResizeObserver, window `resize` and container-style MutationObserver all
  // call cy.resize(). When one of those ran before this hook's observer (a
  // style change on the container right after a network switch), it refreshed
  // the cached size WITHOUT panning, the hook then saw no change, and the view
  // drifted by half the difference on every visit to a hierarchy network.
  it('keeps the center when Cytoscape.js resizes itself', () => {
    const cy = createCy({ width: 800, height: 600 })
    renderWith(cy)
    cy.container.width = 600

    cy.resize()
    latestObserver().notify()

    expect(cy.panBy.mock.calls).toEqual([[{ x: -100, y: 0 }]])
  })

  it('keeps the center without ResizeObserver', () => {
    vi.stubGlobal('ResizeObserver', undefined)
    const cy = createCy({ width: 800, height: 600 })
    renderWith(cy)
    cy.container.width = 600

    cy.resize()

    expect(cy.panBy).toHaveBeenCalledWith({ x: -100, y: 0 })
  })

  it('restores the native resize on unmount', () => {
    const cy = createCy({ width: 800, height: 600 })
    const { unmount } = renderWith(cy)
    expect(cy.resize).not.toBe(cy.nativeResize)

    unmount()

    expect(cy.resize).toBe(cy.nativeResize)
  })

  it('draws synchronously after resizing and panning', () => {
    const cy = createCy({ width: 800, height: 600 })
    renderWith(cy)

    resizeTo(cy, 600, 600)

    // cy.resize() clears the canvases; without a draw in the same callback the
    // browser paints them blank (flicker) until the next animation frame.
    expect(cy.render).toHaveBeenCalledTimes(1)
    expect(cy.panBy.mock.invocationCallOrder[0]).toBeLessThan(
      cy.render.mock.invocationCallOrder[0],
    )
  })

  describe('a resize with no size change', () => {
    // Cytoscape.js resizes itself 100 ms after the hook's observer did. Its
    // notification redraws every element, about a second at 117k elements:
    // each step of a divider drag drew the graph twice.
    it('neither notifies Cytoscape.js nor draws', () => {
      const base = createCy(
        { width: 800, height: 600 },
        { invalidateSize: true },
      )
      const invalidateCoords = vi.fn()
      const cy = Object.assign(base, {
        renderer: vi.fn(() => ({
          render: base.render,
          invalidateContainerClientCoordsCache: invalidateCoords,
        })),
      })
      renderWith(cy)

      resizeTo(cy, 600, 600)
      expect(cy.nativeResize).toHaveBeenCalledTimes(1)
      expect(cy.render).toHaveBeenCalledTimes(1)

      // Cytoscape.js's own debounced resize, at the same size
      cy.resize()

      expect(cy.nativeResize).toHaveBeenCalledTimes(1)
      expect(cy.render).toHaveBeenCalledTimes(1)
      expect(cy.panBy).toHaveBeenCalledTimes(1)
      // The container may have moved on the page without changing size
      expect(invalidateCoords).toHaveBeenCalledTimes(1)
    })
  })

  it('still pans when the instance has no renderer', () => {
    const cy = {
      ...createCy({ width: 800, height: 600 }),
      renderer: vi.fn(() => undefined),
    }
    renderWith(cy)

    expect(() => resizeTo(cy, 600, 600)).not.toThrow()

    expect(cy.panBy).toHaveBeenCalledWith({ x: -100, y: 0 })
  })

  it('accumulates relative to the previous size across a drag', () => {
    const cy = createCy({ width: 800, height: 600 })
    renderWith(cy)

    resizeTo(cy, 790, 600)
    resizeTo(cy, 760, 590)

    expect(cy.panBy.mock.calls).toEqual([
      [{ x: -5, y: 0 }],
      [{ x: -15, y: -5 }],
    ])
  })

  it('does not pan when a hidden container comes back at the same size', () => {
    const cy = createCy({ width: 800, height: 600 })
    renderWith(cy)

    resizeTo(cy, 0, 0)
    resizeTo(cy, 800, 600)

    expect(cy.panBy).not.toHaveBeenCalled()
  })

  it('measures from the last visible size when cy was resized while hidden', () => {
    const cy = createCy({ width: 800, height: 600 })
    renderWith(cy)

    // Hidden: cy now caches 0 x 0, which is no baseline for the next change.
    resizeTo(cy, 0, 0)
    resizeTo(cy, 700, 600)

    expect(cy.panBy.mock.calls).toEqual([[{ x: -50, y: 0 }]])
  })

  it('does not touch a destroyed cy instance', () => {
    const cy = createCy({ width: 800, height: 600 }, { destroyed: true })
    renderWith(cy)

    resizeTo(cy, 600, 600)

    expect(cy.nativeResize).not.toHaveBeenCalled()
    expect(cy.panBy).not.toHaveBeenCalled()
  })

  it('disconnects on unmount', () => {
    const { unmount } = renderWith(createCy({ width: 800, height: 600 }))
    const observer = latestObserver()

    unmount()

    expect(observer.disconnected).toBe(true)
  })

  it('observes again for a new cy instance, measured from its own size', () => {
    const first = createCy({ width: 800, height: 600 })
    const second = createCy({ width: 600, height: 600 })
    const { rerender } = renderWith(first)
    const firstObserver = latestObserver()

    rerender({ instance: second })
    const secondObserver = latestObserver()
    secondObserver.notify()

    expect(firstObserver.disconnected).toBe(true)
    expect(secondObserver).not.toBe(firstObserver)
    expect(second.panBy).not.toHaveBeenCalled()
  })

  it('is a no-op where ResizeObserver is unavailable', () => {
    vi.stubGlobal('ResizeObserver', undefined)

    expect(() =>
      renderWith(createCy({ width: 800, height: 600 })),
    ).not.toThrow()
  })

  describe('pan reference size', () => {
    const asCore = (cy: FakeCy): Core => cy as unknown as Core

    it('is the cached size while the container is visible', () => {
      const cy = createCy({ width: 800, height: 600 })
      renderWith(cy)

      expect(panReferenceSize(asCore(cy))).toEqual({ width: 800, height: 600 })
    })

    it('is the last visible size while the container is hidden', () => {
      const cy = createCy({ width: 800, height: 600 })
      renderWith(cy)

      resizeTo(cy, 0, 0)

      expect(panReferenceSize(asCore(cy))).toEqual({ width: 800, height: 600 })
    })

    it('is unknown for an instance that has never been visible', () => {
      const cy = createCy({ width: 0, height: 0 })
      renderWith(cy)

      expect(panReferenceSize(asCore(cy))).toBeNull()
    })

    // Regression: a network restored while its tab was hidden (Cell View
    // selected) kept a pan that belonged to the saved size, but the instance
    // had never been visible, so the first show did not re-center it.
    it('re-centers from a size set while hidden when first shown', () => {
      const cy = createCy({ width: 0, height: 0 })
      renderWith(cy)

      setPanReferenceSize(asCore(cy), { width: 568, height: 534 })
      resizeTo(cy, 250, 493)

      expect(cy.panBy).toHaveBeenCalledWith({ x: -159, y: -20.5 })
    })

    it('reports a size set while hidden until the container is shown', () => {
      const cy = createCy({ width: 0, height: 0 })
      renderWith(cy)

      setPanReferenceSize(asCore(cy), { width: 568, height: 534 })

      expect(panReferenceSize(asCore(cy))).toEqual({ width: 568, height: 534 })
    })

    it.each([
      ['infinite', Number.POSITIVE_INFINITY],
      ['NaN', Number.NaN],
      ['zero', 0],
      ['negative', -10],
    ])('ignores a %s size set while hidden', (_label, bad) => {
      const cy = createCy({ width: 0, height: 0 })
      renderWith(cy)

      setPanReferenceSize(asCore(cy), { width: bad, height: 534 })
      resizeTo(cy, 250, 493)

      expect(panReferenceSize(asCore(cy))).toEqual({ width: 250, height: 493 })
      expect(cy.panBy).not.toHaveBeenCalled()
    })

    it('ignores a size set while visible: the cached size is the reference', () => {
      const cy = createCy({ width: 800, height: 600 })
      renderWith(cy)

      setPanReferenceSize(asCore(cy), { width: 568, height: 534 })
      resizeTo(cy, 700, 600)

      expect(panReferenceSize(asCore(cy))).toEqual({ width: 700, height: 600 })
      expect(cy.panBy).toHaveBeenCalledWith({ x: -50, y: 0 })
    })
  })

  describe('re-fit after a fit on a canvas that was not laid out', () => {
    // The bug (#viewportTrace): a tab reloaded in the background laid the
    // canvas out 24 px wide, fit() zoomed to fit those 24 px, and the canvas
    // growing back only panned, leaving the network a speck.

    /** createCy plus a camera and a fit whose zoom depends on the size. */
    const createFittableCy = (cached: Size) => {
      const cy = createCy(cached)
      const camera = { zoom: 1, pan: { x: 0, y: 0 } }
      // Like Cytoscape.js: a fit on a 0 x 0 canvas does nothing.
      const nativeFit = vi.fn((..._args: unknown[]) => {
        const width = cy.width()
        const height = cy.height()
        if (width > 0 && height > 0) {
          camera.zoom = width / 100
          camera.pan = { x: width / 2, y: height / 2 }
        }
      })
      const fake = Object.assign(cy, {
        fit: nativeFit as (...args: unknown[]) => void,
        nativeFit,
        zoom: vi.fn((level?: number) => {
          if (level !== undefined) camera.zoom = level
          return camera.zoom
        }),
        pan: vi.fn(() => ({ ...camera.pan })),
        panBy: vi.fn(({ x, y }: { x: number; y: number }) => {
          camera.pan = { x: camera.pan.x + x, y: camera.pan.y + y }
        }),
        viewport: vi.fn(
          (next: { zoom: number; pan: { x: number; y: number } }) => {
            camera.zoom = next.zoom
            camera.pan = { ...next.pan }
          },
        ),
        minZoom: () => 1e-50,
        maxZoom: () => 1e50,
        camera,
      })
      return fake
    }

    it('fits again once a canvas fitted at 24 px gets its real size', () => {
      const cy = createFittableCy({ width: 24, height: 665 })
      renderWith(cy)

      cy.fit()
      expect(cy.camera.zoom).toBeCloseTo(0.24)

      resizeTo(cy, 800, 665)

      expect(cy.nativeFit).toHaveBeenCalledTimes(2)
      expect(cy.camera.zoom).toBe(8)
      expect(cy.camera.pan).toEqual({ x: 400, y: 332.5 })
      expect(cy.panBy).not.toHaveBeenCalled()
      expect(cy.render).toHaveBeenCalled()
    })

    it('fits again when a fit made while hidden (0 x 0) is shown', () => {
      const cy = createFittableCy({ width: 800, height: 600 })
      renderWith(cy)
      resizeTo(cy, 0, 0)

      cy.fit()
      resizeTo(cy, 800, 600)

      expect(cy.nativeFit).toHaveBeenCalledTimes(2)
      expect(cy.camera.zoom).toBe(8)
    })

    it('replays the arguments of the fit it redoes', () => {
      const cy = createFittableCy({ width: 24, height: 665 })
      renderWith(cy)

      cy.fit('selected', 20)
      resizeTo(cy, 800, 665)

      expect(cy.nativeFit).toHaveBeenLastCalledWith('selected', 20)
    })

    it('keeps fitting while the canvas is still too small to show anything', () => {
      const cy = createFittableCy({ width: 24, height: 665 })
      renderWith(cy)

      cy.fit()
      resizeTo(cy, 40, 665)
      resizeTo(cy, 800, 665)

      expect(cy.nativeFit).toHaveBeenCalledTimes(3)
      expect(cy.camera.zoom).toBe(8)
    })

    it('fits again only once: later resizes keep the center', () => {
      const cy = createFittableCy({ width: 24, height: 665 })
      renderWith(cy)

      cy.fit()
      resizeTo(cy, 800, 665)
      resizeTo(cy, 600, 665)

      expect(cy.nativeFit).toHaveBeenCalledTimes(2)
      expect(cy.panBy).toHaveBeenCalledWith({ x: -100, y: 0 })
      expect(cy.camera.zoom).toBe(8)
    })

    it('does not fit again after a fit on a canvas of real size', () => {
      const cy = createFittableCy({ width: 800, height: 600 })
      renderWith(cy)

      cy.fit()
      resizeTo(cy, 600, 600)

      expect(cy.nativeFit).toHaveBeenCalledTimes(1)
      expect(cy.panBy).toHaveBeenCalledWith({ x: -100, y: 0 })
    })

    it('does not override a camera changed after the small fit', () => {
      const cy = createFittableCy({ width: 24, height: 665 })
      renderWith(cy)

      cy.fit()
      // e.g. a saved viewport restored for another network
      cy.zoom(3)
      resizeTo(cy, 800, 665)

      expect(cy.nativeFit).toHaveBeenCalledTimes(1)
      expect(cy.camera.zoom).toBe(3)
      expect(cy.panBy).toHaveBeenCalledWith({ x: 388, y: 0 })
    })

    it('does not fit again after the pending fit is cancelled', () => {
      // renderNetwork cancels it when it swaps networks: a restored camera
      // equal to the fitted one must not be fitted again for the new network.
      const cy = createFittableCy({ width: 24, height: 665 })
      renderWith(cy)

      cy.fit()
      cancelPendingFit(cy as unknown as Core)
      resizeTo(cy, 800, 665)

      expect(cy.nativeFit).toHaveBeenCalledTimes(1)
      expect(cy.panBy).toHaveBeenCalledWith({ x: 388, y: 0 })
    })

    describe('position fits (a framed load, an edit)', () => {
      // Two nodes 100 x 100 apart; fitted with the 30 px padding on 800 x 600
      // the zoom is min(740, 540) / 100 and the midpoint (50, 50) is centered.
      const nodes = [
        {
          group: 'nodes' as const,
          data: { id: 'a' },
          position: { x: 0, y: 0 },
        },
        {
          group: 'nodes' as const,
          data: { id: 'b' },
          position: { x: 100, y: 100 },
        },
      ]
      const fitted = { zoom: 5.4, pan: { x: 400 - 270, y: 300 - 270 } }
      const asCore = (cy: object): Core => cy as unknown as Core

      it.each([
        [24, 24],
        [0, 0],
      ])(
        'fits the nodes once a %i x %i canvas gets its real size',
        (width, height) => {
          const cy = createFittableCy({ width: 800, height: 600 })
          renderWith(cy)
          resizeTo(cy, width, height)

          expect(fitToNodePositions(asCore(cy), nodes)).toBe(true)
          resizeTo(cy, 800, 600)

          expect(cy.camera.zoom).toBeCloseTo(fitted.zoom)
          expect(cy.camera.pan.x).toBeCloseTo(fitted.pan.x)
          expect(cy.camera.pan.y).toBeCloseTo(fitted.pan.y)
          // Positions only: no element is measured
          expect(cy.nativeFit).not.toHaveBeenCalled()
          expect(cy.render).toHaveBeenCalled()
        },
      )

      it('does not fit again after the camera moved', () => {
        const cy = createFittableCy({ width: 24, height: 24 })
        renderWith(cy)

        fitToNodePositions(asCore(cy), nodes)
        cy.zoom(3)
        resizeTo(cy, 800, 600)

        expect(cy.viewport).not.toHaveBeenCalled()
        expect(cy.camera.zoom).toBe(3)
        expect(cy.panBy).toHaveBeenCalled()
      })

      it('does not fit again after the pending fit is cancelled', () => {
        const cy = createFittableCy({ width: 24, height: 24 })
        renderWith(cy)

        fitToNodePositions(asCore(cy), nodes)
        cancelPendingFit(asCore(cy))
        resizeTo(cy, 800, 600)

        expect(cy.viewport).not.toHaveBeenCalled()
      })

      it('fits positions an edit left on a hidden canvas', () => {
        const cy = createFittableCy({ width: 0, height: 0 })
        renderWith(cy)

        expect(
          fitToPositions(
            asCore(cy),
            nodes.map((node) => node.position),
          ),
        ).toBe(true)
        resizeTo(cy, 800, 600)

        expect(cy.camera.zoom).toBeCloseTo(fitted.zoom)
      })

      it('redoes the same target, annotations included', () => {
        const cy = createFittableCy({ width: 0, height: 0 })
        renderWith(cy)
        const annotation = { x: 300, y: 0, width: 100, height: 100 }

        fitToNodePositions(asCore(cy), nodes, 30, () => annotation)
        resizeTo(cy, 800, 600)

        // Target 0..400 x 0..100: min(740 / 400, 540 / 100) = 1.85
        expect(cy.camera.zoom).toBeCloseTo(1.85)
        expect(cy.camera.pan.x).toBeCloseTo(400 - 1.85 * 200)
        expect(cy.camera.pan.y).toBeCloseTo(300 - 1.85 * 50)
      })
    })

    it('restores the native fit on unmount', () => {
      const cy = createFittableCy({ width: 800, height: 600 })
      const { unmount } = renderWith(cy)
      expect(cy.fit).not.toBe(cy.nativeFit)

      unmount()

      expect(cy.fit).toBe(cy.nativeFit)
    })
  })
})
