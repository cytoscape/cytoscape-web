// @vitest-environment node
import cytoscape, { type Core, type ElementDefinition } from 'cytoscape'
import { describe, expect, it, vi } from 'vitest'

import {
  fitToNodePositions,
  type LoadProgress,
  startFramedLoad,
} from './framedLoad'
import { hasPendingFit } from './useCenterAnchoredResize'

const nodeDefs = (count: number): ElementDefinition[] =>
  Array.from({ length: count }, (_, i) => ({
    group: 'nodes',
    data: { id: `n${i}` },
    position: { x: i * 10, y: i * 5 },
  }))

const edgeDefs = (count: number, nodes: number): ElementDefinition[] =>
  Array.from({ length: count }, (_, i) => ({
    group: 'edges',
    data: {
      id: `e${i}`,
      source: `n${i % nodes}`,
      target: `n${(i + 1) % nodes}`,
    },
  }))

const headless = (): Core => cytoscape({ headless: true, styleEnabled: true })

/** A frame queue the test runs by hand. */
const frames = () => {
  const queue: (() => void)[] = []
  return {
    nextFrame: (run: () => void) => queue.push(run),
    runOne: () => queue.shift()?.(),
    runAll: () => {
      while (queue.length > 0) queue.shift()?.()
    },
    get pending() {
      return queue.length
    },
  }
}

describe('startFramedLoad (Q-35)', () => {
  it('adds every node before any edge, one step per frame at budget 0', () => {
    const cy = headless()
    const f = frames()
    const seen: { nodes: number; edges: number }[] = []
    startFramedLoad(cy, nodeDefs(5), edgeDefs(4, 5), {
      step: 2,
      frameBudgetMs: 0,
      nextFrame: f.nextFrame,
      onFrame: () =>
        seen.push({ nodes: cy.nodes().length, edges: cy.edges().length }),
    })
    // The first frame runs before startFramedLoad returns
    expect(seen).toEqual([{ nodes: 2, edges: 0 }])
    f.runAll()
    expect(seen).toEqual([
      { nodes: 2, edges: 0 },
      { nodes: 4, edges: 0 },
      { nodes: 5, edges: 0 },
      { nodes: 5, edges: 2 },
      { nodes: 5, edges: 4 },
    ])
  })

  it('spends the frame budget, then waits for the next frame', () => {
    const cy = headless()
    const f = frames()
    let clock = 0
    const progress: LoadProgress[] = []
    startFramedLoad(cy, nodeDefs(10), [], {
      step: 1,
      frameBudgetMs: 3,
      // Each step costs 1 ms
      now: () => clock++,
      nextFrame: f.nextFrame,
      onFrame: (p) => progress.push(p),
    })
    expect(progress).toEqual([{ added: 3, total: 10, nodes: 10 }])
    expect(f.pending).toBe(1)
  })

  it('tells the renderer of each node step, and of the edges once, at the end (Q-39)', () => {
    const cy = headless()
    const f = frames()
    // The headless renderer counts what it is told
    const renderer = (
      cy as unknown as { renderer(): { notifications: number } }
    ).renderer()
    const told: string[] = []
    let last = renderer.notifications
    const record = (label: string): void => {
      told.push(`${label}:${renderer.notifications > last ? 'told' : '-'}`)
      last = renderer.notifications
    }
    startFramedLoad(cy, nodeDefs(3), edgeDefs(4, 3), {
      step: 2,
      frameBudgetMs: 0,
      nextFrame: f.nextFrame,
      onFrame: (p) => record(String(p.added)),
      onDone: () => record('done'),
    })
    f.runAll()
    expect(told).toEqual(['2:told', '3:told', '5:-', '7:-', 'done:told'])
    // Styled when added, not when the renderer draws
    const edge = cy.getElementById('e0')
    expect(edge.style('display')).toBe('element')
    expect(cy.edges().length).toBe(4)
  })

  it('reports the last node once, before the edges, and the end once', () => {
    const cy = headless()
    const f = frames()
    const events: string[] = []
    startFramedLoad(cy, nodeDefs(3), edgeDefs(3, 3), {
      step: 2,
      frameBudgetMs: 0,
      nextFrame: f.nextFrame,
      onNodesAdded: () => events.push(`nodes:${cy.edges().length}`),
      onFrame: (p) => events.push(`frame:${p.added}`),
      onDone: () => events.push('done'),
    })
    f.runAll()
    expect(events).toEqual([
      'frame:2',
      'nodes:0',
      'frame:3',
      'frame:5',
      'frame:6',
      'done',
    ])
  })

  it('adds nothing more once cancelled or destroyed', () => {
    const cy = headless()
    const f = frames()
    const onDone = vi.fn()
    const load = startFramedLoad(cy, nodeDefs(4), [], {
      step: 1,
      frameBudgetMs: 0,
      nextFrame: f.nextFrame,
      onDone,
    })
    load.cancel()
    f.runAll()
    expect(cy.nodes().length).toBe(1)

    const other = headless()
    startFramedLoad(other, nodeDefs(4), [], {
      step: 1,
      frameBudgetMs: 0,
      nextFrame: f.nextFrame,
      onDone,
    })
    other.destroy()
    expect(() => f.runAll()).not.toThrow()
    expect(onDone).not.toHaveBeenCalled()
  })
})

describe('fitToNodePositions (Q-35)', () => {
  const sized = (width: number, height: number): Core => {
    const cy = headless()
    vi.spyOn(cy, 'width').mockReturnValue(width)
    vi.spyOn(cy, 'height').mockReturnValue(height)
    return cy
  }

  it('centers the node coordinates and fits them inside the padding', () => {
    const cy = sized(460, 260)
    const nodes: ElementDefinition[] = [
      { data: { id: 'a' }, position: { x: 0, y: 0 } },
      { data: { id: 'b' }, position: { x: 200, y: 100 } },
    ]
    expect(fitToNodePositions(cy, nodes, 30)).toBe(true)
    // min(400 / 200, 200 / 100) = 2
    expect(cy.zoom()).toBe(2)
    expect(cy.pan()).toEqual({ x: 230 - 200, y: 130 - 100 })
  })

  const one: ElementDefinition[] = [
    { data: { id: 'a' }, position: { x: 5, y: 5 } },
  ]
  const two: ElementDefinition[] = [
    ...one,
    { data: { id: 'b' }, position: { x: 50, y: 50 } },
  ]

  it('leaves the viewport alone without an extent', () => {
    expect(fitToNodePositions(sized(400, 400), one)).toBe(false)
    expect(fitToNodePositions(sized(400, 400), [])).toBe(false)
  })

  it('defers the fit on a canvas not laid out yet', () => {
    // useCenterAnchoredResize redoes it once the canvas has its size
    const cy = sized(0, 0)
    expect(fitToNodePositions(cy, two)).toBe(true)
    expect(cy.zoom()).toBe(1)
    expect(hasPendingFit(cy)).toBe(true)
  })

  it('reports a laid-out canvas smaller than the padding', () => {
    const cy = sized(400, 55)
    expect(fitToNodePositions(cy, two)).toBe(false)
    expect(hasPendingFit(cy)).toBe(false)
  })
})
