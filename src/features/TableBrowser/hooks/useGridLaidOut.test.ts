import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { TableBrowserTab } from '../components/TableBrowserTabs'
import { useGridLaidOut } from './useGridLaidOut'

const { NODES, EDGES } = TableBrowserTab

const render = (tab: number, containerWidth: number) =>
  renderHook(({ tab, containerWidth }) => useGridLaidOut(tab, containerWidth), {
    initialProps: { tab, containerWidth },
  })

describe('useGridLaidOut (#1042)', () => {
  // panel.open + table.scrollToColumn: the pane is measured before Glide has
  // laid out the grid it just mounted, and Glide's scrollTo is then a no-op
  it('is not sized while the pane is measured but the grid has not reported', () => {
    const { result } = render(NODES, 800)
    expect(result.current.gridSized).toBe(false)
  })

  it('is sized once the current grid reports the pane width', () => {
    const { result } = render(NODES, 800)
    act(() => result.current.onGridLaidOut(NODES, 800))
    expect(result.current.gridSized).toBe(true)
  })

  it('is not sized before the pane is measured', () => {
    const { result } = render(NODES, 0)
    act(() => result.current.onGridLaidOut(NODES, 1280))
    expect(result.current.gridSized).toBe(false)
  })

  // First render: the grid gets the window's width, and may lay out at it
  it('is not sized when the grid laid out at another width', () => {
    const { result, rerender } = render(NODES, 0)
    act(() => result.current.onGridLaidOut(NODES, 1280))
    rerender({ tab: NODES, containerWidth: 800 })
    expect(result.current.gridSized).toBe(false)

    act(() => result.current.onGridLaidOut(NODES, 800))
    expect(result.current.gridSized).toBe(true)
  })

  // Glide measures whole pixels and does not report a sub-pixel resize
  it('stays sized after a sub-pixel pane resize Glide does not report', () => {
    const { result, rerender } = render(NODES, 800.125)
    act(() => result.current.onGridLaidOut(NODES, 800.125))
    rerender({ tab: NODES, containerWidth: 800.375 })
    expect(result.current.gridSized).toBe(true)
  })

  it('is not sized after a resize of a pixel or more until Glide reports', () => {
    const { result, rerender } = render(NODES, 800)
    act(() => result.current.onGridLaidOut(NODES, 800))
    rerender({ tab: NODES, containerWidth: 801 })
    expect(result.current.gridSized).toBe(false)
  })

  it('ignores a report from the grid of another tab', () => {
    const { result } = render(EDGES, 800)
    act(() => result.current.onGridLaidOut(NODES, 800))
    expect(result.current.gridSized).toBe(false)
  })

  // Tab change away and back mounts a new grid, which must lay out again
  it('forgets a grid once it unmounts', () => {
    const { result } = render(NODES, 800)
    act(() => result.current.onGridLaidOut(NODES, 800))
    act(() => result.current.onGridLaidOut(NODES, undefined))
    expect(result.current.gridSized).toBe(false)
  })

  it('keeps the new grid when the old one unmounts after it reported', () => {
    const { result, rerender } = render(NODES, 800)
    act(() => result.current.onGridLaidOut(NODES, 800))
    rerender({ tab: EDGES, containerWidth: 800 })
    act(() => result.current.onGridLaidOut(EDGES, 800))
    act(() => result.current.onGridLaidOut(NODES, undefined))
    expect(result.current.gridSized).toBe(true)
  })

  // Glide reports on every scroll: an unchanged report must not re-render
  it('does not re-render on a repeated report', () => {
    let renders = 0
    const { result } = renderHook(() => {
      renders++
      return useGridLaidOut(NODES, 800)
    })
    act(() => result.current.onGridLaidOut(NODES, 800))
    const after = renders
    act(() => result.current.onGridLaidOut(NODES, 800))
    expect(renders).toBe(after)
  })
})
