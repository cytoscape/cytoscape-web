import DataEditor, {
  CellClickedEventArgs,
  DataEditorRef,
  getDefaultTheme,
  GridMouseEventArgs,
  GridSelection,
  Item,
  Rectangle,
  Theme,
} from '@glideapps/glide-data-grid'
import type { FC, RefObject } from 'react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'

import { useColumnAutoFit } from '../hooks/useColumnAutoFit'
import { useLiveColumnWidths } from '../hooks/useLiveColumnWidths'
import { MAX_COLUMN_AUTO_WIDTH, MIN_COLUMN_WIDTH } from '../utils/columnFit'
import type { ColumnResize } from '../utils/columnHandlers'

export interface TableGridProps {
  testId: string
  editorRef: RefObject<DataEditorRef>
  selection: GridSelection
  onGridSelectionChange: (selection: GridSelection) => void
  minId: number
  maxId: number
  onCellContextMenu: (
    cell: readonly [number, number],
    event: CellClickedEventArgs,
  ) => void
  onCellActivated: (cell: Item) => void
  onPaste: (
    target: readonly [number, number],
    values: readonly (readonly string[])[],
  ) => boolean
  onColumnMoved: (startIndex: number, endIndex: number) => void
  /** Receives cell, header and out-of-bounds hovers as reported by the grid. */
  onItemHovered: (args: GridMouseEventArgs) => void
  /** Called when the pointer leaves the grid entirely. */
  onGridMouseLeave?: () => void
  /** The widths one resize or fit gesture set, to save together */
  onColumnsResizeEnd: (resizes: ColumnResize[]) => void
  width: number
  height: number
  getCellContent: (cell: readonly [number, number]) => any
  onCellEdited: (cell: readonly [number, number], newValue: any) => void
  columns: any[]
  theme: Partial<Theme>
  /**
   * Called with the grid's width once Glide has laid itself out at it, and
   * with `undefined` on unmount. Until the first call the grid cannot scroll
   * (see `useGridLaidOut`).
   */
  onLaidOut?: (width: number | undefined) => void
}

export const TableGrid: FC<TableGridProps> = ({
  testId,
  editorRef,
  selection,
  onGridSelectionChange,
  minId,
  maxId,
  onCellContextMenu,
  onCellActivated,
  onPaste,
  onColumnMoved,
  onItemHovered,
  onGridMouseLeave,
  onColumnsResizeEnd,
  width,
  height,
  getCellContent,
  onCellEdited,
  columns,
  theme,
  onLaidOut,
}) => {
  // Glide reports asynchronously, after the render that set `width`; the
  // refs hold the latest props for that call
  const widthRef = useRef(width)
  const onLaidOutRef = useRef(onLaidOut)
  useLayoutEffect(() => {
    widthRef.current = width
    onLaidOutRef.current = onLaidOut
  })
  useEffect(() => {
    const report = onLaidOutRef
    return () => report.current?.(undefined)
  }, [])
  const rows = maxId - minId + 1
  // The fonts and paddings Glide draws with: ours override colors only
  const fullTheme = useMemo(() => ({ ...getDefaultTheme(), ...theme }), [theme])
  // A drag shows its widths as it goes; they are saved on release
  const live = useLiveColumnWidths(columns)
  const {
    clear: clearLiveWidths,
    onColumnResize: showLiveWidth,
    onColumnResizeEnd: endLiveWidths,
  } = live
  // The save and the clear run in one task, so React renders the saved
  // widths in place of the live ones at once
  const saveColumnWidths = useCallback(
    (resizes: ColumnResize[]): void => {
      onColumnsResizeEnd(resizes)
      clearLiveWidths()
    },
    [onColumnsResizeEnd, clearLiveWidths],
  )
  // A click on a header border keeps the width; a double-click fits the
  // column to its name and the rows in view
  const autoFit = useColumnAutoFit({
    rows,
    getCellContent,
    theme: fullTheme,
    onColumnsResizeEnd: saveColumnWidths,
  })
  const { onColumnResizeStart: startFit, onColumnResize: trackFit } = autoFit
  const onColumnResizeStart = useCallback<typeof autoFit.onColumnResizeStart>(
    (column, newSize, colIndex) => {
      clearLiveWidths()
      startFit(column, newSize, colIndex)
    },
    [clearLiveWidths, startFit],
  )
  const onColumnResize = useCallback<typeof autoFit.onColumnResize>(
    (column, newSize, colIndex) => {
      trackFit(column, newSize, colIndex)
      showLiveWidth(column, newSize, colIndex)
    },
    [trackFit, showLiveWidth],
  )
  const { onColumnResizeEnd: endFit } = autoFit
  // After the fit's handler, so the clear it queues runs after the save
  const onColumnResizeEnd = useCallback<typeof autoFit.onColumnResizeEnd>(
    (column, newSize, colIndex) => {
      endFit(column, newSize, colIndex)
      endLiveWidths()
    },
    [endFit, endLiveWidths],
  )
  const onRegionChanged = autoFit.onVisibleRegionChanged

  // Glide records its measured size, then calls this; it calls it again on
  // every scroll and resize
  const onVisibleRegionChanged = useCallback(
    (range: Rectangle) => {
      onRegionChanged(range)
      onLaidOutRef.current?.(widthRef.current)
    },
    [onRegionChanged],
  )

  return (
    <div
      data-testid={testId}
      style={{ width: width, height: height }}
      onMouseLeave={onGridMouseLeave}
    >
      <DataEditor
        ref={editorRef}
        gridSelection={selection}
        onGridSelectionChange={onGridSelectionChange}
        rowSelectionBlending="mixed"
        rangeSelectionBlending="mixed"
        columnSelectionBlending="mixed"
        rangeSelect="rect"
        rowSelect={'multi'}
        rowMarkers={'checkbox'}
        rowMarkerWidth={35}
        rowMarkerStartIndex={minId}
        onCellContextMenu={onCellContextMenu}
        onCellActivated={onCellActivated}
        onPaste={onPaste}
        getCellsForSelection={true}
        onColumnMoved={onColumnMoved}
        onItemHovered={onItemHovered}
        overscrollX={10}
        overscrollY={10}
        onColumnResizeStart={onColumnResizeStart}
        onColumnResize={onColumnResize}
        onColumnResizeEnd={onColumnResizeEnd}
        minColumnWidth={MIN_COLUMN_WIDTH}
        maxColumnAutoWidth={MAX_COLUMN_AUTO_WIDTH}
        width={width}
        height={height}
        getCellContent={getCellContent}
        onCellEdited={onCellEdited}
        columns={live.columns}
        rows={rows}
        theme={theme}
        onVisibleRegionChanged={onVisibleRegionChanged}
      />
    </div>
  )
}
