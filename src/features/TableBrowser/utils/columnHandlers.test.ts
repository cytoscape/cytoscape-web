// @vitest-environment node
import { GridColumn } from '@glideapps/glide-data-grid'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  handleColumnMove,
  handleColumnResize,
  handleColumnResizes,
} from './columnHandlers'

describe('columnHandlers', () => {
  const mockMoveColumn = vi.fn()
  const mockSetColumnWidth = vi.fn()
  const mockCreateUpdatedTableDisplayConfiguration = vi.fn()
  const mockSetTableDisplayConfiguration = vi.fn()
  const mockSetNetworkModified = vi.fn()

  const mockNodeTable = { id: 'nodeTable', rows: new Map(), columns: [] }
  const networkId = 'test-network-1'

  const baseArgs = {
    networkId,
    currentTable: mockNodeTable as any,
    nodeTable: mockNodeTable as any,
    edgeTable: undefined,
    tableDisplayConfiguration: {
      nodeTable: {
        columnConfiguration: [],
        sortColumn: undefined,
        sortDirection: undefined,
      },
      edgeTable: {
        columnConfiguration: [],
        sortColumn: undefined,
        sortDirection: undefined,
      },
    } as any,
    createUpdatedTableDisplayConfiguration:
      mockCreateUpdatedTableDisplayConfiguration,
    setTableDisplayConfiguration: mockSetTableDisplayConfiguration,
    setNetworkModified: mockSetNetworkModified,
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockCreateUpdatedTableDisplayConfiguration.mockReturnValue('new-config')
  })

  describe('handleColumnMove', () => {
    it('moves a column and updates configuration', () => {
      const allColumns = [
        { id: 'col1', title: 'Col 1' },
        { id: 'col2', title: 'Col 2' },
        { id: 'col3', title: 'Col 3' },
      ]

      handleColumnMove({
        ...baseArgs,
        startIndex: 0,
        endIndex: 2,
        allColumns,
        tableDisplayConfiguration: {
          nodeTable: {
            columnConfiguration: [
              { attributeName: 'col1', visible: true, columnWidth: 100 },
              { attributeName: 'col2', visible: true, columnWidth: 100 },
              { attributeName: 'col3', visible: true, columnWidth: 100 },
            ],
            sortColumn: undefined,
            sortDirection: undefined,
          },
        } as any,
        moveColumn: mockMoveColumn,
      })

      // The moveColumn store action should be called
      expect(mockMoveColumn).toHaveBeenCalledWith(networkId, 'node', 0, 2)

      // Configuration should be updated with new order
      expect(mockCreateUpdatedTableDisplayConfiguration).toHaveBeenCalledWith({
        columnConfiguration: [
          { attributeName: 'col2', visible: true, columnWidth: 100 },
          { attributeName: 'col3', visible: true, columnWidth: 100 },
          { attributeName: 'col1', visible: true, columnWidth: 100 },
        ],
      })
      expect(mockSetTableDisplayConfiguration).toHaveBeenCalledWith(
        networkId,
        'new-config',
      )
      expect(mockSetNetworkModified).toHaveBeenCalledWith(networkId, true)
    })

    it('prevents moving virtual columns', () => {
      const allColumns = [{ id: '__id', isVirtual: true }, { id: 'col1' }]

      handleColumnMove({
        ...baseArgs,
        startIndex: 0,
        endIndex: 1,
        allColumns,
        moveColumn: mockMoveColumn,
      })

      expect(mockMoveColumn).not.toHaveBeenCalled()
      expect(mockSetTableDisplayConfiguration).not.toHaveBeenCalled()
    })

    it('moves the dragged column accurately when hidden columns precede or sit between visible columns', () => {
      const nodeTableWithHidden = {
        id: 'nodeTable',
        rows: new Map(),
        columns: [
          { name: 'hiddenA', type: 'string' },
          { name: 'col1', type: 'string' },
          { name: 'hiddenB', type: 'string' },
          { name: 'col2', type: 'string' },
          { name: 'col3', type: 'string' },
        ],
      }
      // Grid only receives visible columns (with virtual ID column at index 0)
      const allColumns = [
        { id: '__id', isVirtual: true },
        { id: 'col1', title: 'Col 1' },
        { id: 'col2', title: 'Col 2' },
        { id: 'col3', title: 'Col 3' },
      ]

      handleColumnMove({
        ...baseArgs,
        currentTable: nodeTableWithHidden as any,
        nodeTable: nodeTableWithHidden as any,
        startIndex: 1, // col1 in grid
        endIndex: 3, // col3 in grid
        allColumns,
        tableDisplayConfiguration: {
          nodeTable: {
            columnConfiguration: [
              { attributeName: 'hiddenA', visible: false, columnWidth: 100 },
              { attributeName: 'col1', visible: true, columnWidth: 100 },
              { attributeName: 'hiddenB', visible: false, columnWidth: 100 },
              { attributeName: 'col2', visible: true, columnWidth: 100 },
              { attributeName: 'col3', visible: true, columnWidth: 100 },
            ],
            sortColumn: undefined,
            sortDirection: undefined,
          },
        } as any,
        moveColumn: mockMoveColumn,
      })

      // col1 is at index 1 in the full table/config, col3 is at index 4
      expect(mockMoveColumn).toHaveBeenCalledWith(networkId, 'node', 1, 4)

      expect(mockCreateUpdatedTableDisplayConfiguration).toHaveBeenCalledWith({
        columnConfiguration: [
          { attributeName: 'hiddenA', visible: false, columnWidth: 100 },
          { attributeName: 'hiddenB', visible: false, columnWidth: 100 },
          { attributeName: 'col2', visible: true, columnWidth: 100 },
          { attributeName: 'col3', visible: true, columnWidth: 100 },
          { attributeName: 'col1', visible: true, columnWidth: 100 },
        ],
      })
    })

    it('moves a visible column backward across hidden columns', () => {
      const nodeTableWithHidden = {
        id: 'nodeTable',
        rows: new Map(),
        columns: [
          { name: 'col1', type: 'string' },
          { name: 'hiddenA', type: 'string' },
          { name: 'col2', type: 'string' },
          { name: 'col3', type: 'string' },
        ],
      }
      const allColumns = [
        { id: '__id', isVirtual: true },
        { id: 'col1', title: 'Col 1' },
        { id: 'col2', title: 'Col 2' },
        { id: 'col3', title: 'Col 3' },
      ]

      handleColumnMove({
        ...baseArgs,
        currentTable: nodeTableWithHidden as any,
        nodeTable: nodeTableWithHidden as any,
        startIndex: 3, // col3 in grid
        endIndex: 1, // col1 in grid
        allColumns,
        tableDisplayConfiguration: {
          nodeTable: {
            columnConfiguration: [
              { attributeName: 'col1', visible: true, columnWidth: 100 },
              { attributeName: 'hiddenA', visible: false, columnWidth: 100 },
              { attributeName: 'col2', visible: true, columnWidth: 100 },
              { attributeName: 'col3', visible: true, columnWidth: 100 },
            ],
            sortColumn: undefined,
            sortDirection: undefined,
          },
        } as any,
        moveColumn: mockMoveColumn,
      })

      expect(mockMoveColumn).toHaveBeenCalledWith(networkId, 'node', 3, 0)

      expect(mockCreateUpdatedTableDisplayConfiguration).toHaveBeenCalledWith({
        columnConfiguration: [
          { attributeName: 'col3', visible: true, columnWidth: 100 },
          { attributeName: 'col1', visible: true, columnWidth: 100 },
          { attributeName: 'hiddenA', visible: false, columnWidth: 100 },
          { attributeName: 'col2', visible: true, columnWidth: 100 },
        ],
      })
    })
  })

  describe('handleColumnResize', () => {
    it('resizes a column and updates configuration', () => {
      const allColumns = [{ id: 'col1' }, { id: 'col2' }]

      handleColumnResize({
        ...baseArgs,
        column: { id: 'col1' } as GridColumn,
        newSize: 200,
        colIndex: 0,
        allColumns,
        tableDisplayConfiguration: {
          nodeTable: {
            columnConfiguration: [
              { attributeName: 'col1', visible: true, columnWidth: 100 },
              { attributeName: 'col2', visible: true, columnWidth: 100 },
            ],
            sortColumn: undefined,
            sortDirection: undefined,
          },
        } as any,
        setColumnWidth: mockSetColumnWidth,
      })

      expect(mockSetColumnWidth).toHaveBeenCalledWith(
        networkId,
        'node',
        'col1',
        200,
      )

      expect(mockCreateUpdatedTableDisplayConfiguration).toHaveBeenCalledWith({
        columnConfiguration: [
          { attributeName: 'col1', visible: true, columnWidth: 200 },
          { attributeName: 'col2', visible: true, columnWidth: 100 },
        ],
      })
      expect(mockSetTableDisplayConfiguration).toHaveBeenCalledWith(
        networkId,
        'new-config',
      )
    })

    it('prevents resizing virtual columns', () => {
      const allColumns = [{ id: '__id', isVirtual: true }]

      handleColumnResize({
        ...baseArgs,
        column: { id: '__id' } as GridColumn,
        newSize: 200,
        colIndex: 0,
        allColumns,
        setColumnWidth: mockSetColumnWidth,
      })

      expect(mockSetColumnWidth).not.toHaveBeenCalled()
      expect(mockSetTableDisplayConfiguration).not.toHaveBeenCalled()
    })
  })

  describe('handleColumnResizes', () => {
    const configuration = {
      nodeTable: {
        columnConfiguration: [
          { attributeName: 'col1', visible: true, columnWidth: 100 },
          { attributeName: 'col2', visible: true, columnWidth: 100 },
          { attributeName: 'col3', visible: true, columnWidth: 100 },
        ],
        sortColumn: undefined,
        sortDirection: undefined,
      },
    } as any

    // #1126 review: one call per column started each save from the same
    // render-time configuration, so only the last column's width stuck
    it('saves every width of one gesture in one configuration', () => {
      const allColumns = [{ id: 'col1' }, { id: 'col2' }, { id: 'col3' }]

      handleColumnResizes({
        ...baseArgs,
        resizes: [
          { column: { id: 'col1' } as GridColumn, newSize: 150, colIndex: 0 },
          { column: { id: 'col3' } as GridColumn, newSize: 250, colIndex: 2 },
        ],
        allColumns,
        tableDisplayConfiguration: configuration,
        setColumnWidth: mockSetColumnWidth,
      })

      expect(mockCreateUpdatedTableDisplayConfiguration).toHaveBeenCalledTimes(
        1,
      )
      expect(mockCreateUpdatedTableDisplayConfiguration).toHaveBeenCalledWith({
        columnConfiguration: [
          { attributeName: 'col1', visible: true, columnWidth: 150 },
          { attributeName: 'col2', visible: true, columnWidth: 100 },
          { attributeName: 'col3', visible: true, columnWidth: 250 },
        ],
      })
      expect(mockSetTableDisplayConfiguration).toHaveBeenCalledTimes(1)
      expect(mockSetColumnWidth).toHaveBeenCalledWith(
        networkId,
        'node',
        'col1',
        150,
      )
      expect(mockSetColumnWidth).toHaveBeenCalledWith(
        networkId,
        'node',
        'col3',
        250,
      )
      expect(mockSetNetworkModified).toHaveBeenCalledTimes(1)
    })

    it('skips virtual columns and saves the rest', () => {
      const allColumns = [
        { id: '__elementId', isVirtual: true },
        { id: 'col2' },
      ]

      handleColumnResizes({
        ...baseArgs,
        resizes: [
          {
            column: { id: '__elementId' } as GridColumn,
            newSize: 150,
            colIndex: 0,
          },
          { column: { id: 'col2' } as GridColumn, newSize: 90, colIndex: 1 },
        ],
        allColumns,
        tableDisplayConfiguration: configuration,
        setColumnWidth: mockSetColumnWidth,
      })

      expect(mockSetColumnWidth).toHaveBeenCalledTimes(1)
      expect(mockCreateUpdatedTableDisplayConfiguration).toHaveBeenCalledWith({
        columnConfiguration: [
          { attributeName: 'col1', visible: true, columnWidth: 100 },
          { attributeName: 'col2', visible: true, columnWidth: 90 },
          { attributeName: 'col3', visible: true, columnWidth: 100 },
        ],
      })
    })

    it('writes nothing when every column is virtual', () => {
      handleColumnResizes({
        ...baseArgs,
        resizes: [
          {
            column: { id: '__elementId' } as GridColumn,
            newSize: 150,
            colIndex: 0,
          },
        ],
        allColumns: [{ id: '__elementId', isVirtual: true }],
        setColumnWidth: mockSetColumnWidth,
      })

      expect(mockSetTableDisplayConfiguration).not.toHaveBeenCalled()
      expect(mockSetNetworkModified).not.toHaveBeenCalled()
    })
  })
})
