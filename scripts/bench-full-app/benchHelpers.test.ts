// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { cx2Facts, ndexSummary, topSelfTime } from './benchHelpers.mjs'

// A V8 CPU profile: (root) calls a, a calls b. Samples name the leaf.
const profile = {
  nodes: [
    {
      id: 1,
      callFrame: { functionName: '(root)', url: '', lineNumber: -1 },
      children: [2, 4],
    },
    {
      id: 2,
      callFrame: {
        functionName: 'a',
        url: 'http://x/assets/index-abc.js?v=1',
        lineNumber: 9,
      },
      children: [3],
    },
    {
      id: 3,
      callFrame: {
        functionName: '',
        url: 'http://x/assets/cy.js',
        lineNumber: 0,
      },
    },
    { id: 4, callFrame: { functionName: '(idle)', url: '', lineNumber: -1 } },
  ],
  samples: [2, 3, 3, 4, 3],
  timeDeltas: [1000, 2000, 2000, 50000, 1000],
}

describe('topSelfTime', () => {
  it('sums self time per function, leaves out idle, largest first', () => {
    const { busyMs, top } = topSelfTime(profile, 5)
    expect(busyMs).toBe(6)
    expect(top).toEqual([
      { name: '(anonymous) cy.js:1', ms: 5, share: 5 / 6 },
      { name: 'a index-abc.js:10', ms: 1, share: 1 / 6 },
    ])
  })

  it('keeps only the first n', () => {
    expect(topSelfTime(profile, 1).top).toHaveLength(1)
  })
})

describe('cx2Facts', () => {
  const cx2 = [
    { CXVersion: '2.0', hasFragments: false },
    { metaData: [{ name: 'nodes', elementCount: 2 }] },
    { networkAttributes: [{ name: 'BioGRID: mouse' }] },
    { nodes: [{ id: 1 }, { id: 2 }] },
    { edges: [{ id: 1, s: 1, t: 2 }] },
    { edges: [{ id: 2, s: 2, t: 1 }] },
    { status: [{ success: true }] },
  ]

  it('counts nodes and edges over every fragment and reads the name', () => {
    expect(cx2Facts(cx2)).toEqual({
      name: 'BioGRID: mouse',
      nodes: 2,
      edges: 2,
      hasLayout: false,
    })
  })

  it('sees a layout when the nodes carry coordinates', () => {
    const laid = [{ nodes: [{ id: 1, x: 0, y: 0 }] }]
    expect(cx2Facts(laid).hasLayout).toBe(true)
  })
})

describe('ndexSummary', () => {
  it('builds the NDEx v2 summary the app reads for the network', () => {
    const facts = { name: 'm', nodes: 3, edges: 4, hasLayout: false }
    const summary = ndexSummary('uuid-1', facts, 1234)
    expect(summary).toMatchObject({
      externalId: 'uuid-1',
      name: 'm',
      nodeCount: 3,
      edgeCount: 4,
      hasLayout: false,
      visibility: 'PUBLIC',
      isReadOnly: true,
      cx2FileSize: 1234,
      properties: [],
    })
    expect(Number.isNaN(Date.parse(summary.creationTime))).toBe(false)
  })
})
