import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ValueTypeName } from '../../../models/TableModel'
import { useTableData } from './useTableData'
import { ID_COLUMN_ID } from '../idColumn'
import { TableBrowserTab } from '../components/TableBrowserTabs'

describe('useTableData', () => {
  const mockNodeTable = {
    id: 'nodes',
    rows: new Map([
      ['node1', { name: 'Node 1', score: 10 }],
      ['node2', { name: 'Node 2', score: 20 }],
    ]),
    columns: [
      { name: 'name', type: ValueTypeName.String },
      { name: 'score', type: ValueTypeName.Double },
    ],
  }

  const mockEdgeTable = {
    id: 'edges',
    rows: new Map([['edge1', { interaction: 'pp' }]]),
    columns: [{ name: 'interaction', type: ValueTypeName.String }],
  }

  it('initializes with node table columns and rows when currentTabIndex is 0', () => {
    const { result } = renderHook(() =>
      useTableData({
        currentTabIndex: TableBrowserTab.NODES,
        nodeTable: mockNodeTable as any,
        edgeTable: mockEdgeTable as any,
        network: undefined,
        tableDisplayConfiguration: undefined,
        selectedNodes: [],
        selectedEdges: [],
      }),
    )

    expect(result.current.currentTable).toBe(mockNodeTable)
    expect(result.current.allColumns.length).toBeGreaterThan(0)
    expect(result.current.allColumns[0].id).toBe(ID_COLUMN_ID)

    // Rows should be the full node table
    expect(result.current.rows.length).toBe(2)
  })

  it('filters rows based on selectedElements', () => {
    const { result } = renderHook(() =>
      useTableData({
        currentTabIndex: TableBrowserTab.NODES,
        nodeTable: mockNodeTable as any,
        edgeTable: mockEdgeTable as any,
        network: undefined,
        tableDisplayConfiguration: undefined,
        selectedNodes: ['node1'],
        selectedEdges: [],
      }),
    )

    // Should only return the selected node
    expect(result.current.rows.length).toBe(1)
    expect(result.current.rows[0].id).toBe('node1')
  })

  it('initializes sort state from tableDisplayConfiguration', () => {
    const mockDisplayConfig = {
      nodeTable: {
        sortColumn: 'score',
        sortDirection: 'descending' as const,
        columnConfiguration: [],
      },
      edgeTable: undefined,
    }

    const { result } = renderHook(() =>
      useTableData({
        currentTabIndex: TableBrowserTab.NODES,
        nodeTable: mockNodeTable as any,
        edgeTable: mockEdgeTable as any,
        network: undefined,
        tableDisplayConfiguration: mockDisplayConfig as any,
        selectedNodes: [],
        selectedEdges: [],
      }),
    )

    expect(result.current.sort.column).toBe('score')
    expect(result.current.sort.direction).toBe('desc')

    expect(result.current.rows[0].id).toBe('node2')
    expect(result.current.rows[1].id).toBe('node1')
  })

  it('leaves width off attribute columns so the grid auto-fits them', () => {
    const { result } = renderHook(() =>
      useTableData({
        currentTabIndex: TableBrowserTab.NODES,
        nodeTable: mockNodeTable as any,
        edgeTable: mockEdgeTable as any,
        network: undefined,
        tableDisplayConfiguration: undefined,
        selectedNodes: [],
        selectedEdges: [],
      }),
    )

    result.current.columns.forEach((col) => {
      expect(col).not.toHaveProperty('width')
    })
  })

  it('keeps a width the user dragged instead of auto-fitting it', () => {
    const mockDisplayConfig = {
      nodeTable: {
        sortColumn: undefined,
        sortDirection: undefined,
        columnConfiguration: [
          { attributeName: 'name', visible: true, columnWidth: 275 },
          { attributeName: 'score', visible: true, columnWidth: undefined },
        ],
      },
      edgeTable: undefined,
    }

    const { result } = renderHook(() =>
      useTableData({
        currentTabIndex: TableBrowserTab.NODES,
        nodeTable: mockNodeTable as any,
        edgeTable: mockEdgeTable as any,
        network: undefined,
        tableDisplayConfiguration: mockDisplayConfig as any,
        selectedNodes: [],
        selectedEdges: [],
      }),
    )

    const byId = (id: string) =>
      result.current.columns.find((c) => c.id === id) as any

    expect(byId('name').width).toBe(275)
    expect(byId('score')).not.toHaveProperty('width')
  })

  it('does not include edge virtual columns when both tables are undefined and currentTabIndex is 0', () => {
    const { result } = renderHook(() =>
      useTableData({
        currentTabIndex: 0,
        nodeTable: undefined,
        edgeTable: undefined,
        network: undefined,
        tableDisplayConfiguration: undefined,
        selectedNodes: [],
        selectedEdges: [],
      }),
    )

    const columnIds = result.current.allColumns.map((c) => c.id)
    expect(columnIds).not.toContain('__sourceNodeName')
    expect(columnIds).not.toContain('__targetNodeName')
  })

  it('names the source and target node of each edge row', () => {
    const network = {
      id: 'net',
      nodes: [{ id: 'node1' }, { id: 'node2' }],
      edges: [
        { id: 'edge0', s: 'node2', t: 'node2' },
        { id: 'edge1', s: 'node1', t: 'node2' },
      ],
    }
    const { result } = renderHook(() =>
      useTableData({
        currentTabIndex: TableBrowserTab.EDGES,
        nodeTable: mockNodeTable as any,
        edgeTable: mockEdgeTable as any,
        network: network as any,
        tableDisplayConfiguration: undefined,
        selectedNodes: [],
        selectedEdges: [],
      }),
    )

    const column = (id: string) =>
      result.current.allColumns.find((c: any) => c.id === id) as any
    const row = { id: 'edge1' }
    expect(column('__sourceNodeName').getValue(row)).toBe('Node 1')
    expect(column('__targetNodeName').getValue(row)).toBe('Node 2')
    expect(column('__sourceNodeName').getValue({ id: 'missing' })).toBe('')
  })

  // #1127 review: the network object stays the same when an edge is added,
  // so the edge index must follow the topology version, not the object
  it('names the nodes of an edge added after the first render', () => {
    const edges = [{ id: 'edge1', s: 'node1', t: 'node2' }]
    const network = { id: 'net', nodes: [], edges }
    const props = {
      currentTabIndex: TableBrowserTab.EDGES,
      nodeTable: mockNodeTable as any,
      edgeTable: mockEdgeTable as any,
      network: network as any,
      tableDisplayConfiguration: undefined,
      selectedNodes: [],
      selectedEdges: [],
    }
    const { result, rerender } = renderHook(
      (topologyVersion: number) => useTableData({ ...props, topologyVersion }),
      { initialProps: 1 },
    )
    const source = () =>
      (
        result.current.allColumns.find(
          (c: any) => c.id === '__sourceNodeName',
        ) as any
      ).getValue({ id: 'edge2' })
    expect(source()).toBe('')

    // Mutated in place, as NetworkFn.addEdge does
    edges.push({ id: 'edge2', s: 'node2', t: 'node1' })
    rerender(2)

    expect(source()).toBe('Node 2')
  })

  describe('sorting by a read-only column', () => {
    const nodeTable = {
      id: 'nodes',
      rows: new Map([
        ['1', { name: 'zed' }],
        ['2', { name: 'ann' }],
        ['10', { name: 'mia' }],
      ]),
      columns: [{ name: 'name', type: ValueTypeName.String }],
    }
    const edgeTable = {
      id: 'edges',
      rows: new Map([
        ['e10', {}],
        ['e1', {}],
        ['e2', {}],
      ]),
      columns: [],
    }
    const network = {
      id: 'net',
      nodes: [],
      edges: [
        { id: 'e1', s: '1', t: '2' },
        { id: 'e2', s: '2', t: '10' },
        { id: 'e10', s: '10', t: '1' },
      ],
    }
    const sorted = (sortColumn: string, sortDirection: string) => ({
      sortColumn,
      sortDirection,
      columnConfiguration: [],
    })
    const render = (initialTab: number, config: object) =>
      renderHook(
        (currentTabIndex: number) =>
          useTableData({
            currentTabIndex,
            nodeTable: nodeTable as any,
            edgeTable: edgeTable as any,
            network: network as any,
            tableDisplayConfiguration: config as any,
            selectedNodes: [],
            selectedEdges: [],
          }),
        { initialProps: initialTab },
      )
    const unsorted = { columnConfiguration: [] }

    it.each([
      ['__sourceNodeName', 'ascending', ['e2', 'e10', 'e1']],
      ['__sourceNodeName', 'descending', ['e1', 'e10', 'e2']],
      ['__targetNodeName', 'ascending', ['e1', 'e2', 'e10']],
      ['__targetNodeName', 'descending', ['e10', 'e2', 'e1']],
      [ID_COLUMN_ID, 'ascending', ['e1', 'e2', 'e10']],
      [ID_COLUMN_ID, 'descending', ['e10', 'e2', 'e1']],
    ])('sorts edges by %s, %s', (column, direction, expected) => {
      const { result } = render(TableBrowserTab.EDGES, {
        nodeTable: unsorted,
        edgeTable: sorted(column, direction),
      })
      expect(result.current.rows.map((r) => r.id)).toEqual(expected)
    })

    it('does not carry the sort of one table over to the other', () => {
      const { result, rerender } = render(TableBrowserTab.NODES, {
        nodeTable: sorted(ID_COLUMN_ID, 'descending'),
        edgeTable: unsorted,
      })
      expect(result.current.rows.map((r) => r.id)).toEqual(['10', '2', '1'])

      rerender(TableBrowserTab.EDGES)
      expect(result.current.sort.column).toBeUndefined()
      expect(result.current.rows.map((r) => r.id)).toEqual(['e10', 'e1', 'e2'])
    })
  })
})
