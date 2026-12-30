import { CompactSelection, GridSelection } from '@glideapps/glide-data-grid'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useTableScrollStore } from '../../../data/hooks/stores/TableScrollStore'
import {
  DEFAULT_UI_STATE,
  useUiStateStore,
} from '../../../data/hooks/stores/UiStateStore'
import { useWorkspaceStore } from '../../../data/hooks/stores/WorkspaceStore'
import { Table, ValueTypeName } from '../../../models/TableModel'
import { TableToolbar, TableToolbarProps } from './TableToolbar'

// The forms are replaced so a test can submit a name directly: what is under
// test is the check the toolbar runs on submit.
const forms = vi.hoisted(() => ({
  create: undefined as any,
}))

vi.mock('../TableColumnForm', () => ({
  CreateTableColumnForm: (props: any) => {
    forms.create = props
    return null
  },
}))

const nodeTable: Table = {
  id: 'net-nodes',
  columns: [
    { name: 'name', type: ValueTypeName.String },
    { name: 'foo', type: ValueTypeName.String },
    { name: 'id', type: ValueTypeName.String },
  ],
  rows: new Map(),
}

const selectionOf = (index: number): GridSelection => ({
  columns: CompactSelection.fromSingleSelection(index),
  rows: CompactSelection.empty(),
})

const renderToolbar = (
  selectedIndex = 1,
  overrides: Partial<TableToolbarProps> = {},
) => {
  const props = {
    currentNetworkId: 'net',
    currentTable: nodeTable,
    nodeTable,
    tables: { net: {} },
    selection: selectionOf(selectedIndex),
    setSelection: vi.fn(),
    rows: [],
    // Grid columns have an id and a title, and no name
    allColumns: nodeTable.columns.map((c) => ({ id: c.name, title: c.name })),
    tableDisplayConfiguration: undefined,
    setTableDisplayConfiguration: vi.fn(),
    setNetworkModified: vi.fn(),
    postEdit: vi.fn(),
    addColumn: vi.fn(),
    onDeleteColumns: vi.fn(),
    applyValueToElements: vi.fn(),
    exclusiveSelect: vi.fn(),
    selectedElementIds: [],
    ...overrides,
  } as unknown as TableToolbarProps
  render(<TableToolbar {...props} />)
  return props
}

const submitCreate = (name: string): void => {
  act(() => {
    forms.create.onSubmit(name, ValueTypeName.String, 'x')
  })
}

describe('TableToolbar column names (#951)', () => {
  beforeEach(() => {
    forms.create = undefined
  })

  describe('create', () => {
    it.each(['name', 'NAME', 'Name'])('rejects the duplicate %s', (name) => {
      const props = renderToolbar()

      submitCreate(name)

      expect(props.addColumn).not.toHaveBeenCalled()
      expect(forms.create.error).toBe(
        `${name} already exists. Please enter a new unique column name`,
      )
    })

    it.each(['id', 'ID', 'Id', 'iD'])(
      'rejects the reserved name %s',
      (name) => {
        const props = renderToolbar()

        submitCreate(name)

        expect(props.addColumn).not.toHaveBeenCalled()
        expect(forms.create.error).toMatch(/reserved/)
      },
    )

    it('creates a column with a new name', () => {
      const props = renderToolbar()

      submitCreate('fresh')

      expect(props.addColumn).toHaveBeenCalledWith(
        'net',
        'node',
        'fresh',
        ValueTypeName.String,
        'x',
      )
    })

    // #1042: the new column comes last, like a column added any other way.
    // The Table Browser lists a column its stored configuration does not
    // name at the end, so the toolbar must not write one ahead of the rest.
    // The stored configuration as UiStateStore holds it for network 'net'
    const storeConfig = (config: unknown): void => {
      act(() => {
        useUiStateStore.setState({
          ui: {
            ...DEFAULT_UI_STATE,
            visualStyleOptions: {
              net: {
                visualEditorProperties: { tableDisplayConfiguration: config },
              },
            } as any,
          },
        })
      })
    }

    const configOf = (names: string[]) =>
      ({
        nodeTable: {
          columnConfiguration: names.map((name) => ({
            attributeName: name,
            visible: true,
          })),
        },
        edgeTable: { columnConfiguration: [] },
      }) as any

    it('leaves the stored column order alone', () => {
      // Resolving changed nothing: the browser got the stored object itself
      const config = configOf(nodeTable.columns.map((c) => c.name))
      storeConfig(config)
      const props = renderToolbar(1, { tableDisplayConfiguration: config })

      submitCreate('fresh')

      expect(props.addColumn).toHaveBeenCalled()
      expect(props.setTableDisplayConfiguration).not.toHaveBeenCalled()
      expect(props.setNetworkModified).toHaveBeenCalledWith('net', true)
    })

    // An entry whose column is gone, such as the one a rename leaves behind
    // when it is undone, would otherwise claim a new column of that name:
    // its position, width and visibility instead of last, shown
    it('drops stale entries before adding, so one cannot place the column', () => {
      storeConfig(configOf(['name', 'fresh', 'foo', 'id']))
      const resolved = configOf(['name', 'foo', 'id'])
      const props = renderToolbar(1, { tableDisplayConfiguration: resolved })

      submitCreate('fresh')

      expect(props.setTableDisplayConfiguration).toHaveBeenCalledWith(
        'net',
        resolved,
      )
      const write = (props.setTableDisplayConfiguration as any).mock
        .invocationCallOrder[0]
      const add = (props.addColumn as any).mock.invocationCallOrder[0]
      expect(write).toBeLessThan(add)
    })

    it('selects the new column, which comes after the existing ones', () => {
      const props = renderToolbar()

      submitCreate('fresh')

      const selection = (props.setSelection as any).mock.calls.at(-1)[0]
      expect(selection.columns.first()).toBe(nodeTable.columns.length)
    })

    it('asks the Table Browser to scroll to the new column', () => {
      act(() => {
        useUiStateStore.setState({ ui: DEFAULT_UI_STATE })
        useWorkspaceStore.getState().setCurrentNetworkId('net')
        useTableScrollStore.setState({ request: null })
      })
      renderToolbar()

      submitCreate('fresh')

      expect(useTableScrollStore.getState().request).toEqual({
        networkId: 'net',
        tableType: 'node',
        columnName: 'fresh',
      })
    })
  })
})

// #848: with no network selection the table shows every row, so "Apply Value
// to Selected" must not write to the displayed rows.
describe('TableToolbar apply value to selected (#848)', () => {
  const tableRows = [
    { id: 'n1', name: 'a' },
    { id: 'n2', name: 'b' },
    { id: 'n3', name: 'c' },
  ]
  // The 'name' cell of the first row is the current cell
  const cellSelection: GridSelection = {
    columns: CompactSelection.empty(),
    rows: CompactSelection.empty(),
    current: {
      cell: [0, 0],
      range: { x: 0, y: 0, width: 1, height: 1 },
      rangeStack: [],
    },
  }
  const applyButton = (): HTMLButtonElement =>
    screen.getByTestId('table-toolbar-apply-value-to-selected-button')

  it('is disabled when nothing is selected in the network', () => {
    const props = renderToolbar(1, {
      selection: cellSelection,
      rows: tableRows,
      selectedElementIds: [],
    })

    expect(applyButton().disabled).toBe(true)
    fireEvent.click(applyButton())
    expect(props.postEdit).not.toHaveBeenCalled()
    expect(props.applyValueToElements).not.toHaveBeenCalled()
  })

  it('writes only to the elements selected in the network', () => {
    const props = renderToolbar(1, {
      selection: cellSelection,
      rows: tableRows,
      selectedElementIds: ['n2'],
    })

    expect(applyButton().disabled).toBe(false)
    fireEvent.click(applyButton())
    expect(props.applyValueToElements).toHaveBeenCalledWith(
      'net',
      'node',
      'name',
      'a',
      ['n2'],
    )
  })
})

describe('TableToolbar delete column button', () => {
  const columns = [
    { id: '__elementId', title: 'ID', isVirtual: true },
    { id: 'name', title: 'name' },
    { id: 'foo', title: 'foo' },
  ]
  const button = (): HTMLButtonElement =>
    screen.getByTestId('delete-column-button')
  const select = (...indexes: number[]): GridSelection => ({
    columns: indexes.reduce(
      (selection, index) => selection.add(index),
      CompactSelection.empty(),
    ),
    rows: CompactSelection.empty(),
  })

  it.each([
    ['nothing is selected', select()],
    ['only a virtual column is selected', select(0)],
  ])('is disabled when %s', (_, selection) => {
    renderToolbar(1, { allColumns: columns, selection })

    expect(button().disabled).toBe(true)
    expect(screen.getByLabelText('Delete column')).toBeTruthy()
  })

  it('asks to delete the selected column', () => {
    const props = renderToolbar(1, {
      allColumns: columns,
      selection: select(2),
    })

    expect(screen.getByLabelText('Delete column')).toBeTruthy()
    fireEvent.click(button())
    expect(props.onDeleteColumns).toHaveBeenCalledWith([columns[2]])
  })

  it('counts and deletes every deletable selected column', () => {
    const props = renderToolbar(1, {
      allColumns: columns,
      selection: select(0, 1, 2),
    })

    expect(screen.getByLabelText('Delete 2 columns')).toBeTruthy()
    fireEvent.click(button())
    expect(props.onDeleteColumns).toHaveBeenCalledWith([columns[1], columns[2]])
  })
})

describe('TableToolbar buttons for a selection without rows', () => {
  const cellSelection: GridSelection = {
    columns: CompactSelection.empty(),
    rows: CompactSelection.empty(),
    current: {
      cell: [0, 0],
      range: { x: 0, y: 0, width: 1, height: 1 },
      rangeStack: [],
    },
  }
  const applyButtons = () => [
    screen.queryByTestId('table-toolbar-apply-value-to-column-button'),
    screen.queryByTestId('table-toolbar-apply-value-to-selected-button'),
  ]

  it('hides the Apply Value buttons when the selected row does not exist', () => {
    renderToolbar(1, { selection: cellSelection, rows: [] })
    expect(applyButtons()).toEqual([null, null])
  })

  it('shows the Apply Value buttons for a cell of an existing row', () => {
    renderToolbar(1, { selection: cellSelection, rows: [{ id: '1' }] })
    expect(applyButtons()).not.toContain(null)
  })

  // Rows ticked before the table was narrowed to the selected elements
  it('skips ticked rows that no longer exist', () => {
    const props = renderToolbar(1, {
      selection: {
        columns: CompactSelection.empty(),
        rows: CompactSelection.fromSingleSelection([0, 3]),
      },
      rows: [{ id: '7' }],
    })
    fireEvent.click(screen.getByTestId('table-toolbar-select-elements-button'))
    expect(props.exclusiveSelect).toHaveBeenCalledWith('net', ['7'], [])
  })
})
