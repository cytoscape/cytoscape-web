import type { Core } from 'cytoscape'
import { describe, expect, it, vi } from 'vitest'

import { releaseWebglContext, usesWebgl } from './cyjsWebgl'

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
    expect(usesWebgl(9_999, 10_000, 'auto', false, true)).toBe(true)
    expect(usesWebgl(9_000, 10_000, 'auto', false, true)).toBe(true)
    expect(usesWebgl(8_999, 10_000, 'auto', false, true)).toBe(false)
  })

  it('switches up only at the threshold', () => {
    expect(usesWebgl(9_999, 10_000, 'auto', false, false)).toBe(false)
    expect(usesWebgl(10_000, 10_000, 'auto', false, false)).toBe(true)
  })

  it('never uses WebGL when the threshold is unset, whatever came before', () => {
    expect(usesWebgl(103_556, undefined, 'auto', false, true)).toBe(false)
    expect(usesWebgl(103_556, 0, 'auto', false, true)).toBe(false)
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
