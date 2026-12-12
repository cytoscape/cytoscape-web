import { TableCell, TableRow } from '@mui/material'
import * as React from 'react'

/**
 * Rows of a scrolling MUI table, windowed to the visible slice.
 *
 * Every row has one fixed height. The hook reads the scroll container's
 * `clientHeight` and `scrollTop`, and returns the slice of rows to mount plus
 * the heights of the spacer rows that stand in for the rest. The spacers sit
 * inside the `<TableBody>`, so the sticky header and the table semantics
 * survive and the scroll height still covers every row.
 *
 * Before the container is measured, the first `INITIAL_ROWS` rows mount. A
 * container that is laid out but 0px tall (for example an empty list that is
 * about to fill) also counts as unmeasured, so filling it mounts
 * `INITIAL_ROWS`, not every row. Only a container with no layout box at all
 * (jsdom, or `display: none`) renders every row.
 *
 * The container is measured again before paint whenever the row count
 * changes, so a list that grows from empty is windowed in the same frame.
 */
export interface WindowedRows {
  /** First row index to mount (inclusive). */
  start: number
  /** Last row index to mount (exclusive). */
  end: number
  /** Height in px of the spacer above the mounted rows. */
  topSpacer: number
  /** Height in px of the spacer below the mounted rows. */
  bottomSpacer: number
}

export interface WindowedRowsOptions {
  /** Total number of rows. */
  count: number
  /** Fixed height of one row in px. */
  rowHeight: number
  /** Rows mounted beyond each edge of the viewport. Defaults to 8. */
  overscan?: number
}

interface Viewport {
  height: number
  scrollTop: number
}

/** Pure range computation, exported for tests. */
export const computeWindow = (
  count: number,
  rowHeight: number,
  viewport: Viewport,
  overscan: number,
): WindowedRows => {
  if (viewport.height <= 0 || rowHeight <= 0) {
    return { start: 0, end: count, topSpacer: 0, bottomSpacer: 0 }
  }
  const first = Math.floor(viewport.scrollTop / rowHeight)
  const last = Math.ceil((viewport.scrollTop + viewport.height) / rowHeight)
  const start = Math.min(count, Math.max(0, first - overscan))
  const end = Math.min(count, Math.max(start, last + overscan))
  return {
    start,
    end,
    topSpacer: start * rowHeight,
    bottomSpacer: (count - end) * rowHeight,
  }
}

/**
 * Rows mounted before the container is measured, or while it is laid out at
 * 0px. The measurement runs in a layout effect, before paint, so this only
 * bounds a commit that is measured again before the user sees it.
 */
export const INITIAL_ROWS = 32

export const useWindowedRows = ({
  count,
  rowHeight,
  overscan = 8,
}: WindowedRowsOptions): WindowedRows & {
  /** Callback ref for the scrolling element (usually the `TableContainer`). */
  containerRef: (element: HTMLElement | null) => void
} => {
  // A callback ref, so a container that mounts after the hook (for example
  // once a form fills in its rows) is still measured.
  const [element, setElement] = React.useState<HTMLElement | null>(null)
  const [viewport, setViewport] = React.useState<Viewport | null>(null)

  const measure = React.useCallback((): void => {
    if (element === null) {
      return
    }
    const height = element.clientHeight
    // A laid-out box at 0px has not grown to its rows yet: keep the
    // INITIAL_ROWS window rather than mounting every row.
    if (height <= 0 && element.getClientRects().length > 0) {
      setViewport(null)
      return
    }
    const next = { height, scrollTop: element.scrollTop }
    setViewport((prev) =>
      prev !== null &&
      prev.height === next.height &&
      prev.scrollTop === next.scrollTop
        ? prev
        : next,
    )
  }, [element])

  React.useLayoutEffect(() => {
    if (element === null) {
      setViewport(null)
      return
    }
    measure()
    element.addEventListener('scroll', measure, { passive: true })
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(measure)
    observer?.observe(element)
    return () => {
      element.removeEventListener('scroll', measure)
      observer?.disconnect()
    }
  }, [element, measure])

  // The rows just committed may have resized the container. ResizeObserver
  // reports that only after paint, so measure again before it.
  React.useLayoutEffect(() => {
    measure()
  }, [count, measure])

  const range = React.useMemo(() => {
    if (viewport === null) {
      const end = Math.min(count, INITIAL_ROWS)
      return {
        start: 0,
        end,
        topSpacer: 0,
        bottomSpacer: (count - end) * rowHeight,
      }
    }
    return computeWindow(count, rowHeight, viewport, overscan)
  }, [count, rowHeight, viewport, overscan])

  return { ...range, containerRef: setElement }
}

/**
 * Empty table row of the given height. Renders nothing for a zero height.
 */
export const SpacerRow = (props: {
  height: number
  colSpan: number
  testId?: string
}): React.ReactElement | null => {
  if (props.height <= 0) {
    return null
  }
  return (
    <TableRow
      aria-hidden={true}
      data-testid={props.testId}
      style={{ height: props.height }}
    >
      <TableCell colSpan={props.colSpan} sx={{ p: 0, border: 0 }} />
    </TableRow>
  )
}
