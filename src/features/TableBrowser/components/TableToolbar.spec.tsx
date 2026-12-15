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
  edit: undefined as any,
}))

vi.mock('../TableColumnForm', () => ({
  CreateTableColumnForm: (props: any) => {
    forms.create = props
    return null
  },
  EditTableColumnForm: (props: any) => {
    forms.edit = props
    return null
  },
  DeleteTableColumnForm: () => null,
}))

const exportTable = vi.hoisted(() => ({ props: undefined as any }))

vi.mock('../../ToolBar/DataMenu/ExportTableToFile/ExportTable', () => ({
  ExportTable: (props: any) => {
    exportTable.props = props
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
    edgeTable: undefined,
    tables: { net: {} },
    selection: selectionOf(selectedIndex),
    setSelection: vi.fn(),
    rows: [],
    // Grid columns have an id and a title, and no name
    allColumns: nodeTable.columns.map((c) => ({ id: c.name, title: c.name })),
    tableDisplayConfiguration: undefined,
    createUpdatedTableDisplayConfiguration: vi.fn(() => ({})),
    setTableDisplayConfiguration: vi.fn(),
    setNetworkModified: vi.fn(),
    postEdit: vi.fn(),
    addColumn: vi.fn(),
    deleteColumn: vi.fn(),
    setColumnName: vi.fn(),
    applyValueToElements: vi.fn(),
    exclusiveSelect: vi.fn(),
    visualPropertiesDependentOnSelectedColumn: [],
    setSort: vi.fn(),
    duplicateColumn: vi.fn(),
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

const submitRename = (name: string): void => {
  act(() => {
    forms.edit.onSubmit(name)
  })
}

describe('TableToolbar column names (#951)', () => {
  beforeEach(() => {
    forms.create = undefined
    forms.edit = undefined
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

  // #1042: the copy comes right after the original, which is where the
  // Duplicate button has always meant to put it
  describe('duplicate', () => {
    const COPY = 'foo_copy_1'
    const entry = (name: string, visible = true) => ({
      attributeName: name,
      visible,
      columnWidth: undefined,
    })
    const configOf = (entries: ReturnType<typeof entry>[]) =>
      ({
        nodeTable: { columnConfiguration: entries },
        edgeTable: { columnConfiguration: [] },
      }) as any

    const clickDuplicate = (): void => {
      fireEvent.click(
        screen.getByTestId('table-toolbar-duplicate-column-button'),
      )
    }

    const writtenOrder = (props: TableToolbarProps): string[] => {
      const update = (props.createUpdatedTableDisplayConfiguration as any).mock
        .calls[0][0]
      return update.columnConfiguration.map((c: any) => c.attributeName)
    }

    it('puts the copy right after the original', () => {
      const props = renderToolbar(1, {
        duplicateColumn: vi.fn(() => COPY),
        tableDisplayConfiguration: configOf([
          entry('name'),
          entry('foo'),
          entry('id'),
        ]),
      })

      clickDuplicate()

      expect(props.duplicateColumn).toHaveBeenCalledWith('net', 'node', 'foo')
      expect(writtenOrder(props)).toEqual(['name', 'foo', COPY, 'id'])
      expect(props.setTableDisplayConfiguration).toHaveBeenCalled()
    })

    it('counts hidden columns when it places the copy', () => {
      const props = renderToolbar(1, {
        duplicateColumn: vi.fn(() => COPY),
        tableDisplayConfiguration: configOf([
          entry('name'),
          entry('hidden', false),
          entry('foo'),
          entry('id'),
        ]),
      })

      clickDuplicate()

      expect(writtenOrder(props)).toEqual(['name', 'hidden', 'foo', COPY, 'id'])
    })

    it('puts the copy of the last column last', () => {
      const props = renderToolbar(2, {
        duplicateColumn: vi.fn(() => 'id_copy_1'),
        tableDisplayConfiguration: configOf([
          entry('name'),
          entry('foo'),
          entry('id'),
        ]),
      })

      clickDuplicate()

      expect(writtenOrder(props)).toEqual(['name', 'foo', 'id', 'id_copy_1'])
    })

    it('keeps the width of the original', () => {
      const props = renderToolbar(1, {
        duplicateColumn: vi.fn(() => COPY),
        tableDisplayConfiguration: configOf([
          entry('name'),
          { ...entry('foo'), columnWidth: 210 } as any,
          entry('id'),
        ]),
      })

      clickDuplicate()

      const update = (props.createUpdatedTableDisplayConfiguration as any).mock
        .calls[0][0]
      expect(update.columnConfiguration[2]).toEqual({
        attributeName: COPY,
        visible: true,
        columnWidth: 210,
      })
    })

    it('selects the copy and scrolls to it', () => {
      act(() => {
        useUiStateStore.setState({ ui: DEFAULT_UI_STATE })
        useWorkspaceStore.getState().setCurrentNetworkId('net')
        useTableScrollStore.setState({ request: null })
      })
      const props = renderToolbar(1, {
        duplicateColumn: vi.fn(() => COPY),
      })

      clickDuplicate()

      const selection = (props.setSelection as any).mock.calls.at(-1)[0]
      expect(selection.columns.first()).toBe(2)
      expect(useTableScrollStore.getState().request).toEqual({
        networkId: 'net',
        tableType: 'node',
        columnName: COPY,
      })
    })

    it('writes nothing when the copy was not made', () => {
      const props = renderToolbar(1, {
        duplicateColumn: vi.fn(() => undefined),
      })

      clickDuplicate()

      expect(props.setTableDisplayConfiguration).not.toHaveBeenCalled()
      expect(props.setNetworkModified).not.toHaveBeenCalled()
    })
  })

  describe('rename', () => {
    it.each(['name', 'NAME'])('rejects the duplicate %s', (name) => {
      const props = renderToolbar()

      submitRename(name)

      expect(props.setColumnName).not.toHaveBeenCalled()
      expect(forms.edit.error).toBe(
        `${name} already exists. Please enter a new unique column name`,
      )
    })

    it('allows changing only the case of its own name', () => {
      const props = renderToolbar()

      submitRename('Foo')

      expect(props.setColumnName).toHaveBeenCalledWith(
        'net',
        'node',
        'foo',
        'Foo',
      )
      expect(forms.edit.error).toBeUndefined()
    })

    it.each(['id', 'ID', 'Id'])('rejects the reserved name %s', (name) => {
      const props = renderToolbar()

      submitRename(name)

      expect(props.setColumnName).not.toHaveBeenCalled()
      expect(forms.edit.error).toMatch(/reserved/)
    })

    it('rejects a case-only rename of an imported id column', () => {
      const props = renderToolbar(2)

      submitRename('ID')

      expect(props.setColumnName).not.toHaveBeenCalled()
      expect(forms.edit.error).toMatch(/reserved/)
    })

    it('still rejects submitting the unchanged name', () => {
      const props = renderToolbar()

      submitRename('foo')

      expect(props.setColumnName).not.toHaveBeenCalled()
      expect(forms.edit.error).toBe(
        'foo already exists. Please enter a new unique column name',
      )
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

describe('TableToolbar export button', () => {
  beforeEach(() => {
    exportTable.props = undefined
  })

  it('opens Export Table on the table shown', () => {
    const edgeTable: Table = { id: 'net-edges', columns: [], rows: new Map() }
    renderToolbar(1, { currentTable: edgeTable, edgeTable })
    expect(exportTable.props).toBeUndefined()

    fireEvent.click(screen.getByTestId('export-table-button'))

    expect(exportTable.props.initialTableType).toBe('edge')
    act(() => exportTable.props.handleClose())
  })

  it('opens on the node table from the Nodes tab', () => {
    renderToolbar()

    fireEvent.click(screen.getByTestId('export-table-button'))

    expect(exportTable.props.initialTableType).toBe('node')
  })
})
