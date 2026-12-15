// @vitest-environment node
import { Item } from '@glideapps/glide-data-grid'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Cx2 } from '../../../models/CxModel/Cx2'
import { createCyNetworkFromCx2 } from '../../../models/CxModel/impl/converter'
import { exportCyNetworkToCx2 } from '../../../models/CxModel/impl/exporter'
import { validateCX2 } from '../../../models/CxModel/impl/validator'
import { UndoCommandType } from '../../../models/StoreModel/UndoStoreModel'
import { ValueType, ValueTypeName } from '../../../models/TableModel'
import { setValue } from '../../../models/TableModel/impl/inMemoryTable'
import { handleCellEdit } from './cellEditHandler'

// The `networkModified` flag is no longer asserted here: as of #680 it is set
// by `postEdit` (see `src/app-api/core/undo.test.ts`), not by these handlers.
describe('handleCellEdit', () => {
  const mockPostEdit = vi.fn()
  const mockSetCellValue = vi.fn()
  const mockNodeTable = { id: 'nodeTable', rows: new Map(), columns: [] }

  const baseArgs = {
    currentTable: mockNodeTable,
    nodeTable: mockNodeTable,
    currentNetworkId: 'test-network-1',
    postEdit: mockPostEdit,
    setCellValue: mockSetCellValue,
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('updates cell value for standard string column', () => {
    const rows = [{ id: 'node-1', name: 'Node 1' }]
    const allColumns = [{ id: 'name', type: ValueTypeName.String }]

    handleCellEdit({
      ...baseArgs,
      cell: [0, 0] as Item,
      newValue: { data: 'Updated Node 1' } as any,
      rows,
      allColumns,
    })

    expect(mockPostEdit).toHaveBeenCalledWith(
      UndoCommandType.SET_CELL_VALUE,
      'Set cell value',
      ['test-network-1', 'node', 'node-1', 'name', 'Node 1'],
      ['test-network-1', 'node', 'node-1', 'name', 'Updated Node 1'],
    )
    expect(mockSetCellValue).toHaveBeenCalledWith(
      'test-network-1',
      'node',
      'node-1',
      'name',
      'Updated Node 1',
    )
  })

  it('correctly associates column index with the right column using allColumns, ignoring shifted indexes', () => {
    // This specifically tests the fix for #626 where allColumns has virtual columns at the start
    const rows = [{ id: 'node-1', selected: false, name: 'Node 1' }]
    const allColumns = [
      { id: '__id', type: ValueTypeName.String, isVirtual: true },
      { id: 'selected', type: ValueTypeName.Boolean },
      { id: 'name', type: ValueTypeName.String },
    ]

    // User edits the 'selected' column which is index 1 in allColumns
    handleCellEdit({
      ...baseArgs,
      cell: [1, 0] as Item,
      newValue: { data: true } as any,
      rows,
      allColumns,
    })

    expect(mockSetCellValue).toHaveBeenCalledWith(
      'test-network-1',
      'node',
      'node-1',
      'selected', // the correct column key was used, not 'name'
      true,
    )
  })

  it('blocks updating integer column with float value', () => {
    const rows = [{ id: 'node-1', score: 10 }]
    const allColumns = [{ id: 'score', type: ValueTypeName.Integer }]

    handleCellEdit({
      ...baseArgs,
      cell: [0, 0] as Item,
      newValue: { data: 15.5 } as any,
      rows,
      allColumns,
    })

    // It should ignore the value completely
    expect(mockPostEdit).not.toHaveBeenCalled()
    expect(mockSetCellValue).not.toHaveBeenCalled()
  })

  it('deserializes list types before setting value', () => {
    const rows = [{ id: 'node-1', aliases: [] }]
    const allColumns = [{ id: 'aliases', type: ValueTypeName.ListString }]

    handleCellEdit({
      ...baseArgs,
      cell: [0, 0] as Item,
      newValue: { data: 'alias1, alias2' } as any,
      rows,
      allColumns,
    })

    expect(mockSetCellValue).toHaveBeenCalledWith(
      'test-network-1',
      'node',
      'node-1',
      'aliases',
      ['alias1', 'alias2'], // Parsed array
    )
  })

  // Edits to blank number cells are stored as numbers.
  describe('blank number cells', () => {
    it('stores a number typed into a blank Double cell', () => {
      handleCellEdit({
        ...baseArgs,
        cell: [0, 0] as Item,
        newValue: { data: 3.5 } as any,
        rows: [{ id: 'node-1' }],
        allColumns: [{ id: 'score', type: ValueTypeName.Double }],
      })

      expect(mockPostEdit).toHaveBeenCalledWith(
        UndoCommandType.SET_CELL_VALUE,
        'Set cell value',
        ['test-network-1', 'node', 'node-1', 'score', undefined],
        ['test-network-1', 'node', 'node-1', 'score', 3.5],
      )
      expect(mockSetCellValue).toHaveBeenCalledWith(
        'test-network-1',
        'node',
        'node-1',
        'score',
        3.5,
      )
    })

    it('converts numeric text for a Double column to a number', () => {
      handleCellEdit({
        ...baseArgs,
        cell: [0, 0] as Item,
        newValue: { data: '3.5' } as any,
        rows: [{ id: 'node-1' }],
        allColumns: [{ id: 'score', type: ValueTypeName.Double }],
      })

      expect(mockSetCellValue).toHaveBeenCalledWith(
        'test-network-1',
        'node',
        'node-1',
        'score',
        3.5,
      )
    })

    it.each([ValueTypeName.Integer, ValueTypeName.Long])(
      'stores a whole number typed into a blank %s cell',
      (type) => {
        handleCellEdit({
          ...baseArgs,
          cell: [0, 0] as Item,
          newValue: { data: '12' } as any,
          rows: [{ id: 'node-1' }],
          allColumns: [{ id: 'count', type }],
        })

        expect(mockSetCellValue).toHaveBeenCalledWith(
          'test-network-1',
          'node',
          'node-1',
          'count',
          12,
        )
      },
    )

    it.each(['abc', '', '  '])(
      'rejects the text %j for a Double column',
      (text) => {
        handleCellEdit({
          ...baseArgs,
          cell: [0, 0] as Item,
          newValue: { data: text } as any,
          rows: [{ id: 'node-1' }],
          allColumns: [{ id: 'score', type: ValueTypeName.Double }],
        })

        expect(mockPostEdit).not.toHaveBeenCalled()
        expect(mockSetCellValue).not.toHaveBeenCalled()
      },
    )

    it.each([
      [ValueTypeName.Integer, '12.5'],
      [ValueTypeName.Integer, 'abc'],
      [ValueTypeName.Long, '12.5'],
      [ValueTypeName.Long, 'abc'],
    ])('rejects the text for a %s column: %j', (type, text) => {
      handleCellEdit({
        ...baseArgs,
        cell: [0, 0] as Item,
        newValue: { data: text } as any,
        rows: [{ id: 'node-1' }],
        allColumns: [{ id: 'count', type }],
      })

      expect(mockPostEdit).not.toHaveBeenCalled()
      expect(mockSetCellValue).not.toHaveBeenCalled()
    })

    it('exports an edited blank Double cell as a number that re-imports', () => {
      const source: Cx2 = [
        { CXVersion: '2.0' },
        {
          metaData: [
            { name: 'nodes', elementCount: 2 },
            { name: 'edges', elementCount: 0 },
          ],
        },
        {
          attributeDeclarations: [
            { nodes: { name: { d: 'string' }, score: { d: 'double' } } },
          ],
        },
        {
          nodes: [
            { id: 0, v: { name: 'A' } },
            { id: 1, v: { name: 'B', score: 1.25 } },
          ],
        },
        { status: [{ success: true }] },
      ]
      const cyNetwork = createCyNetworkFromCx2('roundtrip-1091', source)
      const { nodeTable } = cyNetwork
      const allColumns = nodeTable.columns.map((c) => ({
        id: c.name,
        type: c.type,
      }))
      const scoreIndex = allColumns.findIndex((c) => c.id === 'score')

      handleCellEdit({
        ...baseArgs,
        currentTable: nodeTable,
        nodeTable,
        currentNetworkId: 'roundtrip-1091',
        cell: [scoreIndex, 0] as Item,
        newValue: { data: '3.5' } as any,
        rows: [{ id: '0', ...nodeTable.rows.get('0') }],
        allColumns,
        setCellValue: (
          _networkId: string,
          _tableType: 'node' | 'edge',
          cxId: string,
          columnKey: string,
          value: ValueType,
        ) => {
          setValue(nodeTable, cxId, columnKey, value)
        },
      })

      const exported = exportCyNetworkToCx2(cyNetwork)
      const nodesAspect = exported.find((aspect: any) =>
        Object.prototype.hasOwnProperty.call(aspect, 'nodes'),
      ) as any
      const node0 = nodesAspect.nodes.find((n: any) => n.id === 0)

      expect(node0.v.score).toBe(3.5)
      expect(validateCX2(exported).isValid).toBe(true)
      const reimported = createCyNetworkFromCx2('reimported-1091', exported)
      expect(reimported.nodeTable.rows.get('0')?.score).toBe(3.5)
    })
  })
})
