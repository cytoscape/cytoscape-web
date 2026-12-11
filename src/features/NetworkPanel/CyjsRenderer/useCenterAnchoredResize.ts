// src/features/NetworkPanel/CyjsRenderer/useCenterAnchoredResize.ts
//
// Keeps the graph point at the center of the canvas fixed when the canvas is
// resized — the way Cytoscape Desktop's Ding renderer behaves when a docked
// panel is resized (Ding's NetworkTransform stores the viewport as a center in
// network coordinates, so a resize only changes the width/height around it).
//
// Cytoscape.js anchors the viewport at the container's top-left corner instead:
// its own resize handling only calls cy.resize(), leaving the pan untouched. So
// growing the right or bottom panel covers the graph, and growing the left
// panel drags the graph along by the full amount. Panning by half the size
// change after each resize restores the center:
//
//   left panel grows by d  → container left edge moves +d, pan -d/2 → graph +d/2
//   right panel grows by d → container width -d,           pan -d/2 → graph -d/2
//   bottom panel grows by d → container height -d,         pan -d/2 → graph up d/2
//
// Keeping the zoom is wrong in one case: a fit made while the canvas was not
// laid out. A tab reloaded in the background gets no ResizeObserver callbacks,
// so the split panes stay at their minimum and the canvas is ~24 px wide (or
// 0 x 0). A fit there zooms the network down to 24 px, and keeping that zoom
// when the canvas grows to its real size left the network a speck. Such a fit
// is redone at the real size instead, unless the camera has changed since.

import type { Core } from 'cytoscape'
import { RefObject, useEffect } from 'react'

interface Size {
  width: number
  height: number
}

/** The part of Cytoscape.js's (untyped) renderer this hook draws through. */
interface SyncRenderer {
  render?: () => void
  /** Forgets the container's cached page position, used for pointer events. */
  invalidateContainerClientCoordsCache?: () => void
}

/**
 * Draws the graph synchronously.
 *
 * `cy.resize()` sets the canvases' width/height, which clears them at once,
 * while Cytoscape.js only redraws on its next animation frame. A
 * ResizeObserver callback runs after this frame's animation-frame callbacks and
 * before the paint, so without this the browser paints a blank canvas on every
 * step of a divider drag — visible as flicker. `cy.forceRender()` does not help:
 * it only schedules the next frame too.
 */
const renderNow = (cy: Core): void => {
  rendererOf(cy)?.render?.()
}

const rendererOf = (cy: Core): SyncRenderer | undefined =>
  (cy as Core & { renderer?: () => SyncRenderer | undefined }).renderer?.()

/**
 * True when the container still has `before`, the size cy had cached. Re-reads
 * the size through Cytoscape.js's own (internal) invalidateSize, so cy caches
 * the current size afterwards; false when the instance has no invalidateSize.
 */
const isSizeUnchanged = (cy: Core, before: Size | null): boolean => {
  const invalidateSize = (cy as Core & { invalidateSize?: () => void })
    .invalidateSize
  if (before === null || typeof invalidateSize !== 'function') {
    return false
  }
  invalidateSize.call(cy)
  const after = cachedSize(cy)
  return (
    after !== null &&
    before.width === after.width &&
    before.height === after.height
  )
}

/** The size cy has cached — the one its pan is relative to — or null if 0. */
const cachedSize = (cy: Core): Size | null => {
  const width = cy.width()
  const height = cy.height()
  return width > 0 && height > 0 ? { width, height } : null
}

type Resize = () => Core
type Fit = Core['fit']

/**
 * Below this many pixels in either dimension the canvas is taken to be not
 * laid out yet (Allotment's 30 px pane minimum, minus borders, is 24 px), and a
 * fit made there is redone once it is.
 */
export const MIN_FIT_SIZE = 50

const isLaidOut = (size: Size | null): size is Size =>
  size !== null && size.width >= MIN_FIT_SIZE && size.height >= MIN_FIT_SIZE

/** A fit made on a canvas that was not laid out, and the camera it left. */
interface PendingFit {
  /** Makes the fit again, and records it again through recordFit. */
  readonly redo: () => void
  readonly zoom: number
  readonly pan: { x: number; y: number }
}

const pendingFits = new WeakMap<Core, PendingFit>()

/**
 * Records a fit just made on `cy`. A fit made while the canvas is below
 * MIN_FIT_SIZE is redone with `redo` on the first resize to a laid-out size,
 * as long as the camera is still the one it left. A fit on a laid-out canvas
 * replaces any fit waiting to be redone.
 *
 * The cy.fit() wrapper calls this. A fit that sets the viewport itself (the
 * node-position fits in framedLoad.ts) calls it too, even when the canvas was
 * too small for it to change the camera. Returns true when the fit is waiting
 * to be redone.
 */
export const recordFit = (cy: Core, redo: () => void): boolean => {
  if (isLaidOut(cachedSize(cy))) {
    pendingFits.delete(cy)
    return false
  }
  const pan = cy.pan()
  pendingFits.set(cy, { redo, zoom: cy.zoom(), pan: { x: pan.x, y: pan.y } })
  return true
}

/** True while a fit made on a canvas not laid out waits to be redone. */
export const hasPendingFit = (cy: Core): boolean => pendingFits.has(cy)

/**
 * Forget a fit waiting to be redone. renderNetwork calls this when it puts
 * another network on the instance: a restored camera that happens to equal the
 * fitted one would otherwise be fitted again for the wrong network.
 */
export const cancelPendingFit = (cy: Core): void => {
  pendingFits.delete(cy)
}

/** True while the camera is still the one the pending fit left. */
const isCameraUnchanged = (cy: Core, pending: PendingFit): boolean => {
  const pan = cy.pan()
  return (
    cy.zoom() === pending.zoom &&
    pan.x === pending.pan.x &&
    pan.y === pending.pan.y
  )
}

/**
 * Per instance: the last size the pan was relative to while the container was
 * visible. It is the baseline while the container is hidden (0 x 0), when cy's
 * cached size says nothing about the pan.
 */
const lastVisibleSizes = new WeakMap<Core, Size>()

/**
 * The canvas size the current pan is relative to: the size cy has cached, or
 * — while the container is hidden — the last visible size. Null for an
 * instance that has never been visible and was given no size.
 *
 * Record this with a saved viewport: a pan saved while hidden is still
 * relative to that size, not to the hidden 0 x 0.
 */
export const panReferenceSize = (cy: Core): Size | null =>
  cachedSize(cy) ?? lastVisibleSizes.get(cy) ?? null

/**
 * Declare the size a pan set while the container is hidden is relative to —
 * e.g. a saved viewport restored into a hidden tab, which cannot be adjusted to
 * a 0 x 0 canvas. When the container is first shown, the pan is shifted by
 * half the difference like any other resize. Ignored while visible: then cy's
 * cached size is the reference.
 */
export const setPanReferenceSize = (cy: Core, size: Size): void => {
  const usable = (value: number): boolean => Number.isFinite(value) && value > 0
  if (cachedSize(cy) === null && usable(size.width) && usable(size.height)) {
    lastVisibleSizes.set(cy, { width: size.width, height: size.height })
  }
}

/**
 * Makes every `cy.resize()` on this instance keep the center fixed, and returns
 * a function that undoes it.
 *
 * Wrapping the method, rather than only reacting to this hook's own observer,
 * is what makes it hold: Cytoscape.js also resizes itself — from its own
 * debounced ResizeObserver, window `resize` and container-style
 * MutationObserver — and whichever call comes first refreshes the cached size.
 * One that refreshed it without panning left the pan relative to the old size
 * with nothing left for this hook to correct, so the view drifted.
 *
 * The change is measured against the size cy had CACHED before the call, which
 * is what the pan is relative to (`cy.fit()` and a saved-viewport restore both
 * compute with it), and the new size is read back from cy afterwards, so both
 * sides are Cytoscape.js's own measurement. While the container is hidden
 * (0 x 0, e.g. an inactive tab) nothing is panned, and the last visible size —
 * or one declared with setPanReferenceSize — is the baseline for when it is
 * shown again.
 *
 * It also wraps `cy.fit()`: a fit made while the canvas is below MIN_FIT_SIZE
 * (not laid out yet) is redone, with the same arguments, on each resize until
 * the canvas is laid out, as long as nothing has moved the camera since. A
 * position fit records its own redo through recordFit.
 */
const installCenterAnchoredResize = (cy: Core): (() => void) => {
  const target = cy as Core & { resize: Resize; fit: Fit }
  const hadOwnResize = Object.prototype.hasOwnProperty.call(target, 'resize')
  const nativeResize = target.resize
  const hadOwnFit = Object.prototype.hasOwnProperty.call(target, 'fit')
  const nativeFit = target.fit
  let installed = true
  const initial = cachedSize(cy)
  if (initial !== null) {
    lastVisibleSizes.set(cy, initial)
  }

  target.resize = function centerAnchoredResize(): Core {
    if (cy.destroyed()) {
      return nativeResize.call(cy)
    }

    // Cytoscape.js resizes itself 100 ms after the last size change it saw,
    // after this hook's observer already did. Its 'resize' notification
    // redraws every element, about a second at 117k elements, so each step
    // of a divider drag drew the graph twice. With no size change only the
    // container's page position is refreshed.
    const before = panReferenceSize(cy)
    if (!pendingFits.has(cy) && isSizeUnchanged(cy, cachedSize(cy))) {
      rendererOf(cy)?.invalidateContainerClientCoordsCache?.()
      return cy
    }
    nativeResize.call(cy)
    const after = cachedSize(cy)
    if (after === null) {
      return cy
    }
    lastVisibleSizes.set(cy, after)

    const pending = pendingFits.get(cy)
    if (pending !== undefined) {
      if (isCameraUnchanged(cy, pending)) {
        // The redo records the fit again if the canvas is still not laid out,
        // and clears it once it is.
        pending.redo()
        renderNow(cy)
        return cy
      }
      pendingFits.delete(cy)
    }

    if (before === null) {
      return cy
    }

    const dx = (after.width - before.width) / 2
    const dy = (after.height - before.height) / 2
    if (dx !== 0 || dy !== 0) {
      cy.panBy({ x: dx, y: dy })
      renderNow(cy)
    }
    return cy
  }

  const centerAnchoredFit = function centerAnchoredFit(
    ...args: Parameters<Fit>
  ): Core {
    const result = nativeFit.apply(cy, args)
    if (!installed || cy.destroyed()) {
      return result
    }
    // Through target.fit, so another wrapper on top (viewportTrace) sees it
    recordFit(cy, () => target.fit(...args))
    return result
  }
  target.fit = centerAnchoredFit

  return () => {
    installed = false
    pendingFits.delete(cy)
    if (hadOwnResize) {
      target.resize = nativeResize
    } else {
      delete (target as Partial<typeof target>).resize
    }
    // Another wrapper (viewportTrace) may sit on top of this one: leave it in
    // place; this one now passes straight through.
    if (target.fit === centerAnchoredFit) {
      if (hadOwnFit) {
        target.fit = nativeFit
      } else {
        delete (target as Partial<typeof target>).fit
      }
    }
  }
}

/**
 * Keeps the Cytoscape.js viewport centered whenever its container changes size.
 *
 * Every `cy.resize()` on the instance keeps the center (see
 * installCenterAnchoredResize). A ResizeObserver on the container calls it as
 * soon as the size changes, rather than waiting for Cytoscape.js's own
 * debounced (100 ms) resize, so the graph tracks a divider drag smoothly.
 *
 * @param cy - The Cytoscape.js instance, or null before it is created
 * @param containerRef - The element Cytoscape.js renders into
 */
export const useCenterAnchoredResize = (
  cy: Core | null,
  containerRef: RefObject<HTMLElement | null>,
): void => {
  useEffect(() => {
    if (cy === null) {
      return
    }
    const uninstall = installCenterAnchoredResize(cy)

    const container = containerRef.current
    if (container === null || typeof ResizeObserver === 'undefined') {
      return uninstall
    }

    const observer = new ResizeObserver(() => {
      if (!cy.destroyed()) {
        cy.resize()
      }
    })
    observer.observe(container)

    return () => {
      observer.disconnect()
      uninstall()
    }
  }, [cy, containerRef])
}
