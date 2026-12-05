import type { Core } from 'cytoscape'

import type { RendererOverride } from './rendererOverride'

/**
 * Whether a network of `elementCount` nodes and edges draws with
 * Cytoscape.js's WebGL renderer: when `minElements` is set, above 0, and
 * reached.
 *
 * The app reads `minElements` from config.json's `webglMinElements`
 * (10,000 in the committed config; unset in `defaultAppConfig`). On the
 * canvas renderer every mouse move runs a hit test over every element,
 * about 370 ms at 100,000 elements; WebGL picks in about 10 ms. WebGL
 * draws dashed edges solid, `tee` arrows as triangles, and node borders
 * and labels differently (Cytoscape.js 3.34), so smaller networks keep the
 * canvas renderer (CyjsRenderer_docs/performance.md).
 *
 * `wasLarge` says the network last met the threshold. It then stays large
 * down to `WEBGL_EXIT_RATIO` of `minElements`. Switching renderers recreates
 * the instance, so without this band one add and its undo at the threshold
 * swapped renderers twice.
 *
 * `override` (the debug badge's Renderer menu, debug mode only) forces one
 * renderer for every network; `auto` applies the threshold. `zoom` applies the threshold, then
 * keeps the canvas renderer while `zoomedIn` (zoomRenderer.ts).
 */
export const usesWebgl = (
  elementCount: number,
  minElements: number | undefined,
  override: RendererOverride = 'auto',
  zoomedIn: boolean = false,
  wasLarge: boolean = false,
): boolean => {
  if (override === 'webgl') return true
  if (override === 'canvas') return false
  const large = isLargeNetwork(elementCount, minElements, wasLarge)
  return override === 'zoom' ? large && !zoomedIn : large
}

/** A large network stays large until it drops below this share of the threshold. */
export const WEBGL_EXIT_RATIO = 0.9

/**
 * Whether `elementCount` meets the WebGL threshold `minElements`: reaches it,
 * or, when `wasLarge`, stays at or above `WEBGL_EXIT_RATIO` of it.
 */
export const isLargeNetwork = (
  elementCount: number,
  minElements: number | undefined,
  wasLarge: boolean,
): boolean => {
  if (minElements === undefined || minElements <= 0) return false
  const floor = wasLarge ? minElements * WEBGL_EXIT_RATIO : minElements
  return elementCount >= floor
}

/**
 * Release the WebGL context of `cy`'s WebGL canvas, if it has one.
 *
 * A browser keeps about 16 WebGL contexts and drops the oldest past that,
 * and a destroyed instance's context stays until garbage collection. Two
 * cases reach the limit without this:
 *
 * - Every WebGL instance holds a context. Call before `cy.destroy()`.
 * - Once one instance has used WebGL, Cytoscape.js 3.34 gives every later
 *   instance a WebGL canvas too (its constructor sets the shared
 *   `CanvasRenderer.prototype.CANVAS_LAYERS` to 4), which it never draws
 *   on. Call right after creating an instance without WebGL.
 */
export const releaseWebglContext = (cy: Core): void => {
  cy.container()
    ?.querySelectorAll<HTMLCanvasElement>('canvas[data-id$="-webgl"]')
    .forEach((canvas) => {
      canvas
        .getContext('webgl2')
        ?.getExtension('WEBGL_lose_context')
        ?.loseContext()
    })
}
