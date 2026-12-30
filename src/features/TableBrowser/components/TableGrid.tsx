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
import type { FC, MouseEvent, RefObject } from 'react'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { useAutoColumnWidths } from '../hooks/useAutoColumnWidths'
import { useColumnAutoFit } from '../hooks/useColumnAutoFit'
import { useLiveColumnWidths } from '../hooks/useLiveColumnWidths'
import { MAX_COLUMN_AUTO_WIDTH, MIN_COLUMN_WIDTH } from '../utils/columnFit'
import type { ColumnResize } from '../utils/columnHandlers'
import { drawColumnHeader } from '../utils/drawColumnHeader'
import { ColumnMenuButton } from './ColumnMenuButton'

const NO_ROW_LINE: Partial<Theme> = { horizontalBorderColor: 'transparent' }

export interface TableGridProps {
  testId: string
  editorRef: RefObject<DataEditorRef>
  selection: GridSelection
  onGridSelectionChange: (selection: GridSelection) => void
  /** How many rows the table shows; 0 leaves only the header */
  rows: number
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
  /** The menu button of a column header was clicked */
  onColumnMenuOpen: (columnIndex: number, anchorEl: HTMLElement) => void
  /** The column whose menu is open */
  menuColumn: number | undefined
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
  rows,
  onCellContextMenu,
  onCellActivated,
  onPaste,
  onColumnMoved,
  onItemHovered,
  onGridMouseLeave,
  onColumnMenuOpen,
  menuColumn,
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
  const containerRef = useRef<HTMLDivElement>(null)
  const [hoveredColumn, setHoveredColumn] = useState<number>()
  const [dragging, setDragging] = useState(false)
  // Undefined until Glide has laid out: it cannot place a header before that
  const [scroll, setScroll] = useState<{ column: number; offset: number }>()
  // Glide draws row lines down to the bottom of the pane, rows or not. A row's
  // theme colors the line above it, so the one that closes the last row (or the
  // header) belongs to row `rows` and stays
  const getRowThemeOverride = useCallback(
    (row: number): Partial<Theme> | undefined =>
      row > rows ? NO_ROW_LINE : undefined,
    [rows],
  )
  // Glide's Select all selects a cell even with no rows, and a cell stays
  // selected when its row is deleted or filtered out
  const shownSelection = useMemo(
    () =>
      selection.current !== undefined && selection.current.cell[1] >= rows
        ? { ...selection, current: undefined }
        : selection,
    [selection, rows],
  )
  // The fonts and paddings Glide draws with: ours override colors only
  const fullTheme = useMemo(() => ({ ...getDefaultTheme(), ...theme }), [theme])
  const sizedColumns = useAutoColumnWidths({
    columns,
    rows,
    getCellContent,
    theme: fullTheme,
  })
  // A drag shows its widths as it goes; they are saved on release
  const live = useLiveColumnWidths(sizedColumns)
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
    (range: Rectangle, tx = 0) => {
      onRegionChanged(range)
      setScroll((previous) =>
        previous?.column === range.x && previous.offset === tx
          ? previous
          : { column: range.x, offset: tx },
      )
      onLaidOutRef.current?.(widthRef.current)
    },
    [onRegionChanged],
  )

  const onItemHoveredWithMenu = useCallback(
    (args: GridMouseEventArgs): void => {
      // Column -1 holds the row checkboxes
      setHoveredColumn(
        args.kind === 'header' && args.location[0] >= 0
          ? args.location[0]
          : undefined,
      )
      onItemHovered(args)
    },
    [onItemHovered],
  )
  const onMouseLeave = useCallback(
    (event: MouseEvent<HTMLDivElement>): void => {
      onGridMouseLeave?.()
      // An open menu's backdrop also takes the pointer from the grid. Glide
      // does not report the header again when the pointer comes back to it,
      // so the hover is kept while the pointer is still inside
      const box = event.currentTarget.getBoundingClientRect()
      const inside =
        event.clientX > box.left &&
        event.clientX < box.right &&
        event.clientY > box.top &&
        event.clientY < box.bottom
      if (!inside) setHoveredColumn(undefined)
    },
    [onGridMouseLeave],
  )
  // Glide reports no hover during a drag: on the drop, the pointer is on the
  // place the column was dropped at
  const onColumnMovedWithMenu = useCallback(
    (startIndex: number, endIndex: number): void => {
      setHoveredColumn(endIndex)
      onColumnMoved(startIndex, endIndex)
    },
    [onColumnMoved],
  )

  return (
    <div
      ref={containerRef}
      data-testid={testId}
      style={{ position: 'relative', width: width, height: height }}
      onMouseLeave={onMouseLeave}
      onPointerMove={(event) => setDragging(event.buttons !== 0)}
    >
      {scroll !== undefined && (
        <ColumnMenuButton
          editorRef={editorRef}
          containerRef={containerRef}
          columns={live.columns}
          gridWidth={width}
          // Hidden while a header or its border is dragged
          hoveredColumn={dragging ? undefined : hoveredColumn}
          selectedColumns={selection.columns}
          menuColumn={menuColumn}
          firstVisibleColumn={scroll.column}
          scrollOffset={scroll.offset}
          onOpen={onColumnMenuOpen}
          onKeyboardMove={() => setHoveredColumn(undefined)}
        />
      )}
      <DataEditor
        ref={editorRef}
        gridSelection={shownSelection}
        onGridSelectionChange={onGridSelectionChange}
        rowSelectionBlending="mixed"
        rangeSelectionBlending="mixed"
        columnSelectionBlending="mixed"
        rangeSelect="rect"
        rowSelect={'multi'}
        rowMarkers={'checkbox'}
        rowMarkerWidth={35}
        onCellContextMenu={onCellContextMenu}
        onCellActivated={onCellActivated}
        onPaste={onPaste}
        getCellsForSelection={true}
        onColumnMoved={onColumnMovedWithMenu}
        onItemHovered={onItemHoveredWithMenu}
        drawHeader={drawColumnHeader}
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
        getRowThemeOverride={getRowThemeOverride}
        onVisibleRegionChanged={onVisibleRegionChanged}
      />
    </div>
  )
}
