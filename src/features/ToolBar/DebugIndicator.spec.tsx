import { act, fireEvent, render, screen } from '@testing-library/react'
import debug from 'debug'
import hotkeys from 'hotkeys-js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { initializeDebug } from '@/debug'
import {
  getRendererOverride,
  RENDERER_OVERRIDE_KEY,
  setRendererOverride,
} from '@/features/NetworkPanel/CyjsRenderer/rendererOverride'

import { DebugIndicator } from './DebugIndicator'

describe('DebugIndicator', () => {
  let cleanup: (() => void) | undefined

  beforeEach(() => {
    localStorage.clear()
    debug.disable()
  })

  afterEach(() => {
    cleanup?.()
    cleanup = undefined
  })

  it('is hidden while debug mode is off and appears when toggled on', () => {
    cleanup = initializeDebug({
      defaultEnabled: false,
      enableRenderTracking: false,
    })
    render(<DebugIndicator />)

    expect(screen.queryByTestId('debug-indicator')).toBeNull()

    act(() => {
      hotkeys.trigger('`')
    })
    expect(screen.getByTestId('debug-indicator')).toBeTruthy()

    act(() => {
      hotkeys.trigger('`')
    })
    expect(screen.queryByTestId('debug-indicator')).toBeNull()
  })

  it('is visible immediately when debug mode starts enabled', () => {
    cleanup = initializeDebug({
      defaultEnabled: true,
      enableRenderTracking: false,
    })
    render(<DebugIndicator />)

    expect(screen.getByTestId('debug-indicator')).toBeTruthy()
  })

  it('sets the renderer from the debug menu and back to Automatic', () => {
    cleanup = initializeDebug({
      defaultEnabled: true,
      enableRenderTracking: false,
    })
    render(<DebugIndicator />)

    fireEvent.click(screen.getByRole('button', { name: 'Debug options' }))
    expect(
      screen
        .getByTestId('debug-menu-renderer-auto')
        .getAttribute('aria-checked'),
    ).toBe('true')

    fireEvent.click(screen.getByTestId('debug-menu-renderer-webgl'))
    expect(getRendererOverride()).toBe('webgl')
    expect(localStorage.getItem(RENDERER_OVERRIDE_KEY)).toBe('webgl')

    fireEvent.click(screen.getByRole('button', { name: 'Debug options' }))
    fireEvent.click(screen.getByTestId('debug-menu-renderer-auto'))
    expect(getRendererOverride()).toBe('auto')
    expect(localStorage.getItem(RENDERER_OVERRIDE_KEY)).toBeNull()
  })

  it('offers the By zoom renderer', () => {
    cleanup = initializeDebug({
      defaultEnabled: true,
      enableRenderTracking: false,
    })
    render(<DebugIndicator />)

    fireEvent.click(screen.getByRole('button', { name: 'Debug options' }))
    fireEvent.click(screen.getByTestId('debug-menu-renderer-zoom'))
    expect(getRendererOverride()).toBe('zoom')
    expect(localStorage.getItem(RENDERER_OVERRIDE_KEY)).toBe('zoom')
    setRendererOverride('auto')
  })
})
