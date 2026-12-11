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

/** Redo side of a column delete: drop the column's configuration entry. */
export const dropColumnEntry = (
  networkId: IdType,
  tableType: ColumnTableType,
  columnName: string,
): void => {
  updateStoredColumnConfiguration(networkId, tableType, (cols) =>
    cols.filter((c) => c.attributeName !== columnName),
  )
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
