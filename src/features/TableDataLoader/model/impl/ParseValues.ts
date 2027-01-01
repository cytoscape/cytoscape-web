import type { ParsedRow } from '@/features/TableDataLoader/model/ParsedRow'

import { ValueType, ValueTypeName } from '../../../../models/TableModel'
import { ColumnAppendState } from '../ColumnAppendState'
import { ColumnAppendType } from '../ColumnAppendType'
import { ColumnAssignmentState } from '../ColumnAssignmentState'
import { ColumnAssignmentType } from '../ColumnAssignmentType'
import { DelimiterType } from '../DelimiterType'

const BOOLEAN_PATTERN = /^(true|false)$/i
const DOUBLE_PATTERN = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/

// check if a value matches a given type
export function valueMatchesType(
  value: string,
  type: ValueTypeName,
  delimiterArg?: DelimiterType,
): boolean {
  // A row shorter than the header leaves its last cells undefined
  if (typeof value !== 'string') return false
  const delimiter = delimiterArg ?? DelimiterType.Comma
  switch (type) {
    case ValueTypeName.String:
      return typeof value === 'string'
    case ValueTypeName.Integer:
    case ValueTypeName.Long:
      return /^[+-]?\d+$/.test(value)
    case ValueTypeName.Double:
      return DOUBLE_PATTERN.test(value)
    case ValueTypeName.Boolean:
      return BOOLEAN_PATTERN.test(value.trim())
    case ValueTypeName.ListString:
      return typeof value === 'string'
    case ValueTypeName.ListInteger:
    case ValueTypeName.ListLong:
      try {
        return value
          .split(delimiter)
          .every((item) => /^[+-]?\d+$/.test(item.trim()))
      } catch {
        return false
      }
    case ValueTypeName.ListDouble:
      try {
        return value
          .split(delimiter)
          .every((item) => DOUBLE_PATTERN.test(item.trim()))
      } catch {
        return false
      }
    case ValueTypeName.ListBoolean:
      try {
        return value
          .split(delimiter)
          .every((item) => BOOLEAN_PATTERN.test(item.trim()))
      } catch {
        return false
      }
    default:
      return false
  }
}

// Convert a string value to the given type. Booleans and list items are read
// trimmed, as valueMatchesType checks them; a String value is kept as it is.
export function parseValue(
  value: string,
  type: ValueTypeName,
  delimiter?: DelimiterType,
): ValueType {
  const delimiterArg = delimiter ?? DelimiterType.Comma
  const items = (): string[] =>
    value.split(delimiterArg).map((item) => item.trim())
  switch (type) {
    case ValueTypeName.String:
      return value
    case ValueTypeName.Integer:
      return parseInt(value)
    case ValueTypeName.Long:
      return parseInt(value)
    case ValueTypeName.Double:
      return parseFloat(value)
    case ValueTypeName.Boolean:
      return value.trim().toLowerCase() === 'true'
    case ValueTypeName.ListString:
      return items()
    case ValueTypeName.ListInteger:
      return items().map((v) => parseInt(v))
    case ValueTypeName.ListLong:
      return items().map((v) => parseInt(v))
    case ValueTypeName.ListDouble:
      return items().map((v) => parseFloat(v))
    case ValueTypeName.ListBoolean:
      return items().map((v) => v.toLowerCase() === 'true')
    default:
      return value
  }
}

// A missing, empty or whitespace-only cell holds no value. Type inference,
// the invalid-value check and both writers use this one rule, so a column
// inferred as a number is never written with NaN for a blank cell.
export const isEmptyCell = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  (typeof value === 'string' && value.trim() === '')

const NUMBER_TYPES: ReadonlySet<ValueTypeName> = new Set([
  ValueTypeName.Integer,
  ValueTypeName.Long,
  ValueTypeName.Double,
])
const NUMBER_LIST_TYPES: ReadonlySet<ValueTypeName> = new Set([
  ValueTypeName.ListInteger,
  ValueTypeName.ListLong,
  ValueTypeName.ListDouble,
])

const toDotDecimal = (text: string, decimalDelimiter: string): string => {
  const converted = text.replace(decimalDelimiter, '.')
  return DOUBLE_PATTERN.test(converted.trim()) ? converted : text
}

/**
 * The rows with the numbers of number and number list columns written with a
 * dot. Every other column keeps its text, so a comma in a name or a key is
 * never changed (#1161). When a list column's items are separated by the
 * decimal delimiter itself, a cell such as `1,5` is read as one number.
 */
export const applyDecimalDelimiter = (
  rows: ParsedRow[],
  columns: Pick<
    ColumnAssignmentState | ColumnAppendState,
    'name' | 'dataType' | 'delimiter'
  >[],
  decimalDelimiter: string,
): ParsedRow[] => {
  const numberColumns = columns.filter(
    (c) => NUMBER_TYPES.has(c.dataType) || NUMBER_LIST_TYPES.has(c.dataType),
  )
  if (
    decimalDelimiter === '' ||
    decimalDelimiter === '.' ||
    numberColumns.length === 0
  ) {
    return rows
  }

  return rows.map((row) => {
    const nextRow = { ...row }
    numberColumns.forEach(({ name, dataType, delimiter }) => {
      const cell = row[name]
      if (typeof cell !== 'string' || !cell.includes(decimalDelimiter)) return
      const itemDelimiter = delimiter ?? DelimiterType.Comma
      nextRow[name] =
        NUMBER_LIST_TYPES.has(dataType) && itemDelimiter !== decimalDelimiter
          ? cell
              .split(itemDelimiter)
              .map((item) => toDotDecimal(item, decimalDelimiter))
              .join(itemDelimiter)
          : toDotDecimal(cell, decimalDelimiter)
    })
    return nextRow
  })
}

export const validateColumnValues = (
  column: ColumnAssignmentState | ColumnAppendState,
  rows: ParsedRow[],
): number[] => {
  const values = rows.map((row) => row[column.name])
  const invalidRows: number[] = []

  values.forEach((value, index) => {
    if (
      !isEmptyCell(value) &&
      !valueMatchesType(value, column.dataType, column.delimiter)
    ) {
      invalidRows.push(index)
    }
  })

  return invalidRows
}

export type TypeInferenceResult = {
  typeCounts: Map<ValueTypeName, number>
  columnTypeIsInclusive: boolean
  columnTypesWithMaxMatches: ValueTypeName[]
  inferredType?: ValueTypeName
}

// ordered list of types
// this is used for tie breakers in the inferred type
// going from most specific to least specific
// elements in the list are ordered by priority from greatest to least
export const typeOrder: ValueTypeName[] = [
  ValueTypeName.Double,
  ValueTypeName.Long,
  ValueTypeName.Integer,
  ValueTypeName.Boolean,
  ValueTypeName.ListLong,
  ValueTypeName.ListInteger,
  ValueTypeName.ListDouble,
  ValueTypeName.ListBoolean,
  ValueTypeName.String,
  ValueTypeName.ListString,
]

// given a list of string values from a column, infer the type of the column.
// An empty cell (see isEmptyCell) holds no value, so it is left out: it would
// match only String and ListString and outvote every other type (#1059). A
// column with no values at all gets no inferred type, and callers fall back
// to String.
export function inferColumnType(cells: string[]): TypeInferenceResult {
  const values = cells.filter((value) => !isEmptyCell(value))
  // record of how many column values match each value type
  const valueTypeCounts: Map<ValueTypeName, number> = new Map()

  let maxNumValuesMatching = 0
  // flag set when only one type has the most matches
  let columnTypeIsInclusive = true
  // list of types that may be tied for the most matches
  const columnTypesWithMaxMatches: ValueTypeName[] = []
  let winningType: ValueTypeName | undefined

  for (const type of typeOrder) {
    let numValuesMatchingCurrentType = 0

    for (const value of values) {
      // Check if the value matches the current type
      if (valueMatchesType(value, type)) {
        numValuesMatchingCurrentType++
      }
    }

    valueTypeCounts.set(type, numValuesMatchingCurrentType)

    if (numValuesMatchingCurrentType > maxNumValuesMatching) {
      maxNumValuesMatching = numValuesMatchingCurrentType
      columnTypeIsInclusive = true
      columnTypesWithMaxMatches.length = 0
      winningType = type
    } else if (numValuesMatchingCurrentType === maxNumValuesMatching) {
      columnTypeIsInclusive = false
      columnTypesWithMaxMatches.push(type)
    }
  }

  return {
    typeCounts: valueTypeCounts,
    columnTypeIsInclusive,
    columnTypesWithMaxMatches,
    inferredType: winningType,
  }
}

export function generateInferredColumnAssignment(
  rows: ParsedRow[],
): ColumnAssignmentState[] {
  const inferredColumns: ColumnAssignmentState[] = []
  if (rows.length === 0) {
    return inferredColumns
  }

  const firstRow = rows[0]

  Object.keys(firstRow).forEach((key) => {
    const values = rows.map((row) => row[key])

    const typeInferenceResult = inferColumnType(values)

    const inferredType = typeInferenceResult.inferredType

    if (inferredType !== undefined) {
      inferredColumns.push({
        name: key,
        dataType: inferredType,
        meaning: ColumnAssignmentType.EdgeAttribute,
        invalidValues: [],
      })
    } else {
      inferredColumns.push({
        name: key,
        dataType: ValueTypeName.String,
        meaning: ColumnAssignmentType.EdgeAttribute,
        invalidValues: [],
      })
    }
  })

  return inferredColumns
}

export function generateInferredColumnAppend(
  rows: ParsedRow[],
): ColumnAppendState[] {
  const inferredColumns: ColumnAppendState[] = []
  if (rows.length === 0) {
    return inferredColumns
  }

  const firstRow = rows[0]

  Object.keys(firstRow).forEach((key) => {
    const values = rows.map((row) => row[key])

    const typeInferenceResult = inferColumnType(values)

    const inferredType = typeInferenceResult.inferredType

    inferredColumns.push({
      name: key,
      dataType: inferredType ?? ValueTypeName.String,
      meaning: ColumnAppendType.Attribute,
      invalidValues: [],
      rowsToJoin: [],
    })
  })

  return inferredColumns
}
