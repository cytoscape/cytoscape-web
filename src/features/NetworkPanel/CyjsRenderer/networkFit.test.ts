// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

import cytoscape, { type Core } from 'cytoscape'
import { describe, expect, it, vi } from 'vitest'

import type { Box } from './annotations/annotationPainter'
import { FRAMED_LOAD_MIN_ELEMENTS } from './framedLoad'
import {
  fitAfterPositionSync,
  FIT_PADDING,
  fitNetwork,
  fitToPositions,
} from './networkFit'
import { hasPendingFit } from './useCenterAnchoredResize'
import { fitTarget } from './viewportRecovery'

const sized = (width: number, height: number): Core => {
  const cy = cytoscape({ headless: true, styleEnabled: true })
  vi.spyOn(cy, 'width').mockReturnValue(width)
  vi.spyOn(cy, 'height').mockReturnValue(height)
  return cy
}

const withNodes = (cy: Core): Core => {
  cy.add([
    { group: 'nodes', data: { id: 'a' }, position: { x: 0, y: 0 } },
    { group: 'nodes', data: { id: 'b' }, position: { x: 200, y: 100 } },
  ])
  return cy
}

/** An annotation far right of and below the nodes. */
const FAR: Box = { x: 900, y: 600, width: 100, height: 50 }

/** True when `box` lies inside the viewport of `cy`. */
const shows = (cy: Core, box: Box): boolean => {
  const e = cy.extent()
  return (
    box.x >= e.x1 - 1e-6 &&
    box.y >= e.y1 - 1e-6 &&
    box.x + box.width <= e.x2 + 1e-6 &&
    box.y + box.height <= e.y2 + 1e-6
  )
}

describe('fitTarget', () => {
  it('spans the nodes and the annotations', () => {
    expect(fitTarget({ x1: 0, y1: 0, x2: 10, y2: 10 }, FAR)).toEqual({
      x1: 0,
      y1: 0,
      x2: 1000,
      y2: 650,
    })
  })

  it('is the node extent without annotations', () => {
    const nodes = { x1: 1, y1: 2, x2: 3, y2: 4 }
    expect(fitTarget(nodes, undefined)).toBe(nodes)
    expect(fitTarget(null, undefined)).toBeNull()
  })

  it('is the annotation box without nodes', () => {
    expect(fitTarget(null, FAR)).toEqual({
      x1: 900,
      y1: 600,
      x2: 1000,
      y2: 650,
    })
  })
})

describe('fitNetwork', () => {
  it('includes an annotation outside the node extent', () => {
    const cy = withNodes(sized(400, 300))
    fitNetwork(cy, () => FAR)
    expect(shows(cy, FAR)).toBe(true)
    expect(shows(cy, { x: 0, y: 0, width: 200, height: 100 })).toBe(true)
  })

  it('fits as cy.fit(cy.nodes(), FIT_PADDING) without annotations', () => {
    const cy = withNodes(sized(400, 300))
    const reference = withNodes(sized(400, 300))
    fitNetwork(cy)
    reference.fit(reference.nodes(), FIT_PADDING)
    expect(cy.zoom()).toBe(reference.zoom())
    expect(cy.pan()).toEqual(reference.pan())
  })

  // Padded by 0, the outermost node met the canvas edge and its self-loops
  // and edge labels were clipped.
  it('leaves FIT_PADDING around the annotations and nodes', () => {
    const cy = withNodes(sized(400, 300))
    fitNetwork(cy, () => FAR)
    // Target x -> 1000 (the annotation's right edge) sits FIT_PADDING inside
    expect(cy.zoom() * 1000 + cy.pan().x).toBeCloseTo(400 - FIT_PADDING)
  })

  it('waits for the size of a hidden canvas to fit the annotations', () => {
    // Without annotations the cy.fit() wrapper in useCenterAnchoredResize
    // records the redo; with them fitNetwork records it.
    const cy = withNodes(sized(0, 0))
    fitNetwork(cy, () => FAR)
    expect(cy.zoom()).toBe(1)
    expect(hasPendingFit(cy)).toBe(true)
  })
})

describe('fitToPositions', () => {
  const positions = [
    { x: 0, y: 0 },
    { x: 200, y: 100 },
  ]

  it('includes an annotation outside the node extent', () => {
    const cy = sized(460, 260)
    expect(fitToPositions(cy, positions, 30, () => FAR)).toBe(true)
    expect(shows(cy, FAR)).toBe(true)
  })

  it('fits a lone node with an annotation', () => {
    const cy = sized(460, 260)
    expect(fitToPositions(cy, [{ x: 0, y: 0 }], 30, () => FAR)).toBe(true)
    expect(shows(cy, FAR)).toBe(true)
  })

  it('keeps today’s viewport without annotations', () => {
    const cy = sized(460, 260)
    expect(fitToPositions(cy, positions, 30)).toBe(true)
    // min(400 / 200, 200 / 100) = 2
    expect(cy.zoom()).toBe(2)
    expect(cy.pan()).toEqual({ x: 230 - 200, y: 130 - 100 })
  })
})

describe('fitAfterPositionSync', () => {
  const SIZE = 75
  // Five nodes of 75 units spread over 300: a fit to their centres leaves
  // less than half a node between the outer centres and the canvas edge.
  const spread = (): Core => {
    const cy = sized(400, 300)
    cy.style([
      { selector: 'node', style: { width: SIZE, height: SIZE, label: '' } },
    ] as any)
    cy.add(
      [
        { x: 0, y: 0 },
        { x: 300, y: 0 },
        { x: 150, y: 100 },
        { x: 0, y: 200 },
        { x: 300, y: 200 },
      ].map((position, i) => ({
        group: 'nodes' as const,
        data: { id: `n${i}` },
        position,
      })),
    )
    return cy
  }
  const positionsOf = (cy: Core) => cy.nodes().map((node) => node.position())
  const showsEveryNode = (cy: Core): boolean =>
    positionsOf(cy).every(({ x, y }) => {
      return shows(cy, {
        x: x - SIZE / 2,
        y: y - SIZE / 2,
        width: SIZE,
        height: SIZE,
      })
    })

  it('fits node bodies on a first open without a saved viewport', () => {
    const cy = spread()
    expect(
      fitAfterPositionSync(cy, positionsOf(cy), {
        hasSavedViewport: false,
        moved: false,
      }),
    ).toBe(true)
    expect(showsEveryNode(cy)).toBe(true)
  })

  it('keeps the camera of a network opened empty while every node is in frame', () => {
    const cy = sized(400, 300)
    const sync = (positions: { x: number; y: number }[]): boolean =>
      fitAfterPositionSync(cy, positions, {
        hasSavedViewport: false,
        openedEmpty: true,
        moved: false,
      })
    cy.add({ group: 'nodes', data: { id: 'a' }, position: { x: 60, y: 60 } })
    expect(sync([{ x: 60, y: 60 }])).toBe(false)
    expect(cy.zoom()).toBe(1)
    // One node in frame is not enough
    cy.add({ group: 'nodes', data: { id: 'b' }, position: { x: 900, y: 60 } })
    expect(
      sync([
        { x: 60, y: 60 },
        { x: 900, y: 60 },
      ]),
    ).toBe(true)
    expect(shows(cy, { x: 60, y: 60, width: 840, height: 0 })).toBe(true)
  })

  // An app that gives no positions stacks its nodes on the canvas corner
  it('fits nodes on the edge of a network opened empty', () => {
    const cy = sized(400, 300)
    cy.add({ group: 'nodes', data: { id: 'a' }, position: { x: 0, y: 0 } })
    expect(
      fitAfterPositionSync(cy, [{ x: 0, y: 0 }], {
        hasSavedViewport: false,
        openedEmpty: true,
        moved: false,
      }),
    ).toBe(true)
  })

  it('fits a framed network from positions without measuring elements', () => {
    const cy = spread()
    const positions = positionsOf(cy)
    vi.spyOn(cy, 'elements').mockReturnValue({
      length: FRAMED_LOAD_MIN_ELEMENTS + 1,
    } as any)
    const measure = vi.spyOn(cy, 'nodes')
    fitAfterPositionSync(cy, positions, {
      hasSavedViewport: false,
      moved: false,
    })
    expect(measure).not.toHaveBeenCalled()
    const reference = sized(400, 300)
    fitToPositions(reference, positions)
    expect(cy.zoom()).toBe(reference.zoom())
    expect(cy.pan()).toEqual(reference.pan())
  })

  it('recovers a moved graph that left the frame through the position fit', () => {
    const cy = spread()
    cy.viewport({ zoom: 1, pan: { x: 5000, y: 5000 } })
    const positions = positionsOf(cy)
    expect(
      fitAfterPositionSync(cy, positions, {
        hasSavedViewport: true,
        moved: true,
      }),
    ).toBe(true)
    const reference = sized(400, 300)
    fitToPositions(reference, positions)
    expect(cy.zoom()).toBe(reference.zoom())
    expect(cy.pan()).toEqual(reference.pan())
  })

  it('keeps a saved camera that still shows the graph', () => {
    const cy = spread()
    cy.viewport({ zoom: 0.5, pan: { x: 100, y: 50 } })
    expect(
      fitAfterPositionSync(cy, positionsOf(cy), {
        hasSavedViewport: true,
        moved: true,
      }),
    ).toBe(false)
    expect(cy.zoom()).toBe(0.5)
    expect(cy.pan()).toEqual({ x: 100, y: 50 })
  })
})

// Every fit of the network view frames the nodes and the annotations, so a
// raw fit or zoom-setting viewport call added under NetworkPanel would leave
// the annotations out. Each file below that has one says why.
describe('fit sites under src/features/NetworkPanel', () => {
  const ROOT = join(process.cwd(), 'src/features/NetworkPanel')
  const ALLOWED: Record<string, string> = {
    // The helper itself
    'CyjsRenderer/networkFit.ts': 'computes and applies the fit target',
  }

  const sources = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) {
        return sources(path)
      }
      return /\.tsx?$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name)
        ? [path]
        : []
    })

  /** Code with comments removed, so a comment naming a fit does not count. */
  const code = (text: string): string =>
    text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

  const RAW_FIT = /\bcy\s*\.\s*fit\s*\(|\bcy\s*\.\s*viewport\s*\(\s*\{\s*zoom/

  it('has no raw cy.fit( or cy.viewport({ zoom outside the helper', () => {
    const offenders = sources(ROOT)
      .map((path) => relative(ROOT, path))
      .filter((path) => ALLOWED[path] === undefined)
      .filter((path) =>
        RAW_FIT.test(code(readFileSync(join(ROOT, path), 'utf8'))),
      )
    expect(offenders).toEqual([])
  })

  it('finds the helper’s own calls', () => {
    const helper = readFileSync(
      join(ROOT, 'CyjsRenderer/networkFit.ts'),
      'utf8',
    )
    expect(RAW_FIT.test(code(helper))).toBe(true)
  })
})
