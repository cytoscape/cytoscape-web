import { ValueType } from '../ValueType'
import { ValueTypeName } from '../ValueTypeName'

const WHOLE_NUMBER_TYPES: ReadonlySet<ValueTypeName> = new Set([
  ValueTypeName.Integer,
  ValueTypeName.Long,
  ValueTypeName.ListInteger,
  ValueTypeName.ListLong,
])

/**
 * The text of a table value in a delimited file (CSV or TSV). A missing value
 * is an empty string, and list items are joined with `listDelimiter`.
 *
 * A whole number of an Integer or Long type is written in plain digits.
 * `String(1e21)` is `'1e+21'`, which a whole-number import rejects.
 */
export const cellText = (
  value: ValueType | undefined | null,
  type: ValueTypeName,
  listDelimiter: string,
): string => {
  if (value === undefined || value === null) return ''
  const plain = (item: string | number | boolean): string =>
    WHOLE_NUMBER_TYPES.has(type) && Number.isInteger(item)
      ? BigInt(item).toString()
      : String(item)
  if (Array.isArray(value)) return value.map(plain).join(listDelimiter)
  return plain(value)
}
