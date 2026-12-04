import type { Core } from 'cytoscape'
import { useCallback, useEffect, useRef, useState } from 'react'

import { logUi } from '@/debug'
import type { Edge } from '@/models/NetworkModel'
import type { NodeView } from '@/models/ViewModel'

import {
  countVisibleElements,
  nextZoomedIn,
  ZOOM_SWITCH_DELAY_MS,
  ZOOM_SWITCH_MARK,
} from './zoomRenderer'

interface ZoomSwitchModel {
  readonly nodeViews: Record<string, NodeView> | undefined
  readonly edges: readonly Edge[] | undefined
}

/**
 * The "By zoom" renderer choice's state (zoomRenderer.ts): whether the view
 * is zoomed in far enough for the canvas renderer.
 *
 * Once the viewport has been still for ZOOM_SWITCH_DELAY_MS with no button
 * held, counts the visible elements from the view model's node positions,
 * so a framed load still adding elements does not read as a zoomed-in view.
 *
 * `attach(cy)` binds the viewport and press listeners. The hook attaches on
 * its own; renderNetwork calls it again after `cy.removeAllListeners()`.
 */
export const useZoomRendererSwitch = (
  cy: Core | null,
  enabled: boolean,
  minElements: number | undefined,
  model: ZoomSwitchModel,
): { zoomedIn: boolean; attach: (cy: Core) => void } => {
  const [zoomedIn, setZoomedIn] = useState<boolean>(false)
  const latest = useRef({ enabled, minElements, model, zoomedIn })
  latest.current = { enabled, minElements, model, zoomedIn }

  // Listener functions stay the same across renders, so `cy.off` finds them
  const listeners = useRef<{
    timer: ReturnType<typeof setTimeout> | undefined
    pressed: boolean
    cy: Core | null
    schedule: () => void
    press: () => void
    release: () => void
  } | null>(null)
  if (listeners.current === null) {
    const state = {
      timer: undefined as ReturnType<typeof setTimeout> | undefined,
      pressed: false,
      cy: null as Core | null,
      schedule: (): void => {},
      press: (): void => {},
      release: (): void => {},
    }
    const decide = (): void => {
      state.timer = undefined
      const target = state.cy
      const { enabled, minElements, model, zoomedIn } = latest.current
      if (!enabled || state.pressed || target === null || target.destroyed()) {
        return
      }
      const visible = countVisibleElements(
        Object.entries(model.nodeViews ?? {}).map(([id, view]) => ({
          id,
          x: view.x,
          y: view.y,
        })),
        (model.edges ?? []).map((edge) => ({
          source: edge.s,
          target: edge.t,
        })),
        target.extent(),
      )
      const next = nextZoomedIn(zoomedIn, visible, minElements)
      if (next === zoomedIn) return
      performance.mark(ZOOM_SWITCH_MARK, {
        detail: { zoomedIn: next, visible },
      })
      logUi.info(
        `[useZoomRendererSwitch] ${visible} elements visible: ${next ? 'canvas' : 'WebGL'}`,
      )
      setZoomedIn(next)
    }
    state.schedule = (): void => {
      clearTimeout(state.timer)
      state.timer = setTimeout(decide, ZOOM_SWITCH_DELAY_MS)
    }
    state.press = (): void => {
      state.pressed = true
    }
    state.release = (): void => {
      state.pressed = false
      state.schedule()
    }
    listeners.current = state
  }

  const attach = useCallback((target: Core): void => {
    const state = listeners.current
    if (state === null || !latest.current.enabled || target.destroyed()) return
    state.cy = target
    state.pressed = false
    target.off('viewport', state.schedule)
    target.off('tapstart', state.press)
    target.off('tapend', state.release)
    target.on('viewport', state.schedule)
    target.on('tapstart', state.press)
    target.on('tapend', state.release)
    // The camera a recreated instance restores fires no event before this
    state.schedule()
  }, [])

  useEffect(() => {
    const state = listeners.current
    if (cy === null || state === null) return
    if (enabled) attach(cy)
    return () => {
      clearTimeout(state.timer)
      state.timer = undefined
      if (!cy.destroyed()) {
        cy.off('viewport', state.schedule)
        cy.off('tapstart', state.press)
        cy.off('tapend', state.release)
      }
    }
  }, [cy, enabled, minElements, attach])

  return { zoomedIn: enabled && zoomedIn, attach }
}
