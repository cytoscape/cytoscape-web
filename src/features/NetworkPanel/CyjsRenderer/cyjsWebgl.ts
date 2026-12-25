import Cytoscape, { type Core, type CytoscapeOptions } from 'cytoscape'
import { useSyncExternalStore } from 'react'

import { logUi } from '@/debug'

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
 * renderer for every network; `auto` applies the threshold.
 *
 * Whether the browser can do it is asked separately, once a network needs it
 * (`useWebglAvailable`).
 */
export const usesWebgl = (
  elementCount: number,
  minElements: number | undefined,
  override: RendererOverride = 'auto',
  wasLarge: boolean = false,
): boolean => {
  if (override === 'webgl') return true
  if (override === 'canvas') return false
  return isLargeNetwork(elementCount, minElements, wasLarge)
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
  webglCanvases(cy).forEach((canvas) => {
    releasedCanvases.add(canvas)
    canvas
      .getContext('webgl2')
      ?.getExtension('WEBGL_lose_context')
      ?.loseContext()
  })
}

const webglCanvases = (cy: Core): HTMLCanvasElement[] =>
  Array.from(
    cy
      .container()
      ?.querySelectorAll<HTMLCanvasElement>('canvas[data-id$="-webgl"]') ?? [],
  )

/** Canvases whose context `releaseWebglContext` lost on purpose. */
const releasedCanvases = new WeakSet<HTMLCanvasElement>()

/** Whether the browser gives a canvas a WebGL 2 context; probed once. */
let webgl2Supported: boolean | undefined

/** Set when WebGL failed in this session; cleared only by a reload. */
let webglFailed = false

const availabilityListeners = new Set<() => void>()

const probeWebgl2 = (): boolean => {
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    if (gl === null) return false
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return true
  } catch {
    return false
  }
}

/**
 * Whether the browser can create a WebGL 2 context, the only kind
 * Cytoscape.js 3.34 requests. The probe runs once per page.
 */
export const isWebgl2Supported = (): boolean => {
  if (webgl2Supported === undefined) {
    webgl2Supported = probeWebgl2()
    if (!webgl2Supported) {
      logUi.warn(
        '[CyjsRenderer] WebGL 2 is unavailable: every network uses the canvas renderer',
      )
    }
  }
  return webgl2Supported
}

/** Whether networks may use the WebGL renderer in this session. */
export const isWebglAvailable = (): boolean =>
  !webglFailed && isWebgl2Supported()

/**
 * Stop using WebGL until the page reloads, and notify every open renderer so
 * it recreates its instance on the canvas renderer. Returns false when WebGL
 * was already off.
 *
 * Cytoscape.js 3.34 sets the shared `CanvasRenderer.prototype.CANVAS_LAYERS`
 * to 4 when it creates a WebGL instance, even one whose construction then
 * throws, and every later instance then asks for a `webgl2` context on its
 * fourth layer. The prototype is not exported, but its `CANVAS_TYPES` array
 * is shared with the registered renderer. Its fourth entry becomes `2d`, so
 * later instances, style thumbnails included, get a 2d layer they never draw
 * on.
 */
export const disableWebgl = (reason: string, error?: unknown): boolean => {
  if (webglFailed) return false
  webglFailed = true
  const types: string[] | undefined = (
    Cytoscape as unknown as (
      type: string,
      name: string,
    ) => { prototype: { CANVAS_TYPES?: string[] } } | undefined
  )('renderer', 'canvas')?.prototype.CANVAS_TYPES
  if (types !== undefined && types.length > 3) types[3] = '2d'
  logUi.warn(
    `[CyjsRenderer] WebGL off until reload, networks use the canvas renderer: ${reason}`,
    error,
  )
  availabilityListeners.forEach((listener) => listener())
  return true
}

const subscribeAvailability = (listener: () => void): (() => void) => {
  availabilityListeners.add(listener)
  return () => {
    availabilityListeners.delete(listener)
  }
}

/**
 * `isWebglAvailable()`, re-rendering when WebGL is turned off. While not
 * `needed` it is false without the probe, which keeps the main thread waiting
 * for the GPU.
 */
export const useWebglAvailable = (needed: boolean): boolean =>
  useSyncExternalStore(
    subscribeAvailability,
    () => needed && isWebglAvailable(),
    () => false,
  )

/** Test hook: forget the probe result and any failure. */
export const resetWebglAvailabilityForTests = (): void => {
  webgl2Supported = undefined
  webglFailed = false
}

/**
 * Create a Cytoscape.js instance, with WebGL when `webgl` is set.
 *
 * Cytoscape.js throws when the WebGL canvas gets no context or a shader fails
 * to compile. The instance is then created on the canvas renderer and WebGL
 * stays off for the session (`disableWebgl`). The failed attempt leaves its
 * canvases and registration in the container; both are removed first.
 * `webgl` in the result says which renderer the instance uses.
 */
export const createCytoscape = (
  options: CytoscapeOptions,
  webgl: boolean,
): { cy: Core; webgl: boolean } => {
  if (!webgl) {
    return {
      cy: Cytoscape({ ...options, webgl: false } as CytoscapeOptions),
      webgl: false,
    }
  }
  const container = options.container ?? undefined
  const existing = new Set<ChildNode>(container?.childNodes ?? [])
  try {
    return {
      cy: Cytoscape({ ...options, webgl: true } as CytoscapeOptions),
      webgl: true,
    }
  } catch (error) {
    if (container) {
      Array.from(container.childNodes)
        .filter((node) => !existing.has(node))
        .forEach((node) => node.remove())
      ;(container as HTMLElement & { _cyreg?: unknown })._cyreg = null
    }
    disableWebgl('the WebGL renderer failed to start', error)
    return {
      cy: Cytoscape({ ...options, webgl: false } as CytoscapeOptions),
      webgl: false,
    }
  }
}

/**
 * Call `onLost` when the browser drops the WebGL context of `cy`'s WebGL
 * canvas, for example after a GPU reset or when too many contexts are open.
 * Neither Cytoscape.js nor the browser restores the drawing, so the caller
 * rebuilds on the canvas renderer. Losses from `releaseWebglContext` are
 * ignored.
 */
export const watchWebglContextLoss = (cy: Core, onLost: () => void): void => {
  webglCanvases(cy).forEach((canvas) => {
    canvas.addEventListener('webglcontextlost', () => {
      if (!releasedCanvases.has(canvas)) onLost()
    })
  })
}
