// @vitest-environment node
import cytoscape, { type Core, type ElementDefinition } from 'cytoscape'
import { describe, expect, it, vi } from 'vitest'

import {
  EDGE_RELEASE_MARK,
  EDGES_SHOWN_MARK,
  type LoadProgress,
  loadProgressLabel,
  startFramedLoad,
} from './framedLoad'
import { fitToNodePositions } from './networkFit'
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

describe('startFramedLoad', () => {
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
    expect(progress).toEqual([{ added: 3, total: 10, nodes: 10, drawn: 3 }])
    expect(f.pending).toBe(1)
  })

  it('reports as drawn the streamed edges and those of the last release', () => {
    const cy = headless()
    const f = frames()
    const progress: LoadProgress[] = []
    startFramedLoad(cy, nodeDefs(2), edgeDefs(6, 2), {
      step: 1,
      frameBudgetMs: 0,
      streamedEdges: 2,
      edgeReleases: [4],
      nextFrame: f.nextFrame,
      onFrame: (p) => progress.push(p),
    })
    f.runAll()
    expect(progress.map((p) => `${p.added}:${p.drawn}`)).toEqual([
      '1:1',
      '2:2',
      '3:3',
      '4:4',
      // Held edges, then the release at 4 edges, then held again
      '5:4',
      '6:6',
      '7:6',
      '8:6',
    ])
  })

  it('labels the held phase "Preparing edges" with the drawn count', () => {
    expect(
      loadProgressLabel({
        added: 1_500,
        total: 3_000,
        nodes: 1_000,
        drawn: 1_000,
      }),
    ).toBe(`Preparing edges 500 / 2,000 · 0 drawn`)
    expect(
      loadProgressLabel({
        added: 1_500,
        total: 3_000,
        nodes: 1_000,
        drawn: 1_500,
      }),
    ).toBe(`Drawing edges 500 / 2,000`)
    expect(
      loadProgressLabel({ added: 400, total: 3_000, nodes: 1_000, drawn: 400 }),
    ).toBe(`Drawing nodes 400 / 1,000`)
  })

  it('tells the renderer of each node step, and of the edges once, at the end', () => {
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

  it('draws edges as they come up to streamedEdges, then holds the rest', () => {
    const cy = headless()
    const f = frames()
    const renderer = (
      cy as unknown as { renderer(): { notifications: number } }
    ).renderer()
    const told: string[] = []
    let last = renderer.notifications
    const record = (label: string): void => {
      told.push(`${label}:${renderer.notifications > last ? 'told' : '-'}`)
      last = renderer.notifications
    }
    performance.clearMarks(EDGES_SHOWN_MARK)
    startFramedLoad(cy, nodeDefs(3), edgeDefs(5, 3), {
      step: 2,
      frameBudgetMs: 0,
      streamedEdges: 3,
      nextFrame: f.nextFrame,
      onFrame: (p) => record(String(p.added)),
      onDone: () => record('done'),
    })
    f.runAll()
    // 2 edges, then 1 to reach 3, then the last 2 held until the end
    expect(told).toEqual([
      '2:told',
      '3:told',
      '5:told',
      '6:told',
      '8:-',
      'done:told',
    ])
    // Marked once, in the frame that showed the first edges
    expect(performance.getEntriesByName(EDGES_SHOWN_MARK).length).toBe(1)
  })

  it('marks the edges shown at the end when none stream', () => {
    const cy = headless()
    const f = frames()
    performance.clearMarks(EDGES_SHOWN_MARK)
    let marksBeforeDone = -1
    startFramedLoad(cy, nodeDefs(2), edgeDefs(2, 2), {
      step: 1,
      frameBudgetMs: 0,
      streamedEdges: 0,
      nextFrame: f.nextFrame,
      onFrame: (p) => {
        if (p.added === p.total) {
          marksBeforeDone =
            performance.getEntriesByName(EDGES_SHOWN_MARK).length
        }
      },
    })
    f.runAll()
    expect(marksBeforeDone).toBe(0)
    expect(performance.getEntriesByName(EDGES_SHOWN_MARK).length).toBe(1)
  })

  it('releases held edges once per release point, and all at the end', () => {
    const cy = headless()
    const f = frames()
    const renderer = (
      cy as unknown as { renderer(): { notifications: number } }
    ).renderer()
    const shown: number[] = []
    let last = renderer.notifications
    const record = (): void => {
      if (renderer.notifications > last) shown.push(cy.edges().length)
      last = renderer.notifications
    }
    performance.clearMarks(EDGE_RELEASE_MARK)
    // 10 edges: 2 stream, then releases at 4 edges and at half (5)
    startFramedLoad(cy, nodeDefs(2), edgeDefs(10, 2), {
      step: 3,
      frameBudgetMs: 0,
      streamedEdges: 2,
      edgeReleases: [4, 0.5],
      nextFrame: f.nextFrame,
      onFrame: record,
      onDone: record,
    })
    f.runAll()
    // Nodes, 2 streamed edges, a release at 4, at 5, then the last at 10
    expect(shown).toEqual([0, 2, 4, 5, 10])
    expect(cy.edges().length).toBe(10)
    expect(
      performance
        .getEntriesByName(EDGE_RELEASE_MARK)
        .map((e) => (e as PerformanceMark).detail),
    ).toEqual([
      { edges: 4, streamed: 2 },
      { edges: 5, streamed: 2 },
      { edges: 10, streamed: 2 },
    ])
  })

  it('ignores release points among the streamed edges or past the last', () => {
    const cy = headless()
    const f = frames()
    const renderer = (
      cy as unknown as { renderer(): { notifications: number } }
    ).renderer()
    const shown: number[] = []
    let last = renderer.notifications
    const record = (): void => {
      if (renderer.notifications > last) shown.push(cy.edges().length)
      last = renderer.notifications
    }
    startFramedLoad(cy, nodeDefs(1), edgeDefs(6, 1), {
      step: 2,
      frameBudgetMs: 0,
      streamedEdges: 2,
      edgeReleases: [1, 2, 0.25, 6, 99, Number.NaN],
      nextFrame: f.nextFrame,
      onFrame: record,
      onDone: record,
    })
    f.runAll()
    expect(shown).toEqual([0, 2, 6])
  })

  it('releases held edges every everyMs', () => {
    const cy = headless()
    const f = frames()
    const renderer = (
      cy as unknown as { renderer(): { notifications: number } }
    ).renderer()
    const shown: number[] = []
    let last = renderer.notifications
    const record = (): void => {
      if (renderer.notifications > last) shown.push(cy.edges().length)
      last = renderer.notifications
    }
    let clock = 0
    // Each read costs 5 ms: one step per frame, 10 ms per frame
    startFramedLoad(cy, nodeDefs(1), edgeDefs(8, 1), {
      step: 1,
      frameBudgetMs: 5,
      now: () => (clock += 5),
      edgeReleases: { everyMs: 30 },
      nextFrame: f.nextFrame,
      onFrame: record,
      onDone: record,
    })
    f.runAll()
    // Held from 15 ms; releases at 50 ms (4 edges) and 80 ms (7), then the end
    expect(shown).toEqual([0, 4, 7, 8])
  })

  it('waits for an animation frame while edges stream, then runs tasks', () => {
    const cy = headless()
    const rafs: (() => void)[] = []
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => {
      rafs.push(run)
      return rafs.length
    })
    try {
      const done = vi.fn()
      startFramedLoad(cy, nodeDefs(1), edgeDefs(4, 1), {
        step: 1,
        frameBudgetMs: 0,
        streamedEdges: 2,
        onDone: done,
      })
      // Node, then 2 streamed edges: each frame waits for a draw
      rafs.shift()?.()
      rafs.shift()?.()
      expect(cy.edges().length).toBe(2)
      // The held edges run as tasks, not animation frames
      expect(rafs.length).toBe(0)
    } finally {
      vi.unstubAllGlobals()
    }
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

describe('fitToNodePositions', () => {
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
