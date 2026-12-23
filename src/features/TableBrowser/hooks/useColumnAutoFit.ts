import {
  GridCell,
  GridColumn,
  Item,
  Rectangle,
} from '@glideapps/glide-data-grid'
import { useCallback, useLayoutEffect, useRef } from 'react'

import { logUi } from '../../../debug'
import {
  ColumnFitTheme,
  fitColumnWidth,
  MeasureText,
  MIN_COLUMN_WIDTH,
  MAX_COLUMN_AUTO_WIDTH,
} from '../utils/columnFit'
import type { ColumnResize } from '../utils/columnHandlers'

/** Two clicks on one border at most this far apart are a double-click */
export const DOUBLE_CLICK_MS = 500

/** Rows read for a fit before the grid has reported which rows are in view */
const FALLBACK_ROWS = 10

type ResizeCallback = (
  column: GridColumn,
  newSize: number,
  colIndex: number,
) => void

export interface UseColumnAutoFitArgs {
  rows: number
  getCellContent: (cell: Item) => GridCell
  theme: ColumnFitTheme
  /**
   * Receives the widths one gesture set, once the gesture ends: a drag's, or
   * the fitted ones of a double-click. A gesture covers every selected
   * column, and they must be saved together (see `handleColumnResizes`).
   */
  onColumnsResizeEnd: (resizes: ColumnResize[]) => void
  min?: number
  max?: number
  /** Injected by tests; the default measures on an offscreen canvas */
  measureText?: MeasureText
  now?: () => number
}

export interface ColumnAutoFitHandlers {
  onColumnResizeStart: ResizeCallback
  onColumnResize: ResizeCallback
  onColumnResizeEnd: ResizeCallback
  onVisibleRegionChanged: (range: Rectangle) => void
}

interface Gesture {
  /** The column whose border was pressed: Glide reports it first */
  colIndex: number
  moved: boolean
  doubleClick: boolean
  /** The widths to save when the gesture ends */
  resizes: ColumnResize[]
}

let measureContext: CanvasRenderingContext2D | null | undefined

/** Measures text the way Glide draws it, on one shared offscreen canvas */
export const canvasMeasureText: MeasureText = (text, font) => {
  measureContext ??= document.createElement('canvas').getContext('2d')
  if (measureContext === null) return 0
  measureContext.font = font
  return measureContext.measureText(text).width
}

/**
 * Header-border clicks for the Table Browser grid.
 *
 * Glide 5 ends every press on a header border with `onColumnResizeEnd`, and
 * a press that never moved reports the width clamped up from -1: the minimum.
 * So a plain click, or a double-click, shrank the column. Here a press that
 * never moved keeps the width, and a second one on the same border within
 * `DOUBLE_CLICK_MS` fits the column to its name and to the rows in view,
 * between `min` and `max`; a drag is passed on as before.
 *
 * Only the rows in view are read, so a fit costs a few dozen text measures
 * whatever the table's size. Wire every returned handler into the grid:
 * `onColumnResize` is how a drag is told from a click.
 */
export const useColumnAutoFit = ({
  rows,
  getCellContent,
  theme,
  onColumnsResizeEnd,
  min = MIN_COLUMN_WIDTH,
  max = MAX_COLUMN_AUTO_WIDTH,
  measureText = canvasMeasureText,
  now = Date.now,
}: UseColumnAutoFitArgs): ColumnAutoFitHandlers => {
  // Glide calls these from its own event handlers; the ref holds the latest
  // props so the handlers can stay stable
  const latest = useRef({
    rows,
    getCellContent,
    theme,
    onColumnsResizeEnd,
    min,
    max,
    measureText,
    now,
  })
  useLayoutEffect(() => {
    latest.current = {
      rows,
      getCellContent,
      theme,
      onColumnsResizeEnd,
      min,
      max,
      measureText,
      now,
    }
  })

  /** Columns that got a live resize since the last gesture ended */
  const movedColumns = useRef(new Set<number>())
  const gesture = useRef<Gesture | undefined>(undefined)
  const lastClick = useRef<{ colIndex: number; time: number } | undefined>(
    undefined,
  )
  const visibleRows = useRef<{ first: number; count: number } | undefined>(
    undefined,
  )

  const onColumnResizeStart = useCallback<ResizeCallback>(() => {
    movedColumns.current.clear()
  }, [])

  const onColumnResize = useCallback<ResizeCallback>((_column, _size, col) => {
    movedColumns.current.add(col)
  }, [])

  const onVisibleRegionChanged = useCallback((range: Rectangle) => {
    visibleRows.current = { first: range.y, count: range.height }
  }, [])

  const fit = useCallback((column: GridColumn, colIndex: number): number => {
    const { rows, getCellContent, theme, measureText, min, max } =
      latest.current
    const first = Math.max(0, visibleRows.current?.first ?? 0)
    const end = Math.min(
      rows,
      first + (visibleRows.current?.count ?? FALLBACK_ROWS),
    )
    const cells: GridCell[] = []
    for (let row = first; row < end; row++) {
      cells.push(getCellContent([colIndex, row]))
    }
    return fitColumnWidth({ column, cells, theme, measureText, min, max })
  }, [])

  // One release calls this once for the pressed column, then once for each
  // other selected column, all in one task; the widths are handed over
  // together on the next microtask
  const onColumnResizeEndWrapped = useCallback<ResizeCallback>(
    (column, newSize, colIndex) => {
      const { now } = latest.current
      let current = gesture.current
      if (current === undefined) {
        const moved = movedColumns.current.has(colIndex)
        const time = now()
        const previous = lastClick.current
        const doubleClick =
          !moved &&
          previous !== undefined &&
          previous.colIndex === colIndex &&
          time - previous.time <= DOUBLE_CLICK_MS
        lastClick.current =
          moved || doubleClick ? undefined : { colIndex, time }
        const started: Gesture = {
          colIndex,
          moved,
          doubleClick,
          resizes: [],
        }
        current = started
        gesture.current = started
        queueMicrotask(() => {
          gesture.current = undefined
          movedColumns.current.clear()
          if (started.resizes.length > 0) {
            latest.current.onColumnsResizeEnd(started.resizes)
          }
        })
      }

      if (current.moved) {
        current.resizes.push({ column, newSize, colIndex })
      } else if (current.doubleClick) {
        const width = fit(column, colIndex)
        logUi.info(
          `[useColumnAutoFit] Fitted column ${column.id ?? colIndex} to ${width}px`,
        )
        current.resizes.push({ column, newSize: width, colIndex })
      }
      // A single click: Glide's reported width is the minimum, not a choice
    },
    [fit],
  )

  return {
    onColumnResizeStart,
    onColumnResize,
    onColumnResizeEnd: onColumnResizeEndWrapped,
    onVisibleRegionChanged,
  }
}
