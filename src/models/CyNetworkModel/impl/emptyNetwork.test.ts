// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { createEmptyCyNetwork, suggestEmptyNetworkName } from './emptyNetwork'

describe('suggestEmptyNetworkName (#1075)', () => {
  it.each<[string, string[], string]>([
    ['no networks', [], 'Network'],
    ['only other names', ['Galactose', 'network', 'Network_1'], 'Network'],
    ['the name taken', ['Network'], 'Network 1'],
    ['numbered names taken', ['Network', 'Network 1'], 'Network 2'],
    ['a gap in the numbers', ['Network', 'Network 2'], 'Network 1'],
    ['a free base name', ['Network 1'], 'Network'],
    ['a repeated name', ['Network', 'Network', 'Network 1'], 'Network 2'],
  ])('with %s', (_case, existingNames, expected) => {
    expect(suggestEmptyNetworkName(existingNames)).toBe(expected)
  })
})

describe('createEmptyCyNetwork (#1075)', () => {
  it('has no elements, and one view of the same network', () => {
    const { network, networkViews } = createEmptyCyNetwork('new')

    expect(network.id).toBe('new')
    expect(network.nodes).toEqual([])
    expect(network.edges).toEqual([])
    expect(networkViews).toHaveLength(1)
    expect(networkViews[0].id).toBe('new')
    expect(networkViews[0].nodeViews).toEqual({})
  })

  it('has the columns new nodes and edges are named in, and no rows', () => {
    const { nodeTable, edgeTable } = createEmptyCyNetwork('new')

    expect(nodeTable.columns).toEqual([{ name: 'name', type: 'string' }])
    expect(edgeTable.columns).toEqual([
      { name: 'name', type: 'string' },
      { name: 'interaction', type: 'string' },
    ])
    expect(nodeTable.rows.size).toBe(0)
    expect(edgeTable.rows.size).toBe(0)
  })

  it('says it carries no style, so it gets Minimal', () => {
    expect(createEmptyCyNetwork('new').sourceHasStyle).toBe(false)
  })
})
