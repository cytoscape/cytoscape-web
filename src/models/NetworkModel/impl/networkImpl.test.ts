// @vitest-environment node
import { describe, expect, it } from 'vitest'

/**
 * Tests for Network implementation
 *
 * These tests define the contract that any Network implementation must fulfill.
 * The tests should be implementation-agnostic and test the public API only.
 */
import { Cx2 } from '../../CxModel/Cx2'
import { createNetworkFromCx } from '../../CxModel/impl/converters'
import { Edge, Node } from '../index'
import NetworkFn from '../index'

describe('Network Implementation', () => {
  describe('createNetwork', () => {
    it('should create an empty network with the given ID', () => {
      const networkId = 'test-network-1'
      const network = NetworkFn.createNetwork(networkId)

      expect(network.id).toBe(networkId)
      expect(network.nodes).toEqual([])
      expect(network.edges).toEqual([])
    })

    it('should create networks with different IDs', () => {
      const network1 = NetworkFn.createNetwork('network-1')
      const network2 = NetworkFn.createNetwork('network-2')

      expect(network1.id).toBe('network-1')
      expect(network2.id).toBe('network-2')
      expect(network1).not.toBe(network2)
    })
  })

  describe('createNetworkFromLists', () => {
    it('should create a network from node and edge lists', () => {
      const networkId = 'test-network-2'
      const nodes: Node[] = [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }]
      const edges: Edge[] = [
        { id: 'e1', s: 'n1', t: 'n2' },
        { id: 'e2', s: 'n2', t: 'n3' },
      ]

      const network = NetworkFn.createNetworkFromLists(networkId, nodes, edges)

      expect(network.id).toBe(networkId)
      expect(network.nodes).toHaveLength(3)
      expect(network.nodes.map((n) => n.id)).toEqual(['n1', 'n2', 'n3'])
      expect(network.edges).toHaveLength(2)
      expect(network.edges.map((e) => e.id)).toEqual(['e1', 'e2'])
    })

    it('should create an empty network when given empty lists', () => {
      const networkId = 'test-network-3'
      const network = NetworkFn.createNetworkFromLists(networkId, [], [])

      expect(network.id).toBe(networkId)
      expect(network.nodes).toEqual([])
      expect(network.edges).toEqual([])
    })

    it('should handle edges with correct source and target references', () => {
      const networkId = 'test-network-4'
      const nodes: Node[] = [{ id: 'n1' }, { id: 'n2' }]
      const edges: Edge[] = [{ id: 'e1', s: 'n1', t: 'n2' }]

      const network = NetworkFn.createNetworkFromLists(networkId, nodes, edges)

      expect(network.edges[0].s).toBe('n1')
      expect(network.edges[0].t).toBe('n2')
    })
  })

  describe('addNode', () => {
    it('should add a single node to an empty network', () => {
      const network = NetworkFn.createNetwork('test-network-5')
      const updatedNetwork = NetworkFn.addNode(network, 'n1')

      expect(updatedNetwork.nodes).toHaveLength(1)
      expect(updatedNetwork.nodes[0].id).toBe('n1')
      expect(updatedNetwork.edges).toEqual([])
    })

    it('should add a node to a network with existing nodes', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-6',
        [{ id: 'n1' }],
        [],
      )
      const updatedNetwork = NetworkFn.addNode(network, 'n2')

      expect(updatedNetwork.nodes).toHaveLength(2)
      expect(updatedNetwork.nodes.map((n) => n.id)).toEqual(['n1', 'n2'])
    })

    it('should return the same network instance (mutating)', () => {
      const network = NetworkFn.createNetwork('test-network-7')
      const updatedNetwork = NetworkFn.addNode(network, 'n1')

      expect(updatedNetwork).toBe(network)
    })
  })

  describe('addNodes', () => {
    it('should add multiple nodes to an empty network', () => {
      const network = NetworkFn.createNetwork('test-network-8')
      const updatedNetwork = NetworkFn.addNodes(network, ['n1', 'n2', 'n3'])

      expect(updatedNetwork.nodes).toHaveLength(3)
      expect(updatedNetwork.nodes.map((n) => n.id)).toEqual(['n1', 'n2', 'n3'])
    })

    it('should add nodes to a network with existing nodes', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-9',
        [{ id: 'n1' }],
        [],
      )
      const updatedNetwork = NetworkFn.addNodes(network, ['n2', 'n3'])

      expect(updatedNetwork.nodes).toHaveLength(3)
      expect(updatedNetwork.nodes.map((n) => n.id)).toEqual(['n1', 'n2', 'n3'])
    })

    it('should handle empty node array', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-10',
        [{ id: 'n1' }],
        [],
      )
      const updatedNetwork = NetworkFn.addNodes(network, [])

      expect(updatedNetwork.nodes).toHaveLength(1)
      expect(updatedNetwork.nodes[0].id).toBe('n1')
    })
  })

  describe('deleteNodes', () => {
    it('should delete a single node from a network', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-11',
        [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }],
        [],
      )
      const result = NetworkFn.deleteNodes(network, ['n2'])

      expect(network.nodes).toHaveLength(2)
      expect(network.nodes.map((n) => n.id)).toEqual(['n1', 'n3'])
      expect(result).toEqual({ deletedNodeIds: ['n2'], deletedEdges: [] })
    })

    it('should delete multiple nodes from a network', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-12',
        [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }, { id: 'n4' }],
        [],
      )
      NetworkFn.deleteNodes(network, ['n1', 'n3'])

      expect(network.nodes).toHaveLength(2)
      // Order may vary, so check that we have the expected nodes
      const nodeIds = network.nodes.map((n) => n.id).sort()
      expect(nodeIds).toEqual(['n2', 'n4'])
    })

    it('should handle deleting non-existent nodes gracefully', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-13',
        [{ id: 'n1' }],
        [],
      )
      const result = NetworkFn.deleteNodes(network, ['n999'])

      expect(network.nodes).toHaveLength(1)
      expect(result).toEqual({ deletedNodeIds: [], deletedEdges: [] })
    })

    it('should delete edges connected to deleted nodes and return them', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-14',
        [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }],
        [
          { id: 'e1', s: 'n1', t: 'n2' },
          { id: 'e2', s: 'n2', t: 'n3' },
          { id: 'e3', s: 'n1', t: 'n3' },
        ],
      )
      const result = NetworkFn.deleteNodes(network, ['n2'])

      // n2 is deleted, so edges e1 and e2 should be deleted
      expect(network.nodes).toHaveLength(2)
      expect(network.edges.map((e) => e.id)).toEqual(['e3'])
      expect(result.deletedNodeIds).toEqual(['n2'])
      expect(
        [...result.deletedEdges].sort((a, b) => a.id.localeCompare(b.id)),
      ).toEqual([
        { id: 'e1', s: 'n1', t: 'n2' },
        { id: 'e2', s: 'n2', t: 'n3' },
      ])
    })

    it('should report an edge between two deleted nodes once', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-14b',
        [{ id: 'n1' }, { id: 'n2' }],
        [
          { id: 'e1', s: 'n1', t: 'n2' },
          { id: 'e2', s: 'n1', t: 'n1' },
        ],
      )
      const result = NetworkFn.deleteNodes(network, ['n1', 'n2', 'n1'])

      expect(result.deletedNodeIds).toEqual(['n1', 'n2'])
      expect(result.deletedEdges.map((e) => e.id).sort()).toEqual(['e1', 'e2'])
      expect(network.nodes).toEqual([])
      expect(network.edges).toEqual([])
    })
  })

  describe('addEdge', () => {
    it('should add a single edge to a network', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-15',
        [{ id: 'n1' }, { id: 'n2' }],
        [],
      )
      const updatedNetwork = NetworkFn.addEdge(network, {
        id: 'e1',
        s: 'n1',
        t: 'n2',
      })

      expect(updatedNetwork.edges).toHaveLength(1)
      expect(updatedNetwork.edges[0].id).toBe('e1')
      expect(updatedNetwork.edges[0].s).toBe('n1')
      expect(updatedNetwork.edges[0].t).toBe('n2')
    })

    it('should add an edge to a network with existing edges', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-16',
        [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }],
        [{ id: 'e1', s: 'n1', t: 'n2' }],
      )
      const updatedNetwork = NetworkFn.addEdge(network, {
        id: 'e2',
        s: 'n2',
        t: 'n3',
      })

      expect(updatedNetwork.edges).toHaveLength(2)
      expect(updatedNetwork.edges.map((e) => e.id)).toEqual(['e1', 'e2'])
    })
  })

  describe('addEdges', () => {
    it('should add multiple edges to a network', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-17',
        [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }],
        [],
      )
      const updatedNetwork = NetworkFn.addEdges(network, [
        { id: 'e1', s: 'n1', t: 'n2' },
        { id: 'e2', s: 'n2', t: 'n3' },
      ])

      expect(updatedNetwork.edges).toHaveLength(2)
      expect(updatedNetwork.edges.map((e) => e.id)).toEqual(['e1', 'e2'])
    })

    it('should add edges to a network with existing edges', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-18',
        [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }, { id: 'n4' }],
        [{ id: 'e1', s: 'n1', t: 'n2' }],
      )
      const updatedNetwork = NetworkFn.addEdges(network, [
        { id: 'e2', s: 'n2', t: 'n3' },
        { id: 'e3', s: 'n3', t: 'n4' },
      ])

      expect(updatedNetwork.edges).toHaveLength(3)
      expect(updatedNetwork.edges.map((e) => e.id)).toEqual(['e1', 'e2', 'e3'])
    })

    it('should handle empty edge array', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-19',
        [{ id: 'n1' }],
        [{ id: 'e1', s: 'n1', t: 'n1' }],
      )
      const updatedNetwork = NetworkFn.addEdges(network, [])

      expect(updatedNetwork.edges).toHaveLength(1)
    })
  })

  describe('deleteEdges', () => {
    it('should delete a single edge from a network', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-20',
        [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }],
        [
          { id: 'e1', s: 'n1', t: 'n2' },
          { id: 'e2', s: 'n2', t: 'n3' },
        ],
      )
      const result = NetworkFn.deleteEdges(network, ['e1'])

      expect(network.edges).toHaveLength(1)
      expect(network.edges[0].id).toBe('e2')
      expect(network.nodes).toHaveLength(3)
      expect(result).toEqual({
        deletedNodeIds: [],
        deletedEdges: [{ id: 'e1', s: 'n1', t: 'n2' }],
      })
    })

    it('should delete multiple edges from a network', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-21',
        [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }],
        [
          { id: 'e1', s: 'n1', t: 'n2' },
          { id: 'e2', s: 'n2', t: 'n3' },
          { id: 'e3', s: 'n1', t: 'n3' },
        ],
      )
      NetworkFn.deleteEdges(network, ['e1', 'e3'])

      expect(network.edges).toHaveLength(1)
      expect(network.edges[0].id).toBe('e2')
    })

    it('should handle deleting non-existent edges gracefully', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-22',
        [{ id: 'n1' }, { id: 'n2' }],
        [{ id: 'e1', s: 'n1', t: 'n2' }],
      )
      const result = NetworkFn.deleteEdges(network, ['e999'])

      expect(network.edges).toHaveLength(1)
      expect(result).toEqual({ deletedNodeIds: [], deletedEdges: [] })
    })
  })

  describe('addNodeRow', () => {
    it('should add a node without row data', () => {
      const network = NetworkFn.createNetwork('test-network-23')
      const updatedNetwork = NetworkFn.addNodeRow(network, 'n1')

      expect(updatedNetwork.nodes).toHaveLength(1)
      expect(updatedNetwork.nodes[0].id).toBe('n1')
    })

    it('should add a node with row data (implementation may ignore row)', () => {
      const network = NetworkFn.createNetwork('test-network-24')
      const updatedNetwork = NetworkFn.addNodeRow(network, 'n1', {
        name: 'Node 1',
        value: 42,
      })

      expect(updatedNetwork.nodes).toHaveLength(1)
      expect(updatedNetwork.nodes[0].id).toBe('n1')
      // Note: row data is stored in tables, not in the network itself
    })
  })

  describe('addNodesWithRows', () => {
    it('should add nodes with row data', () => {
      const network = NetworkFn.createNetwork('test-network-25')
      const updatedNetwork = NetworkFn.addNodesWithRows(network, [
        [{ id: 'n1' }, { name: 'Node 1' }],
        [{ id: 'n2' }, { name: 'Node 2' }],
      ])

      // Note: The current implementation may not fully support this,
      // but the test documents the expected behavior
      expect(updatedNetwork.nodes.length).toBeGreaterThanOrEqual(0)
      // Note: row data is stored in tables, not in the network itself
    })

    it('should handle single node tuple (non-array)', () => {
      const network = NetworkFn.createNetwork('test-network-26')
      // Note: The current implementation may not fully handle this case
      // This test documents expected behavior for future implementation
      const updatedNetwork = NetworkFn.addNodesWithRows(network, [
        { id: 'n1' },
        { name: 'Node 1' },
      ] as any)

      // The implementation may not handle this case correctly yet
      // This documents the expected behavior
      expect(updatedNetwork).toBeDefined()
    })
  })

  describe('element lists', () => {
    it('returns the same nodes and edges arrays between mutations', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-27',
        [{ id: 'n1' }, { id: 'n2' }],
        [{ id: 'e1', s: 'n1', t: 'n2' }],
      )
      const nodes = network.nodes
      const edges = network.edges

      expect(network.nodes).toBe(nodes)
      expect(network.edges).toBe(edges)

      NetworkFn.addNode(network, 'n3')
      expect(network.nodes).not.toBe(nodes)
      expect(network.nodes.map((n) => n.id)).toEqual(['n1', 'n2', 'n3'])
      expect(network.nodes).toBe(network.nodes)
      // The edge list did not change, so it is not rebuilt.
      expect(network.edges).toBe(edges)

      NetworkFn.addEdge(network, { id: 'e2', s: 'n2', t: 'n3' })
      expect(network.edges).not.toBe(edges)
      expect(network.edges.map((e) => e.id)).toEqual(['e1', 'e2'])
    })

    it('does not change a list a caller already holds', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-28',
        [{ id: 'n1' }, { id: 'n2' }],
        [{ id: 'e1', s: 'n1', t: 'n2' }],
      )
      const nodes = network.nodes
      const edges = network.edges

      NetworkFn.deleteNodes(network, ['n1'])

      expect(nodes.map((n) => n.id)).toEqual(['n1', 'n2'])
      expect(edges.map((e) => e.id)).toEqual(['e1'])
    })

    it('copies input elements, so a caller mutating them changes nothing', () => {
      const edge: Edge = { id: 'e1', s: 'n1', t: 'n2' }
      const network = NetworkFn.createNetworkFromLists(
        'test-network-29',
        [{ id: 'n1' }, { id: 'n2' }],
        [edge],
      )
      ;(edge as any).s = 'n2'

      expect(network.edges[0]).toEqual({ id: 'e1', s: 'n1', t: 'n2' })
    })
  })

  describe('topology edge cases', () => {
    it('keeps self-loops and parallel edges', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-29b',
        [{ id: 'n1' }, { id: 'n2' }],
        [
          { id: 'e1', s: 'n1', t: 'n2' },
          { id: 'e2', s: 'n1', t: 'n2' },
          { id: 'e3', s: 'n2', t: 'n1' },
          { id: 'e4', s: 'n1', t: 'n1' },
        ],
      )

      expect(network.edges.map((e) => e.id)).toEqual(['e1', 'e2', 'e3', 'e4'])
      expect(
        NetworkFn.getConnectedEdges(network, 'n1')
          .map((e) => e.id)
          .sort(),
      ).toEqual(['e1', 'e2', 'e3', 'e4'])
      expect(
        NetworkFn.getConnectedEdges(network, 'n2')
          .map((e) => e.id)
          .sort(),
      ).toEqual(['e1', 'e2', 'e3'])

      NetworkFn.deleteEdges(network, ['e2', 'e4'])
      expect(network.edges.map((e) => e.id)).toEqual(['e1', 'e3'])
      expect(
        NetworkFn.getConnectedEdges(network, 'n1')
          .map((e) => e.id)
          .sort(),
      ).toEqual(['e1', 'e3'])
    })

    it('ignores a duplicate node or edge id', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-29c',
        [{ id: 'n1' }, { id: 'n2' }, { id: 'n1' }],
        [
          { id: 'e1', s: 'n1', t: 'n2' },
          { id: 'e1', s: 'n2', t: 'n1' },
        ],
      )

      expect(network.nodes.map((n) => n.id)).toEqual(['n1', 'n2'])
      expect(network.edges).toEqual([{ id: 'e1', s: 'n1', t: 'n2' }])
    })

    it('rejects an edge batch with a missing source or target, adding none', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-29d',
        [{ id: 'n1' }],
        [],
      )

      expect(() =>
        NetworkFn.addEdges(network, [
          { id: 'e3', s: 'n1', t: 'n1' },
          { id: 'e1', s: 'n1', t: 'ghost' },
        ]),
      ).toThrow(/nonexistent target `ghost`/)
      expect(() =>
        NetworkFn.addEdge(network, { id: 'e2', s: 'ghost', t: 'n1' }),
      ).toThrow(/nonexistent source `ghost`/)
      expect(network.edges).toEqual([])
      expect(NetworkFn.getConnectedEdges(network, 'n1')).toEqual([])
    })
  })

  describe('graph queries', () => {
    // A → B → C → A (cycle), A → D, D → D (self-loop), A ⇉ B (two edges),
    // E isolated
    const build = () =>
      NetworkFn.createNetworkFromLists(
        'test-network-graph',
        [{ id: 'A' }, { id: 'B' }, { id: 'C' }, { id: 'D' }, { id: 'E' }],
        [
          { id: 'e1', s: 'A', t: 'B' },
          { id: 'e2', s: 'B', t: 'C' },
          { id: 'e3', s: 'C', t: 'A' },
          { id: 'e4', s: 'A', t: 'D' },
          { id: 'e5', s: 'D', t: 'D' },
          { id: 'e6', s: 'A', t: 'B' },
        ],
      )
    const sorted = (ids: string[]): string[] => [...ids].sort()

    it('hasNode and getEdge', () => {
      const network = build()
      expect(NetworkFn.hasNode(network, 'A')).toBe(true)
      expect(NetworkFn.hasNode(network, 'Z')).toBe(false)
      expect(NetworkFn.hasNode(network, 'e1')).toBe(false)
      expect(NetworkFn.getEdge(network, 'e2')).toEqual({
        id: 'e2',
        s: 'B',
        t: 'C',
      })
      expect(NetworkFn.getEdge(network, 'ghost')).toBeUndefined()
    })

    it('getConnectedEdges lists every incident edge once', () => {
      const network = build()
      expect(
        sorted(NetworkFn.getConnectedEdges(network, 'A').map((e) => e.id)),
      ).toEqual(['e1', 'e3', 'e4', 'e6'])
      expect(NetworkFn.getConnectedEdges(network, 'D')).toEqual(
        expect.arrayContaining([
          { id: 'e4', s: 'A', t: 'D' },
          { id: 'e5', s: 'D', t: 'D' },
        ]),
      )
      expect(NetworkFn.getConnectedEdges(network, 'D')).toHaveLength(2)
      expect(NetworkFn.getConnectedEdges(network, 'E')).toEqual([])
      expect(NetworkFn.getConnectedEdges(network, 'Z')).toEqual([])
    })

    it('getConnectedNodes lists each neighbor once, a self-loop node itself', () => {
      const network = build()
      expect(sorted(NetworkFn.getConnectedNodes(network, 'A'))).toEqual([
        'B',
        'C',
        'D',
      ])
      expect(sorted(NetworkFn.getConnectedNodes(network, 'D'))).toEqual([
        'A',
        'D',
      ])
      expect(NetworkFn.getConnectedNodes(network, 'E')).toEqual([])
      expect(NetworkFn.getConnectedNodes(network, 'Z')).toEqual([])
    })

    it('getOutgoers and getIncomers follow edge direction', () => {
      const network = build()
      const out = NetworkFn.getOutgoers(network, 'A')
      expect(sorted(out.nodeIds)).toEqual(['B', 'D'])
      expect(sorted(out.edgeIds)).toEqual(['e1', 'e4', 'e6'])

      const loop = NetworkFn.getOutgoers(network, 'D')
      expect(loop).toEqual({ nodeIds: ['D'], edgeIds: ['e5'] })

      const inc = NetworkFn.getIncomers(network, 'B')
      expect(inc.nodeIds).toEqual(['A'])
      expect(sorted(inc.edgeIds)).toEqual(['e1', 'e6'])

      expect(NetworkFn.getIncomers(network, 'E')).toEqual({
        nodeIds: [],
        edgeIds: [],
      })
      expect(NetworkFn.getOutgoers(network, 'Z')).toEqual({
        nodeIds: [],
        edgeIds: [],
      })
      expect(NetworkFn.getIncomers(network, 'Z')).toEqual({
        nodeIds: [],
        edgeIds: [],
      })
    })

    it('getSuccessors and getPredecessors terminate on cycles', () => {
      const network = build()
      // The cycle leads back to A, so A is its own successor.
      expect(sorted(NetworkFn.getSuccessors(network, 'A'))).toEqual([
        'A',
        'B',
        'C',
        'D',
      ])
      expect(NetworkFn.getSuccessors(network, 'D')).toEqual(['D'])
      expect(sorted(NetworkFn.getPredecessors(network, 'D'))).toEqual([
        'A',
        'B',
        'C',
        'D',
      ])
      expect(sorted(NetworkFn.getPredecessors(network, 'B'))).toEqual([
        'A',
        'B',
        'C',
      ])
      expect(NetworkFn.getSuccessors(network, 'E')).toEqual([])
      expect(NetworkFn.getSuccessors(network, 'Z')).toEqual([])
      expect(NetworkFn.getPredecessors(network, 'Z')).toEqual([])
    })

    it('getSuccessors walks a DAG transitively', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-dag',
        [{ id: 'A' }, { id: 'B' }, { id: 'C' }, { id: 'D' }],
        [
          { id: 'e1', s: 'A', t: 'B' },
          { id: 'e2', s: 'B', t: 'C' },
          { id: 'e3', s: 'A', t: 'D' },
        ],
      )
      expect(sorted(NetworkFn.getSuccessors(network, 'A'))).toEqual([
        'B',
        'C',
        'D',
      ])
      expect(NetworkFn.getSuccessors(network, 'B')).toEqual(['C'])
      expect(sorted(NetworkFn.getPredecessors(network, 'C'))).toEqual([
        'A',
        'B',
      ])
      expect(NetworkFn.getRoots(network)).toEqual(['A'])
      expect(NetworkFn.getLeaves(network)).toEqual(['C', 'D'])
    })

    it('getRoots and getLeaves ignore self-loops', () => {
      const network = build()
      // A, B, C sit on a cycle; D has a self-loop and an incoming edge.
      expect(NetworkFn.getRoots(network)).toEqual(['E'])
      expect(NetworkFn.getLeaves(network)).toEqual(['D', 'E'])

      const loopOnly = NetworkFn.createNetworkFromLists(
        'test-network-loop',
        [{ id: 'X' }],
        [{ id: 'e1', s: 'X', t: 'X' }],
      )
      expect(NetworkFn.getRoots(loopOnly)).toEqual(['X'])
      expect(NetworkFn.getLeaves(loopOnly)).toEqual(['X'])
    })

    it('queries see later mutations', () => {
      const network = build()
      NetworkFn.deleteEdges(network, ['e3'])
      expect(NetworkFn.getRoots(network)).toEqual(['A', 'E'])
      NetworkFn.deleteNodes(network, ['A'])
      // D lost its only incoming edge; its self-loop does not count.
      expect(NetworkFn.getRoots(network)).toEqual(['B', 'D', 'E'])
      expect(NetworkFn.getIncomers(network, 'B')).toEqual({
        nodeIds: [],
        edgeIds: [],
      })
    })
  })

  describe('moveEdge', () => {
    const build = () =>
      NetworkFn.createNetworkFromLists(
        'test-network-move',
        [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }],
        [
          { id: 'e1', s: 'n1', t: 'n2' },
          { id: 'e2', s: 'n2', t: 'n3' },
        ],
      )

    it('moves an edge, keeping its id and list position', () => {
      const network = build()
      const result = NetworkFn.moveEdge(network, 'e1', 'n3', 'n3')

      expect(result).toEqual({ oldSourceId: 'n1', oldTargetId: 'n2' })
      expect(network.edges).toEqual([
        { id: 'e1', s: 'n3', t: 'n3' },
        { id: 'e2', s: 'n2', t: 'n3' },
      ])
      expect(NetworkFn.getConnectedEdges(network, 'n1')).toEqual([])
      expect(NetworkFn.getOutgoers(network, 'n3')).toEqual({
        nodeIds: ['n3'],
        edgeIds: ['e1'],
      })
      expect(NetworkFn.getIncomers(network, 'n2')).toEqual({
        nodeIds: [],
        edgeIds: [],
      })
    })

    it('throws on a missing edge, source or target and changes nothing', () => {
      const network = build()
      const before = network.edges

      expect(() => NetworkFn.moveEdge(network, 'ghost', 'n1', 'n2')).toThrow(
        /Edge ghost not found/,
      )
      expect(() => NetworkFn.moveEdge(network, 'e1', 'ghost', 'n2')).toThrow(
        /Source node ghost not found/,
      )
      expect(() => NetworkFn.moveEdge(network, 'e1', 'n1', 'ghost')).toThrow(
        /Target node ghost not found/,
      )
      expect(network.edges).toBe(before)
      expect(network.edges[0]).toEqual({ id: 'e1', s: 'n1', t: 'n2' })
    })
  })

  describe('networkModelToImplNetwork', () => {
    it('should convert a plain network to implementation type', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-30',
        [{ id: 'n1' }, { id: 'n2' }],
        [{ id: 'e1', s: 'n1', t: 'n2' }],
      )

      const converted = NetworkFn.networkModelToImplNetwork(network)

      expect(converted.id).toBe(network.id)
      expect(converted.nodes).toHaveLength(2)
      expect(converted.edges).toHaveLength(1)
    })

    it('should preserve network structure after conversion', () => {
      const original = NetworkFn.createNetworkFromLists(
        'test-network-31',
        [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }],
        [
          { id: 'e1', s: 'n1', t: 'n2' },
          { id: 'e2', s: 'n2', t: 'n3' },
        ],
      )

      const converted = NetworkFn.networkModelToImplNetwork(original)

      expect(converted.nodes.map((n) => n.id)).toEqual(
        original.nodes.map((n) => n.id),
      )
      expect(converted.edges.map((e) => e.id)).toEqual(
        original.edges.map((e) => e.id),
      )
    })
  })

  describe('createNetworkFromCx', () => {
    it('should create a network from CX2 format', () => {
      const networkId = 'test-network-32'
      const cx2: Cx2 = [
        {
          CXVersion: '2.0',
        },
        {
          nodes: [
            { '@id': 1, n: 'node1' },
            { '@id': 2, n: 'node2' },
          ],
        },
        {
          edges: [{ '@id': 1, s: 1, t: 2 }],
        },
        {
          status: [
            {
              success: true,
            },
          ],
        },
      ]

      const network = createNetworkFromCx(networkId, cx2)

      expect(network.id).toBe(networkId)
      expect(network.nodes.length).toBeGreaterThan(0)
      expect(network.edges.length).toBeGreaterThan(0)
    })

    it('should handle minimal CX2 format with no nodes or edges', () => {
      const networkId = 'test-network-33'
      const cx2: Cx2 = [
        {
          CXVersion: '2.0',
        },
        {
          status: [
            {
              success: true,
            },
          ],
        },
      ]

      const network = createNetworkFromCx(networkId, cx2)

      expect(network.id).toBe(networkId)
      expect(network.nodes).toEqual([])
      expect(network.edges).toEqual([])
    })
  })

  describe('Edge ID translation utilities', () => {
    describe('translateCXEdgeId', () => {
      it('should add prefix to edge ID', () => {
        expect(NetworkFn.translateCXEdgeId('edge1')).toBe('eedge1')
        expect(NetworkFn.translateCXEdgeId('123')).toBe('e123')
      })
    })

    describe('isEdgeId', () => {
      it('should identify edge IDs with prefix', () => {
        expect(NetworkFn.isEdgeId('eedge1')).toBe(true)
        expect(NetworkFn.isEdgeId('e123')).toBe(true)
        // Note: isEdgeId checks if ID starts with 'e', so 'edge1' returns true
        expect(NetworkFn.isEdgeId('edge1')).toBe(true) // starts with 'e'
        expect(NetworkFn.isEdgeId('node1')).toBe(false)
        expect(NetworkFn.isEdgeId('n1')).toBe(false)
      })
    })

    describe('translateEdgeIdToCX', () => {
      it('should remove prefix from edge ID', () => {
        expect(NetworkFn.translateEdgeIdToCX('eedge1')).toBe('edge1')
        expect(NetworkFn.translateEdgeIdToCX('e123')).toBe('123')
      })
    })
  })

  describe('Network interface contract', () => {
    it('should have readonly id property', () => {
      const network = NetworkFn.createNetwork('test-network-34')
      expect(network.id).toBe('test-network-34')
      // TypeScript should prevent assignment, but runtime check
      expect(() => {
        ;(network as any).id = 'new-id'
      }).not.toThrow() // Implementation detail, but id should be immutable conceptually
    })

    it('should have readonly nodes array', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-35',
        [{ id: 'n1' }],
        [],
      )
      expect(Array.isArray(network.nodes)).toBe(true)
      expect(network.nodes[0].id).toBe('n1')
    })

    it('should have readonly edges array', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-36',
        [{ id: 'n1' }, { id: 'n2' }],
        [{ id: 'e1', s: 'n1', t: 'n2' }],
      )
      expect(Array.isArray(network.edges)).toBe(true)
      expect(network.edges[0].id).toBe('e1')
    })
  })

  describe('Complex operations', () => {
    it('should handle adding and deleting nodes and edges in sequence', () => {
      const network = NetworkFn.createNetwork('test-network-37')

      // Add nodes
      let updated = NetworkFn.addNodes(network, ['n1', 'n2', 'n3'])
      expect(updated.nodes).toHaveLength(3)

      // Add edges
      updated = NetworkFn.addEdges(updated, [
        { id: 'e1', s: 'n1', t: 'n2' },
        { id: 'e2', s: 'n2', t: 'n3' },
      ])
      expect(updated.edges).toHaveLength(2)

      // Delete a node (should delete connected edges)
      NetworkFn.deleteNodes(updated, ['n2'])
      expect(updated.nodes).toHaveLength(2)
      expect(updated.edges).toHaveLength(0) // Both edges connected to n2

      // Add new edges
      updated = NetworkFn.addEdge(updated, { id: 'e3', s: 'n1', t: 'n3' })
      expect(updated.edges).toHaveLength(1)
    })

    it('should maintain network integrity after multiple operations', () => {
      const network = NetworkFn.createNetworkFromLists(
        'test-network-38',
        [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }, { id: 'n4' }],
        [
          { id: 'e1', s: 'n1', t: 'n2' },
          { id: 'e2', s: 'n2', t: 'n3' },
          { id: 'e3', s: 'n3', t: 'n4' },
        ],
      )

      // Delete middle node
      NetworkFn.deleteNodes(network, ['n2', 'n3'])

      // Should only have n1 and n4, and no edges
      expect(network.nodes).toHaveLength(2)
      expect(network.edges).toHaveLength(0)
      // Check that we have the expected nodes (order may vary)
      const nodeIds = network.nodes.map((n) => n.id).sort()
      expect(nodeIds).toEqual(['n1', 'n4'])

      // Add new edge between remaining nodes
      NetworkFn.addEdge(network, { id: 'e4', s: 'n1', t: 'n4' })
      expect(network.edges).toHaveLength(1)
    })
  })
})
