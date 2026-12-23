import { useTableScrollStore } from '../../../data/hooks/stores/TableScrollStore'
import {
  deleteColumnsUndoParams,
  deleteColumnUndoParams,
} from '../../../data/tableDisplay/columnConfiguration'
import {
  finishColumnMappingCascade,
  pendingColumnMappings,
} from '../../../data/tableDisplay/columnMappingUndo'
import { IdType } from '../../../models/IdType'
import { UndoCommandType } from '../../../models/StoreModel/UndoStoreModel'
import { Table, ValueTypeName } from '../../../models/TableModel'
import {
  DeletedColumnEntry,
  findColumnEntry,
  renameColumnEntry,
} from '../../../models/TableModel/impl/tableDisplayConfiguration'
import {
  SortType,
  valueDisplay,
} from '../../../models/TableModel/impl/valueTypeImpl'
import {
  ColumnConfiguration,
  TableDisplayConfiguration,
} from '../../../models/TableModel/TableDisplayConfiguration'
import { columnNameProblem } from './columnNameProblem'

/** The parts of a grid column the column actions read */
export interface ActionColumn {
  id: string
  title: string
  type: ValueTypeName
  /** ID, Source Node and Target Node: shown, but not in the table */
  isVirtual?: boolean
  /** A virtual column's value for a row */
  getValue?: (row: any) => unknown
}

/** The table the actions work on, and how they save its display settings */
export interface ColumnActionContext {
  networkId: IdType
  tableType: 'node' | 'edge'
  currentTable: Table | undefined
  tableDisplayConfiguration: TableDisplayConfiguration | undefined
  createUpdatedTableDisplayConfiguration: (
    config: any,
  ) => TableDisplayConfiguration
  setTableDisplayConfiguration: (
    networkId: IdType,
    config: TableDisplayConfiguration,
  ) => void
}

type PostEdit = (
  type: UndoCommandType,
  description: string,
  undoParams: any[],
  redoParams: any[],
) => void

const hasColumn = (table: Table | undefined, name: string): boolean =>
  table?.columns.some((column) => column.name === name) === true

/** The table's column entries, hidden columns included, in listed order */
const columnEntries = ({
  tableType,
  currentTable,
  tableDisplayConfiguration,
}: ColumnActionContext): ColumnConfiguration[] =>
  (tableType === 'node'
    ? tableDisplayConfiguration?.nodeTable
    : tableDisplayConfiguration?.edgeTable
  )?.columnConfiguration ??
  (currentTable?.columns ?? []).map((col) => ({
    attributeName: col.name,
    visible: true,
    columnWidth: undefined,
  }))

const saveDisplayConfiguration = (
  context: ColumnActionContext,
  updates: {
    columnConfiguration?: ColumnConfiguration[]
    sortColumn?: string
    sortDirection?: 'ascending' | 'descending'
  },
): void => {
  context.setTableDisplayConfiguration(
    context.networkId,
    context.createUpdatedTableDisplayConfiguration(updates),
  )
}

export interface SortByColumnArgs extends ColumnActionContext {
  column: ActionColumn
  direction: 'asc' | 'desc'
  setSort: (sort: SortType) => void
  setNetworkModified: (networkId: IdType, modified: boolean) => void
}

/** Sort the rows by a column. Records no undo entry. */
export const sortByColumn = ({
  column,
  direction,
  setSort,
  setNetworkModified,
  ...context
}: SortByColumnArgs): void => {
  setSort({ column: column.id, direction, valueType: column.type })
  saveDisplayConfiguration(context, {
    sortColumn: column.id,
    sortDirection: direction === 'asc' ? 'ascending' : 'descending',
  })
  setNetworkModified(context.networkId, true)
}

// As Glide quotes the cells it copies: a value holding a line break or a tab
// stays one cell when pasted into a table or a spreadsheet
const quoteIfNeeded = (text: string): string =>
  /[\t\n\r"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text

/** A column's values, one per line, in the order of `rows` */
export const columnValuesText = (
  column: ActionColumn,
  rows: readonly any[],
): string =>
  rows
    .map((row) => {
      const value =
        column.isVirtual === true ? column.getValue?.(row) : row?.[column.id]
      if (value === undefined || value === null) return ''
      return quoteIfNeeded(
        String(
          column.isVirtual === true
            ? value
            : valueDisplay(value as any, column.type),
        ),
      )
    })
    .join('\n')

export interface DuplicateTableColumnArgs extends ColumnActionContext {
  column: ActionColumn
  /** Returns the copy's name, or undefined when nothing was copied */
  duplicateColumn: (
    networkId: IdType,
    tableType: 'node' | 'edge',
    columnName: string,
  ) => string | undefined
  setNetworkModified: (networkId: IdType, modified: boolean) => void
}

/**
 * Copy a column and list the copy right after the original (#1042): placed by
 * the original's configuration entry, which also counts hidden columns, and
 * with its width. Without an entry the Table Browser would list the copy
 * last. Asks the grid to scroll to it. Records no undo entry. Returns the
 * copy's name, or undefined when nothing was copied.
 */
export const duplicateTableColumn = ({
  column,
  duplicateColumn,
  setNetworkModified,
  ...context
}: DuplicateTableColumnArgs): string | undefined => {
  if (column.isVirtual === true) return undefined
  const { networkId, tableType } = context
  const copyName = duplicateColumn(networkId, tableType, column.id)
  if (copyName === undefined) return undefined
  setNetworkModified(networkId, true)

  const entries = columnEntries(context).filter(
    (entry) => entry.attributeName !== copyName,
  )
  const originalAt = entries.findIndex(
    (entry) => entry.attributeName === column.id,
  )
  if (originalAt !== -1) {
    saveDisplayConfiguration(context, {
      columnConfiguration: [
        ...entries.slice(0, originalAt + 1),
        { ...entries[originalAt], attributeName: copyName },
        ...entries.slice(originalAt + 1),
      ],
    })
  }
  useTableScrollStore.getState().requestScrollToColumn({
    networkId,
    tableType,
    columnName: copyName,
  })
  return copyName
}

export interface RenameTableColumnArgs extends ColumnActionContext {
  column: ActionColumn
  newName: string
  /** The dialog's choice for the style mappings that read the column */
  mappingUpdateType?: 'delete' | 'rename'
  setColumnName: (
    networkId: IdType,
    tableType: 'node' | 'edge',
    currentName: string,
    newName: string,
  ) => void
  postEdit: PostEdit
}

/**
 * Rename a column, with its configuration entry and style mappings, as one
 * undo entry. Returns why the name is not allowed, or undefined once renamed.
 */
export const renameTableColumn = ({
  column,
  newName,
  mappingUpdateType,
  setColumnName,
  postEdit,
  ...context
}: RenameTableColumnArgs): string | undefined => {
  const { networkId, tableType, currentTable } = context
  if (!hasColumn(currentTable, column.id)) {
    return `Column '${column.title}' is no longer in the table`
  }
  const nameProblem = columnNameProblem(
    currentTable?.columns ?? [],
    newName,
    column.id,
  )
  if (nameProblem !== undefined) return nameProblem

  // The entry gets the record of what the choice changes once the cascade
  // has run: undo puts the mappings back, redo repeats the choice (#1053)
  const pendingMappings = pendingColumnMappings(mappingUpdateType)
  const mappingParams = pendingMappings === undefined ? [] : [pendingMappings]
  postEdit(
    UndoCommandType.RENAME_COLUMN,
    `Rename column '${column.title}' to '${newName}'`,
    [networkId, tableType, newName, column.id, ...mappingParams],
    [networkId, tableType, column.id, newName, ...mappingParams],
  )
  setColumnName(networkId, tableType, column.id, newName)
  saveDisplayConfiguration(context, {
    columnConfiguration: renameColumnEntry(
      columnEntries(context),
      column.id,
      newName,
    ),
  })
  // On the mappings as they are after the write, which a store listener may
  // change
  finishColumnMappingCascade(
    networkId,
    tableType,
    column.id,
    pendingMappings,
    newName,
  )
  return undefined
}

export interface DeleteTableColumnsArgs extends ColumnActionContext {
  columns: readonly ActionColumn[]
  /** The dialog's choice for the style mappings that read the columns */
  mappingUpdateType?: 'delete'
  deleteColumn: (
    networkId: IdType,
    tableType: 'node' | 'edge',
    columnName: string,
  ) => void
  postEdit: PostEdit
}

/**
 * Delete columns, with their configuration entries and (when chosen) their
 * style mappings, as one undo entry. Virtual columns are left out. Deletes
 * nothing when one of the columns is no longer in the table.
 */
export const deleteTableColumns = ({
  columns,
  mappingUpdateType,
  deleteColumn,
  postEdit,
  ...context
}: DeleteTableColumnsArgs): void => {
  const { networkId, tableType, currentTable } = context
  const names = columns.filter((c) => c.isVirtual !== true).map((c) => c.id)
  // No table, nothing to delete or to restore on undo
  if (currentTable === undefined || names.length === 0) return
  // The user confirmed the whole list: do not delete a part of it
  if (!names.every((name) => hasColumn(currentTable, name))) return

  const entries = columnEntries(context)
  // The columns' entries and indexes go into the undo params, so undo puts
  // the columns back where they are listed now (#1051)
  const deletedEntries = names
    .map((name) => findColumnEntry(entries, name))
    .filter((entry): entry is DeletedColumnEntry => entry !== undefined)
  // The entry gets the record of what the choice deletes once the cascade
  // has run: undo puts the mappings back, redo deletes them again (#1053)
  const pendingMappings = pendingColumnMappings(mappingUpdateType)
  if (names.length === 1) {
    const params = deleteColumnUndoParams(
      networkId,
      tableType,
      currentTable,
      names[0],
      deletedEntries[0],
      pendingMappings,
    )
    postEdit(
      UndoCommandType.DELETE_COLUMN,
      `Delete ${tableType} column ${names[0]}`,
      params,
      params,
    )
  } else {
    const params = deleteColumnsUndoParams(
      networkId,
      tableType,
      currentTable,
      names,
      deletedEntries,
      pendingMappings,
    )
    postEdit(
      UndoCommandType.DELETE_COLUMNS,
      `Delete ${names.length} ${tableType} columns`,
      params,
      params,
    )
  }

  names.forEach((name) => deleteColumn(networkId, tableType, name))
  const deleted = new Set(names)
  saveDisplayConfiguration(context, {
    columnConfiguration: entries.filter(
      (entry) => !deleted.has(entry.attributeName),
    ),
  })
  // On the mappings as they are after the write, which a store listener may
  // change
  finishColumnMappingCascade(networkId, tableType, names, pendingMappings)
}
