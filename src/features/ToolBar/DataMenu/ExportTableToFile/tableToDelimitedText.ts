import Papa from 'papaparse'

import { IdType } from '@/models/IdType'
import { Table, ValueType } from '@/models/TableModel'

/** Separates the items of a list value, as in `tableApi.exportTableToTsv`. */
export const LIST_ITEM_DELIMITER = '|'

export const TableFileFormats = {
  CSV: 'csv',
  TSV: 'tsv',
} as const

export type TableFileFormat =
  (typeof TableFileFormats)[keyof typeof TableFileFormats]

const FIELD_DELIMITER: Record<TableFileFormat, string> = {
  csv: ',',
  tsv: '\t',
}

const cellText = (value: ValueType | undefined | null): string => {
  if (value === undefined || value === null) return ''
  if (Array.isArray(value)) return value.join(LIST_ITEM_DELIMITER)
  return String(value)
}

/**
 * Writes a node or edge table as CSV or TSV text: one header row with the
 * column names, then one line per row, in the table's own column and row
 * order. A missing value is an empty cell. A cell that holds the field
 * delimiter, a quote or a line break is quoted (RFC 4180).
 *
 * Data → Import → Table from File reads the file back with the same values
 * once each column is given its data type there, with `|` as the list
 * delimiter. Not kept: a list item that itself holds `|` reads back as two
 * items, the import trims spaces around list items, and an empty String or
 * empty list is an empty cell, which the import skips (no value).
 *
 * `rowIds` limits the file to those rows; rows the table does not have are
 * skipped. `includeId` adds a first `id` column with each row's element id,
 * as `tableApi.exportTableToTsv` does. The Table Browser rejects `id` as a
 * column name, but a CX2 file can bring an `id` column (#949); it is written
 * too, under the same header.
 */
export const tableToDelimitedText = (
  table: Table,
  format: TableFileFormat,
  options: { rowIds?: readonly IdType[]; includeId?: boolean } = {},
): string => {
  const { rowIds, includeId = false } = options
  const wanted = rowIds === undefined ? undefined : new Set(rowIds)
  const names = table.columns.map((column) => column.name)
  const lines: string[][] = [includeId ? ['id', ...names] : names]
  table.rows.forEach((row, id) => {
    if (wanted !== undefined && !wanted.has(id)) return
    // Own cells only: a row without `toString` must not export the prototype's
    const cells = names.map((name) =>
      cellText(Object.hasOwn(row, name) ? row[name] : undefined),
    )
    lines.push(includeId ? [String(id), ...cells] : cells)
  })
  return Papa.unparse(lines, { delimiter: FIELD_DELIMITER[format] })
}
