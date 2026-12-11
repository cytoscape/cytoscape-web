import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { useTableStore } from '../../../data/hooks/stores/TableStore'
import { useUiStateStore } from '../../../data/hooks/stores/UiStateStore'
import { Table, ValueTypeName } from '../../../models/TableModel'
import { TableDisplayConfiguration } from '../../../models/TableModel/TableDisplayConfiguration'
import { useTableDisplayConfiguration } from './useTableDisplayConfiguration'

const NET = 'net1'

const table = (...names: string[]): Table => ({
  id: NET,
  columns: names.map((name) => ({ name, type: ValueTypeName.String })),
  rows: new Map([['n1', { name: 'alpha' }]]),
})

const storeConfig = (config: TableDisplayConfiguration): void => {
  useUiStateStore.setState((state) => ({
    ui: {
      ...state.ui,
      visualStyleOptions: {
        [NET]: {
          visualEditorProperties: {
            nodeSizeLocked: false,
            arrowColorMatchesEdge: false,
            tableDisplayConfiguration: config,
          },
        },
      },
    },
  }))
}

const listedNodeColumns = (config: TableDisplayConfiguration | undefined) =>
  config?.nodeTable.columnConfiguration.map(({ attributeName, visible }) => ({
    attributeName,
    visible,
  }))

describe('useTableDisplayConfiguration', () => {
  beforeEach(() => {
    useTableStore.setState({
      tables: { [NET]: { nodeTable: table('name'), edgeTable: table() } },
    })
    storeConfig({
      nodeTable: {
        columnConfiguration: [{ attributeName: 'name', visible: true }],
      },
      edgeTable: { columnConfiguration: [] },
    })
  })

  // #1039: Table from File writes the joined columns with setTable only
  it('lists a column that was only added to the table', () => {
    const { result } = renderHook(() => useTableDisplayConfiguration(NET))

    act(() => {
      useTableStore.getState().setTable(NET, 'node', table('name', 'score'))
    })

    expect(listedNodeColumns(result.current)).toEqual([
      { attributeName: 'name', visible: true },
      { attributeName: 'score', visible: true },
    ])
  })

  it('lists a column created through the table store', () => {
    const { result } = renderHook(() => useTableDisplayConfiguration(NET))

    act(() => {
      useTableStore
        .getState()
        .createColumn(NET, 'node', 'cluster', ValueTypeName.Integer, 0)
    })

    expect(listedNodeColumns(result.current)).toEqual([
      { attributeName: 'name', visible: true },
      { attributeName: 'cluster', visible: true },
    ])
  })

  // Successive creations with no Table Browser edit in between: each new
  // column comes after the ones before it
  it('lists successively created columns last, in creation order', () => {
    const { result } = renderHook(() => useTableDisplayConfiguration(NET))

    act(() => {
      const { createColumn } = useTableStore.getState()
      createColumn(NET, 'node', 'A', ValueTypeName.Integer, 0)
      createColumn(NET, 'node', 'B', ValueTypeName.Integer, 0)
    })

    expect(listedNodeColumns(result.current)).toEqual([
      { attributeName: 'name', visible: true },
      { attributeName: 'A', visible: true },
      { attributeName: 'B', visible: true },
    ])
  })

  it('lists created columns last when no configuration is stored', () => {
    useUiStateStore.setState((state) => ({
      ui: { ...state.ui, visualStyleOptions: {} },
    }))
    const { result } = renderHook(() => useTableDisplayConfiguration(NET))

    act(() => {
      useTableStore
        .getState()
        .createColumn(NET, 'node', 'A', ValueTypeName.Integer, 0)
    })

    expect(listedNodeColumns(result.current)).toEqual([
      { attributeName: 'name', visible: true },
      { attributeName: 'A', visible: true },
    ])
  })

  // Undoing a column delete restores the table only, never the entry the
  // delete removed from the configuration
  it('lists a deleted column again once undo restores it', () => {
    useTableStore.setState({
      tables: {
        [NET]: { nodeTable: table('name', 'score'), edgeTable: table() },
      },
    })
    const { result } = renderHook(() => useTableDisplayConfiguration(NET))

    act(() => {
      useTableStore.getState().deleteColumn(NET, 'node', 'score')
    })
    expect(listedNodeColumns(result.current)).toEqual([
      { attributeName: 'name', visible: true },
    ])

    act(() => {
      useTableStore.getState().setTable(NET, 'node', table('name', 'score'))
    })
    expect(listedNodeColumns(result.current)).toEqual([
      { attributeName: 'name', visible: true },
      { attributeName: 'score', visible: true },
    ])
  })

  it('keeps a column the configuration hides hidden', () => {
    storeConfig({
      nodeTable: {
        columnConfiguration: [
          { attributeName: 'name', visible: true },
          { attributeName: 'score', visible: false },
        ],
      },
      edgeTable: { columnConfiguration: [] },
    })
    useTableStore.setState({
      tables: {
        [NET]: { nodeTable: table('name', 'score'), edgeTable: table() },
      },
    })

    const { result } = renderHook(() => useTableDisplayConfiguration(NET))

    expect(listedNodeColumns(result.current)).toEqual([
      { attributeName: 'name', visible: true },
      { attributeName: 'score', visible: false },
    ])
  })

  it('writes nothing to the stored configuration', () => {
    const stored =
      useUiStateStore.getState().ui.visualStyleOptions[NET]
        .visualEditorProperties.tableDisplayConfiguration
    renderHook(() => useTableDisplayConfiguration(NET))

    act(() => {
      useTableStore.getState().setTable(NET, 'node', table('name', 'score'))
    })

    expect(
      useUiStateStore.getState().ui.visualStyleOptions[NET]
        .visualEditorProperties.tableDisplayConfiguration,
    ).toBe(stored)
  })
})
