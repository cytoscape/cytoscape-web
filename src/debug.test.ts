import debug from 'debug'
import hotkeys from 'hotkeys-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { initializeDebug, isDebugEnabled, registerDebugTool } from '@/debug'

type DebugWithSave = typeof debug & {
  save: (namespaces: string) => void
}

function mockBrowserDebugStorage(): void {
  vi.spyOn(debug as DebugWithSave, 'save').mockImplementation((namespaces) => {
    if (namespaces) {
      localStorage.setItem('debug', namespaces)
    } else {
      localStorage.removeItem('debug')
    }
  })
}

describe('debug mode', () => {
  let cleanup: (() => void) | undefined

  beforeEach(() => {
    localStorage.clear()
    debug.disable()
    mockBrowserDebugStorage()
  })

  afterEach(() => {
    cleanup?.()
    cleanup = undefined
    vi.restoreAllMocks()
  })

  it('defaults to enabled for debug builds', () => {
    cleanup = initializeDebug({
      defaultEnabled: true,
      enableRenderTracking: false,
    })

    expect(isDebugEnabled()).toBe(true)
    expect(debug.enabled('store:info')).toBe(true)
  })

  it('defaults to disabled for production builds', () => {
    cleanup = initializeDebug({
      defaultEnabled: false,
      enableRenderTracking: false,
    })

    expect(isDebugEnabled()).toBe(false)
    expect(debug.enabled('store:info')).toBe(false)
  })

  it('preserves an explicit user override across initialization', () => {
    localStorage.setItem('cyweb-debug-enabled', 'false')

    cleanup = initializeDebug({
      defaultEnabled: true,
      enableRenderTracking: false,
    })

    expect(isDebugEnabled()).toBe(false)
  })

  it.each(['`', 'shift+`'])('toggles debug mode with the %s key', (key) => {
    cleanup = initializeDebug({
      defaultEnabled: false,
      enableRenderTracking: false,
    })

    hotkeys.trigger(key)
    expect(isDebugEnabled()).toBe(true)
    expect(localStorage.getItem('cyweb-debug-enabled')).toBe('true')

    hotkeys.trigger(key)
    expect(isDebugEnabled()).toBe(false)
    expect(localStorage.getItem('cyweb-debug-enabled')).toBe('false')
  })

  it('adds and removes registered developer tools as debug mode changes', () => {
    const tool = { inspect: vi.fn() }
    const unregister = registerDebugTool('testTool', tool)
    cleanup = initializeDebug({
      defaultEnabled: false,
      enableRenderTracking: false,
    })

    expect(window.debug.testTool).toBeUndefined()

    hotkeys.trigger('`')
    expect(window.debug.testTool).toBe(tool)

    hotkeys.trigger('`')
    expect(window.debug.testTool).toBeUndefined()
    unregister()
  })

  it('preserves a pre-set localStorage.debug filter on enabled initialization', () => {
    localStorage.setItem('debug', 'db:*')

    cleanup = initializeDebug({
      defaultEnabled: true,
      enableRenderTracking: false,
    })

    expect(debug.enabled('db:info')).toBe(true)
    expect(debug.enabled('store:info')).toBe(false)
    expect(localStorage.getItem('debug')).toBe('db:*')
  })

  it('disables logging while off and restores a custom localStorage.debug filter when toggled back on', () => {
    localStorage.setItem('debug', 'db:*')

    cleanup = initializeDebug({
      defaultEnabled: true,
      enableRenderTracking: false,
    })

    hotkeys.trigger('`')
    expect(isDebugEnabled()).toBe(false)
    expect(debug.enabled('db:info')).toBe(false)
    expect(localStorage.getItem('debug')).toBe('db:*')

    hotkeys.trigger('`')
    expect(isDebugEnabled()).toBe(true)
    expect(debug.enabled('db:info')).toBe(true)
    expect(debug.enabled('store:info')).toBe(false)
    expect(localStorage.getItem('debug')).toBe('db:*')
  })

  it('preserves localStorage.debug across default-disabled initialization and applies it on toggle', () => {
    localStorage.setItem('debug', 'db:*')

    cleanup = initializeDebug({
      defaultEnabled: false,
      enableRenderTracking: false,
    })

    expect(isDebugEnabled()).toBe(false)
    expect(debug.enabled('db:info')).toBe(false)
    expect(localStorage.getItem('debug')).toBe('db:*')

    hotkeys.trigger('`')
    expect(isDebugEnabled()).toBe(true)
    expect(debug.enabled('db:info')).toBe(true)
    expect(debug.enabled('store:info')).toBe(false)
    expect(localStorage.getItem('debug')).toBe('db:*')
  })

  it.each(['', '   '])(
    'falls back to * when localStorage.debug is %j',
    (value) => {
      localStorage.setItem('debug', value)

      cleanup = initializeDebug({
        defaultEnabled: true,
        enableRenderTracking: false,
      })

      expect(debug.enabled('db:info')).toBe(true)
      expect(debug.enabled('store:info')).toBe(true)
      expect(localStorage.getItem('debug')).toBe('*')
    },
  )

  it.each([
    [' db:* ', 'db:info', 'store:info'],
    ['db:*,store:info', 'store:info', 'api:error'],
  ])(
    'preserves non-empty localStorage.debug filter %j verbatim',
    (filter, enabledNs, disabledNs) => {
      localStorage.setItem('debug', filter)

      cleanup = initializeDebug({
        defaultEnabled: true,
        enableRenderTracking: false,
      })

      expect(debug.enabled(enabledNs)).toBe(true)
      expect(debug.enabled(disabledNs)).toBe(false)
      expect(localStorage.getItem('debug')).toBe(filter)

      hotkeys.trigger('`')
      expect(localStorage.getItem('debug')).toBe(filter)

      hotkeys.trigger('`')
      expect(debug.enabled(enabledNs)).toBe(true)
      expect(debug.enabled(disabledNs)).toBe(false)
      expect(localStorage.getItem('debug')).toBe(filter)
    },
  )

  it('applies a localStorage.debug change made while debug mode is off when toggled back on', () => {
    localStorage.setItem('debug', 'db:*')

    cleanup = initializeDebug({
      defaultEnabled: true,
      enableRenderTracking: false,
    })

    hotkeys.trigger('`')
    expect(isDebugEnabled()).toBe(false)

    localStorage.setItem('debug', 'api:error')

    hotkeys.trigger('`')
    expect(isDebugEnabled()).toBe(true)
    expect(debug.enabled('api:error')).toBe(true)
    expect(debug.enabled('db:info')).toBe(false)
    expect(localStorage.getItem('debug')).toBe('api:error')
  })
})
