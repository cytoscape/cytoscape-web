import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useTableScrollStore } from '../../../data/hooks/stores/TableScrollStore'
import { TableBrowserTab } from '../components/TableBrowserTabs'
import { useColumnScrollRequest } from './useColumnScrollRequest'

const NET = 'net-1'

const columns = [
  { id: '__elementId', isVirtual: true },
  { id: 'name' },
  { id: 'score' },
]

const edgeColumns = [
  { id: '__elementId', isVirtual: true },
  { id: '__sourceNodeName', isVirtual: true },
  { id: '__targetNodeName', isVirtual: true },
  { id: 'weight' },
]

const setRequest = (tableType: 'node' | 'edge', columnName: string) =>
  act(() => {
    useTableScrollStore.setState({
      request: { networkId: NET, tableType, columnName },
    })
  })

describe('useColumnScrollRequest (#1042)', () => {
  let nodeScrollTo: ReturnType<typeof vi.fn>
  let edgeScrollTo: ReturnType<typeof vi.fn>
  let nodeRef: any
  let edgeRef: any

  beforeEach(() => {
    useTableScrollStore.setState({ request: null })
    nodeScrollTo = vi.fn()
    edgeScrollTo = vi.fn()
    nodeRef = { current: { scrollTo: nodeScrollTo } }
    edgeRef = { current: { scrollTo: edgeScrollTo } }
  })

  const render = (tab: number, allColumns: any[], networkId = NET) =>
    renderHook(
      ({ gridSized }) =>
        useColumnScrollRequest({
          networkId,
          currentTabIndex: tab,
          allColumns,
          nodeDataEditorRef: nodeRef,
          edgeDataEditorRef: edgeRef,
          gridSized,
        }),
      { initialProps: { gridSized: true } },
    )

  // Opened and asked to scroll at once, the browser first renders the grid at
  // the window's width, before it has measured its pane; a scroll then would
  // be measured against the wrong width
  it('waits until the grid has its measured width', () => {
    setRequest('node', 'score')
    const { rerender } = renderHook(
      ({ gridSized }) =>
        useColumnScrollRequest({
          networkId: NET,
          currentTabIndex: TableBrowserTab.NODES,
          allColumns: columns,
          nodeDataEditorRef: nodeRef,
          edgeDataEditorRef: edgeRef,
          gridSized,
        }),
      { initialProps: { gridSized: false } },
    )

    expect(nodeScrollTo).not.toHaveBeenCalled()
    expect(useTableScrollStore.getState().request).not.toBeNull()

    rerender({ gridSized: true })

    expect(nodeScrollTo).toHaveBeenCalledWith(2, -1, 'horizontal')
    expect(useTableScrollStore.getState().request).toBeNull()
  })

  it('scrolls the node grid horizontally to the column, then clears the request', () => {
    render(TableBrowserTab.NODES, columns)
    setRequest('node', 'score')

    // Grid column 2 (after the id column); row -1 is the header, so a table
    // with no rows scrolls too, and only horizontally
    expect(nodeScrollTo).toHaveBeenCalledTimes(1)
    expect(nodeScrollTo).toHaveBeenCalledWith(2, -1, 'horizontal')
    expect(edgeScrollTo).not.toHaveBeenCalled()
    expect(useTableScrollStore.getState().request).toBeNull()
  })

  it('counts the edge grid virtual columns', () => {
    render(TableBrowserTab.EDGES, edgeColumns)
    setRequest('edge', 'weight')

    expect(edgeScrollTo).toHaveBeenCalledWith(3, -1, 'horizontal')
    expect(nodeScrollTo).not.toHaveBeenCalled()
  })

  it('carries out a request left before the browser mounted', () => {
    setRequest('node', 'name')
    render(TableBrowserTab.NODES, columns)

    expect(nodeScrollTo).toHaveBeenCalledWith(1, -1, 'horizontal')
    expect(useTableScrollStore.getState().request).toBeNull()
  })

  it('drops a request for the other table without scrolling', () => {
    render(TableBrowserTab.NODES, columns)
    setRequest('edge', 'weight')

    expect(nodeScrollTo).not.toHaveBeenCalled()
    expect(edgeScrollTo).not.toHaveBeenCalled()
    expect(useTableScrollStore.getState().request).toBeNull()
  })

  it('drops a request for another network without scrolling', () => {
    render(TableBrowserTab.NODES, columns, 'net-2')
    setRequest('node', 'score')

    expect(nodeScrollTo).not.toHaveBeenCalled()
    expect(useTableScrollStore.getState().request).toBeNull()
  })

  it('drops a request for a column the browser does not list (hidden)', () => {
    render(TableBrowserTab.NODES, columns)
    setRequest('node', 'hidden-column')

    expect(nodeScrollTo).not.toHaveBeenCalled()
    expect(useTableScrollStore.getState().request).toBeNull()
  })

  it('never scrolls to a virtual column of the same id', () => {
    render(TableBrowserTab.NODES, columns)
    setRequest('node', '__elementId')

    expect(nodeScrollTo).not.toHaveBeenCalled()
  })

  it('does nothing on the Network tab', () => {
    render(TableBrowserTab.NETWORK, columns)
    setRequest('node', 'score')

    expect(nodeScrollTo).not.toHaveBeenCalled()
    expect(useTableScrollStore.getState().request).toBeNull()
  })
})
