import { CompactSelection, GridSelection } from '@glideapps/glide-data-grid'
import { render } from '@testing-library/react'
import { createRef } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { TableGrid, TableGridProps } from './TableGrid'

// Glide paints on a canvas, which jsdom has not: what is under test is what
// the grid is told about its rows.
const glide = vi.hoisted(() => ({ props: undefined as any }))

vi.mock('@glideapps/glide-data-grid', async (importActual) => {
  const { forwardRef } = await import('react')
  return {
    ...(await importActual<object>()),
    default: forwardRef((props: any, _ref) => {
      glide.props = props
      return null
    }),
  }
})

const cellSelection = (row: number): GridSelection => ({
  columns: CompactSelection.fromSingleSelection(1),
  rows: CompactSelection.empty(),
  current: {
    cell: [1, row],
    range: { x: 1, y: row, width: 1, height: 1 },
    rangeStack: [],
  },
})

const renderGrid = (overrides: Partial<TableGridProps>): void => {
  const props = {
    testId: 'grid',
    editorRef: createRef(),
    selection: {
      columns: CompactSelection.empty(),
      rows: CompactSelection.empty(),
    },
    rows: 0,
    width: 400,
    height: 200,
    columns: [{ id: 'name', title: 'name', width: 100 }],
    theme: {},
    getCellContent: vi.fn(),
    onColumnsResizeEnd: vi.fn(),
    ...overrides,
  } as unknown as TableGridProps
  render(<TableGrid {...props} />)
}

describe('TableGrid rows', () => {
  beforeEach(() => {
    glide.props = undefined
  })

  it.each([0, 1, 3])('gives the grid exactly %i rows', (rows) => {
    renderGrid({ rows })
    expect(glide.props.rows).toBe(rows)
  })

  // Glide draws the line above each row down to the bottom of the pane. The
  // one above row `rows` closes the last row (or the header), so it stays.
  it.each([0, 3])('hides the lines below the last of %i rows', (rows) => {
    renderGrid({ rows })
    const lineAbove = (row: number) =>
      glide.props.getRowThemeOverride(row)?.horizontalBorderColor

    for (let row = 0; row <= rows; row++) {
      expect(lineAbove(row)).toBeUndefined()
    }
    expect(lineAbove(rows + 1)).toBe('transparent')
    expect(lineAbove(rows + 20)).toBe('transparent')
  })

  // Select all in an empty table, or rows gone since the cell was selected
  it('does not show a selected cell whose row does not exist', () => {
    const selection = cellSelection(0)
    renderGrid({ rows: 0, selection })
    expect(glide.props.gridSelection.current).toBeUndefined()
    expect(glide.props.gridSelection.columns).toBe(selection.columns)
  })

  it('shows a selected cell whose row exists', () => {
    const selection = cellSelection(2)
    renderGrid({ rows: 3, selection })
    expect(glide.props.gridSelection).toBe(selection)
  })
})
