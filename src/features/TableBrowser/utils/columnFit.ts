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

/**
 * The menu button at the right of every column header (`ColumnMenuButton`).
 * The inset keeps it off the border, whose last 5px start a resize in Glide.
 */
export const HEADER_MENU_BUTTON_SIZE = 22
export const HEADER_MENU_BUTTON_INSET = 6
/** Room a header keeps for the button, with a gap after the name */
export const HEADER_MENU_SPACE =
  HEADER_MENU_BUTTON_SIZE + HEADER_MENU_BUTTON_INSET + 2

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

/** The font Glide draws header names in */
export const headerFont = (theme: ColumnFitTheme): string =>
  `${theme.headerFontStyle} ${theme.fontFamily}`

/**
 * Where a header's name starts, from the column's left edge: after the left
 * padding and, when the column has an icon, after the icon, as Glide does it
 */
export const headerTextOffset = (
  column: FitColumn,
  theme: ColumnFitTheme,
): number =>
  theme.cellHorizontalPadding +
  (column.icon === undefined ? 0 : Math.ceil(theme.headerIconSize * 1.3))

/**
 * Width that shows the whole header: the icon, the name, and the menu
 * button's room (`drawColumnHeader` crops the name to it).
 */
export const headerFitWidth = (
  column: FitColumn,
  theme: ColumnFitTheme,
  measureText: MeasureText,
): number =>
  headerTextOffset(column, theme) +
  measureText(column.title, headerFont(theme)) +
  HEADER_MENU_SPACE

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

/** Below this many cells, none is an outlier */
const OUTLIER_MIN_CELLS = 5

/**
 * The width a column gets when the user has set none: as `fitColumnWidth`,
 * on a sample of its cells, leaving out the cells more than twice as wide as
 * the average so one long value does not widen the column (as Glide's own
 * auto-size does).
 */
export const autoColumnWidth = ({
  cells,
  theme,
  measureText,
  ...rest
}: FitColumnWidthArgs): number => {
  const widths = cells.map((cell) => cellFitWidth(cell, theme, measureText))
  const average = widths.reduce((sum, w) => sum + w, 0) / widths.length
  return fitColumnWidth({
    ...rest,
    theme,
    measureText,
    cells:
      cells.length > OUTLIER_MIN_CELLS
        ? cells.filter((_, i) => widths[i] < average * 2)
        : cells,
  })
}

const ELLIPSIS = '\u2026'

/**
 * `text`, or as much of its start as fits in `maxWidth` with an ellipsis
 * after it; empty when not even the ellipsis fits
 */
export const cropText = (
  text: string,
  maxWidth: number,
  measure: (text: string) => number,
): string => {
  if (measure(text) <= maxWidth) return text
  if (measure(ELLIPSIS) > maxWidth) return ''
  // The most characters that fit, by halving. By code point: a cut inside a
  // surrogate pair would draw a broken character
  const characters = Array.from(text)
  const cropped = (count: number): string =>
    characters.slice(0, count).join('').trimEnd() + ELLIPSIS
  let fits = 0
  let tooMany = characters.length
  while (tooMany - fits > 1) {
    const middle = Math.floor((fits + tooMany) / 2)
    if (measure(cropped(middle)) <= maxWidth) fits = middle
    else tooMany = middle
  }
  return cropped(fits)
}
