import { useSyncExternalStore } from 'react'

/**
 * Which Cytoscape.js renderer draws networks, chosen in Help › Developer ›
 * Renderer for testing:
 *
 * - `auto`: networks of config.json's `webglMinElements` or more use WebGL.
 * - `webgl`: every network uses WebGL.
 * - `canvas`: every network uses the canvas renderer.
 * - `zoom` (prototype): as `auto`, except that a WebGL network switches to
 *   the canvas renderer while few of its elements are visible
 *   (zoomRenderer.ts).
 *
 * Kept in localStorage per browser. A change recreates the open
 * Cytoscape.js instances, since the renderer is fixed at creation.
 */
export type RendererOverride = 'auto' | 'webgl' | 'canvas' | 'zoom'

export const RENDERER_OVERRIDE_KEY = 'cyweb.debug.renderer'

const listeners = new Set<() => void>()

const isOverride = (value: unknown): value is RendererOverride =>
  value === 'auto' ||
  value === 'webgl' ||
  value === 'canvas' ||
  value === 'zoom'

export const getRendererOverride = (): RendererOverride => {
  try {
    const value = localStorage.getItem(RENDERER_OVERRIDE_KEY)
    return isOverride(value) ? value : 'auto'
  } catch {
    return 'auto'
  }
}

export const setRendererOverride = (value: RendererOverride): void => {
  try {
    if (value === 'auto') {
      localStorage.removeItem(RENDERER_OVERRIDE_KEY)
    } else {
      localStorage.setItem(RENDERER_OVERRIDE_KEY, value)
    }
  } catch {
    // Storage unavailable: the choice still applies to this tab's listeners.
  }
  listeners.forEach((listener) => listener())
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  const onStorage = (event: StorageEvent): void => {
    if (event.key === RENDERER_OVERRIDE_KEY) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export const useRendererOverride = (): RendererOverride =>
  useSyncExternalStore(subscribe, getRendererOverride, () => 'auto')
