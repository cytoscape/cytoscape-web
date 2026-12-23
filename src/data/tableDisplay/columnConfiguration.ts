/**
 * Store-level helpers for the stored `tableDisplayConfiguration` that more
 * than one caller shares: the App API, the Table Browser toolbar and the
 * undo stack.
 */
import { IdType } from '../../models/IdType'
import { Table } from '../../models/TableModel'
import {
  DeletedColumnEntry,
  insertColumnEntry,
  isDeletedColumnEntry,
  renameColumnEntry,
} from '../../models/TableModel/impl/tableDisplayConfiguration'
import {
  ColumnConfiguration,
  TableConfig,
} from '../../models/TableModel/TableDisplayConfiguration'
import { useUiStateStore } from '../hooks/stores/UiStateStore'
import type { ColumnMappingUndo } from './columnMappingUndo'

export type ColumnTableType = 'node' | 'edge'

/**
 * Apply an update to one table's columnConfiguration in the stored
 * tableDisplayConfiguration (UiStateStore).
 *
 * Goes through `setTableDisplayConfiguration` so the change reaches the
 * `uiState` row in IndexedDB. An earlier version wrote the configuration
 * with a raw `useUiStateStore.setState`, which the store does not persist:
 * the column showed up in the Table Browser and then vanished on the next
 * reload, unless an unrelated setter happened to flush the row first (#685).
 *
 * Does nothing when the network has no display configuration — the Table
 * Browser then lists the table's own columns, which are already correct.
 */
export const updateStoredColumnConfiguration = (
  networkId: IdType,
  tableType: ColumnTableType,
  update: (cols: ColumnConfiguration[]) => ColumnConfiguration[],
): void => {
  const configKey = tableType === 'node' ? 'nodeTable' : 'edgeTable'
  const tdc =
    useUiStateStore.getState().ui?.visualStyleOptions?.[networkId]
      ?.visualEditorProperties?.tableDisplayConfiguration
  const tableConfig = tdc?.[configKey]
  if (tdc === undefined || tableConfig?.columnConfiguration === undefined) {
    return
  }

  const nextTableConfig: TableConfig = {
    ...tableConfig,
    columnConfiguration: update(tableConfig.columnConfiguration),
  }
  useUiStateStore
    .getState()
    .setTableDisplayConfiguration(
      networkId,
      configKey === 'nodeTable'
        ? { ...tdc, nodeTable: nextTableConfig }
        : { ...tdc, edgeTable: nextTableConfig },
    )
}

/**
 * The params of a DELETE_COLUMN undo entry, the same for undo and redo.
 * Both delete paths (Table Browser toolbar, App API `table.deleteColumn`)
 * build them here so the undo handler can rely on one shape:
 *
 * - `[0]` network id, `[1]` 'node' | 'edge'
 * - `[2]` the pre-delete table, restored wholesale by undo
 * - `[3]` `{ id }`: the column redo deletes again
 * - `[4]` optional: the column's stored configuration entry and its index,
 *   which undo puts back so the column returns to its place (#1051). Absent
 *   when the configuration did not name the column, and in entries recorded
 *   before #1051.
 * - then, optional: the style mappings the delete removed
 *   (`ColumnMappingUndo`, #1053), which undo puts back and redo removes
 *   again. Passed as the placeholder from `pendingColumnMappings`, which
 *   `finishColumnMappingCascade` replaces once the cascade has run. Found by
 *   its `kind` tag, not by position, since `[4]` may be absent. Absent when
 *   the delete leaves mappings alone, and in entries recorded before #1053;
 *   lists no mappings when none read the column.
 */
export const deleteColumnUndoParams = (
  networkId: IdType,
  tableType: ColumnTableType,
  table: Table,
  columnName: string,
  deletedEntry: DeletedColumnEntry | undefined,
  mappings?: ColumnMappingUndo,
): any[] => {
  const params: any[] = [networkId, tableType, table, { id: columnName }]
  if (deletedEntry !== undefined) params.push(deletedEntry)
  if (mappings !== undefined) params.push(mappings)
  return params
}

/**
 * Undo side of a column delete: put the column's configuration entry back
 * where it was. Does nothing for an entry recorded without one (the column
 * is then listed last, as before #1051), for a malformed one, or when the
 * network has no stored configuration.
 */
export const restoreDeletedColumnEntry = (
  networkId: IdType,
  tableType: ColumnTableType,
  deletedEntry: unknown,
): void => {
  if (!isDeletedColumnEntry(deletedEntry)) return
  updateStoredColumnConfiguration(networkId, tableType, (cols) =>
    insertColumnEntry(cols, deletedEntry),
  )
}

/**
 * The params of a DELETE_COLUMNS undo entry (several columns deleted
 * together), the same for undo and redo:
 *
 * - `[0]` network id, `[1]` 'node' | 'edge'
 * - `[2]` the pre-delete table, restored wholesale by undo
 * - `[3]` `{ ids }`: the columns redo deletes again
 * - `[4]` the columns' stored configuration entries, each with its index in
 *   the pre-delete list, which undo puts back
 * - then, optional: the style mappings the delete removed, as in
 *   `deleteColumnUndoParams`
 */
export const deleteColumnsUndoParams = (
  networkId: IdType,
  tableType: ColumnTableType,
  table: Table,
  columnNames: readonly string[],
  deletedEntries: readonly DeletedColumnEntry[],
  mappings?: ColumnMappingUndo,
): any[] => {
  const params: any[] = [
    networkId,
    tableType,
    table,
    { ids: [...columnNames] },
    [...deletedEntries],
  ]
  if (mappings !== undefined) params.push(mappings)
  return params
}

/**
 * Undo side of a delete of several columns: put every entry back where it
 * was, in one write. The indexes count in the pre-delete list, so the entries
 * go back in ascending order: each one's place exists once those before it
 * are in. Malformed entries are skipped, as in `restoreDeletedColumnEntry`.
 */
export const restoreDeletedColumnEntries = (
  networkId: IdType,
  tableType: ColumnTableType,
  deletedEntries: unknown,
): void => {
  if (!Array.isArray(deletedEntries)) return
  const entries = deletedEntries
    .filter(isDeletedColumnEntry)
    .sort((a, b) => a.index - b.index)
  if (entries.length === 0) return
  updateStoredColumnConfiguration(networkId, tableType, (cols) =>
    entries.reduce<ColumnConfiguration[]>(insertColumnEntry, cols),
  )
}

/** Redo side of a column delete: drop the columns' configuration entries. */
export const dropColumnEntries = (
  networkId: IdType,
  tableType: ColumnTableType,
  columnNames: readonly string[],
): void => {
  const names = new Set(columnNames)
  updateStoredColumnConfiguration(networkId, tableType, (cols) =>
    cols.filter((c) => !names.has(c.attributeName)),
  )
}

/** `dropColumnEntries` for one column. */
export const dropColumnEntry = (
  networkId: IdType,
  tableType: ColumnTableType,
  columnName: string,
): void => {
  dropColumnEntries(networkId, tableType, [columnName])
}

/**
 * Rename a column's entry, keeping its place and settings. Used by both
 * rename paths and by undo and redo of a rename: an undone rename used to
 * leave the entry under the new name, so the column came back listed last at
 * default settings, and a column later restored under that name took the
 * stale entry's settings.
 */
export const renameStoredColumnEntry = (
  networkId: IdType,
  tableType: ColumnTableType,
  from: string,
  to: string,
): void => {
  updateStoredColumnConfiguration(networkId, tableType, (cols) =>
    renameColumnEntry(cols, from, to),
  )
}
