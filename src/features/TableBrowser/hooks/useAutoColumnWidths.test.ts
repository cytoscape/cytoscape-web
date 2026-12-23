import { GridCell, GridCellKind } from '@glideapps/glide-data-grid'
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { HEADER_MENU_SPACE } from '../utils/columnFit'
import { useAutoColumnWidths } from './useAutoColumnWidths'

const theme = {
  cellHorizontalPadding: 8,
  headerIconSize: 18,
  headerFontStyle: '600 13px',
  baseFontStyle: '13px',
  fontFamily: 'sans',
}
const measureText = (text: string) => text.length * 10

const textCell = (text: string): GridCell => ({
  kind: GridCellKind.Text,
  data: text,
  displayData: text,
  allowOverlay: true,
})

const renderWidths = (columns: any[], values: string[]) =>
  renderHook(
    (props: { columns: any[]; values: string[] }) =>
      useAutoColumnWidths({
        columns: props.columns,
        rows: props.values.length,
        getCellContent: ([, row]) => textCell(props.values[row]),
        theme,
        measureText,
      }).map((c) => c.width),
    { initialProps: { columns, values } },
  )

const column = (id: string, width?: number) =>
  width === undefined ? { id, title: id } : { id, title: id, width }

describe('useAutoColumnWidths', () => {
  it('leaves room for the name and the menu button', () => {
    const { result } = renderWidths([column('column_name')], ['v'])
    expect(result.current).toEqual([8 + 110 + HEADER_MENU_SPACE])
  })

  it('keeps a width the user set', () => {
    const { result } = renderWidths([column('column_name', 50)], ['v'])
    expect(result.current).toEqual([50])
  })

  it('keeps the first width when the values change', () => {
    const columns = [column('a')]
    const { result, rerender } = renderWidths(columns, ['x'.repeat(15)])
    expect(result.current).toEqual([166])
    rerender({ columns: [column('a')], values: ['x'.repeat(25)] })
    expect(result.current).toEqual([166])
  })

  it('measures again once an empty column has values', () => {
    const { result, rerender } = renderWidths([column('a')], [''])
    expect(result.current).toEqual([80])
    rerender({ columns: [column('a')], values: ['x'.repeat(15)] })
    expect(result.current).toEqual([166])
  })

  it('reads a fixed number of rows, whatever the size of the table', () => {
    const getCellContent = vi.fn(() => textCell('v'))
    renderHook(() =>
      useAutoColumnWidths({
        columns: [column('a')],
        rows: 100000,
        getCellContent,
        theme,
        measureText,
      }),
    )
    expect(getCellContent.mock.calls.length).toBeLessThanOrEqual(20)
    expect(getCellContent).toHaveBeenCalledWith([0, 99999])
  })
})
