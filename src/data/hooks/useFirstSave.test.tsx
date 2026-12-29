import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { putNetworkToDb } from '@/data/db'
import NetworkFn from '@/models/NetworkModel'
import { useNetworkStore } from './stores/NetworkStore'
import { scheduleWrite } from './stores/persistenceScheduler'
import { MAX_FIRST_SAVE_WAIT_MS, useFirstSave } from './useFirstSave'

vi.mock('@/data/db', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  putNetworkToDb: vi.fn(),
}))

const addNetwork = (id: string, isStored = false): void => {
  useNetworkStore
    .getState()
    .add(NetworkFn.createNetworkFromLists(id, [{ id: 'n' }], []), { isStored })
}

describe('useFirstSave (#1141)', () => {
  /** Ends the write of the network row. */
  let finishWrite: () => void

  beforeEach(() => {
    vi.useFakeTimers()
    useNetworkStore.setState({ networks: new Map() })
    vi.mocked(putNetworkToDb).mockImplementation(
      () =>
        new Promise((resolve) => {
          finishWrite = () => resolve(undefined as never)
        }),
    )
  })

  afterEach(() => {
    finishWrite()
    vi.useRealTimers()
  })

  it('is true at once for a network that is not new', () => {
    addNetwork('loaded', true)
    expect(renderHook(() => useFirstSave('loaded')).result.current).toBe(true)
    expect(renderHook(() => useFirstSave('unknown')).result.current).toBe(true)
  })

  it('writes a new network without the delay, and turns true once it is saved', async () => {
    const writeTables = vi.fn().mockResolvedValue(undefined)
    addNetwork('new')
    scheduleWrite('TableStore:new', 'TableStore', writeTables)

    const { result } = renderHook(() => useFirstSave('new'))
    expect(writeTables).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    // The tables are written; the network row is not
    expect(result.current).toBe(false)

    await act(async () => {
      finishWrite()
    })
    expect(result.current).toBe(true)
  })

  it('stops waiting for a database that does not answer', () => {
    addNetwork('new')
    const { result } = renderHook(() => useFirstSave('new'))

    act(() => {
      vi.advanceTimersByTime(MAX_FIRST_SAVE_WAIT_MS - 1)
    })
    expect(result.current).toBe(false)
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(result.current).toBe(true)
  })

  it('finishes the save of a network that is no longer shown', async () => {
    addNetwork('new')
    const { rerender } = renderHook(({ id }) => useFirstSave(id), {
      initialProps: { id: 'new' },
    })
    rerender({ id: 'another' })
    await act(async () => {
      finishWrite()
    })

    expect(renderHook(() => useFirstSave('new')).result.current).toBe(true)
  })
})
