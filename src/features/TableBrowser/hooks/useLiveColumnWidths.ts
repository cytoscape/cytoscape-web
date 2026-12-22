import { GridColumn } from '@glideapps/glide-data-grid'
import { useCallback, useMemo, useState } from 'react'

/** A width shown while a drag lasts, for the column it was set on */
interface LiveWidth {
  id: string | undefined
  width: number
}

export interface LiveColumnWidths<C extends GridColumn> {
  /** The columns to draw: `columns`, with the widths of the drag in progress */
  columns: readonly C[]
  /** Wire to Glide's `onColumnResize`: it fires on every drag step */
  onColumnResize: (
    column: GridColumn,
    newSize: number,
    colIndex: number,
  ) => void
  /** Drop the live widths: call it in the same task as the save */
  clear: () => void
}

/**
 * Column widths shown while a header border is dragged.
 *
 * Glide draws a column at the width the `columns` prop gives it, and the
 * Table Browser saves a width only on release (`handleColumnResizes`: a store
 * write, a configuration write and an undo entry), so without this the column
 * kept its width until the mouse went up. These widths live in the grid only:
 * a drag step re-renders the grid, and Glide redraws only the cells in view,
 * so a step costs the same whatever the number of rows.
 *
 * Call `clear` in the same task as the save, so the saved widths replace the
 * live ones in one render, with no frame at the old width. Virtual columns
 * (ID, Source Node, Target Node) have no saved width and keep theirs.
 */
export const useLiveColumnWidths = <C extends GridColumn>(
  columns: readonly C[],
): LiveColumnWidths<C> => {
  const [live, setLive] = useState<ReadonlyMap<number, LiveWidth>>(
    () => new Map(),
  )

  const onColumnResize = useCallback(
    (column: GridColumn, newSize: number, colIndex: number): void => {
      if ((column as { isVirtual?: boolean }).isVirtual === true) return
      setLive((previous) => {
        if (previous.get(colIndex)?.width === newSize) return previous
        const next = new Map(previous)
        next.set(colIndex, { id: column.id, width: newSize })
        return next
      })
    },
    [],
  )

  const clear = useCallback((): void => {
    setLive((previous) => (previous.size === 0 ? previous : new Map()))
  }, [])

  const shown = useMemo(() => {
    if (live.size === 0) return columns
    return columns.map((column, index) => {
      const override = live.get(index)
      // The column at this index is no longer the one dragged
      if (override === undefined || override.id !== column.id) return column
      return { ...column, width: override.width }
    })
  }, [columns, live])

  return { columns: shown, onColumnResize, clear }
}
