import { GridCell, GridColumn, Item } from '@glideapps/glide-data-grid'
import { useMemo, useRef } from 'react'

import {
  autoColumnWidth,
  cellFitWidth,
  ColumnFitTheme,
  MeasureText,
} from '../utils/columnFit'
import { canvasMeasureText } from './useColumnAutoFit'

/** Rows measured from the top of the table; the last row is measured too */
const SAMPLE_ROWS = 9

export interface UseAutoColumnWidthsArgs<C extends GridColumn> {
  columns: readonly C[]
  rows: number
  getCellContent: (cell: Item) => GridCell
  theme: ColumnFitTheme
  /** Injected by tests; the default measures on an offscreen canvas */
  measureText?: MeasureText
}

/**
 * `columns`, each with a width: its own when it has one, else one that fits
 * its header and a sample of its cells.
 *
 * Glide can size the columns itself, but it measures the header name in the
 * cell font, which is lighter than the one it draws headers in, and leaves no
 * room for the header's menu button.
 *
 * A column keeps the width it was first given, so an edit, a sort or a
 * selection does not move the columns. A column with only empty cells is
 * measured again next time: its values may not have loaded yet.
 */
export const useAutoColumnWidths = <C extends GridColumn>({
  columns,
  rows,
  getCellContent,
  theme,
  measureText = canvasMeasureText,
}: UseAutoColumnWidthsArgs<C>): readonly (C & { width: number })[] => {
  // Column names come from files: a Map, never an object
  const known = useRef(new Map<string, number>())

  return useMemo(
    () =>
      columns.map((column, index) => {
        if ('width' in column && typeof column.width === 'number') {
          return column as C & { width: number }
        }
        const id = column.id ?? column.title
        const knownWidth = known.current.get(id)
        if (knownWidth !== undefined) return { ...column, width: knownWidth }

        const cells: GridCell[] = []
        for (let row = 0; row < Math.min(rows, SAMPLE_ROWS); row++) {
          cells.push(getCellContent([index, row]))
        }
        if (rows > SAMPLE_ROWS) cells.push(getCellContent([index, rows - 1]))
        const width = autoColumnWidth({ column, cells, theme, measureText })
        const hasValues = cells.some(
          (cell) =>
            cellFitWidth(cell, theme, measureText) >
            2 * theme.cellHorizontalPadding,
        )
        if (hasValues) known.current.set(id, width)
        return { ...column, width }
      }),
    [columns, rows, getCellContent, theme, measureText],
  )
}
