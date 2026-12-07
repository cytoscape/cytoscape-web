/**
 * `table.scrollToColumn` (#1042), against the real stores: what matters is
 * the scroll request it leaves for the Table Browser, and that it never
 * opens the panel, switches its tab or switches the network.
 */
import { act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useTableScrollStore } from '../../data/hooks/stores/TableScrollStore'
import { useTableStore } from '../../data/hooks/stores/TableStore'
import {
  DEFAULT_UI_STATE,
  useUiStateStore,
} from '../../data/hooks/stores/UiStateStore'
import { useWorkspaceStore } from '../../data/hooks/stores/WorkspaceStore'
import { IdType } from '../../models/IdType'
import TableFn, { ValueTypeName } from '../../models/TableModel'
import { Panel } from '../../models/UiModel/Panel'
import { PanelState } from '../../models/UiModel/PanelState'
import { AppCodes } from '../types/ApiResult'
import { forNetwork } from './scopedApi'
import { tableApi } from './tableApi'

vi.mock('../../data/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/db')>()
  const mocked: Record<string, any> = { ...actual }
  for (const key of Object.keys(actual)) {
    if (
      key.startsWith('put') ||
      key.startsWith('delete') ||
      key.startsWith('clear')
    ) {
      mocked[key] = vi.fn().mockResolvedValue(undefined)
    }
  }
  return mocked
})

const NET: IdType = 'scroll-api-net'
const OTHER_NET: IdType = 'scroll-api-other'

const addNetworkTables = (networkId: IdType): void => {
  const nodeTable = TableFn.createTable(`${networkId}-nodes`, [
    { name: 'name', type: ValueTypeName.String },
    { name: 'score', type: ValueTypeName.Double },
  ])
  const edgeTable = TableFn.createTable(`${networkId}-edges`, [
    { name: 'weight', type: ValueTypeName.Double },
  ])
  useTableStore.getState().add(networkId, nodeTable, edgeTable)
}

const request = () => useTableScrollStore.getState().request
const ui = () => useUiStateStore.getState().ui

describe('tableApi.scrollToColumn (#1042)', () => {
  beforeEach(() => {
    act(() => {
      useTableStore.getState().deleteAll()
      addNetworkTables(NET)
      addNetworkTables(OTHER_NET)
      useUiStateStore.setState({ ui: DEFAULT_UI_STATE })
      useWorkspaceStore.getState().setCurrentNetworkId(NET)
      useWorkspaceStore.getState().setNetworkModified(NET, false)
      useTableScrollStore.setState({ request: null })
    })
  })

  it('asks the Table Browser to scroll to a column of the table it shows', () => {
    let result
    act(() => {
      result = tableApi.scrollToColumn(NET, 'node', 'score')
    })
    expect(result).toEqual({ success: true, data: undefined })
    expect(request()).toEqual({
      networkId: NET,
      tableType: 'node',
      columnName: 'score',
    })
  })

  it('works for the edge table on the Edges tab', () => {
    act(() => {
      useUiStateStore.getState().setActiveTableBrowserIndex(1)
      tableApi.scrollToColumn(NET, 'edge', 'weight')
    })
    expect(request()?.columnName).toBe('weight')
  })

  it('is reachable through forNetwork', () => {
    act(() => {
      forNetwork(NET).table.scrollToColumn('node', 'score')
    })
    expect(request()?.columnName).toBe('score')
  })

  it('does nothing while the Table Browser is collapsed, and leaves it collapsed', () => {
    let result
    act(() => {
      useUiStateStore.getState().setPanelState(Panel.BOTTOM, PanelState.CLOSED)
      result = tableApi.scrollToColumn(NET, 'node', 'score')
    })
    expect(result).toEqual({ success: true, data: undefined })
    expect(request()).toBeNull()
    expect(ui().panels[Panel.BOTTOM]).toBe(PanelState.CLOSED)
  })

  it('does nothing when the other tab is showing, and does not switch tabs', () => {
    let result
    act(() => {
      result = tableApi.scrollToColumn(NET, 'edge', 'weight')
    })
    expect(result).toEqual({ success: true, data: undefined })
    expect(request()).toBeNull()
    expect(ui().tableUi.activeTabIndex).toBe(0)
  })

  it('does nothing for a network the Table Browser does not show', () => {
    let result
    act(() => {
      result = tableApi.scrollToColumn(OTHER_NET, 'node', 'score')
    })
    expect(result).toEqual({ success: true, data: undefined })
    expect(request()).toBeNull()
    expect(useWorkspaceStore.getState().workspace.currentNetworkId).toBe(NET)
  })

  it('fails with NETWORK_NOT_FOUND for an unknown network', () => {
    const result = tableApi.scrollToColumn('no-such-net', 'node', 'score')
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.code).toBe(AppCodes.NETWORK_NOT_FOUND.code)
    }
    expect(request()).toBeNull()
  })

  it.each(['__proto__', 'constructor', 'toString'])(
    'fails with NETWORK_NOT_FOUND for the inherited key %s',
    (networkId) => {
      const result = tableApi.scrollToColumn(networkId, 'node', 'score')
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.code).toBe(AppCodes.NETWORK_NOT_FOUND.code)
      }
    },
  )

  it('fails with COLUMN_NOT_FOUND for an unknown column', () => {
    const result = tableApi.scrollToColumn(NET, 'node', 'no-such-column')
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.code).toBe(AppCodes.COLUMN_NOT_FOUND.code)
    }
    expect(request()).toBeNull()
  })

  it('fails with COLUMN_NOT_FOUND for a column of the other table', () => {
    const result = tableApi.scrollToColumn(NET, 'node', 'weight')
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.code).toBe(AppCodes.COLUMN_NOT_FOUND.code)
    }
  })

  it('matches the column name exactly', () => {
    const result = tableApi.scrollToColumn(NET, 'node', 'SCORE')
    expect(result.success).toBe(false)
  })

  it('rejects arguments of the wrong type from untyped callers', () => {
    const badTableType = tableApi.scrollToColumn(NET, 'nodes' as any, 'score')
    const badColumn = tableApi.scrollToColumn(NET, 'node', 42 as any)
    const badNetwork = tableApi.scrollToColumn({} as any, 'node', 'score')
    for (const result of [badTableType, badColumn, badNetwork]) {
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.code).toBe(AppCodes.INVALID_INPUT.code)
      }
    }
    expect(request()).toBeNull()
  })

  it('does not mark the network modified', () => {
    act(() => {
      tableApi.scrollToColumn(NET, 'node', 'score')
    })
    expect(
      useWorkspaceStore.getState().workspace.networkModified[NET],
    ).not.toBe(true)
  })
})
