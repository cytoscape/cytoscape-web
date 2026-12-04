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
 * Names match ignoring case, as column names do everywhere (#951), and a
 * kept entry takes the table's spelling. Returns `config` itself when it
 * already lists exactly the table's columns.
 */
export const resolveTableConfig = (
  config: TableConfig | undefined,
  columns: readonly NamedColumn[],
): TableConfig => {
  // Column names come from files: key by name in a Map, never an object
  const columnByName = new Map<string, NamedColumn>()
  columns.forEach((column) => {
    const key = normalizeColumnName(column.name)
    if (!columnByName.has(key)) columnByName.set(key, column)
  })

  const stored: unknown[] = Array.isArray(config?.columnConfiguration)
    ? config.columnConfiguration
    : []
  const listed = new Set<string>()
  const resolved: ColumnConfiguration[] = []
  stored.forEach((entry) => {
    if (!isEntry(entry)) return
    const key = normalizeColumnName(entry.attributeName)
    const column = columnByName.get(key)
    if (column === undefined || listed.has(key)) return
    listed.add(key)
    resolved.push(
      entry.attributeName === column.name
        ? entry
        : { ...entry, attributeName: column.name },
    )
  })
  columnByName.forEach((column, key) => {
    if (listed.has(key)) return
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
