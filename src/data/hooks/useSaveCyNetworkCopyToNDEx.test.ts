import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createVisualStyle } from '../../models/VisualStyleModel/impl/visualStyleFnImpl'
import { useVisualStyleStore } from './stores/VisualStyleStore'
import { useWorkspaceStore } from './stores/WorkspaceStore'
import { useSaveCyNetworkCopyToNDEx } from './useSaveCyNetworkCopyToNDEx'

const { mockCreate, mockDelete } = vi.hoisted(() => ({
  mockCreate: vi.fn(),
  mockDelete: vi.fn(),
}))
vi.mock('../../models/CxModel/impl', async (importOriginal) => ({
  ...((await importOriginal()) as object),
  exportCyNetworkToCx2: () => [],
}))
vi.mock('../db', async (importOriginal) => ({
  ...((await importOriginal()) as object),
  putNetworkSummaryToDb: async () => {},
}))
vi.mock('../external-api/ndex', () => ({
  getNdexClient: () => ({ networks: { createNetworkFromRawCX2: mockCreate } }),
  getNetworkValidationStatus: async () => true,
  fetchNdexSummaries: async (id: string) => [{ externalId: id }],
}))
vi.mock('./navigation/useUrlNavigation', () => ({
  useUrlNavigation: () => ({ navigateToNetwork: vi.fn() }),
}))
vi.mock('./useDeleteCyNetwork', () => ({
  useDeleteCyNetwork: () => ({ deleteNetwork: mockDelete }),
}))

const styles = () => useVisualStyleStore.getState()

const saveCopy = async (networkId: string, ndexId: string): Promise<void> => {
  mockCreate.mockResolvedValue({ uuid: ndexId })
  const { result } = renderHook(() => useSaveCyNetworkCopyToNDEx())
  await act(async () => {
    await result.current(
      'token',
      { id: networkId, nodes: [], edges: [] } as any,
      createVisualStyle(),
      { name: networkId } as any,
      {} as any,
      {} as any,
      { id: networkId } as any,
      undefined,
      undefined,
      true,
    )
  })
}

describe('useSaveCyNetworkCopyToNDEx', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDelete.mockImplementation((id: string) => styles().unbindNetwork(id))
    act(() => styles().deleteAll())
  })

  // #1072: Save Workspace saves each local network as a new one, and used to
  // lose which of them shared a style
  it('keeps two local networks on the style they share', async () => {
    let shared = ''
    act(() => {
      shared = styles().createStyle('Shared', createVisualStyle())
      for (const id of ['local-1', 'local-2']) {
        styles().bindNetworkStyle(id)
        styles().assignStyle(id, shared)
      }
    })

    await saveCopy('local-1', 'ndex-1')
    await saveCopy('local-2', 'ndex-2')

    expect(styles().bindings).toEqual({
      'ndex-1': {
        networkId: 'ndex-1',
        styleId: shared,
        bypasses: {},
        pending: true,
      },
      'ndex-2': {
        networkId: 'ndex-2',
        styleId: shared,
        bypasses: {},
        pending: true,
      },
    })
  })

  // Entering the workspace can open the network, which would bind it
  it('gives the copy its style before the workspace has it', async () => {
    act(() => {
      styles().bindNetworkStyle('local-1')
    })
    let bound: boolean | undefined
    const unsubscribe = useWorkspaceStore.subscribe((state) => {
      if (state.workspace.networkIds.includes('ndex-1')) {
        bound ??= styles().bindings['ndex-1'] !== undefined
      }
    })
    await saveCopy('local-1', 'ndex-1')
    unsubscribe()
    expect(bound).toBe(true)
  })
})
