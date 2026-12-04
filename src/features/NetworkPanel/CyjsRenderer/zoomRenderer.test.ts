// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { usesWebgl } from './cyjsWebgl'
import { countVisibleElements, nextZoomedIn } from './zoomRenderer'

describe('usesWebgl with the By zoom override', () => {
  it('keeps the canvas renderer below the threshold, as Automatic does', () => {
    expect(usesWebgl(9_999, 10_000, 'zoom', false)).toBe(false)
  })

  it('uses WebGL for a large network seen whole', () => {
    expect(usesWebgl(50_000, 10_000, 'zoom', false)).toBe(true)
  })

  it('uses the canvas renderer once zoomed in', () => {
    expect(usesWebgl(50_000, 10_000, 'zoom', true)).toBe(false)
  })

  it('ignores the zoom under every other choice', () => {
    expect(usesWebgl(50_000, 10_000, 'auto', true)).toBe(true)
    expect(usesWebgl(50_000, 10_000, 'webgl', true)).toBe(true)
  })
})

describe('nextZoomedIn', () => {
  // webglMinElements 10,000: canvas below 2,500 visible, WebGL from 5,000
  it('switches to the canvas below a quarter of the threshold', () => {
    expect(nextZoomedIn(false, 2_499, 10_000)).toBe(true)
    expect(nextZoomedIn(false, 2_500, 10_000)).toBe(false)
  })

  it('switches back to WebGL from half the threshold', () => {
    expect(nextZoomedIn(true, 4_999, 10_000)).toBe(true)
    expect(nextZoomedIn(true, 5_000, 10_000)).toBe(false)
  })

  it('keeps the renderer between the two bounds', () => {
    expect(nextZoomedIn(false, 3_000, 10_000)).toBe(false)
    expect(nextZoomedIn(true, 3_000, 10_000)).toBe(true)
  })

  it('never zooms in without a threshold', () => {
    expect(nextZoomedIn(false, 0, undefined)).toBe(false)
    expect(nextZoomedIn(true, 0, 0)).toBe(false)
  })
})

describe('countVisibleElements', () => {
  const extent = { x1: 0, y1: 0, x2: 100, y2: 100 }
  const nodes = [
    { id: 'a', x: 10, y: 10 },
    { id: 'b', x: 90, y: 90 },
    { id: 'c', x: 500, y: 500 },
    { id: 'd', x: -50, y: 50 },
  ]

  it('counts nodes inside the extent and edges touching them', () => {
    const edges = [
      { source: 'a', target: 'b' }, // both inside
      { source: 'a', target: 'c' }, // one inside
      { source: 'c', target: 'd' }, // neither
    ]
    expect(countVisibleElements(nodes, edges, extent)).toBe(2 + 2)
  })

  it('counts nothing outside the extent', () => {
    expect(
      countVisibleElements(nodes, [], { x1: 200, y1: 200, x2: 300, y2: 300 }),
    ).toBe(0)
  })
})
