/**
 * The "By zoom" renderer choice (the debug badge's menu › Renderer), a prototype:
 * a network of `webglMinElements` or more draws with WebGL while most of it
 * is on screen, and with the canvas renderer once the user zooms in to a few
 * elements. Off unless chosen in the debug menu; Automatic is unchanged.
 *
 * The switch recreates the Cytoscape.js instance, since the renderer is
 * fixed at creation. CyjsRenderer_docs/renderer-by-zoom.md compares this
 * with a second instance for the visible subgraph, and records the measured
 * cost.
 */

/** Below this share of `webglMinElements` visible, switch to the canvas. */
export const ZOOM_CANVAS_BELOW = 0.25

/** From this share of `webglMinElements` visible, switch back to WebGL. */
export const ZOOM_WEBGL_FROM = 0.5

/** How long the viewport stays still before the visible count is taken. */
export const ZOOM_SWITCH_DELAY_MS = 300

/** User Timing mark set when the choice flips, detail `{ zoomedIn, visible }` */
export const ZOOM_SWITCH_MARK = 'cyweb:renderer-by-zoom:switch'

export interface Extent {
  readonly x1: number
  readonly y1: number
  readonly x2: number
  readonly y2: number
}

/**
 * Whether the view is zoomed in far enough for the canvas renderer, given
 * whether it was (`zoomedIn`) and how many elements are visible.
 *
 * The two bounds differ so that a view near one of them does not switch back
 * and forth: each switch recreates the instance.
 */
export const nextZoomedIn = (
  zoomedIn: boolean,
  visible: number,
  minElements: number | undefined,
): boolean => {
  if (minElements === undefined || minElements <= 0) return false
  return zoomedIn
    ? visible < minElements * ZOOM_WEBGL_FROM
    : visible < minElements * ZOOM_CANVAS_BELOW
}

/**
 * Nodes whose position lies inside `extent` (model coordinates), plus edges
 * with at least one end among them.
 */
export const countVisibleElements = (
  nodes: Iterable<{
    readonly id: string
    readonly x: number
    readonly y: number
  }>,
  edges: Iterable<{ readonly source: string; readonly target: string }>,
  extent: Extent,
): number => {
  const inside = new Set<string>()
  for (const { id, x, y } of nodes) {
    if (x >= extent.x1 && x <= extent.x2 && y >= extent.y1 && y <= extent.y2) {
      inside.add(id)
    }
  }
  let count = inside.size
  for (const { source, target } of edges) {
    if (inside.has(source) || inside.has(target)) count++
  }
  return count
}
