// @vitest-environment node
import { describe, expect, it } from 'vitest'

import {
  DEFAULT_NODE_MARGIN,
  intersects,
  isGraphVisible,
  nodeMargin,
  type Point,
  positionExtent,
} from './viewportRecovery'

/**
 * Minimal cytoscape stand-in exposing only the viewport. Measuring elements
 * throws: the check must work from node positions alone.
 */
const fakeCy = (options: {
  extent?: { x1: number; y1: number; x2: number; y2: number }
  throws?: boolean
}): any => ({
  elements: () => ({
    boundingBox: () => {
      throw new Error('measured every element')
    },
  }),
  extent: () => {
    if (options.throws === true) {
      throw new Error('renderer not ready')
    }
    return options.extent
  },
})

const square = (x1: number, y1: number, x2: number, y2: number): Point[] => [
  { x: x1, y: y1 },
  { x: x2, y: y2 },
]

describe('isGraphVisible with annotations', () => {
  const viewport = { x1: 900, y1: 600, x2: 1100, y2: 700 }
  const nodes = square(0, 0, 200, 100)

  it('counts a view showing only annotations as visible', () => {
    const annotation = { x: 950, y: 620, width: 50, height: 20 }
    expect(
      isGraphVisible(fakeCy({ extent: viewport }), nodes, annotation),
    ).toBe(true)
  })

  it('still refits a view showing neither', () => {
    expect(isGraphVisible(fakeCy({ extent: viewport }), nodes)).toBe(false)
    const elsewhere = { x: -500, y: -500, width: 10, height: 10 }
    expect(isGraphVisible(fakeCy({ extent: viewport }), nodes, elsewhere)).toBe(
      false,
    )
  })
})

describe('nodeMargin', () => {
  const node = (width: number, height: number, fontSize: number) => ({
    outerWidth: () => width,
    outerHeight: () => height,
    pstyle: () => ({ pfValue: fontSize }),
  })
  const cyWith = (nodes: unknown[]): any => ({
    nodes: () => ({ forEach: (f: (n: unknown) => void) => nodes.forEach(f) }),
  })

  it('is the largest node size plus two label lines', () => {
    expect(nodeMargin(cyWith([node(40, 30, 10), node(20, 90, 12)]))).toBe(114)
  })

  it('falls back to the default without nodes or a renderer', () => {
    expect(nodeMargin(cyWith([]))).toBe(DEFAULT_NODE_MARGIN)
    expect(nodeMargin(null)).toBe(DEFAULT_NODE_MARGIN)
  })
})

describe('intersects', () => {
  it('detects overlapping rectangles', () => {
    expect(
      intersects(
        { x1: 0, y1: 0, x2: 10, y2: 10 },
        { x1: 5, y1: 5, x2: 15, y2: 15 },
      ),
    ).toBe(true)
  })

  it('rejects disjoint rectangles', () => {
    expect(
      intersects(
        { x1: 0, y1: 0, x2: 10, y2: 10 },
        { x1: 20, y1: 20, x2: 30, y2: 30 },
      ),
    ).toBe(false)
  })

  it('rejects rectangles that only touch at an edge', () => {
    expect(
      intersects(
        { x1: 0, y1: 0, x2: 10, y2: 10 },
        { x1: 10, y1: 0, x2: 20, y2: 10 },
      ),
    ).toBe(false)
  })
})

describe('positionExtent', () => {
  it('spans the node positions', () => {
    expect(
      positionExtent([
        { x: 5, y: -2 },
        { x: -3, y: 8 },
        { x: 1, y: 1 },
      ]),
    ).toEqual({ x1: -3, y1: -2, x2: 5, y2: 8 })
  })

  it('skips non-finite positions', () => {
    expect(
      positionExtent([
        { x: NaN, y: 0 },
        { x: 2, y: Infinity },
        { x: 1, y: 1 },
      ]),
    ).toEqual({ x1: 1, y1: 1, x2: 1, y2: 1 })
  })

  it('is null without a finite position', () => {
    expect(positionExtent([])).toBeNull()
    expect(positionExtent([{ x: NaN, y: NaN }])).toBeNull()
  })
})

describe('isGraphVisible', () => {
  it('is true when the graph overlaps the viewport', () => {
    const cy = fakeCy({ extent: { x1: 50, y1: 50, x2: 150, y2: 150 } })

    expect(isGraphVisible(cy, square(0, 0, 100, 100))).toBe(true)
  })

  it('is false when a layout has moved the graph out of frame', () => {
    // This is the one case that justifies overriding a deliberate camera:
    // the user would otherwise be looking at blank canvas.
    const cy = fakeCy({ extent: { x1: 0, y1: 0, x2: 100, y2: 100 } })

    expect(isGraphVisible(cy, square(5000, 5000, 5100, 5100))).toBe(false)
  })

  it('treats a single node inside the viewport as visible', () => {
    // A lone node has a zero-area extent, which a strict overlap test
    // would report as invisible and re-fit on every position sync.
    const cy = fakeCy({ extent: { x1: 0, y1: 0, x2: 100, y2: 100 } })

    expect(isGraphVisible(cy, [{ x: 50, y: 50 }])).toBe(true)
  })

  it('treats a single node outside the viewport as invisible', () => {
    const cy = fakeCy({ extent: { x1: 0, y1: 0, x2: 100, y2: 100 } })

    expect(isGraphVisible(cy, [{ x: 500, y: 50 }])).toBe(false)
  })

  it('treats an empty graph as visible so nothing re-fits', () => {
    const cy = fakeCy({ extent: { x1: 0, y1: 0, x2: 100, y2: 100 } })

    expect(isGraphVisible(cy, [])).toBe(true)
  })

  it('defaults to visible when no node position is finite', () => {
    const cy = fakeCy({ extent: { x1: 0, y1: 0, x2: 100, y2: 100 } })

    expect(isGraphVisible(cy, [{ x: NaN, y: NaN }])).toBe(true)
  })

  it('ignores non-finite positions beside finite ones', () => {
    const cy = fakeCy({ extent: { x1: 0, y1: 0, x2: 100, y2: 100 } })

    expect(
      isGraphVisible(cy, [
        { x: NaN, y: 50 },
        { x: 5000, y: 5000 },
      ]),
    ).toBe(false)
  })

  it('defaults to visible when the viewport is not finite', () => {
    const cy = fakeCy({ extent: { x1: NaN, y1: 0, x2: 100, y2: 100 } })

    expect(isGraphVisible(cy, square(5000, 5000, 5100, 5100))).toBe(true)
  })

  // A hidden canvas (0 x 0) has a zero-area extent. A fit there used to do
  // nothing; it is now redone when the canvas is shown (useCenterAnchoredResize),
  // which would replace a saved viewport the graph is still visible in.
  it('defaults to visible when the canvas is hidden (zero-area extent)', () => {
    const cy = fakeCy({ extent: { x1: 5, y1: 5, x2: 5, y2: 5 } })

    expect(isGraphVisible(cy, square(100, 100, 200, 200))).toBe(true)
  })

  it('defaults to visible when the renderer throws', () => {
    expect(isGraphVisible(fakeCy({ throws: true }), [{ x: 0, y: 0 }])).toBe(
      true,
    )
  })

  // The check reads node centres. A camera zoomed onto part of a node's body
  // or label, with every centre just off-screen, still shows the graph.
  it('counts a view of the lower half of a row of nodes as visible', () => {
    // Nodes at y = 0 draw down past y = 17, their labels below that
    const cy = fakeCy({ extent: { x1: -10, y1: 5, x2: 110, y2: 40 } })

    expect(isGraphVisible(cy, square(0, 0, 100, 0))).toBe(true)
  })

  it('counts a view zoomed onto one node body, off its centre, as visible', () => {
    const cy = fakeCy({ extent: { x1: 5, y1: 5, x2: 15, y2: 15 } })

    expect(isGraphVisible(cy, [{ x: 0, y: 0 }])).toBe(true)
  })

  it('counts a view of the outermost node label as visible', () => {
    const cy = fakeCy({ extent: { x1: 40, y1: 105, x2: 80, y2: 140 } })

    expect(isGraphVisible(cy, square(0, 0, 50, 100))).toBe(true)
  })

  it('pads by the margin it is given', () => {
    const cy = fakeCy({ extent: { x1: 0, y1: 0, x2: 100, y2: 100 } })

    expect(isGraphVisible(cy, [{ x: 150, y: 50 }], undefined, 60)).toBe(true)
    expect(isGraphVisible(cy, [{ x: 150, y: 50 }], undefined, 40)).toBe(false)
  })

  it('defaults to visible when there is no cytoscape instance', () => {
    expect(isGraphVisible(null, [{ x: 0, y: 0 }])).toBe(true)
    expect(isGraphVisible(undefined, [{ x: 0, y: 0 }])).toBe(true)
  })
})
