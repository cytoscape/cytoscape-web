import { IdType } from '@/models/IdType'
import { NetworkProperty } from '@/models/NetworkSummaryModel/NetworkProperty'
import { Column, Table, ValueType } from '@/models/TableModel'

/**
 * The network table the Table Browser's Network tab shows, as a table with
 * one row: one column per network property, in the summary's order, and the
 * network id as the row id. A property name that repeats keeps its first
 * value.
 */
export const networkTable = (
  networkId: IdType,
  properties: readonly NetworkProperty[],
): Table => {
  const columns: Column[] = []
  const row: Record<string, ValueType> = {}
  properties.forEach(({ predicateString, dataType, value }) => {
    if (Object.hasOwn(row, predicateString)) return
    columns.push({ name: predicateString, type: dataType })
    row[predicateString] = value
  })
  return {
    id: `${networkId}-network`,
    columns,
    rows: new Map([[networkId, row]]),
  }
}
