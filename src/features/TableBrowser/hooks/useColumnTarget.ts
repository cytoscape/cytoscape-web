import { useCallback, useEffect, useState } from 'react'

import { IdType } from '../../../models/IdType'

interface ColumnTarget<T> {
  networkId: IdType
  tableType: 'node' | 'edge'
  columnIds: readonly string[]
  data: T
}

export interface UseColumnTargetProps {
  /** The table shown now, and its columns */
  networkId: IdType
  tableType: 'node' | 'edge'
  columns: readonly { id: string }[]
  /** The target was dropped because its columns are no longer shown */
  onLost?: () => void
}

/**
 * The columns an open menu or dialog acts on.
 *
 * An app, or another tab of the workspace, can change the table while it is
 * open. The columns are kept by name with their network and table, never by
 * position, and the target is dropped as soon as another table is shown or
 * one of the columns is gone: the action must not reach a column the user did
 * not choose.
 */
export const useColumnTarget = <T>({
  networkId,
  tableType,
  columns,
  onLost,
}: UseColumnTargetProps) => {
  const [target, setTarget] = useState<ColumnTarget<T> | null>(null)

  const valid =
    target !== null &&
    target.networkId === networkId &&
    target.tableType === tableType &&
    target.columnIds.every((id) => columns.some((c) => c.id === id))
  const lost = target !== null && !valid

  // Forgotten, not only hidden: a column of that name added later is another
  useEffect(() => {
    if (!lost) return
    setTarget(null)
    onLost?.()
  }, [lost, onLost])

  const open = useCallback(
    (columnIds: readonly string[], data: T): void =>
      setTarget({ networkId, tableType, columnIds, data }),
    [networkId, tableType],
  )
  const close = useCallback((): void => setTarget(null), [])

  return { target: valid ? target : null, open, close }
}
