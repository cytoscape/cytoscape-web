import { GridColumn } from '@glideapps/glide-data-grid'
import { IdType } from '../../../models/IdType'
import { Table } from '../../../models/TableModel'
import { TableDisplayConfiguration } from '../../../models/TableModel/TableDisplayConfiguration'

export interface HandleColumnMoveArgs {
  startIndex: number
  endIndex: number
  allColumns: any[]
  networkId: IdType
  currentTable: Table | undefined
  nodeTable: Table | undefined
  edgeTable: Table | undefined
  tableDisplayConfiguration: TableDisplayConfiguration | undefined
  moveColumn: (
    networkId: IdType,
    tableType: 'node' | 'edge',
    startIndex: number,
    endIndex: number,
  ) => void
  createUpdatedTableDisplayConfiguration: (
    partialConfig: any,
  ) => TableDisplayConfiguration
  setTableDisplayConfiguration: (
    networkId: IdType,
    config: TableDisplayConfiguration,
  ) => void
  setNetworkModified: (networkId: IdType, isModified: boolean) => void
}

export const handleColumnMove = ({
  startIndex,
  endIndex,
  allColumns,
  networkId,
  currentTable,
  nodeTable,
  edgeTable,
  tableDisplayConfiguration,
  moveColumn,
  createUpdatedTableDisplayConfiguration,
  setTableDisplayConfiguration,
  setNetworkModified,
}: HandleColumnMoveArgs): void => {
  // Don't allow moving virtual columns
  const startColumn = allColumns[startIndex]
  const endColumn = allColumns[endIndex]
  if ((startColumn as any)?.isVirtual || (endColumn as any)?.isVirtual) {
    return
  }

  // offset the virtual column indices
  const realColumns = allColumns.filter((col) => !(col as any).isVirtual)
  const startColId = allColumns[startIndex]?.id
  const endColId = allColumns[endIndex]?.id
  const realStartIndex = realColumns.findIndex((col) => col.id === startColId)
  const realEndIndex = realColumns.findIndex((col) => col.id === endColId)
  if (realStartIndex === -1 || realEndIndex === -1) return

  const isNodeTable = currentTable === nodeTable
  const tableType = isNodeTable ? 'node' : 'edge'
  const activeTable = isNodeTable ? nodeTable : edgeTable

  // allColumns excludes hidden columns, whereas the table and its display
  // configuration include them; resolve indices by column name in each so a
  // hidden column is never moved instead of the dragged column.
  const tableColumns = activeTable?.columns ?? []
  const tableStartIndex = tableColumns.findIndex(
    (col) => col.name === startColId,
  )
  const tableEndIndex = tableColumns.findIndex((col) => col.name === endColId)
  const moveStartIndex =
    tableStartIndex !== -1 ? tableStartIndex : realStartIndex
  const moveEndIndex = tableEndIndex !== -1 ? tableEndIndex : realEndIndex

  moveColumn(networkId, tableType, moveStartIndex, moveEndIndex)

  // Create updated column configuration with moved column
  // Temporary fix: fallback to table columns if tableDisplayConfiguration is missing
  const defaultConfig: any = {
    columnConfiguration:
      activeTable?.columns?.map((col) => ({
        attributeName: col.name,
        visible: true,
        columnWidth: undefined,
      })) ?? [],
    sortColumn: undefined,
    sortDirection: undefined,
  }
  const currentConfig = isNodeTable
    ? (tableDisplayConfiguration?.nodeTable ?? defaultConfig)
    : (tableDisplayConfiguration?.edgeTable ?? defaultConfig)

  const nextColumnConfig = [...currentConfig.columnConfiguration]
  const configStartIndex = nextColumnConfig.findIndex(
    (col: any) => col.attributeName === startColId,
  )
  const configEndIndex = nextColumnConfig.findIndex(
    (col: any) => col.attributeName === endColId,
  )
  if (configStartIndex !== -1 && configEndIndex !== -1) {
    const [movedColumn] = nextColumnConfig.splice(configStartIndex, 1)
    nextColumnConfig.splice(configEndIndex, 0, movedColumn)
  }

  const newTableDisplayConfiguration = createUpdatedTableDisplayConfiguration({
    columnConfiguration: nextColumnConfig,
  })

  setTableDisplayConfiguration(networkId, newTableDisplayConfiguration)
  setNetworkModified(networkId, true)
}

/** One column's new width, as Glide reports it */
export interface ColumnResize {
  column: GridColumn
  newSize: number
  colIndex: number
}

interface ColumnResizeContext {
  allColumns: any[]
  networkId: IdType
  currentTable: Table | undefined
  nodeTable: Table | undefined
  edgeTable: Table | undefined
  tableDisplayConfiguration: TableDisplayConfiguration | undefined
  setColumnWidth: (
    networkId: IdType,
    tableType: 'node' | 'edge',
    columnId: string,
    width: number,
  ) => void
  createUpdatedTableDisplayConfiguration: (
    partialConfig: any,
  ) => TableDisplayConfiguration
  setTableDisplayConfiguration: (
    networkId: IdType,
    config: TableDisplayConfiguration,
  ) => void
  setNetworkModified: (networkId: IdType, isModified: boolean) => void
}

export type HandleColumnResizeArgs = ColumnResize & ColumnResizeContext

export interface HandleColumnResizesArgs extends ColumnResizeContext {
  resizes: readonly ColumnResize[]
}

export const handleColumnResize = ({
  column,
  newSize,
  colIndex,
  ...context
}: HandleColumnResizeArgs): void => {
  handleColumnResizes({ ...context, resizes: [{ column, newSize, colIndex }] })
}

/**
 * Save the widths of every column one gesture resized, in one configuration
 * write. Glide resizes each selected column along with the dragged (or
 * fitted) one; saving them one call at a time, every call would start from
 * the configuration of the last render and only the last width would stick.
 * Virtual columns (ID, Source Node, Target Node) have no configuration entry
 * and keep their width.
 */
export const handleColumnResizes = ({
  resizes,
  allColumns,
  networkId,
  currentTable,
  nodeTable,
  edgeTable,
  tableDisplayConfiguration,
  setColumnWidth,
  createUpdatedTableDisplayConfiguration,
  setTableDisplayConfiguration,
  setNetworkModified,
}: HandleColumnResizesArgs): void => {
  const widths = new Map<string, number>()
  for (const { column, newSize, colIndex } of resizes) {
    if (column?.id === undefined) continue
    if ((allColumns[colIndex] as any)?.isVirtual) continue
    widths.set(column.id, newSize)
  }
  if (widths.size === 0) {
    return
  }

  const tableType = currentTable === nodeTable ? 'node' : 'edge'
  for (const [columnId, width] of widths) {
    setColumnWidth(networkId, tableType, columnId, width)
  }

  // Update the width in the tableDisplayConfiguration
  const defaultConfig: any = {
    columnConfiguration:
      (currentTable === nodeTable ? nodeTable : edgeTable)?.columns?.map(
        (col) => ({
          attributeName: col.name,
          visible: true,
          columnWidth: undefined,
        }),
      ) ?? [],
    sortColumn: undefined,
    sortDirection: undefined,
  }
  const currentConfig =
    currentTable === nodeTable
      ? (tableDisplayConfiguration?.nodeTable ?? defaultConfig)
      : (tableDisplayConfiguration?.edgeTable ?? defaultConfig)

  const nextColumnConfig = currentConfig.columnConfiguration.map((col: any) =>
    widths.has(col.attributeName)
      ? { ...col, columnWidth: widths.get(col.attributeName) }
      : col,
  )

  const newTableDisplayConfiguration = createUpdatedTableDisplayConfiguration({
    columnConfiguration: nextColumnConfig,
  })

  setTableDisplayConfiguration(networkId, newTableDisplayConfiguration)
  setNetworkModified(networkId, true)
}
