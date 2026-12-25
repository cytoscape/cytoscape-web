import { act, renderHook } from '@testing-library/react'
import Cytoscape, { type Core } from 'cytoscape'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  createCytoscape,
  disableWebgl,
  isWebgl2Supported,
  isWebglAvailable,
  releaseWebglContext,
  resetWebglAvailabilityForTests,
  usesWebgl,
  useWebglAvailable,
  watchWebglContextLoss,
} from './cyjsWebgl'

// The shared layer context types of the canvas renderer, and every
// construction: a WebGL one throws while `webglThrows` is set, after adding a
// canvas to the container as Cytoscape.js does.
const cy = vi.hoisted(() => ({
  canvasTypes: ['2d', '2d', '2d', 'webgl2'],
  webglThrows: false,
  options: [] as Record<string, unknown>[],
}))
vi.mock('cytoscape', () => ({
  default: vi.fn((options: any, name?: string) => {
    if (typeof options === 'string') {
      return options === 'renderer' && name === 'canvas'
        ? { prototype: { CANVAS_TYPES: cy.canvasTypes } }
        : undefined
    }
    cy.options.push(options)
    const container = options.container as HTMLElement | undefined
    if (options.webgl && cy.webglThrows) {
      container?.appendChild(document.createElement('div'))
      ;(container as any)._cyreg = { cy: 'broken' }
      throw new Error('Could not create canvas of type webgl2')
    }
    return { options, container: () => container ?? null }
  }),
}))

const stubWebgl2 = (supported: boolean) =>
  vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockImplementation(((type: string) =>
      type === 'webgl2' && supported
        ? { getExtension: () => null }
        : null) as any)

beforeEach(() => {
  resetWebglAvailabilityForTests()
  cy.canvasTypes.splice(0, 4, '2d', '2d', '2d', 'webgl2')
  cy.webglThrows = false
  cy.options.length = 0
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('WebGL 2 detection', () => {
  it('reports support when a canvas gets a webgl2 context', () => {
    stubWebgl2(true)
    expect(isWebgl2Supported()).toBe(true)
    expect(isWebglAvailable()).toBe(true)
  })

  it('reports no support when getContext returns null, and caches it', () => {
    const getContext = stubWebgl2(false)
    expect(isWebgl2Supported()).toBe(false)
    expect(isWebglAvailable()).toBe(false)
    isWebgl2Supported()
    expect(getContext).toHaveBeenCalledTimes(1)
  })

  it('stays off for the session once disabled', () => {
    stubWebgl2(true)
    expect(disableWebgl('test')).toBe(true)
    expect(disableWebgl('test')).toBe(false)
    expect(isWebglAvailable()).toBe(false)
  })
})

// The answer has to come from the GPU, and the main thread waits for it
describe('useWebglAvailable', () => {
  it('asks only once a network needs WebGL', () => {
    const getContext = stubWebgl2(true)
    const { result, rerender } = renderHook(
      ({ needed }) => useWebglAvailable(needed),
      { initialProps: { needed: false } },
    )
    expect(result.current).toBe(false)
    expect(getContext).not.toHaveBeenCalled()

    rerender({ needed: true })
    expect(result.current).toBe(true)
    expect(getContext).toHaveBeenCalledTimes(1)
  })

  it('turns false when WebGL is turned off', () => {
    stubWebgl2(true)
    const { result } = renderHook(() => useWebglAvailable(true))
    act(() => {
      disableWebgl('test')
    })
    expect(result.current).toBe(false)
  })
})

describe('createCytoscape', () => {
  it('creates a WebGL instance when it can', () => {
    stubWebgl2(true)
    const result = createCytoscape({}, true)
    expect(result.webgl).toBe(true)
    expect(cy.options.map((o) => o.webgl)).toEqual([true])
  })

  it('falls back to the canvas renderer when the WebGL instance throws', () => {
    stubWebgl2(true)
    cy.webglThrows = true
    const container = document.createElement('div')
    const kept = document.createElement('span')
    container.appendChild(kept)

    const result = createCytoscape({ container }, true)

    expect(result.webgl).toBe(false)
    expect(cy.options.map((o) => o.webgl)).toEqual([true, false])
    // The failed attempt's canvases and registration are gone
    expect(Array.from(container.childNodes)).toEqual([kept])
    expect((container as any)._cyreg).toBeNull()
    expect(isWebglAvailable()).toBe(false)
    // Later instances ask for a 2d fourth layer, not webgl2
    expect(cy.canvasTypes).toEqual(['2d', '2d', '2d', '2d'])
    expect(Cytoscape).toHaveBeenCalledWith('renderer', 'canvas')
  })
})

describe('watchWebglContextLoss', () => {
  const webglInstance = () => {
    const container = document.createElement('div')
    const canvas = document.createElement('canvas')
    canvas.setAttribute('data-id', 'layer3-webgl')
    container.appendChild(canvas)
    return { canvas, core: { container: () => container } as unknown as Core }
  }

  it('reports a context the browser lost', () => {
    const { canvas, core } = webglInstance()
    const onLost = vi.fn()
    watchWebglContextLoss(core, onLost)
    canvas.dispatchEvent(new Event('webglcontextlost'))
    expect(onLost).toHaveBeenCalledTimes(1)
  })

  it('ignores a context the app released', () => {
    stubWebgl2(true)
    const { canvas, core } = webglInstance()
    const onLost = vi.fn()
    watchWebglContextLoss(core, onLost)
    releaseWebglContext(core)
    canvas.dispatchEvent(new Event('webglcontextlost'))
    expect(onLost).not.toHaveBeenCalled()
  })
})

describe('usesWebgl', () => {
  it('keeps the canvas renderer below the threshold', () => {
    expect(usesWebgl(9_999, 10_000)).toBe(false)
  })

  it('uses WebGL at the threshold', () => {
    expect(usesWebgl(10_000, 10_000)).toBe(true)
  })

  it('uses WebGL above the threshold', () => {
    expect(usesWebgl(103_556, 10_000)).toBe(true)
  })

  it('never uses WebGL when the threshold is unset or 0', () => {
    expect(usesWebgl(103_556, undefined)).toBe(false)
    expect(usesWebgl(103_556, 0)).toBe(false)
  })
})

describe('usesWebgl hysteresis', () => {
  it('keeps WebGL down to 90% of the threshold once on it', () => {
    expect(usesWebgl(9_999, 10_000, 'auto', true)).toBe(true)
    expect(usesWebgl(9_000, 10_000, 'auto', true)).toBe(true)
    expect(usesWebgl(8_999, 10_000, 'auto', true)).toBe(false)
  })

  it('switches up only at the threshold', () => {
    expect(usesWebgl(9_999, 10_000, 'auto', false)).toBe(false)
    expect(usesWebgl(10_000, 10_000, 'auto', false)).toBe(true)
  })

  it('never uses WebGL when the threshold is unset, whatever came before', () => {
    expect(usesWebgl(103_556, undefined, 'auto', true)).toBe(false)
    expect(usesWebgl(103_556, 0, 'auto', true)).toBe(false)
  })
})

describe('releaseWebglContext', () => {
  it('loses the context of every WebGL canvas in the container', () => {
    const container = document.createElement('div')
    const webglCanvas = document.createElement('canvas')
    webglCanvas.setAttribute('data-id', 'layer2-webgl')
    const nodeCanvas = document.createElement('canvas')
    nodeCanvas.setAttribute('data-id', 'layer2-node')
    container.append(webglCanvas, nodeCanvas)

    const loseContext = vi.fn()
    const getContext = vi.fn(() => ({
      getExtension: (name: string) =>
        name === 'WEBGL_lose_context' ? { loseContext } : null,
    }))
    webglCanvas.getContext = getContext as any
    nodeCanvas.getContext = vi.fn() as any

    releaseWebglContext({ container: () => container } as unknown as Core)

    expect(getContext).toHaveBeenCalledWith('webgl2')
    expect(loseContext).toHaveBeenCalledTimes(1)
    expect(nodeCanvas.getContext).not.toHaveBeenCalled()
  })

  it('does nothing for a headless instance', () => {
    expect(() =>
      releaseWebglContext({ container: () => null } as unknown as Core),
    ).not.toThrow()
  })
})

describe('usesWebgl with a renderer override', () => {
  it('forces WebGL or canvas whatever the size and threshold', () => {
    expect(usesWebgl(10, 10_000, 'webgl')).toBe(true)
    expect(usesWebgl(10, undefined, 'webgl')).toBe(true)
    expect(usesWebgl(50_000, 10_000, 'canvas')).toBe(false)
    expect(usesWebgl(50_000, 10_000, 'auto')).toBe(true)
  })
})
