import { GridCell, GridCellKind } from '@glideapps/glide-data-grid'

/**
 * Bounds for column widths the grid picks itself: the auto-sized columns
 * (`useTableData` hands them over without a `width`) and a double-click on a
 * header border (`useColumnAutoFit`). The floor keeps a short name like "id"
 * from collapsing to a stub; the ceiling keeps one long text value from
 * pushing every other column off screen. A drag can still go wider, up to
 * Glide's own `maxColumnWidth`.
 */
export const MIN_COLUMN_WIDTH = 80
export const MAX_COLUMN_AUTO_WIDTH = 320

/** Glide's checkbox renderer measures every Boolean cell at this width */
export const BOOLEAN_CELL_WIDTH = 50

/** Width in pixels of `text` drawn in a CSS `font` */
export type MeasureText = (text: string, font: string) => number

/** The parts of Glide's theme that decide how wide a header or cell draws */
export interface ColumnFitTheme {
  readonly cellHorizontalPadding: number
  readonly headerIconSize: number
  readonly headerFontStyle: string
  readonly baseFontStyle: string
  readonly fontFamily: string
}

export interface FitColumn {
  readonly title: string
  readonly icon?: string
}

/**
 * Width that shows the whole header: Glide draws the name in the header font
 * after the left padding and, when the column has an icon, after the icon
 * (`drawHeader` advances by `ceil(headerIconSize * 1.3)`).
 */
export const headerFitWidth = (
  column: FitColumn,
  theme: ColumnFitTheme,
  measureText: MeasureText,
): number => {
  const pad = theme.cellHorizontalPadding
  const icon =
    column.icon === undefined ? 0 : Math.ceil(theme.headerIconSize * 1.3)
  const font = `${theme.headerFontStyle} ${theme.fontFamily}`
  return pad + icon + measureText(column.title, font) + pad
}

/**
 * Width that shows the whole cell, as Glide's own renderers measure it: the
 * displayed text between the paddings, or the checkbox's fixed width. A cell
 * kind the Table Browser never shows counts as 0.
 */
export const cellFitWidth = (
  cell: GridCell,
  theme: ColumnFitTheme,
  measureText: MeasureText,
): number => {
  const font = `${theme.baseFontStyle} ${theme.fontFamily}`
  const pad = theme.cellHorizontalPadding
  switch (cell.kind) {
    case GridCellKind.Text:
    case GridCellKind.Number:
      return pad + measureText(cell.displayData, font) + pad
    case GridCellKind.Uri:
      return pad + measureText(cell.displayData ?? cell.data, font) + pad
    case GridCellKind.Boolean:
      return BOOLEAN_CELL_WIDTH
    default:
      return 0
  }
}

export interface FitColumnWidthArgs {
  readonly column: FitColumn
  /** The cells to fit: the rows in view, not the whole column */
  readonly cells: readonly GridCell[]
  readonly theme: ColumnFitTheme
  readonly measureText: MeasureText
  readonly min?: number
  readonly max?: number
}

/**
 * The width that shows the header and every given cell in full, rounded up
 * to a whole pixel and kept between `min` and `max`.
 */
export const fitColumnWidth = ({
  column,
  cells,
  theme,
  measureText,
  min = MIN_COLUMN_WIDTH,
  max = MAX_COLUMN_AUTO_WIDTH,
}: FitColumnWidthArgs): number => {
  let widest = headerFitWidth(column, theme, measureText)
  for (const cell of cells) {
    widest = Math.max(widest, cellFitWidth(cell, theme, measureText))
  }
  return Math.min(max, Math.max(min, Math.ceil(widest)))
}
