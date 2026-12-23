import {
  getDefaultTheme,
  GridCell,
  GridCellKind,
  GridColumn,
} from '@glideapps/glide-data-grid'
import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { HEADER_MENU_SPACE, MAX_COLUMN_AUTO_WIDTH } from '../utils/columnFit'
import type { ColumnResize } from '../utils/columnHandlers'
import { DOUBLE_CLICK_MS, useColumnAutoFit } from './useColumnAutoFit'

// Glide reports a resize like this (data-grid-dnd.tsx, 5.3.2):
// - a drag calls onColumnResize on every move, for the column under the
//   pointer first, then onColumnResizeEnd on release;
// - a click with no move calls onColumnResizeEnd at once, with the width
//   clamped up from -1, so the minimum width;
// - when the column is part of a column selection, the release also calls
//   onColumnResize, then onColumnResizeEnd, for every other selected column.
// The calls of one release run in one task; the hook ends a gesture on the
// next microtask and hands its widths over in one batch. `saved` records
// each width of a batch, `batches` the batches.

const columns: GridColumn[] = [
  { id: 'name', title: 'name', width: 100 },
  { id: 'description', title: 'a long column name', width: 100 },
  { id: 'other', title: 'other', width: 100 },
]

const ROWS = 50

// 7px a character in every font, so the numbers stay readable
const measureText = (text: string): number => text.length * 7
const { cellHorizontalPadding: pad } = getDefaultTheme()
const fitted = (chars: number): number => pad + chars * 7 + pad
const fittedName = (name: string): number =>
  pad + name.length * 7 + HEADER_MENU_SPACE

const settle = async (): Promise<void> => {
  await Promise.resolve()
}

describe('useColumnAutoFit', () => {
  let now: number
  let cellText: (col: number, row: number) => string
  const saved = vi.fn()
  let batches: ColumnResize[][]
  const getCellContent = vi.fn(
    ([col, row]: readonly [number, number]): GridCell => {
      const value = cellText(col, row)
      return {
        kind: GridCellKind.Text,
        allowOverlay: true,
        displayData: value,
        data: value,
      }
    },
  )

  const render = () =>
    renderHook(() =>
      useColumnAutoFit({
        rows: ROWS,
        getCellContent,
        theme: getDefaultTheme(),
        onColumnsResizeEnd: (resizes: ColumnResize[]) => {
          batches.push(resizes)
          for (const r of resizes) saved(r.column, r.newSize, r.colIndex)
        },
        measureText,
        now: () => now,
      }),
    ).result

  beforeEach(() => {
    now = 1000
    cellText = () => 'x'
    saved.mockClear()
    batches = []
    getCellContent.mockClear()
  })

  const click = async (
    hook: ReturnType<typeof render>,
    colIndex: number,
    selectedOthers: number[] = [],
  ): Promise<void> => {
    hook.current.onColumnResizeStart(columns[colIndex], 100, colIndex)
    for (const c of selectedOthers) {
      hook.current.onColumnResize(columns[c], 80, c)
    }
    hook.current.onColumnResizeEnd(columns[colIndex], 80, colIndex)
    for (const c of selectedOthers) {
      hook.current.onColumnResizeEnd(columns[c], 80, c)
    }
    await settle()
  }

  const drag = async (
    hook: ReturnType<typeof render>,
    colIndex: number,
    width: number,
  ): Promise<void> => {
    hook.current.onColumnResizeStart(columns[colIndex], 100, colIndex)
    hook.current.onColumnResize(columns[colIndex], width - 10, colIndex)
    hook.current.onColumnResize(columns[colIndex], width, colIndex)
    hook.current.onColumnResizeEnd(columns[colIndex], width, colIndex)
    await settle()
  }

  it('passes a dragged width on', async () => {
    const hook = render()
    await drag(hook, 1, 240)
    expect(saved).toHaveBeenCalledTimes(1)
    expect(saved).toHaveBeenCalledWith(columns[1], 240, 1)
  })

  it('saves a drag of several selected columns in one batch', async () => {
    const hook = render()
    hook.current.onColumnResizeStart(columns[1], 100, 1)
    hook.current.onColumnResize(columns[1], 150, 1)
    hook.current.onColumnResize(columns[2], 150, 2)
    hook.current.onColumnResizeEnd(columns[1], 150, 1)
    hook.current.onColumnResizeEnd(columns[2], 150, 2)
    expect(batches).toHaveLength(0)
    await settle()
    expect(batches).toEqual([
      [
        { column: columns[1], newSize: 150, colIndex: 1 },
        { column: columns[2], newSize: 150, colIndex: 2 },
      ],
    ])
  })

  it('passes a drag down to the minimum width on', async () => {
    const hook = render()
    await drag(hook, 1, 80)
    expect(saved).toHaveBeenCalledWith(columns[1], 80, 1)
  })

  // The bug behind the request: Glide shrinks the column to the minimum on a
  // click that never moved
  it('keeps the width on a single click of the border', async () => {
    const hook = render()
    await click(hook, 1)
    expect(saved).not.toHaveBeenCalled()
  })

  it('keeps every selected column on a single click of the border', async () => {
    const hook = render()
    await click(hook, 1, [0, 2])
    expect(saved).not.toHaveBeenCalled()
  })

  it('keeps the width on a click Glide reports without a start', async () => {
    // A press just right of the last column's border is out of bounds, and
    // Glide resizes the last column without calling onColumnResizeStart
    const hook = render()
    hook.current.onColumnResizeEnd(columns[2], 80, 2)
    await settle()
    expect(saved).not.toHaveBeenCalled()
  })

  it('fits the column to its name on a double-click', async () => {
    const hook = render()
    await click(hook, 1)
    now += 200
    await click(hook, 1)
    expect(saved).toHaveBeenCalledTimes(1)
    expect(saved).toHaveBeenCalledWith(
      columns[1],
      fittedName('a long column name'),
      1,
    )
  })

  it('fits the column to a value wider than its name', async () => {
    cellText = (_col, row) => (row === 3 ? 'a value wider than the name' : 'x')
    const hook = render()
    hook.current.onVisibleRegionChanged({ x: 0, y: 0, width: 3, height: 10 })
    await click(hook, 1)
    await click(hook, 1)
    expect(saved).toHaveBeenCalledWith(
      columns[1],
      fitted('a value wider than the name'.length),
      1,
    )
  })

  it('reads only the rows in view', async () => {
    const hook = render()
    hook.current.onVisibleRegionChanged({ x: 0, y: 20, width: 3, height: 5 })
    await click(hook, 1)
    await click(hook, 1)
    expect(getCellContent.mock.calls.map(([cell]) => cell)).toEqual([
      [1, 20],
      [1, 21],
      [1, 22],
      [1, 23],
      [1, 24],
    ])
  })

  it('reads no row past the last one', async () => {
    const hook = render()
    hook.current.onVisibleRegionChanged({ x: 0, y: 47, width: 3, height: 10 })
    await click(hook, 1)
    await click(hook, 1)
    expect(getCellContent.mock.calls.map(([cell]) => cell[1])).toEqual([
      47, 48, 49,
    ])
  })

  it('stops at the maximum width', async () => {
    cellText = () => 'x'.repeat(200)
    const hook = render()
    await click(hook, 1)
    await click(hook, 1)
    expect(saved).toHaveBeenCalledWith(columns[1], MAX_COLUMN_AUTO_WIDTH, 1)
  })

  it('fits every selected column on a double-click', async () => {
    const hook = render()
    await click(hook, 1, [0, 2])
    await click(hook, 1, [0, 2])
    expect(saved.mock.calls).toEqual([
      [columns[1], fittedName('a long column name'), 1],
      [columns[0], 80, 0],
      [columns[2], 80, 2],
    ])
    // Saved together: one save per column would each start from the same
    // configuration, and only the last width would stick
    expect(batches).toHaveLength(1)
  })

  it('does not fit on two clicks too far apart', async () => {
    const hook = render()
    await click(hook, 1)
    now += DOUBLE_CLICK_MS + 1
    await click(hook, 1)
    expect(saved).not.toHaveBeenCalled()
  })

  it('does not fit on clicks on two different borders', async () => {
    const hook = render()
    await click(hook, 1)
    await click(hook, 2)
    expect(saved).not.toHaveBeenCalled()
  })

  it('does not count a click before a drag toward a double-click', async () => {
    const hook = render()
    await click(hook, 1)
    await drag(hook, 1, 200)
    await click(hook, 1)
    expect(saved).toHaveBeenCalledTimes(1)
    expect(saved).toHaveBeenCalledWith(columns[1], 200, 1)
  })

  it('needs two new clicks after a fit', async () => {
    const hook = render()
    await click(hook, 1)
    await click(hook, 1)
    await click(hook, 1)
    expect(saved).toHaveBeenCalledTimes(1)
  })
})
