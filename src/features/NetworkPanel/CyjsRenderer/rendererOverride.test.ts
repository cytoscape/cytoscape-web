import { act, renderHook } from '@testing-library/react'
import debug from 'debug'
import hotkeys from 'hotkeys-js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { initializeDebug } from '@/debug'

import {
  getRendererOverride,
  RENDERER_OVERRIDE_KEY,
  useRendererOverride,
} from './rendererOverride'

// The renderer choice is a debug tool: it applies only while debug mode is
// on, so a choice left in localStorage cannot pin a renderer for a user who
// turned debug mode off (Q-93).
describe('rendererOverride', () => {
  let cleanup: (() => void) | undefined

  beforeEach(() => {
    localStorage.clear()
    debug.disable()
  })

  afterEach(() => {
    cleanup?.()
    cleanup = undefined
  })

  it('applies the stored choice while debug mode is on', () => {
    localStorage.setItem(RENDERER_OVERRIDE_KEY, 'canvas')
    cleanup = initializeDebug({
      defaultEnabled: true,
      enableRenderTracking: false,
    })

    expect(getRendererOverride()).toBe('canvas')
  })

  it('reads automatic while debug mode is off, keeping the stored choice', () => {
    localStorage.setItem(RENDERER_OVERRIDE_KEY, 'webgl')
    cleanup = initializeDebug({
      defaultEnabled: false,
      enableRenderTracking: false,
    })

    expect(getRendererOverride()).toBe('auto')
    expect(localStorage.getItem(RENDERER_OVERRIDE_KEY)).toBe('webgl')
  })

  it('follows debug mode as it is toggled', () => {
    localStorage.setItem(RENDERER_OVERRIDE_KEY, 'canvas')
    cleanup = initializeDebug({
      defaultEnabled: true,
      enableRenderTracking: false,
    })
    const { result } = renderHook(() => useRendererOverride())
    expect(result.current).toBe('canvas')

    act(() => {
      hotkeys.trigger('`')
    })
    expect(result.current).toBe('auto')

    act(() => {
      hotkeys.trigger('`')
    })
    expect(result.current).toBe('canvas')
  })
})
