import type { ParsedRow } from '@/features/TableDataLoader/model/ParsedRow'

import { ValueType, ValueTypeName } from '../../../../models/TableModel'
import { ColumnAppendState } from '../ColumnAppendState'
import { ColumnAppendType } from '../ColumnAppendType'
import { ColumnAssignmentState } from '../ColumnAssignmentState'
import { ColumnAssignmentType } from '../ColumnAssignmentType'
import { DelimiterType } from '../DelimiterType'

const BOOLEAN_PATTERN = /^(true|false)$/i
const WHOLE_NUMBER_PATTERN = /^[+-]?\d+$/
const DOUBLE_PATTERN = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/

const INTEGER_MIN = -(2n ** 31n)
const INTEGER_MAX = 2n ** 31n - 1n
const LONG_MIN = -(2n ** 63n)
const LONG_MAX = 2n ** 63n - 1n

// A whole number that fits between min and max. Spaces around it are ignored.
const isWholeNumberIn = (value: string, min: bigint, max: bigint): boolean => {
  const text = value.trim()
  if (!WHOLE_NUMBER_PATTERN.test(text)) return false
  const n = BigInt(text)
  return n >= min && n <= max
}

const NUMBER_TYPES: ReadonlySet<ValueTypeName> = new Set([
  ValueTypeName.Integer,
  ValueTypeName.Long,
  ValueTypeName.Double,
])

/**
 * Cells that stand for a missing number, as in Cytoscape Desktop
 * (`TypeUtil.isNaN`, plus `null`, which its type guess skips). Matched
 * exactly, so a value such as `Na` (sodium) stays text.
 */
export const MISSING_NUMBER_TOKENS: ReadonlySet<string> = new Set([
  'NA',
  'NaN',
  '#NUM!',
  'null',
])

// Types a missing-number token matches in type inference: as no value, or
// as text
const TOKEN_TYPES: ReadonlySet<ValueTypeName> = new Set([
  ...NUMBER_TYPES,
  ValueTypeName.String,
  ValueTypeName.ListString,
])

export const isMissingNumberToken = (value: unknown): boolean =>
  typeof value === 'string' && MISSING_NUMBER_TOKENS.has(value.trim())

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
      return isWholeNumberIn(value, INTEGER_MIN, INTEGER_MAX)
    case ValueTypeName.Long:
      return isWholeNumberIn(value, LONG_MIN, LONG_MAX)
    case ValueTypeName.Double:
      return DOUBLE_PATTERN.test(value.trim())
    case ValueTypeName.Boolean:
      return BOOLEAN_PATTERN.test(value.trim())
    case ValueTypeName.ListString:
      return typeof value === 'string'
    case ValueTypeName.ListInteger:
      return value
        .split(delimiter)
        .every((item) => isWholeNumberIn(item, INTEGER_MIN, INTEGER_MAX))
    case ValueTypeName.ListLong:
      return value
        .split(delimiter)
        .every((item) => isWholeNumberIn(item, LONG_MIN, LONG_MAX))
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

// Convert a string value to the given type. Numbers, Booleans and list items
// are read trimmed, as valueMatchesType checks them; a String value is kept as
// it is.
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

/**
 * A cell that writes no value to a column of `type`: an empty cell, or a
 * missing-number token (`NA`, `NaN`, `#NUM!`, `null`) in an Integer, Long
 * or Double column. A String column keeps such a token as text.
 */
export const isNoValue = (value: unknown, type: ValueTypeName): boolean =>
  isEmptyCell(value) || (NUMBER_TYPES.has(type) && isMissingNumberToken(value))

// A source or target node column names nodes from its cells, so a
// missing-number token there is a node name, not a missing value: it must fit
// the column type like any other cell.
const NODE_COLUMN_MEANINGS: ReadonlySet<string> = new Set([
  ColumnAssignmentType.SourceNode,
  ColumnAssignmentType.TargetNode,
])

export const validateColumnValues = (
  column: ColumnAssignmentState | ColumnAppendState,
  rows: ParsedRow[],
): number[] => {
  const values = rows.map((row) => row[column.name])
  const invalidRows: number[] = []
  const holdsNoValue = NODE_COLUMN_MEANINGS.has(column.meaning)
    ? isEmptyCell
    : (value: unknown) => isNoValue(value, column.dataType)

  values.forEach((value, index) => {
    if (
      !holdsNoValue(value) &&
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

// Types in tie-break order, most specific first: a type earlier in the list
// wins when several match the same number of values. A whole number matches
// Integer, Long and Double, so a whole-number column is Integer, or Long when
// a value does not fit in 32 bits, as in Cytoscape Desktop
// (`TypeUtil.guessDataTypes`).
export const typeOrder: ValueTypeName[] = [
  ValueTypeName.Integer,
  ValueTypeName.Long,
  ValueTypeName.Double,
  ValueTypeName.Boolean,
  ValueTypeName.ListInteger,
  ValueTypeName.ListLong,
  ValueTypeName.ListDouble,
  ValueTypeName.ListBoolean,
  ValueTypeName.String,
  ValueTypeName.ListString,
]

// given a list of string values from a column, infer the type of the column.
// An empty cell (see isEmptyCell) holds no value, so it is left out: it would
// match only String and ListString and outvote every other type (#1059). A
// column with no values at all gets no inferred type, and callers fall back
// to String. A missing-number token (see MISSING_NUMBER_TOKENS) counts as a
// match for Integer, Long and Double, and for String and ListString, which
// hold it as text: `1, NA, 3` is Integer, while `abc, NA` and a column of
// tokens only are String.
export function inferColumnType(cells: string[]): TypeInferenceResult {
  const nonEmpty = cells.filter((value) => !isEmptyCell(value))
  const numbers = nonEmpty.filter((value) => !isMissingNumberToken(value))
  const values = numbers.length > 0 ? numbers : nonEmpty
  const tokenCount = nonEmpty.length - values.length
  // record of how many column values match each value type
  const valueTypeCounts: Map<ValueTypeName, number> = new Map()

  let maxNumValuesMatching = 0
  // flag set when only one type has the most matches
  let columnTypeIsInclusive = true
  // list of types that may be tied for the most matches
  const columnTypesWithMaxMatches: ValueTypeName[] = []
  let winningType: ValueTypeName | undefined

  for (const type of typeOrder) {
    let numValuesMatchingCurrentType = TOKEN_TYPES.has(type) ? tokenCount : 0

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
