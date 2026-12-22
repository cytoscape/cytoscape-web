import { GridColumn } from '@glideapps/glide-data-grid'
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { useLiveColumnWidths } from './useLiveColumnWidths'

const columns: (GridColumn & { isVirtual?: boolean })[] = [
  { id: 'id', title: 'ID', width: 80, isVirtual: true },
  { id: 'name', title: 'name', width: 100 },
  { id: 'other', title: 'other', width: 120 },
]

const render = (initial = columns) =>
  renderHook(({ cols }) => useLiveColumnWidths(cols), {
    initialProps: { cols: initial },
  })

const widths = (cols: readonly GridColumn[]): (number | undefined)[] =>
  cols.map((c) => ('width' in c ? c.width : undefined))

describe('useLiveColumnWidths', () => {
  it('passes the columns through untouched when nothing is dragged', () => {
    const { result } = render()
    expect(result.current.columns).toBe(columns)
  })

  it('shows each drag step as it happens', () => {
    const { result } = render()
    act(() => result.current.onColumnResize(columns[1], 140, 1))
    expect(widths(result.current.columns)).toEqual([80, 140, 120])
    act(() => result.current.onColumnResize(columns[1], 180, 1))
    expect(widths(result.current.columns)).toEqual([80, 180, 120])
  })

  it('shows every selected column Glide resizes along', () => {
    const { result } = render()
    act(() => {
      result.current.onColumnResize(columns[1], 150, 1)
      result.current.onColumnResize(columns[2], 150, 2)
    })
    expect(widths(result.current.columns)).toEqual([80, 150, 150])
  })

  it('keeps a virtual column at its width, as the save will', () => {
    const { result } = render()
    act(() => result.current.onColumnResize(columns[0], 200, 0))
    expect(result.current.columns).toBe(columns)
  })

  it('drops the live widths on clear', () => {
    const { result } = render()
    act(() => result.current.onColumnResize(columns[1], 140, 1))
    act(() => result.current.clear())
    expect(result.current.columns).toBe(columns)
  })

  it('shows the saved widths once they arrive in the same render', () => {
    const { result, rerender } = render()
    act(() => result.current.onColumnResize(columns[1], 140, 1))
    const saved = columns.map((c, i) => (i === 1 ? { ...c, width: 140 } : c))
    act(() => {
      result.current.clear()
      rerender({ cols: saved })
    })
    expect(result.current.columns).toBe(saved)
  })

  it('drops the live widths when a gesture ends without a save', async () => {
    // A plain click on the border of a selected column: Glide's release
    // reports the other selected columns at the minimum width, and
    // useColumnAutoFit saves nothing
    const { result } = render()
    act(() => {
      result.current.onColumnResize(columns[2], 80, 2)
      result.current.onColumnResizeEnd()
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(result.current.columns).toBe(columns)
  })

  it('keeps the live widths until the task of the release has run', () => {
    const { result } = render()
    act(() => {
      result.current.onColumnResize(columns[1], 140, 1)
      result.current.onColumnResizeEnd()
    })
    // The save runs on the next microtask; the clear must not come first
    expect(widths(result.current.columns)).toEqual([80, 140, 120])
  })

  it('ignores a live width once the column at that index changed', () => {
    const { result, rerender } = render()
    act(() => result.current.onColumnResize(columns[1], 140, 1))
    const reordered = [columns[0], columns[2], columns[1]]
    rerender({ cols: reordered })
    expect(widths(result.current.columns)).toEqual([80, 120, 100])
  })
})
