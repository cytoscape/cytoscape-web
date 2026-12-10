import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { MessageSeverity } from '../../models/MessageModel'
import { createNetworkSummary } from '../../models/NetworkSummaryModel/impl/networkSummaryImpl'
import { Visibility } from '../../models/NetworkSummaryModel'
import { FALLBACK_STYLE_ID } from '../../models/VisualStyleModel'
import { putNetworkSummaryToDb } from '../db'
import { useMessageStore } from './stores/MessageStore'
import { useNetworkStore } from './stores/NetworkStore'
import { useNetworkSummaryStore } from './stores/NetworkSummaryStore'
import { useSharedStyleStore } from './stores/SharedStyleStore'
import { useTableStore } from './stores/TableStore'
import { useUndoStore } from './stores/UndoStore'
import { useViewModelStore } from './stores/ViewModelStore'
import { useWorkspaceStore } from './stores/WorkspaceStore'
import { useCloneNetwork } from './useCloneNetwork'
import { useCreateEdge } from './useCreateEdge'
import { useCreateEmptyNetwork } from './useCreateEmptyNetwork'
import { useCreateNode } from './useCreateNode'

const { navigateToNetwork } = vi.hoisted(() => ({ navigateToNetwork: vi.fn() }))

vi.mock('./navigation/useUrlNavigation', () => ({
  useUrlNavigation: () => ({ navigateToNetwork }),
}))

// Store persistence must not hit IndexedDB
vi.mock('../db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db')>()
  const mocked: Record<string, any> = { ...actual }
  for (const key of Object.keys(actual)) {
    if (/^(put|delete|clear)/.test(key)) {
      mocked[key] = vi.fn().mockResolvedValue(undefined)
    }
  }
  return mocked
})

const create = (): string => {
  const { result } = renderHook(() => useCreateEmptyNetwork())
  let id: string | undefined
  act(() => {
    id = result.current()
  })
  if (id === undefined) throw new Error('No network was created')
  return id
}

const nameOf = (id: string): string =>
  useNetworkSummaryStore.getState().summaries[id].name

describe('useCreateEmptyNetwork (#1075)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    act(() => {
      useNetworkStore.getState().deleteAll()
      useTableStore.getState().deleteAll()
      useViewModelStore.getState().deleteAll()
      useNetworkSummaryStore.getState().deleteAll()
      useUndoStore.getState().deleteAllStacks()
      useWorkspaceStore.getState().deleteAllNetworks()
      useMessageStore.setState({ messages: [] })
    })
  })

  it('adds a local network with no elements and opens it', () => {
    const id = create()

    const network = useNetworkStore.getState().networks.get(id)
    expect(network?.nodes).toEqual([])
    expect(network?.edges).toEqual([])
    expect(useTableStore.getState().tables[id]).toBeDefined()
    expect(useViewModelStore.getState().getViewModel(id)).toBeDefined()

    const summary = useNetworkSummaryStore.getState().summaries[id]
    expect(summary).toMatchObject({
      name: 'Network',
      isNdex: false,
      visibility: Visibility.LOCAL,
      externalId: id,
      nodeCount: 0,
      edgeCount: 0,
      // No initial layout: it would move nodes placed by hand later
      hasLayout: true,
    })
    expect(putNetworkSummaryToDb).toHaveBeenCalledWith(summary)

    const { workspace } = useWorkspaceStore.getState()
    expect(workspace.networkIds).toEqual([id])
    expect(workspace.currentNetworkId).toBe(id)
    expect(navigateToNetwork).toHaveBeenCalledWith(
      expect.objectContaining({ networkId: id, replace: false }),
    )
    expect(useMessageStore.getState().messages).toEqual([
      expect.objectContaining({ severity: MessageSeverity.SUCCESS }),
    ])
  })

  it('uses the Minimal style itself, not a copy of it', () => {
    const before = Object.keys(useSharedStyleStore.getState().styles)
    const id = create()

    const { bindings, styles } = useSharedStyleStore.getState()
    expect(bindings[id].styleId).toBe(FALLBACK_STYLE_ID)
    expect(styles[FALLBACK_STYLE_ID].name).toBe('Minimal')
    expect(Object.keys(styles)).toEqual(before)
  })

  it('numbers the names of further networks', () => {
    expect([create(), create(), create()].map(nameOf)).toEqual([
      'Network',
      'Network 1',
      'Network 2',
    ])
  })

  it('ignores the names of networks outside the workspace', () => {
    act(() => {
      useNetworkSummaryStore
        .getState()
        .add(
          'other',
          createNetworkSummary({ networkId: 'other', name: 'Network' }),
        )
    })

    expect(nameOf(create())).toBe('Network')
  })

  it('accepts nodes and edges added by hand', () => {
    const id = create()
    const node = renderHook(() => useCreateNode())
    act(() => {
      expect(node.result.current.createNode(id, [10, 20]).success).toBe(true)
    })
    act(() => {
      expect(node.result.current.createNode(id, [30, 40]).success).toBe(true)
    })
    const edge = renderHook(() => useCreateEdge())
    act(() => {
      expect(edge.result.current.createEdge(id, '0', '1').success).toBe(true)
    })

    const { nodeTable, edgeTable } = useTableStore.getState().tables[id]
    expect(nodeTable.rows.get('0')?.name).toBe('Node 0')
    expect(edgeTable.rows.get('e0')?.name).toBe('0 (interacts with) 1')
    expect(useNetworkSummaryStore.getState().summaries[id]).toMatchObject({
      nodeCount: 2,
      edgeCount: 1,
    })
  })

  it('can be duplicated', () => {
    const id = create()
    const { result } = renderHook(() => useCloneNetwork())
    let copyId: string | undefined
    act(() => {
      copyId = result.current(id)
    })

    expect(useMessageStore.getState().messages.at(-1)?.severity).toBe(
      MessageSeverity.SUCCESS,
    )
    expect(nameOf(copyId ?? '')).toBe('Copy of Network')
    expect(useSharedStyleStore.getState().bindings[copyId ?? ''].styleId).toBe(
      FALLBACK_STYLE_ID,
    )
  })
})
