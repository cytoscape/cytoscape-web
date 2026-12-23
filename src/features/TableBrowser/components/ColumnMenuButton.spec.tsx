import { CompactSelection, DataEditorRef } from '@glideapps/glide-data-grid'
import { fireEvent, render, screen } from '@testing-library/react'
import { ComponentProps, useImperativeHandle } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { ColumnMenuButton } from './ColumnMenuButton'

const columns = ['ID', 'name', 'score'].map((title) => ({ title }))
const COLUMN_WIDTH = 100
const MARKER_WIDTH = 35

const renderButton = (
  overrides: Partial<ComponentProps<typeof ColumnMenuButton>> = {},
) => {
  const scrollTo = vi.fn()
  const editor = {
    // Like Glide's: column 0 holds the row checkboxes
    getBounds: (col = 0) => ({
      x: MARKER_WIDTH + (col - 1) * COLUMN_WIDTH,
      y: 0,
      width: COLUMN_WIDTH,
      height: 36,
    }),
    scrollTo,
  } as unknown as DataEditorRef
  const props = {
    editorRef: { current: editor },
    containerRef: { current: document.createElement('div') },
    columns,
    gridWidth: 1000,
    hoveredColumn: undefined,
    selectedColumns: CompactSelection.empty(),
    menuColumn: undefined,
    firstVisibleColumn: 0,
    scrollOffset: 0,
    onOpen: vi.fn(),
    onKeyboardMove: vi.fn(),
    ...overrides,
  }
  render(<ColumnMenuButton {...props} />)
  return { ...props, scrollTo }
}

const button = (): HTMLElement => screen.getByTestId('table-column-menu-button')
const label = (): string | null => button().getAttribute('aria-label')

describe('ColumnMenuButton', () => {
  it('is hidden and lets clicks through until a header is hovered', () => {
    renderButton()
    const style = getComputedStyle(button())
    expect(style.opacity).toBe('0')
    expect(style.pointerEvents).toBe('none')
  })

  it('shows inside the right end of the hovered header', () => {
    renderButton({ hoveredColumn: 1 })
    expect(label()).toBe('Actions for column "name"')
    const style = getComputedStyle(button())
    expect(style.opacity).toBe('1')
    const right = MARKER_WIDTH + 2 * COLUMN_WIDTH
    // Off the last 5px, which resize the column
    expect(parseFloat(style.left) + parseFloat(style.width)).toBeLessThan(
      right - 5,
    )
  })

  it('stays on the column whose menu is open', () => {
    renderButton({ hoveredColumn: 1, menuColumn: 2 })
    expect(label()).toBe('Actions for column "score"')
    expect(button().getAttribute('aria-expanded')).toBe('true')
  })

  it('opens the menu of its column', () => {
    const { onOpen } = renderButton({ hoveredColumn: 2 })
    fireEvent.click(button())
    expect(onOpen).toHaveBeenCalledWith(2, button())
  })

  it('is on the selected column for the keyboard', () => {
    renderButton({ selectedColumns: CompactSelection.fromSingleSelection(2) })
    expect(label()).toBe('Actions for column "score"')
  })

  it('is on the first column in view when the selected one is not', () => {
    const selectedColumns = CompactSelection.fromSingleSelection(0)
    renderButton({ selectedColumns, firstVisibleColumn: 1 })
    expect(label()).toBe('Actions for column "name"')
  })

  it('is on the first column in view when the selected one ends past it', () => {
    const selectedColumns = CompactSelection.fromSingleSelection(2)
    renderButton({ selectedColumns, gridWidth: 300 })
    expect(label()).toBe('Actions for column "ID"')
  })

  it('moves with the arrow keys and stops at the ends', () => {
    const { scrollTo } = renderButton()
    fireEvent.keyDown(button(), { key: 'ArrowLeft' })
    expect(label()).toBe('Actions for column "ID"')
    fireEvent.keyDown(button(), { key: 'ArrowRight' })
    expect(label()).toBe('Actions for column "name"')
    expect(scrollTo).toHaveBeenLastCalledWith(1, -1, 'horizontal')
    fireEvent.keyDown(button(), { key: 'ArrowRight' })
    fireEvent.keyDown(button(), { key: 'ArrowRight' })
    expect(label()).toBe('Actions for column "score"')
  })

  it('stays hidden when the end of the header is out of view', () => {
    renderButton({ hoveredColumn: 2, gridWidth: 300 })
    expect(getComputedStyle(button()).opacity).toBe('0')
  })

  it('finds its place when the grid sets its ref in the same render', () => {
    // Glide's handle is set by a layout effect, after those of the button,
    // which comes first in the tree
    const editorRef = { current: null as unknown as DataEditorRef }
    const containerRef = { current: document.createElement('div') }
    const Grid = () => {
      useImperativeHandle(
        editorRef,
        () =>
          ({
            getBounds: () => ({ x: 0, y: 0, width: 100, height: 36 }),
          }) as unknown as DataEditorRef,
      )
      return null
    }
    render(
      <>
        <ColumnMenuButton
          editorRef={editorRef}
          containerRef={containerRef}
          columns={columns}
          gridWidth={1000}
          hoveredColumn={0}
          selectedColumns={CompactSelection.empty()}
          menuColumn={undefined}
          firstVisibleColumn={0}
          scrollOffset={0}
          onOpen={vi.fn()}
          onKeyboardMove={vi.fn()}
        />
        <Grid />
      </>,
    )
    expect(getComputedStyle(button()).opacity).toBe('1')
  })

  it('renders nothing without columns', () => {
    renderButton({ columns: [] })
    expect(screen.queryByTestId('table-column-menu-button')).toBeNull()
  })
})
