import { CompactSelection, DataEditorRef } from '@glideapps/glide-data-grid'
import MoreVertIcon from '@mui/icons-material/MoreVert'
import { IconButton } from '@mui/material'
import {
  KeyboardEvent,
  ReactElement,
  RefObject,
  useEffect,
  useState,
} from 'react'

import {
  HEADER_MENU_BUTTON_INSET,
  HEADER_MENU_BUTTON_SIZE,
} from '../utils/columnFit'

/** Glide counts the row checkboxes as column 0 in `getBounds` */
const ROW_MARKER_COLUMNS = 1

export interface ColumnMenuButtonProps {
  editorRef: RefObject<DataEditorRef>
  /** The grid's wrapper: the button is positioned in it */
  containerRef: RefObject<HTMLElement>
  columns: readonly { title: string }[]
  gridWidth: number
  /** The column whose header the pointer is on */
  hoveredColumn: number | undefined
  selectedColumns: CompactSelection
  /** The column whose menu is open */
  menuColumn: number | undefined
  /** The first column in view, and how far it is scrolled */
  firstVisibleColumn: number
  scrollOffset: number
  onOpen: (columnIndex: number, anchorEl: HTMLElement) => void
  /** The arrow keys moved the button: the hovered header no longer has it */
  onKeyboardMove: () => void
}

/**
 * The menu button of the column headers.
 *
 * Glide paints the headers on a canvas, so there is no element per header to
 * hold a button. One real button moves to the header that needs it: the one
 * whose menu is open, else the one under the pointer. It is transparent, and
 * lets clicks through to the header, until one of those applies or it gets
 * the keyboard focus. It is one Tab stop before the grid, on the selected
 * column (or the first in view, when that one is not); the left and right
 * arrows move it.
 */
export const ColumnMenuButton = ({
  editorRef,
  containerRef,
  columns,
  gridWidth,
  hoveredColumn,
  selectedColumns,
  menuColumn,
  firstVisibleColumn,
  scrollOffset,
  onOpen,
  onKeyboardMove,
}: ColumnMenuButtonProps): ReactElement | null => {
  const [keyboardColumn, setKeyboardColumn] = useState<number>()
  const [placed, setPlaced] = useState<{
    column: number
    left: number
    top: number
  }>()

  const pinned = menuColumn ?? hoveredColumn ?? keyboardColumn
  const target = Math.min(
    pinned ?? placed?.column ?? selectedColumns.first() ?? firstVisibleColumn,
    columns.length - 1,
  )

  // Not a layout effect: Glide sets its ref in one, which runs after those of
  // this component, as the button comes before the grid (for the Tab order).
  useEffect(() => {
    const container = containerRef.current
    const place = (index: number) => {
      const bounds =
        index < firstVisibleColumn || index >= columns.length
          ? undefined
          : editorRef.current?.getBounds(index + ROW_MARKER_COLUMNS, -1)
      if (container === null || bounds === undefined) return undefined
      const origin = container.getBoundingClientRect()
      const right = bounds.x + bounds.width - origin.x
      if (right > gridWidth + 1) return undefined
      return {
        column: index,
        left: right - HEADER_MENU_BUTTON_INSET - HEADER_MENU_BUTTON_SIZE,
        top:
          bounds.y - origin.y + (bounds.height - HEADER_MENU_BUTTON_SIZE) / 2,
      }
    }
    // A selected column scrolled out of view cannot show the button
    const next =
      pinned !== undefined
        ? place(pinned)
        : (place(selectedColumns.first() ?? firstVisibleColumn) ??
          place(firstVisibleColumn))
    setPlaced((previous) =>
      previous?.column === next?.column &&
      previous?.left === next?.left &&
      previous?.top === next?.top
        ? previous
        : next,
    )
  }, [
    containerRef,
    editorRef,
    pinned,
    selectedColumns,
    columns,
    gridWidth,
    firstVisibleColumn,
    scrollOffset,
  ])

  // Where the button was for another column is no place for this one
  const position = placed?.column === target ? placed : undefined

  const column = columns[target]
  if (column === undefined) return null

  const active =
    position !== undefined &&
    (menuColumn !== undefined || hoveredColumn !== undefined)
  const shown = { opacity: position === undefined ? 0 : 1 }

  const onKeyDown = (event: KeyboardEvent): void => {
    const step =
      event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (step === 0) return
    event.preventDefault()
    const next = Math.min(columns.length - 1, Math.max(0, target + step))
    setKeyboardColumn(next)
    onKeyboardMove()
    editorRef.current?.scrollTo(next, -1, 'horizontal')
  }

  return (
    <IconButton
      data-testid="table-column-menu-button"
      aria-label={`Actions for column "${column.title}"`}
      aria-haspopup="menu"
      aria-expanded={menuColumn !== undefined}
      onClick={(event) => onOpen(target, event.currentTarget)}
      onKeyDown={onKeyDown}
      onBlur={() => setKeyboardColumn(undefined)}
      sx={{
        position: 'absolute',
        zIndex: 1,
        left: position?.left ?? 0,
        top: position?.top ?? 0,
        width: HEADER_MENU_BUTTON_SIZE,
        height: HEADER_MENU_BUTTON_SIZE,
        p: 0,
        // A selected header is painted in the primary color
        color: selectedColumns.hasIndex(target)
          ? 'primary.contrastText'
          : 'text.secondary',
        opacity: 0,
        pointerEvents: 'none',
        ...(active && { opacity: 1, pointerEvents: 'auto' }),
        '&:focus-visible': {
          ...shown,
          outline: '2px solid currentColor',
          outlineOffset: -2,
        },
        // No pointer to hover with: the button stays on the selected column
        '@media (hover: none)': {
          ...shown,
          pointerEvents: position === undefined ? 'none' : 'auto',
        },
      }}
    >
      <MoreVertIcon fontSize="small" />
    </IconButton>
  )
}
