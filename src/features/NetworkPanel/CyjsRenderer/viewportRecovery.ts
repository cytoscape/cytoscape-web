/**
 * Local recovery from off-screen layouts.
 *
 * When another tab re-runs a layout, node coordinates can move far enough that a
 * tab holding its own pan/zoom ends up looking at blank canvas. The earlier fix
 * broadcast a `FIT_NETWORK` message that made every other tab discard its saved
 * viewport, so that a later effect would incidentally call `cy.fit()`. That had
 * three problems: it fired on every `updateNodePositions` (undo/redo, the
 * scaling slider) so it repeatedly yanked other tabs' cameras; it depended on
 * the message arriving before the position data on a separate channel; and it
 * threw away a deliberate zoom even when the graph was still perfectly visible.
 *
 * Each tab decides for itself instead: keep the camera unless the graph has left
 * the viewport entirely. No cross-tab message, no ordering contract.
 */

export interface Extent {
  x1: number
  y1: number
  x2: number
  y2: number
}

/** A node position in model coordinates. */
export interface Point {
  readonly x: number
  readonly y: number
}

/** Do two axis-aligned rectangles overlap at all? */
export const intersects = (a: Extent, b: Extent): boolean =>
  a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1

/**
 * The rectangle spanning `points`. Non-finite points are skipped; null when
 * none is finite. Node sizes and labels are not counted, so nothing is
 * measured: one pass over the positions.
 */
export const positionExtent = (points: Iterable<Point>): Extent | null => {
  let x1 = Infinity
  let y1 = Infinity
  let x2 = -Infinity
  let y2 = -Infinity
  for (const { x, y } of points) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      continue
    }
    if (x < x1) x1 = x
    if (x > x2) x2 = x
    if (y < y1) y1 = y
    if (y > y2) y2 = y
  }
  return x1 <= x2 ? { x1, y1, x2, y2 } : null
}

/**
 * True when any node position in `positions` falls inside the current
 * viewport.
 *
 * The graph extent comes from node positions, not
 * `cy.elements().boundingBox()`: that measures every node, edge and label,
 * about 6 s after a restyle at 18k nodes (Q-42). A node whose centre is just
 * off-screen but whose body shows counts as off-screen; the cost is a re-fit.
 *
 * Returns true for an empty graph and whenever the renderer cannot report
 * geometry: the fallback must be "leave the camera alone", since an unwanted fit
 * is more disruptive than a missed one.
 */
export const isGraphVisible = (
  cy: any,
  positions: Iterable<Point>,
): boolean => {
  try {
    if (cy === null || cy === undefined) {
      return true
    }

    const graph = positionExtent(positions)
    if (graph === null) {
      return true
    }
    const viewport = cy.extent() as Extent

    // Every bound matters: a non-finite y would make `intersects` compare NaN,
    // which is always false, and so trigger a spurious re-fit.
    const bounds = [viewport.x1, viewport.x2, viewport.y1, viewport.y2]
    if (!bounds.every((value) => Number.isFinite(value))) {
      return true
    }

    // A hidden canvas (0 x 0) has a zero-area extent and says nothing about
    // what will show. A fit there used to be a no-op; it is now redone when
    // the canvas is shown (useCenterAnchoredResize), which would replace a
    // saved viewport the graph is still visible in.
    if (viewport.x2 <= viewport.x1 || viewport.y2 <= viewport.y1) {
      return true
    }

    // A zero-area graph (single node) has no overlap under a strict test, so
    // pad it to a point-in-rect check.
    const padded: Extent = {
      x1: graph.x1,
      y1: graph.y1,
      x2: graph.x2 === graph.x1 ? graph.x1 + 1 : graph.x2,
      y2: graph.y2 === graph.y1 ? graph.y1 + 1 : graph.y2,
    }

    return intersects(padded, viewport)
  } catch {
    return true
  }
}
