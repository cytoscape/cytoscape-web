import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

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
})
