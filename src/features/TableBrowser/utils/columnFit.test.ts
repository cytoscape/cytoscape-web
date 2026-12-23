// @vitest-environment node
import { GridCell, GridCellKind } from '@glideapps/glide-data-grid'
import { describe, expect, it } from 'vitest'

import {
  autoColumnWidth,
  BOOLEAN_CELL_WIDTH,
  cellFitWidth,
  ColumnFitTheme,
  cropText,
  fitColumnWidth,
  headerFitWidth,
  HEADER_MENU_SPACE,
  MAX_COLUMN_AUTO_WIDTH,
  MIN_COLUMN_WIDTH,
} from './columnFit'

const theme: ColumnFitTheme = {
  cellHorizontalPadding: 8,
  headerIconSize: 18,
  headerFontStyle: '600 13px',
  baseFontStyle: '13px',
  fontFamily: 'Inter',
}

// 7px a character in the cell font, 8px in the (bold) header font
const measureText = (text: string, font: string): number =>
  text.length * (font.startsWith('600') ? 8 : 7)

const text = (displayData: string): GridCell => ({
  kind: GridCellKind.Text,
  allowOverlay: true,
  displayData,
  data: displayData,
})

describe('headerFitWidth', () => {
  it('fits the name in the header font and the menu button', () => {
    expect(headerFitWidth({ title: 'abcdefghij' }, theme, measureText)).toBe(
      8 + 80 + HEADER_MENU_SPACE,
    )
  })

  it('makes room for the header icon', () => {
    // Glide advances past the icon by ceil(headerIconSize * 1.3)
    expect(
      headerFitWidth(
        { title: 'abcdefghij', icon: 'protectedColumnOverlay' },
        theme,
        measureText,
      ),
    ).toBe(8 + 24 + 80 + HEADER_MENU_SPACE)
  })

  it('measures with the header font, not the cell font', () => {
    const fonts: string[] = []
    headerFitWidth({ title: 'x' }, theme, (t, font) => {
      fonts.push(font)
      return measureText(t, font)
    })
    expect(fonts).toEqual(['600 13px Inter'])
  })
})

describe('cellFitWidth', () => {
  it('fits a text cell in the cell font', () => {
    expect(cellFitWidth(text('abcde'), theme, measureText)).toBe(8 + 35 + 8)
  })

  it('fits a number cell by its displayed text', () => {
    const cell: GridCell = {
      kind: GridCellKind.Number,
      allowOverlay: true,
      displayData: '1234',
      data: 1234,
    }
    expect(cellFitWidth(cell, theme, measureText)).toBe(8 + 28 + 8)
  })

  it('fits a link cell by its URL', () => {
    const cell: GridCell = {
      kind: GridCellKind.Uri,
      allowOverlay: true,
      data: 'https://a.b',
    }
    expect(cellFitWidth(cell, theme, measureText)).toBe(8 + 77 + 8)
  })

  it('gives a checkbox cell its fixed width', () => {
    const cell: GridCell = {
      kind: GridCellKind.Boolean,
      allowOverlay: false,
      data: true,
    }
    expect(cellFitWidth(cell, theme, measureText)).toBe(BOOLEAN_CELL_WIDTH)
  })

  it('gives a cell it cannot measure no width', () => {
    const cell: GridCell = { kind: GridCellKind.Loading, allowOverlay: false }
    expect(cellFitWidth(cell, theme, measureText)).toBe(0)
  })
})

describe('fitColumnWidth', () => {
  it('fits the header when the values are shorter', () => {
    expect(
      fitColumnWidth({
        column: { title: 'a long column name' },
        cells: [text('x'), text('yy')],
        theme,
        measureText,
      }),
    ).toBe(8 + 18 * 8 + HEADER_MENU_SPACE)
  })

  it('fits the widest value when it is wider than the header', () => {
    expect(
      fitColumnWidth({
        column: { title: 'name' },
        cells: [text('short'), text('a value of twenty ch')],
        theme,
        measureText,
      }),
    ).toBe(8 + 20 * 7 + 8)
  })

  it('never goes below the minimum width', () => {
    expect(
      fitColumnWidth({
        column: { title: 'id' },
        cells: [],
        theme,
        measureText,
      }),
    ).toBe(MIN_COLUMN_WIDTH)
  })

  it('stops at the maximum width for a very long value', () => {
    expect(
      fitColumnWidth({
        column: { title: 'name' },
        cells: [text('x'.repeat(500))],
        theme,
        measureText,
      }),
    ).toBe(MAX_COLUMN_AUTO_WIDTH)
  })

  it('rounds a fractional measure up so the text is not clipped', () => {
    expect(
      fitColumnWidth({
        column: { title: 'abcdefghijk' },
        cells: [],
        theme,
        measureText: () => 100.2,
      }),
    ).toBe(Math.ceil(8 + 100.2 + HEADER_MENU_SPACE))
  })
})

describe('autoColumnWidth', () => {
  const width = (cells: GridCell[]) =>
    autoColumnWidth({ column: { title: 'a' }, cells, theme, measureText })

  it('leaves one very long value out', () => {
    const values = Array.from({ length: 9 }, () => text('x'.repeat(12)))
    expect(width([...values, text('x'.repeat(100))])).toBe(8 + 12 * 7 + 8)
  })

  it('counts every value when there are only a few', () => {
    expect(width([text('x'), text('x'.repeat(20))])).toBe(8 + 20 * 7 + 8)
  })

  it('fits the header of a table with no rows', () => {
    expect(width([])).toBe(MIN_COLUMN_WIDTH)
  })
})

describe('cropText', () => {
  const measure = (t: string): number => Array.from(t).length * 10

  it('keeps a text that fits', () => {
    expect(cropText('name', 40, measure)).toBe('name')
  })

  it('keeps as much as fits before an ellipsis', () => {
    expect(cropText('column_name', 60, measure)).toBe('colum\u2026')
  })

  it('leaves no space before the ellipsis', () => {
    expect(cropText('one two', 50, measure)).toBe('one\u2026')
  })

  it('does not split a character outside the basic plane', () => {
    expect(cropText('\u{1F9EC}\u{1F9EC}\u{1F9EC}', 20, measure)).toBe(
      '\u{1F9EC}\u2026',
    )
  })

  it('is empty when not even the ellipsis fits', () => {
    expect(cropText('name', 5, measure)).toBe('')
  })
})
