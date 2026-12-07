import type { Table } from '../../../models/TableModel/Table'
import type { ValueTypeName } from '../../../models/TableModel/ValueTypeName'
import { cellValue, isListType, isNumericType } from './columnData'
import type { TableKind } from './exploreTypes'

/** Columns past this many are left out of the summary. */
export const MAX_SUMMARY_COLUMNS = 150
/** Column names longer than this are left out: no real column needs it. */
export const MAX_COLUMN_NAME_LENGTH = 120

export interface ColumnSummary {
  readonly name: string
  readonly type: ValueTypeName
  /** Rows with no value */
  readonly missing: number
  /** Numeric columns: range of the values, so the model can pick thresholds */
  readonly min?: number
  readonly max?: number
  /** Scalar non-numeric columns: how many different values (not the values) */
  readonly distinct?: number
}

export interface TableSummary {
  readonly table: TableKind
  readonly rows: number
  readonly columns: ColumnSummary[]
  /** Columns left out (too many, or a name too long to be a real column) */
  readonly omittedColumns: number
}

/**
 * What the LLM is told about a table: its shape, never its cells. Names and
 * types, missing counts, numeric ranges and distinct counts are aggregates;
 * no cell value (a gene name, a description someone typed) is sent, so data
 * the user has not published stays in the browser and text planted in a
 * cell cannot reach the prompt.
 */
export const summarizeTable = (table: Table, kind: TableKind): TableSummary => {
  const usable = table.columns.filter(
    (c) => c.name.length > 0 && c.name.length <= MAX_COLUMN_NAME_LENGTH,
  )
  const kept = usable.slice(0, MAX_SUMMARY_COLUMNS)

  const columns = kept.map((column): ColumnSummary => {
    let missing = 0
    if (isNumericType(column.type)) {
      let min = Infinity
      let max = -Infinity
      table.rows.forEach((row) => {
        const v = cellValue(row, column.name)
        if (typeof v === 'number' && Number.isFinite(v)) {
          if (v < min) min = v
          if (v > max) max = v
        } else {
          missing++
        }
      })
      return Number.isFinite(min)
        ? { name: column.name, type: column.type, missing, min, max }
        : { name: column.name, type: column.type, missing }
    }
    if (isListType(column.type)) {
      table.rows.forEach((row) => {
        if (!Array.isArray(cellValue(row, column.name))) missing++
      })
      return { name: column.name, type: column.type, missing }
    }
    const seen = new Set<string>()
    table.rows.forEach((row) => {
      const v = cellValue(row, column.name)
      if (v === undefined || v === null || v === '') missing++
      else seen.add(String(v))
    })
    return {
      name: column.name,
      type: column.type,
      missing,
      distinct: seen.size,
    }
  })

  return {
    table: kind,
    rows: table.rows.size,
    columns,
    omittedColumns: table.columns.length - kept.length,
  }
}
