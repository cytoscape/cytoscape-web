import { useCallback, useRef, useState } from 'react'

interface GridLayout {
  /** The tab whose grid reported */
  tab: number
  /** The width the grid had when it laid itself out */
  width: number
}

export interface UseGridLaidOutResult {
  /**
   * The grid on the current tab has laid itself out at the pane's measured
   * width, so a scroll asked of it now lands where it should.
   */
  gridSized: boolean
  /**
   * For each grid to call when it has laid itself out at `width`, and with
   * `undefined` when it unmounts.
   */
  onGridLaidOut: (tab: number, width: number | undefined) => void
}

/**
 * Tracks whether the Table Browser's grid is ready to scroll (#1042).
 *
 * Measuring the pane is not enough. Glide sizes itself with its own
 * ResizeObserver, a frame or more after it mounts, and until then it renders
 * no scroller and no canvas: `DataEditorRef.scrollTo` returns without doing
 * anything. A grid mounts each time the panel opens or the tab changes, so an
 * app that calls `panel.open` and `table.scrollToColumn` together asks for the
 * scroll before Glide has measured. The grid reports when it has (Glide's
 * `onVisibleRegionChanged`, which it fires as it records its size); the
 * report must be for the current tab and at the pane's current width.
 */
export const useGridLaidOut = (
  currentTabIndex: number,
  containerWidth: number,
): UseGridLaidOutResult => {
  const [layout, setLayout] = useState<GridLayout | undefined>(undefined)
  // Mirrors `layout` for the callback. Glide reports on every scroll too, and
  // even a functional update that returns the same state can render the
  // browser once before React bails out; an unchanged report sets nothing
  const layoutRef = useRef<GridLayout | undefined>(undefined)

  const onGridLaidOut = useCallback(
    (tab: number, width: number | undefined) => {
      const prev = layoutRef.current
      let next: GridLayout | undefined
      if (width === undefined) {
        next = prev?.tab === tab ? undefined : prev
      } else {
        next = prev?.tab === tab && prev.width === width ? prev : { tab, width }
      }
      if (next === prev) return
      layoutRef.current = next
      setLayout(next)
    },
    [],
  )

  // Whole pixels only: the pane's width keeps its fractions, but Glide
  // measures an integer `clientWidth` and reports nothing when a sub-pixel
  // change leaves that and the visible region as they were. An exact match
  // would then wait for a report that never comes
  const gridSized =
    containerWidth > 0 &&
    layout !== undefined &&
    layout.tab === currentTabIndex &&
    Math.abs(layout.width - containerWidth) < 1

  return { gridSized, onGridLaidOut }
}
