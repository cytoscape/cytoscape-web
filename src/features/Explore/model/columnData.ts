import type { IdType } from '../../../models/IdType'
import type { Column } from '../../../models/TableModel/Column'
import type { Table } from '../../../models/TableModel/Table'
import type { ValueType } from '../../../models/TableModel/ValueType'
import type { ValueTypeName } from '../../../models/TableModel/ValueTypeName'
import type { AxisTransform } from './exploreTypes'

const NUMERIC_TYPES: ReadonlySet<ValueTypeName> = new Set<ValueTypeName>([
  'integer',
  'long',
  'double',
])

export const isNumericType = (type: ValueTypeName): boolean =>
  NUMERIC_TYPES.has(type)

export const isListType = (type: ValueTypeName): boolean =>
  type.startsWith('list_of_')

/**
 * The column named exactly `name`, or undefined. Names come from generated
 * UI, so they are looked up, never trusted.
 */
export const findColumn = (
  table: Table | undefined,
  name: string,
): Column | undefined => table?.columns.find((c) => c.name === name)

/**
 * A row's own value for `column`. A row is a plain object, so a column called
 * `__proto__` or `constructor` would otherwise read Object.prototype members.
 */
export const cellValue = (
  row: Record<string, ValueType> | undefined,
  column: string,
): ValueType | undefined =>
  row !== undefined && Object.hasOwn(row, column) ? row[column] : undefined

/** Apply an axis transform; NaN where it is undefined (log of x <= 0). */
export const transformValue = (value: number, t: AxisTransform): number => {
  switch (t) {
    case 'none':
      return value
    case 'log2':
      return value > 0 ? Math.log2(value) : NaN
    case 'log10':
      return value > 0 ? Math.log10(value) : NaN
    case 'neglog10':
      return value > 0 ? -Math.log10(value) : NaN
  }
}

export interface NumericColumnData {
  readonly ids: IdType[]
  readonly values: number[]
  /** Rows without a usable value (missing, not a number, or out of the transform's domain) */
  readonly skipped: number
}

/**
 * The finite numeric values of `column`, transformed, with their element ids.
 * Strings that hold numbers are not coerced: a column's type decides.
 */
export const readNumericColumn = (
  table: Table,
  column: string,
  transform: AxisTransform = 'none',
): NumericColumnData => {
  const ids: IdType[] = []
  const values: number[] = []
  let skipped = 0
  table.rows.forEach((row, id) => {
    const raw = cellValue(row, column)
    const value =
      typeof raw === 'number' ? transformValue(raw, transform) : Number.NaN
    if (Number.isFinite(value)) {
      ids.push(id)
      values.push(value)
    } else {
      skipped++
    }
  })
  return { ids, values, skipped }
}

export interface CategoricalColumnData {
  readonly ids: IdType[]
  readonly values: string[]
  readonly skipped: number
}

/** `column` as category labels. List cells and missing values are skipped. */
export const readCategoricalColumn = (
  table: Table,
  column: string,
): CategoricalColumnData => {
  const ids: IdType[] = []
  const values: string[] = []
  let skipped = 0
  table.rows.forEach((row, id) => {
    const raw = cellValue(row, column)
    if (
      typeof raw === 'string' ||
      typeof raw === 'number' ||
      typeof raw === 'boolean'
    ) {
      const label = String(raw)
      if (label !== '') {
        ids.push(id)
        values.push(label)
        return
      }
    }
    skipped++
  })
  return { ids, values, skipped }
}

/** Display name of an element: its `name` cell, else its id. */
export const elementLabel = (table: Table, id: IdType): string => {
  const name = cellValue(table.rows.get(id), 'name')
  return typeof name === 'string' && name !== '' ? name : String(id)
}
