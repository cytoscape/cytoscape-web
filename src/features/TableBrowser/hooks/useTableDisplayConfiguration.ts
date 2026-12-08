import { useMemo } from 'react'

import { useTableStore } from '../../../data/hooks/stores/TableStore'
import { useUiStateStore } from '../../../data/hooks/stores/UiStateStore'
import { IdType } from '../../../models/IdType'
import { resolveTableDisplayConfiguration } from '../../../models/VisualStyleModel/impl/tableDisplayConfiguration'
import { TableDisplayConfiguration } from '../../../models/VisualStyleModel/VisualStyleOptions'

const NO_COLUMNS: readonly { readonly name: string }[] = []

/**
 * The network's table display configuration, resolved against its tables'
 * columns: every column in the table is listed, so code that adds a column
 * only has to change the table (see `resolveTableDisplayConfiguration`).
 *
 * The Table Browser reads and edits this, never the stored configuration
 * directly. An edit writes the resolved configuration back, which is when a
 * column added elsewhere gets its stored entry.
 */
export const useTableDisplayConfiguration = (
  networkId: IdType,
): TableDisplayConfiguration => {
  const stored = useUiStateStore(
    (state) =>
      state.ui.visualStyleOptions?.[networkId]?.visualEditorProperties
        ?.tableDisplayConfiguration,
  )
  const nodeColumns = useTableStore(
    (state) => state.tables[networkId]?.nodeTable?.columns,
  )
  const edgeColumns = useTableStore(
    (state) => state.tables[networkId]?.edgeTable?.columns,
  )

  return useMemo(
    () =>
      resolveTableDisplayConfiguration(
        stored,
        nodeColumns ?? NO_COLUMNS,
        edgeColumns ?? NO_COLUMNS,
      ),
    [stored, nodeColumns, edgeColumns],
  )
}
