import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { computeWindow, INITIAL_ROWS, useWindowedRows } from './useWindowedRows'

describe('computeWindow', () => {
  it('renders every row when the container has no height', () => {
    expect(computeWindow(5000, 40, { height: 0, scrollTop: 0 }, 8)).toEqual({
      start: 0,
      end: 5000,
      topSpacer: 0,
      bottomSpacer: 0,
    })
  })

  it('windows the top of the list', () => {
    expect(computeWindow(5000, 40, { height: 400, scrollTop: 0 }, 8)).toEqual({
      start: 0,
      end: 18,
      topSpacer: 0,
      bottomSpacer: (5000 - 18) * 40,
    })
  })

  it('windows the end of the list', () => {
    const w = computeWindow(
      5000,
      40,
      { height: 400, scrollTop: 5000 * 40 - 400 },
      8,
    )
    expect(w.end).toBe(5000)
    expect(w.start).toBe(5000 - 10 - 8)
    expect(w.bottomSpacer).toBe(0)
    expect(w.topSpacer).toBe(w.start * 40)
  })

  it('clamps a scroll offset past the end', () => {
    const w = computeWindow(10, 40, { height: 400, scrollTop: 10_000 }, 2)
    expect(w).toEqual({ start: 10, end: 10, topSpacer: 400, bottomSpacer: 0 })
  })
})

describe('useWindowedRows', () => {
  it('mounts only the first rows before a container is measured', () => {
    const { result } = renderHook(() =>
      useWindowedRows({ count: 5000, rowHeight: 40 }),
    )
    expect(result.current).toMatchObject({
      start: 0,
      end: INITIAL_ROWS,
      topSpacer: 0,
      bottomSpacer: (5000 - INITIAL_ROWS) * 40,
    })
  })

  it('keeps the first rows while a laid-out container measures zero height', () => {
    const element = document.createElement('div')
    element.getClientRects = () => [{}] as unknown as DOMRectList
    const { result } = renderHook(() =>
      useWindowedRows({ count: 5000, rowHeight: 40 }),
    )
    act(() => result.current.containerRef(element))
    expect(result.current).toMatchObject({
      start: 0,
      end: INITIAL_ROWS,
      bottomSpacer: (5000 - INITIAL_ROWS) * 40,
    })
  })

  it('measures again when the row count changes', () => {
    const element = document.createElement('div')
    element.getClientRects = () => [{}] as unknown as DOMRectList
    let height = 0
    Object.defineProperty(element, 'clientHeight', { get: () => height })
    const { result, rerender } = renderHook(
      ({ count }) => useWindowedRows({ count, rowHeight: 40 }),
      { initialProps: { count: 0 } },
    )
    act(() => result.current.containerRef(element))
    height = 400
    rerender({ count: 5000 })
    expect(result.current.end).toBe(18)
  })

  it('renders every row once a container with no layout box measures zero height', () => {
    const { result } = renderHook(() =>
      useWindowedRows({ count: 5000, rowHeight: 40 }),
    )
    act(() => result.current.containerRef(document.createElement('div')))
    expect(result.current).toMatchObject({
      start: 0,
      end: 5000,
      topSpacer: 0,
      bottomSpacer: 0,
    })
  })
})
