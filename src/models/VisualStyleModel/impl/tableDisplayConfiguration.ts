/**
 * How the Table Browser lists a table's columns.
 *
 * The stored `tableDisplayConfiguration` holds display choices only: the
 * order, the width and whether a column is shown. It does not decide which
 * columns exist; the table does. Code that adds a column to a table (an
 * import, a service app, an App API call, an undo) changes only the table,
 * and the column is listed because the configuration is resolved against the
 * table's columns every time it is read.
 *
 * Resolving keeps the stored entries whose column still exists, in their
 * order; drops the entries of columns that are gone; and lists every column
 * the configuration does not name at the end, shown. It is what the CX2
 * extractor already does on load, so a live session and a reload agree.
 */
import { AttributeName } from '../../TableModel'
import { normalizeColumnName } from '../../TableModel/impl/columnNames'
import {
  ColumnConfiguration,
  TableConfig,
  TableDisplayConfiguration,
} from '../VisualStyleOptions'

type NamedColumn = { readonly name: AttributeName }

const isEntry = (entry: unknown): entry is ColumnConfiguration =>
  typeof entry === 'object' &&
  entry !== null &&
  typeof (entry as ColumnConfiguration).attributeName === 'string'

/**
 * Resolve one table's configuration against its columns.
 *
 * An entry names a column by its exact spelling. Failing that, it matches
 * ignoring case (#951) when exactly one column has that name in any case,
 * and takes the table's spelling. A table loaded from a saved network can
 * hold columns whose names differ only by case (`score` and `Score`): each
 * one is its own column, and an entry matching both ignoring case matches
 * neither. Returns `config` itself when it already lists exactly the table's
 * columns.
 */
export const resolveTableConfig = (
  config: TableConfig | undefined,
  columns: readonly NamedColumn[],
): TableConfig => {
  // Column names come from files: key by name in a Map, never an object
  const columnByExactName = new Map<string, NamedColumn>()
  const columnsByKey = new Map<string, NamedColumn[]>()
  columns.forEach((column) => {
    if (columnByExactName.has(column.name)) return
    columnByExactName.set(column.name, column)
    const key = normalizeColumnName(column.name)
    columnsByKey.set(key, [...(columnsByKey.get(key) ?? []), column])
  })
  const findColumn = (name: string): NamedColumn | undefined => {
    const exact = columnByExactName.get(name)
    if (exact !== undefined) return exact
    const candidates = columnsByKey.get(normalizeColumnName(name)) ?? []
    return candidates.length === 1 ? candidates[0] : undefined
  }

  const stored: unknown[] = Array.isArray(config?.columnConfiguration)
    ? config.columnConfiguration
    : []
  const listed = new Set<string>()
  const resolved: ColumnConfiguration[] = []
  stored.forEach((entry) => {
    if (!isEntry(entry)) return
    const column = findColumn(entry.attributeName)
    if (column === undefined || listed.has(column.name)) return
    listed.add(column.name)
    resolved.push(
      entry.attributeName === column.name
        ? entry
        : { ...entry, attributeName: column.name },
    )
  })
  columnByExactName.forEach((column, name) => {
    if (listed.has(name)) return
    resolved.push({
      attributeName: column.name,
      visible: true,
      columnWidth: undefined,
    })
  })

  const unchanged =
    config !== undefined &&
    resolved.length === stored.length &&
    resolved.every((entry, index) => entry === stored[index])
  return unchanged ? config : { ...config, columnConfiguration: resolved }
}

/**
 * Resolve both tables' configurations against their columns. A missing
 * configuration resolves to every column, shown, in table order. Returns
 * `config` itself when neither table changes.
 */
export const resolveTableDisplayConfiguration = (
  config: TableDisplayConfiguration | undefined,
  nodeColumns: readonly NamedColumn[],
  edgeColumns: readonly NamedColumn[],
): TableDisplayConfiguration => {
  const nodeTable = resolveTableConfig(config?.nodeTable, nodeColumns)
  const edgeTable = resolveTableConfig(config?.edgeTable, edgeColumns)
  return config !== undefined &&
    nodeTable === config.nodeTable &&
    edgeTable === config.edgeTable
    ? config
    : { ...config, nodeTable, edgeTable }
}

/**
 * A column's stored entry and where it stood, recorded when the column is
 * deleted so that undoing the delete can put the column back where the Table
 * Browser listed it (#1051).
 */
export interface DeletedColumnEntry {
  readonly entry: ColumnConfiguration
  readonly index: number
}

/**
 * Runtime check for a `DeletedColumnEntry`. Undo stacks are persisted, so the
 * value can come from IndexedDB written by another version of the app. The
 * entry is written back into the configuration as is, so its display fields
 * are checked too: a missing `visible` would hide the column, and a
 * `columnWidth` that is not a positive number would size it wrongly.
 */
export const isDeletedColumnEntry = (
  value: unknown,
): value is DeletedColumnEntry => {
  if (typeof value !== 'object' || value === null) return false
  const { entry, index } = value as DeletedColumnEntry
  if (!isEntry(entry) || typeof entry.visible !== 'boolean') return false
  const width: unknown = entry.columnWidth
  const validWidth =
    width === undefined ||
    (typeof width === 'number' && Number.isFinite(width) && width > 0)
  return validWidth && Number.isInteger(index) && index >= 0
}

/**
 * The entry that names `columnName` (exact spelling, as the delete paths
 * match it) and its index, or `undefined` when the configuration does not
 * name the column.
 */
export const findColumnEntry = (
  columnConfiguration: readonly ColumnConfiguration[],
  columnName: AttributeName,
): DeletedColumnEntry | undefined => {
  const index = columnConfiguration.findIndex(
    (entry) => entry.attributeName === columnName,
  )
  return index === -1 ? undefined : { entry: columnConfiguration[index], index }
}

/**
 * Put a deleted column's entry back at its index (clamped to the list's
 * length). The column did not exist while it was deleted, so an entry that
 * already has its name belongs to another column (one renamed to it, whose
 * rename an undo did not revert) and is stale: it is removed, and the saved
 * entry takes the column's place.
 */
export const insertColumnEntry = (
  columnConfiguration: readonly ColumnConfiguration[],
  deleted: DeletedColumnEntry,
): ColumnConfiguration[] => {
  const others = columnConfiguration.filter(
    (entry) => entry.attributeName !== deleted.entry.attributeName,
  )
  const index = Math.min(deleted.index, others.length)
  return [
    ...others.slice(0, index),
    { ...deleted.entry },
    ...others.slice(index),
  ]
}

/**
 * Rename a column's entry in place, keeping its position, width and
 * visibility. An entry already named `to` is stale (the table cannot hold two
 * columns of that name) and is dropped. Returns a copy of the list when no
 * entry is named `from`, or when `from` and `to` are the same name.
 */
export const renameColumnEntry = (
  columnConfiguration: readonly ColumnConfiguration[],
  from: AttributeName,
  to: AttributeName,
): ColumnConfiguration[] => {
  if (
    from === to ||
    !columnConfiguration.some((entry) => entry.attributeName === from)
  ) {
    return [...columnConfiguration]
  }
  return columnConfiguration
    .filter((entry) => entry.attributeName !== to)
    .map((entry) =>
      entry.attributeName === from ? { ...entry, attributeName: to } : entry,
    )
}
