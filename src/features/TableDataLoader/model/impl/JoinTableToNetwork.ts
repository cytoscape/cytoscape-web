import cloneDeep from 'lodash/cloneDeep'
import type { ParsedRow } from '@/features/TableDataLoader/model/ParsedRow'

import { Column, Table, ValueTypeName } from '../../../../models/TableModel'
import {
  assertSameColumnType,
  columnNameIsTaken,
  findColumnByName,
  mergeDeclaredColumns,
  setCellValue,
} from '../../../../models/TableModel/impl/columnNames'
import { ColumnAppendState } from '../ColumnAppendState'
import { ColumnAppendType } from '../ColumnAppendType'
import { DelimiterType } from '../DelimiterType'
import { isEmptyCell, parseValue } from './ParseValues'

export const columnAppendType2Label = {
  [ColumnAppendType.NotImported]: 'Not imported',
  [ColumnAppendType.Key]: 'Key',
  [ColumnAppendType.Attribute]: 'Attribute',
}

export const validValueTypesCapt = (
  capt: ColumnAppendType,
): ValueTypeName[] => {
  switch (capt) {
    case ColumnAppendType.Key:
      return [ValueTypeName.String, ValueTypeName.Integer, ValueTypeName.Long]
    case ColumnAppendType.Attribute:
      return Object.values(ValueTypeName)
    default:
      return Object.values(ValueTypeName)
  }
}

export const validColumnAppendTypes = (
  vtn: ValueTypeName,
): ColumnAppendType[] => {
  switch (vtn) {
    case ValueTypeName.String:
      return [
        ColumnAppendType.NotImported,
        ColumnAppendType.Key,
        ColumnAppendType.Attribute,
      ]
    case ValueTypeName.Long:
    case ValueTypeName.Integer:
      return [
        ColumnAppendType.NotImported,
        ColumnAppendType.Key,
        ColumnAppendType.Attribute,
      ]
    default:
      return [ColumnAppendType.NotImported, ColumnAppendType.Attribute]
  }
}

export const updateColumnAppend = (
  cat: ColumnAppendType,
  index: number,
  columns: ColumnAppendState[],
): ColumnAppendState[] => {
  const nextColumns = [...columns]
  switch (cat) {
    case ColumnAppendType.Key: {
      // There can only be one column assigned to the key
      // Reset the previous column with the same key back to default key
      const prevColumnWithMeaning = nextColumns.findIndex(
        (c) => c.meaning === cat,
      )
      if (prevColumnWithMeaning !== -1) {
        nextColumns[prevColumnWithMeaning] = {
          ...nextColumns[prevColumnWithMeaning],
          meaning: ColumnAppendType.Attribute,
        }
      }

      const nextColumn = { ...nextColumns[index], meaning: cat }
      nextColumns[index] = nextColumn

      return nextColumns
    }
    default: {
      const nextColumn = { ...nextColumns[index], meaning: cat }
      nextColumns[index] = nextColumn

      return nextColumns
    }
  }
}

export const updateColumnAppendType = (
  vtn: ValueTypeName,
  index: number,
  columns: ColumnAppendState[],
  delimiter?: DelimiterType,
): ColumnAppendState[] => {
  if (!validValueTypesCapt(columns[index].meaning).includes(vtn)) {
    throw new Error(
      `Invalid value type ${vtn} for column meaning ${columns[index].meaning}`,
    )
  }
  const nextColumns = [...columns]
  const nextColumn = { ...nextColumns[index], dataType: vtn }

  if (delimiter !== undefined) {
    nextColumn.delimiter = delimiter
  }
  nextColumns[index] = nextColumn

  return nextColumns
}

export const selectAllColumns = (
  columns: ColumnAppendState[],
): ColumnAppendState[] => {
  return columns.map((c) => ({
    ...c,
    dataType: ValueTypeName.String,
    meaning: ColumnAppendType.Attribute,
    invalidValues: [],
  }))
}

export const unselectAllColumns = (
  columns: ColumnAppendState[],
): ColumnAppendState[] => {
  return columns.map((c) => ({
    ...c,
    dataType: ValueTypeName.String,
    meaning: ColumnAppendType.NotImported,
    invalidValues: [],
  }))
}

export function validNetworkKeyColumns(columns: Column[]): Column[] {
  return columns.filter((c) =>
    validColumnAppendTypes(c.type).includes(ColumnAppendType.Key),
  )
}

/**
 * Key used to match a tabular row against a network row. Case-insensitive
 * matching lower-cases both sides; case-sensitive matching compares the raw
 * stringified value.
 */
const joinKey = (value: unknown, caseSensitive: boolean): string => {
  const asString = `${value}`
  return caseSensitive ? asString : asString.toLowerCase()
}

export const findValidRowsToJoin = (
  table: Table,
  rows: ParsedRow[],
  column?: ColumnAppendState,
  networkKeyColumn?: Column,
  caseSensitive: boolean = true,
): number[] => {
  if (column === undefined || networkKeyColumn === undefined) {
    return []
  }

  const rowsToJoin: number[] = []
  const keyValues = new Map<string, number[]>()
  rows.forEach((r, i) => {
    const key = joinKey(r[column.name], caseSensitive)
    const matchingRows = keyValues.get(key)
    if (matchingRows !== undefined) {
      matchingRows.push(i)
    } else {
      keyValues.set(key, [i])
    }
  })

  table.rows.forEach((row) => {
    // assume that the column is a key column which should mean that the data type is
    // string, integer or long

    // TODO figure out how I know what the networkKeyColumn is?
    const value = joinKey(row[networkKeyColumn.name], caseSensitive)
    const matchingRows = keyValues.get(value)
    if (matchingRows !== undefined) {
      rowsToJoin.push(...matchingRows)
    }
  })

  return rowsToJoin
}

/**
 * Append the file's attribute columns to a table.
 *
 * Column names match ignoring case, as in Cytoscape Desktop. A file column
 * spelled like an existing column writes to it, and file columns of one new
 * name share the first one's spelling and type. The last value in file order
 * wins. Values are written in their column's data type, and an empty cell
 * means "no value": it never erases one.
 *
 * @throws ColumnTypeConflictError when a value would be written to a column
 *   of another declared type. The table passed in is not changed.
 */
export const joinRowsToTable = (
  table: Table,
  rows: ParsedRow[],
  columns: ColumnAppendState[],
  networkKeyColumn: Column,
  caseSensitive: boolean = true,
): Table => {
  const keyColumn = columns.find((c) => c.meaning === ColumnAppendType.Key)
  const columnsToAppend = columns.filter(
    (c) => c.meaning === ColumnAppendType.Attribute,
  )

  // TODO maybe throw an error instead?
  if (keyColumn === undefined) {
    return table
  }

  const newTable: Table = {
    id: table.id,
    columns: cloneDeep(table.columns),
    rows: new Map(table.rows),
  }

  const columnMerge = mergeDeclaredColumns([
    ...table.columns,
    ...columnsToAppend.map((c) => ({ name: c.name, type: c.dataType })),
  ])
  newTable.columns.push(
    ...columnMerge.columns.filter(
      (c) => !columnNameIsTaken(table.columns, c.name),
    ),
  )
  // The exact spelling first, so a table saved with duplicates keeps writing
  // to the column the file names
  const targetColumnOf = (c: ColumnAppendState): Column =>
    (findColumnByName(table.columns, c.name) ??
      columnMerge.keptColumn(c.name)) as Column

  const keyValues = new Map<string, { rowId: number; value: ParsedRow }[]>()
  rows.forEach((r, i) => {
    const key = joinKey(r[keyColumn.name], caseSensitive)
    const matchingRows = keyValues.get(key)
    if (matchingRows !== undefined) {
      matchingRows.push({ rowId: i, value: r })
    } else {
      keyValues.set(key, [{ rowId: i, value: r }])
    }
  })

  newTable.rows.forEach((row, rowId) => {
    const newRow: Record<string, any> = { ...row }
    // Assume that the column is a key column which should mean that the data type is
    // string, integer or long

    // How do I know which columnn is the key column in the network?
    const rowKey = joinKey(row[networkKeyColumn.name], caseSensitive)
    const matchingRows = keyValues.get(rowKey)
    if (matchingRows !== undefined) {
      matchingRows.forEach((v) => {
        columnsToAppend.forEach((c) => {
          const value = v.value[c.name]
          if (isEmptyCell(value)) return
          const target = targetColumnOf(c)
          if (target.name !== c.name || columnMerge.isMerged(c.name)) {
            assertSameColumnType(target, { name: c.name, type: c.dataType })
          }
          // The file gives text: store the value in the column's declared type
          setCellValue(
            newRow,
            target.name,
            parseValue(value, c.dataType, c.delimiter),
          )
        })
      })
    }
    newTable.rows.set(rowId, newRow)
  })

  return newTable
}

/**
 * The first column `joined` has that `before` did not: the column Table from
 * File scrolls the Table Browser to (#1042). A join adds its new columns at
 * the end, in file order. Undefined when the join only wrote to existing
 * columns.
 */
export const firstAddedColumn = (
  before: Table,
  joined: Table,
): Column | undefined => {
  const existing = new Set(before.columns.map((c) => c.name))
  return joined.columns.find((c) => !existing.has(c.name))
}

export const submitDisabled = (
  columns: ColumnAppendState[],
  selectedTable: Table,
) => {
  const keyCol = columns.find((c) => c.meaning === ColumnAppendType.Key)
  const rowValuesAreValid = columns
    .filter((c) => c.meaning !== ColumnAppendType.NotImported)
    .every((c) => c.invalidValues.length === 0)
  const networkHasKeyColumns =
    validNetworkKeyColumns(selectedTable?.columns).length > 0

  return !(rowValuesAreValid && keyCol !== undefined && networkHasKeyColumns)
}
