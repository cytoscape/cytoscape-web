// src/data/hooks/stores/TableScrollStore.spec.ts
import { act } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { Panel } from '../../../models/UiModel/Panel'
import { PanelState } from '../../../models/UiModel/PanelState'
import { useTableScrollStore } from './TableScrollStore'
import { DEFAULT_UI_STATE, useUiStateStore } from './UiStateStore'
import { useWorkspaceStore } from './WorkspaceStore'

const NET = 'scroll-net'

describe('TableScrollStore', () => {
  beforeEach(() => {
    act(() => {
      useUiStateStore.setState({ ui: DEFAULT_UI_STATE })
      useWorkspaceStore.getState().setCurrentNetworkId(NET)
      useTableScrollStore.setState({ request: null })
    })
  })

  it('starts with no request', () => {
    expect(useTableScrollStore.getState().request).toBeNull()
  })

  it('records a request for the table the Table Browser shows', () => {
    const request = { networkId: NET, tableType: 'node', columnName: 'score' }
    let recorded = false
    act(() => {
      recorded = useTableScrollStore
        .getState()
        .requestScrollToColumn({ ...request, tableType: 'node' })
    })
    expect(recorded).toBe(true)
    expect(useTableScrollStore.getState().request).toEqual(request)
  })

  it('a later request replaces an earlier one', () => {
    act(() => {
      useTableScrollStore.getState().requestScrollToColumn({
        networkId: NET,
        tableType: 'node',
        columnName: 'a',
      })
      useTableScrollStore.getState().requestScrollToColumn({
        networkId: NET,
        tableType: 'node',
        columnName: 'b',
      })
    })
    expect(useTableScrollStore.getState().request?.columnName).toBe('b')
  })

  it('records nothing while the Table Browser is collapsed', () => {
    let recorded = true
    act(() => {
      useUiStateStore.getState().setPanelState(Panel.BOTTOM, PanelState.CLOSED)
      recorded = useTableScrollStore.getState().requestScrollToColumn({
        networkId: NET,
        tableType: 'node',
        columnName: 'score',
      })
    })
    expect(recorded).toBe(false)
    expect(useTableScrollStore.getState().request).toBeNull()
  })

  it('records nothing for the table on the tab that is not showing', () => {
    let recorded = true
    act(() => {
      recorded = useTableScrollStore.getState().requestScrollToColumn({
        networkId: NET,
        tableType: 'edge',
        columnName: 'weight',
      })
    })
    expect(recorded).toBe(false)
    expect(useTableScrollStore.getState().request).toBeNull()
  })

  it('records nothing for a network the Table Browser does not show', () => {
    let recorded = true
    act(() => {
      recorded = useTableScrollStore.getState().requestScrollToColumn({
        networkId: 'other-net',
        tableType: 'node',
        columnName: 'score',
      })
    })
    expect(recorded).toBe(false)
    expect(useTableScrollStore.getState().request).toBeNull()
  })

  it('stores a frozen copy of the request', () => {
    const request = {
      networkId: NET,
      tableType: 'node' as const,
      columnName: 'a',
    }
    act(() => {
      useTableScrollStore.getState().requestScrollToColumn(request)
    })
    const stored = useTableScrollStore.getState().request
    expect(stored).not.toBe(request)
    expect(Object.isFrozen(stored)).toBe(true)
  })

  it('clears the request', () => {
    act(() => {
      useTableScrollStore.getState().requestScrollToColumn({
        networkId: NET,
        tableType: 'node',
        columnName: 'score',
      })
      useTableScrollStore.getState().clearRequest()
    })
    expect(useTableScrollStore.getState().request).toBeNull()
  })
})
