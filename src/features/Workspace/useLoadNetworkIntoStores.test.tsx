import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useNetworkSummaryStore } from '../../data/hooks/stores/NetworkSummaryStore'
import type { NetworkSummary } from '../../models/NetworkSummaryModel'
import NetworkFn from '../../models/NetworkModel'
import TableFn from '../../models/TableModel'
import ViewModelFn from '../../models/ViewModel'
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
vi.mock('../../data/hooks/stores/registerNetworkStyle', () => ({
  bindLoadedNetworkStyle: vi.fn(),
  waitForStoredStyles: () => Promise.resolve(true),
}))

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

  // The network list renders from the summary store. A summary that failed to
  // load at startup is fetched again here, when the network opens.
  describe('the summary of a network that loads', () => {
    const summary = (name: string): NetworkSummary =>
      ({ externalId: 'net-1', name, hasLayout: true }) as NetworkSummary

    beforeEach(() => {
      useNetworkSummaryStore.setState({ summaries: {} })
      const network = NetworkFn.createNetwork('net-1')
      loadNetworkSummaries.mockResolvedValue({ 'net-1': summary('Fetched') })
      loadCyNetwork.mockResolvedValue({
        network,
        nodeTable: TableFn.createTable('net-1'),
        edgeTable: TableFn.createTable('net-1'),
        visualStyle: VisualStyleFn.createVisualStyle(),
        networkViews: [ViewModelFn.createViewModel(network)],
        visualStyleOptions: {},
        otherAspects: [],
        undoRedoStack: { undoStack: [], redoStack: [] },
      })
    })

    const loadNetwork = async (isRemoved: boolean): Promise<boolean> => {
      const load = renderHook(() => useLoadNetworkIntoStores()).result.current
      let loaded = false
      await act(async () => {
        loaded = await load('net-1', () => isRemoved)
      })
      return loaded
    }
    const storedNames = (): string[] =>
      Object.values(useNetworkSummaryStore.getState().summaries).map(
        ({ name }) => name,
      )

    it('is added when the store has none', async () => {
      expect(await loadNetwork(false)).toBe(true)
      expect(storedNames()).toEqual(['Fetched'])
    })

    it('does not replace the one in the store, which can have a rename', async () => {
      useNetworkSummaryStore.setState({
        summaries: { 'net-1': summary('Renamed') },
      })
      expect(await loadNetwork(false)).toBe(true)
      expect(storedNames()).toEqual(['Renamed'])
    })

    it('is not added when the network was removed meanwhile', async () => {
      expect(await loadNetwork(true)).toBe(false)
      expect(storedNames()).toEqual([])
    })
  })
})
