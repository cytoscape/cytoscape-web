// @vitest-environment node
import { describe, expect, it } from 'vitest'

import type { Network } from '../../NetworkModel'
import type { Table } from '../../TableModel'
import type { NetworkView } from '../../ViewModel'
import type {
  VisualProperty,
  VisualPropertyValueType,
  VisualStyle,
  VisualStyleSet,
} from '../../VisualStyleModel'
import type { CyNetwork } from '../CyNetwork'
import {
  extractSubnetwork,
  getSubnetworkElements,
  SubnetworkEdgeMode,
  suggestSubnetworkName,
} from './subnetwork'
import { DEFAULT_STYLE_DEPENDENCIES } from '@/models/VisualStyleModel/impl/styleDependenciesImpl'

// n1 —e1→ n2 —e2→ n3 —e3→ n4, plus a self-loop e4 on n2 and a parallel
// edge e5 n1→n2.
const network: Network = {
  id: 'net-1',
  nodes: [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }, { id: 'n4' }],
  edges: [
    { id: 'e1', s: 'n1', t: 'n2' },
    { id: 'e2', s: 'n2', t: 'n3' },
    { id: 'e3', s: 'n3', t: 'n4' },
    { id: 'e4', s: 'n2', t: 'n2' },
    { id: 'e5', s: 'n1', t: 'n2' },
  ],
}

describe('getSubnetworkElements — From Selected Nodes, All Edges', () => {
  const mode = SubnetworkEdgeMode.AllEdges

  it('keeps every edge whose two endpoints are selected', () => {
    const result = getSubnetworkElements(network, ['n1', 'n2'], [], mode)
    expect(result.nodeIds).toEqual(['n1', 'n2'])
    // Self-loops and parallel edges count; e2 leaves the selection.
    expect(result.edgeIds).toEqual(['e1', 'e4', 'e5'])
  })

  it('ignores the edge selection', () => {
    const result = getSubnetworkElements(network, ['n3'], ['e2', 'e3'], mode)
    expect(result.nodeIds).toEqual(['n3'])
    expect(result.edgeIds).toEqual([])
  })

  it('returns nothing when no node is selected', () => {
    const result = getSubnetworkElements(network, [], ['e1'], mode)
    expect(result).toEqual({ nodeIds: [], edgeIds: [] })
  })
})

describe('getSubnetworkElements — From Selected Nodes, Selected Edges', () => {
  const mode = SubnetworkEdgeMode.SelectedEdges

  it('keeps only the selected edges among the selected nodes', () => {
    const result = getSubnetworkElements(network, ['n1', 'n2'], ['e1'], mode)
    expect(result.nodeIds).toEqual(['n1', 'n2'])
    expect(result.edgeIds).toEqual(['e1'])
  })

  it('adds the endpoints of selected edges, as Cytoscape Desktop does', () => {
    const result = getSubnetworkElements(network, ['n1'], ['e3'], mode)
    expect(result.nodeIds).toEqual(['n1', 'n3', 'n4'])
    expect(result.edgeIds).toEqual(['e3'])
  })

  it('builds a network from selected edges alone', () => {
    const result = getSubnetworkElements(network, [], ['e2'], mode)
    expect(result.nodeIds).toEqual(['n2', 'n3'])
    expect(result.edgeIds).toEqual(['e2'])
  })
})

describe('getSubnetworkElements — untrusted ids', () => {
  it('drops ids that are not in the network and keeps network order', () => {
    const result = getSubnetworkElements(
      network,
      ['n2', 'ghost', 'n1', 'n2', '__proto__'],
      ['e9', 'e1', 'constructor'],
      SubnetworkEdgeMode.SelectedEdges,
    )
    expect(result.nodeIds).toEqual(['n1', 'n2'])
    expect(result.edgeIds).toEqual(['e1'])
  })
})

const makeTable = (id: string, ids: string[]): Table => ({
  id,
  columns: [{ name: 'name', type: 'string' }],
  rows: new Map(ids.map((rowId) => [rowId, { name: `label-${rowId}` }])),
})

const makeVp = (
  name: string,
  group: 'node' | 'edge' | 'network',
  bypass: Array<[string, VisualPropertyValueType]>,
): VisualProperty<VisualPropertyValueType> =>
  ({
    name,
    group,
    displayName: name,
    type: 'color',
    defaultValue: '#000000',
    bypassMap: new Map(bypass),
  }) as unknown as VisualProperty<VisualPropertyValueType>

const makeStyle = (): VisualStyle =>
  ({
    nodeBackgroundColor: makeVp('nodeBackgroundColor', 'node', [
      ['n1', '#ff0000'],
      ['n4', '#00ff00'],
    ]),
    edgeLineColor: makeVp('edgeLineColor', 'edge', [
      ['e1', '#0000ff'],
      ['e3', '#ffff00'],
    ]),
    networkBackgroundColor: makeVp('networkBackgroundColor', 'network', []),
  }) as unknown as VisualStyle

const view: NetworkView = {
  id: 'net-1',
  viewId: 'net-1-nodeLink-1',
  type: 'nodeLink',
  values: new Map(),
  nodeViews: {
    n1: { id: 'n1', x: 1, y: 2, values: new Map() },
    n2: { id: 'n2', x: 3, y: 4, values: new Map() },
    n3: { id: 'n3', x: 5, y: 6, values: new Map() },
    n4: { id: 'n4', x: 7, y: 8, values: new Map() },
  },
  edgeViews: {
    e1: { id: 'e1', values: new Map() },
    e2: { id: 'e2', values: new Map() },
    e3: { id: 'e3', values: new Map() },
    e4: { id: 'e4', values: new Map() },
    e5: { id: 'e5', values: new Map() },
  },
  selectedNodes: ['n1', 'n2'],
  selectedEdges: ['e1'],
}

const makeSource = (): CyNetwork => {
  const visualStyle = makeStyle()
  const visualStyleSet: VisualStyleSet = {
    activeStyleId: 's1',
    styles: {
      s1: {
        id: 's1',
        name: 'Default',
        visualStyle,
        dependencies: { ...DEFAULT_STYLE_DEPENDENCIES, nodeSizeLocked: true },
      },
      s2: { id: 's2', name: 'Other', visualStyle: makeStyle() },
    },
  }
  return {
    network,
    networkAttributes: { id: 'net-1', attributes: { name: 'Source' } },
    nodeTable: makeTable('net-1-node', ['n1', 'n2', 'n3', 'n4']),
    edgeTable: makeTable('net-1-edge', ['e1', 'e2', 'e3', 'e4', 'e5']),
    visualStyle,
    visualStyleSet,
    networkViews: [view],
    visualStyleOptions: {
      visualEditorProperties: {
        tableDisplayConfiguration: {
          nodeTable: { columnConfiguration: [] },
          edgeTable: { columnConfiguration: [] },
        },
      },
    },
    otherAspects: [{ cyGroups: [{ nodes: [1, 2, 3, 4] }] }],
    undoRedoStack: { undoStack: [{} as any], redoStack: [] },
  }
}

describe('extractSubnetwork', () => {
  const elements = { nodeIds: ['n1', 'n2'], edgeIds: ['e1', 'e4'] }

  it('keeps only the chosen nodes and edges under the new id', () => {
    const sub = extractSubnetwork(makeSource(), 'net-2', elements)
    expect(sub.network.id).toBe('net-2')
    expect(sub.network.nodes.map((n) => n.id)).toEqual(['n1', 'n2'])
    expect(sub.network.edges).toEqual([
      { id: 'e1', s: 'n1', t: 'n2' },
      { id: 'e4', s: 'n2', t: 'n2' },
    ])
  })

  it('copies the table rows of kept elements and every column', () => {
    const source = makeSource()
    const sub = extractSubnetwork(source, 'net-2', elements)
    expect([...sub.nodeTable.rows.keys()]).toEqual(['n1', 'n2'])
    expect(sub.nodeTable.rows.get('n1')).toEqual({ name: 'label-n1' })
    expect([...sub.edgeTable.rows.keys()]).toEqual(['e1', 'e4'])
    expect(sub.nodeTable.columns).toEqual(source.nodeTable.columns)
    // The copy is independent of the source.
    expect(sub.nodeTable.rows.get('n1')).not.toBe(
      source.nodeTable.rows.get('n1'),
    )
  })

  it('keeps bypasses of kept elements only, in every named style', () => {
    const sub = extractSubnetwork(makeSource(), 'net-2', elements)
    const check = (style: VisualStyle): void => {
      expect([...style.nodeBackgroundColor.bypassMap.entries()]).toEqual([
        ['n1', '#ff0000'],
      ])
      expect([...style.edgeLineColor.bypassMap.entries()]).toEqual([
        ['e1', '#0000ff'],
      ])
    }
    check(sub.visualStyle)
    expect(sub.visualStyleSet?.activeStyleId).toBe('s1')
    expect(Object.keys(sub.visualStyleSet?.styles ?? {})).toEqual(['s1', 's2'])
    check(sub.visualStyleSet!.styles.s1.visualStyle)
    check(sub.visualStyleSet!.styles.s2.visualStyle)
  })

  it('does not change the source network', () => {
    const source = makeSource()
    extractSubnetwork(source, 'net-2', elements)
    expect(source.network.nodes).toHaveLength(4)
    expect(source.nodeTable.rows.size).toBe(4)
    expect(source.visualStyle.nodeBackgroundColor.bypassMap.size).toBe(2)
    expect(source.networkViews[0].selectedNodes).toEqual(['n1', 'n2'])
  })

  it('keeps node positions and clears the selection', () => {
    const sub = extractSubnetwork(makeSource(), 'net-2', elements)
    const [subView] = sub.networkViews
    expect(Object.keys(subView.nodeViews)).toEqual(['n1', 'n2'])
    expect(subView.nodeViews.n2).toMatchObject({ x: 3, y: 4 })
    expect(Object.keys(subView.edgeViews)).toEqual(['e1', 'e4'])
    expect(subView.selectedNodes).toEqual([])
    expect(subView.selectedEdges).toEqual([])
    expect(subView.id).toBe('net-2')
    expect(subView.viewId).toBeUndefined()
  })

  it('drops opaque aspects, which may name elements that were left out', () => {
    const sub = extractSubnetwork(makeSource(), 'net-2', elements)
    expect(sub.otherAspects).toBeUndefined()
  })

  it('starts with an empty undo stack', () => {
    const sub = extractSubnetwork(makeSource(), 'net-2', elements)
    expect(sub.undoRedoStack).toEqual({ undoStack: [], redoStack: [] })
  })
})

describe('suggestSubnetworkName', () => {
  it('appends (1) to the source name', () => {
    expect(suggestSubnetworkName('Galactose', [])).toBe('Galactose(1)')
  })

  it('skips names already in the workspace', () => {
    expect(
      suggestSubnetworkName('Galactose', ['Galactose(1)', 'Galactose(2)']),
    ).toBe('Galactose(3)')
  })

  it('counts on from a numbered source, as Cytoscape Desktop does', () => {
    expect(suggestSubnetworkName('Galactose(2)', [])).toBe('Galactose(3)')
    expect(suggestSubnetworkName('Galactose(2)', ['Galactose(3)'])).toBe(
      'Galactose(4)',
    )
  })

  it('treats a non-numeric suffix as part of the name', () => {
    expect(suggestSubnetworkName('Net(a)', [])).toBe('Net(a)(1)')
    expect(suggestSubnetworkName('Net()', [])).toBe('Net()(1)')
  })

  it('counts on exactly past the largest safe integer', () => {
    expect(suggestSubnetworkName('Net(99999999999999999999)', [])).toBe(
      'Net(100000000000000000000)',
    )
    // A Number counter stops advancing at 2^53 and loops forever.
    expect(
      suggestSubnetworkName('Net(9007199254740991)', ['Net(9007199254740992)']),
    ).toBe('Net(9007199254740993)')
  })

  it('names an unnamed network', () => {
    expect(suggestSubnetworkName('', [])).toBe('Network(1)')
  })
})
