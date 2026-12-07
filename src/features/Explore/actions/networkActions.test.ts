import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Network } from '../../../models/NetworkModel/Network'
import type { Table } from '../../../models/TableModel/Table'

const m = vi.hoisted(() => {
  const styles: Record<string, Record<string, { mapping?: unknown }>> = {}
  return {
    styles,
    tables: {} as Record<string, { nodeTable: Table; edgeTable: Table }>,
    networks: new Map<string, Network>(),
    exclusiveSelect: vi.fn(() => ({ success: true })),
    open: vi.fn(),
    corePostEdit: vi.fn(),
    createContinuousMapping: vi.fn(
      (networkId: string, vp: string, opts: { attribute: string }) => {
        styles[networkId][vp] = {
          mapping: { type: 'continuous', attribute: opts.attribute },
        }
        return { success: true }
      },
    ),
    createDiscreteMapping: vi.fn(
      (
        networkId: string,
        vp: string,
        attribute: string,
        _t: string,
        map: unknown,
      ) => {
        styles[networkId][vp] = {
          mapping: { type: 'discrete', attribute, map },
        }
        return { success: true }
      },
    ),
    createWorkspaceFilter: vi.fn((name: string) => ({ id: 'f1', name })),
    setWorkspaceFilterRoot: vi.fn(),
    setSelectedWorkspaceFilterId: vi.fn(),
  }
})

vi.mock('../../../app-api/core/selectionApi', () => ({
  selectionApi: { exclusiveSelect: m.exclusiveSelect },
}))
vi.mock('../../../app-api/core/panelApi', () => ({
  panelApi: { open: m.open },
}))
vi.mock('../../../app-api/core/undo', () => ({ corePostEdit: m.corePostEdit }))
vi.mock('../../../app-api/core/visualStyleApi', () => ({
  visualStyleApi: {
    createContinuousMapping: m.createContinuousMapping,
    createDiscreteMapping: m.createDiscreteMapping,
  },
}))
vi.mock('../../../data/hooks/stores/VisualStyleStore', () => ({
  useVisualStyleStore: { getState: () => ({ visualStyles: m.styles }) },
}))
vi.mock('../../../data/hooks/stores/TableStore', () => ({
  useTableStore: { getState: () => ({ tables: m.tables }) },
}))
vi.mock('../../../data/hooks/stores/NetworkStore', () => ({
  useNetworkStore: { getState: () => ({ networks: m.networks }) },
}))
vi.mock('../../../data/hooks/stores/FilterStore', () => ({
  useFilterStore: {
    getState: () => ({
      createWorkspaceFilter: m.createWorkspaceFilter,
      setWorkspaceFilterRoot: m.setWorkspaceFilterRoot,
      setSelectedWorkspaceFilterId: m.setSelectedWorkspaceFilterId,
    }),
  },
}))

import {
  applyStyleMapping,
  createFilterFromRule,
  describeStyleChange,
  selectByRule,
  selectElements,
} from './networkActions'

const nodeTable: Table = {
  id: 'n',
  columns: [
    { name: 'degree', type: 'integer' },
    { name: 'type', type: 'string' },
  ],
  rows: new Map([
    ['1', { degree: 2, type: 'tf' }],
    ['2', { degree: 8, type: 'kinase' }],
    ['3', { degree: 10, type: 'kinase' }],
  ]),
}
const edgeTable: Table = { id: 'e', columns: [], rows: new Map() }

describe('networkActions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    m.tables.net1 = { nodeTable, edgeTable }
    m.networks.set('net1', {
      id: 'net1',
      nodes: [{ id: '1' }, { id: '2' }, { id: '3' }],
      edges: [],
    })
    for (const k of Object.keys(m.styles)) delete m.styles[k]
    m.styles.net1 = {}
  })

  it('selects nodes only for a node table', () => {
    expect(selectElements('net1', 'node', ['1']).ok).toBe(true)
    expect(m.exclusiveSelect).toHaveBeenCalledWith('net1', ['1'], [])
    selectElements('net1', 'edge', ['e1'])
    expect(m.exclusiveSelect).toHaveBeenLastCalledWith('net1', [], ['e1'])
  })

  it('selects the elements that pass a rule', () => {
    const result = selectByRule('net1', {
      table: 'node',
      column: 'degree',
      op: '>=',
      value: 8,
    })
    expect(result).toEqual({ ok: true, message: 'Selected 2 nodes' })
    expect(m.exclusiveSelect).toHaveBeenCalledWith('net1', ['2', '3'], [])
  })

  it('refuses a rule on a column the table does not have', () => {
    const result = selectByRule('net1', {
      table: 'node',
      column: 'nope',
      op: '>',
      value: 1,
    })
    expect(result.ok).toBe(false)
    expect(m.exclusiveSelect).not.toHaveBeenCalled()
  })

  it('refuses a rule that cannot run', () => {
    expect(
      selectByRule('net1', {
        table: 'node',
        column: 'degree',
        op: '>',
        value: 'x',
      }).ok,
    ).toBe(false)
  })

  it('creates a filter from a rule and shows the FILTER tab', () => {
    const result = createFilterFromRule(
      { table: 'node', column: 'degree', op: '>=', value: 8 },
      'Hubs',
    )
    expect(result.ok).toBe(true)
    expect(m.createWorkspaceFilter).toHaveBeenCalledWith('Hubs')
    expect(m.setWorkspaceFilterRoot).toHaveBeenCalledWith(
      'f1',
      expect.objectContaining({
        children: [expect.objectContaining({ columnName: 'degree' })],
      }),
    )
    expect(m.setSelectedWorkspaceFilterId).toHaveBeenCalledWith('f1')
    expect(m.open).toHaveBeenCalledWith('left', 'filter')
  })

  it('records an undo entry with the previous and the new mapping', () => {
    const previous = { type: 'passthrough', attribute: 'old' }
    m.styles.net1.nodeBackgroundColor = { mapping: previous }

    const result = applyStyleMapping(
      'net1',
      'nodeColor',
      'degree',
      'continuous',
    )

    expect(result.ok).toBe(true)
    expect(m.corePostEdit).toHaveBeenCalledTimes(1)
    const [networkId, , , undo, redo] = m.corePostEdit.mock.calls[0]
    expect(networkId).toBe('net1')
    expect(undo).toEqual(['net1', 'nodeBackgroundColor', previous])
    expect(redo).toEqual([
      'net1',
      'nodeBackgroundColor',
      { type: 'continuous', attribute: 'degree' },
    ])
  })

  it('writes width and height for node size, each undoable', () => {
    applyStyleMapping('net1', 'nodeSize', 'degree', 'continuous')
    expect(m.corePostEdit).toHaveBeenCalledTimes(2)
  })

  it('gives each distinct value its own color in a discrete mapping', () => {
    applyStyleMapping('net1', 'nodeColor', 'type', 'discrete')
    const map = m.createDiscreteMapping.mock.calls[0][4] as Record<
      string,
      string
    >
    // Most frequent first
    expect(Object.keys(map)).toEqual(['kinase', 'tf'])
    expect(new Set(Object.values(map)).size).toBe(2)
  })

  it('refuses a continuous mapping on a text column', () => {
    const result = applyStyleMapping('net1', 'nodeColor', 'type', 'continuous')
    expect(result.ok).toBe(false)
    expect(m.createContinuousMapping).not.toHaveBeenCalled()
    expect(m.corePostEdit).not.toHaveBeenCalled()
  })

  it('refuses a column the table does not have', () => {
    expect(
      applyStyleMapping('net1', 'edgeColor', 'degree', 'continuous').ok,
    ).toBe(false)
  })

  it('says which mappings a change replaces', () => {
    m.styles.net1.nodeBackgroundColor = { mapping: {} }
    expect(
      describeStyleChange('net1', 'nodeColor', 'degree', 'continuous'),
    ).toEqual({
      lines: ['Map node fill color to "degree" (continuous)'],
      replaces: ['node fill color'],
    })
  })
})
