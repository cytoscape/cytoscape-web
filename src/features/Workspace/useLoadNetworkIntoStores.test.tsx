import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { useNetworkStore } from '../../data/hooks/stores/NetworkStore'
import NetworkFn from '../../models/NetworkModel'
import { createTable } from '../../models/TableModel/impl/inMemoryTable'
import { createViewModel } from '../../models/ViewModel/impl/viewModelImpl'
import VisualStyleFn from '../../models/VisualStyleModel'
import { useLoadNetworkIntoStores } from './useLoadNetworkIntoStores'

const { loadCyNetwork, loadNetworkSummaries } = vi.hoisted(() => ({
  loadCyNetwork: vi.fn(),
  loadNetworkSummaries: vi.fn(),
}))
vi.mock('../../data/hooks/useLoadCyNetwork', () => ({
  useLoadCyNetwork: () => loadCyNetwork,
}))
vi.mock('../../data/hooks/useLoadNetworkSummaries', () => ({
  useLoadNetworkSummaries: () => loadNetworkSummaries,
}))

vi.mock(
  '../../data/hooks/stores/registerNetworkStyle',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    waitForStoredStyles: async () => true,
  }),
)

describe('useLoadNetworkIntoStores', () => {
  // On a cache miss both come from NDEx. The network loader does not need
  // the summary, so waiting for it first adds a whole round trip.
  it('requests the summary and the network together', async () => {
    const pending = <T,>() => {
      let reject!: (error: Error) => void
      const promise = new Promise<T>((_, rej) => {
        reject = rej
      })
      return { promise, reject }
    }
    const summaries = pending<Record<string, unknown>>()
    const network = pending<unknown>()
    loadNetworkSummaries.mockReturnValue(summaries.promise)
    loadCyNetwork.mockReturnValue(network.promise)
    const load = renderHook(() => useLoadNetworkIntoStores()).result.current

    const loaded = load('net-1', () => false)
    await act(async () => {
      await Promise.resolve()
    })

    // Neither has resolved, yet both have started
    expect(loadNetworkSummaries).toHaveBeenCalledWith(['net-1'])
    expect(loadCyNetwork).toHaveBeenCalledWith('net-1')

    summaries.reject(new Error('stop'))
    network.reject(new Error('stop'))
    await expect(loaded).rejects.toThrow('stop')
  })

  // Unlike a new network, it can be read again, so the renderer need not wait
  // until its rows are written once more (#1141).
  it('does not list a loaded network as awaiting its first save', async () => {
    const network = NetworkFn.createNetworkFromLists('net-2', [{ id: 'n' }], [])
    loadNetworkSummaries.mockResolvedValue({
      'net-2': { hasLayout: true, properties: [] },
    })
    loadCyNetwork.mockResolvedValue({
      network,
      nodeTable: createTable('net-2-nodes'),
      edgeTable: createTable('net-2-edges'),
      networkViews: [createViewModel(network)],
      visualStyle: VisualStyleFn.createVisualStyle(),
      undoRedoStack: { undoStack: [], redoStack: [] },
    })
    const load = renderHook(() => useLoadNetworkIntoStores()).result.current

    await act(async () => {
      expect(await load('net-2', () => false)).toBe(true)
    })

    const { awaitingFirstSave, networks } = useNetworkStore.getState()
    expect(networks.has('net-2')).toBe(true)
    expect(awaitingFirstSave.has('net-2')).toBe(false)
  })
})
