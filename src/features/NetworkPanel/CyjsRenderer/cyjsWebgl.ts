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
 * `override` (the debug badge's Renderer menu, debug mode only) forces one
 * renderer for every
 * network; `auto` applies the threshold. `zoom` applies the threshold, then
 * keeps the canvas renderer while `zoomedIn` (zoomRenderer.ts).
 */
export const usesWebgl = (
  elementCount: number,
  minElements: number | undefined,
  override: RendererOverride = 'auto',
  zoomedIn: boolean = false,
): boolean => {
  if (override === 'webgl') return true
  if (override === 'canvas') return false
  const large =
    minElements !== undefined && minElements > 0 && elementCount >= minElements
  return override === 'zoom' ? large && !zoomedIn : large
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
