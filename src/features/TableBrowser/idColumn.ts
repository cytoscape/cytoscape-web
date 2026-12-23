export const ID_COLUMN_ID = '__elementId'
export const ID_COLUMN_TITLE = 'ID'

/**
 * The value shown in the read-only ID column of the Table Browser. This is the
 * element's internal id — exactly what the `selectednodes` / `selectededges`
 * URL parameters consume. Edge ids keep their `e` prefix so they round-trip
 * through the parameter unchanged (CW-537).
 */
export const getElementId = (
  dataRow: { id?: unknown } | undefined | null,
): string => (dataRow?.id != null ? String(dataRow.id) : '')

/**
 * The ID column's sort keys, for `orderBy`: ids that end in a number, as the
 * app's own do (`12`, `e12`), sort by that number, after their prefix.
 */
export const elementIdSortKeys = [
  (row: { id?: unknown }): string => splitElementId(row).prefix,
  (row: { id?: unknown }): number => splitElementId(row).number,
]

const splitElementId = (row: {
  id?: unknown
}): { prefix: string; number: number } => {
  const id = getElementId(row)
  // Up to 15 digits: more would not be exact as a number. A hyphen is a sign
  // on a plain or edge id only (`-1`, `e-1`), not in `node-1`
  const match = /^(?:(e?)(-\d{1,15})|(\D*)(\d{1,15}))$/.exec(id)
  return match === null
    ? { prefix: id, number: -1 }
    : {
        prefix: match[1] ?? match[3],
        number: Number(match[2] ?? match[4]),
      }
}
