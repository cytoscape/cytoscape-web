import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useCredentialStore } from '../../../../data/hooks/stores/CredentialStore'
import { useNetworkSummaryStore } from '../../../../data/hooks/stores/NetworkSummaryStore'
import { useTableStore } from '../../../../data/hooks/stores/TableStore'
import { createNetworkSummary } from '../../../../models/NetworkSummaryModel/impl/networkSummaryImpl'
import { HcxMetaTag, SubsystemTag } from '../../model/HcxMetaTag'
import { prefetchSubnetworkCx2 } from '../../utils/subnetworkQueryUtil'
import {
  SUBSYSTEM_PREFETCH_DELAY_MS,
  useSubsystemPrefetch,
} from './useSubsystemPrefetch'

vi.mock('../../utils/subnetworkQueryUtil', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  prefetchSubnetworkCx2: vi.fn(),
}))

const HIERARCHY_ID = 'hierarchy-1'

const summary = createNetworkSummary({
  networkId: HIERARCHY_ID,
  name: 'MuSIC',
  properties: [
    {
      predicateString: HcxMetaTag.interactionNetworkUUID,
      value: 'interaction-uuid',
      dataType: undefined as any,
      subNetworkId: null,
    },
    {
      predicateString: HcxMetaTag.interactionNetworkHost,
      value: 'host.ndexbio.org',
      dataType: undefined as any,
      subNetworkId: null,
    },
  ],
})

const rows = new Map<string, Record<string, unknown>>([
  ['s1', { [SubsystemTag.members]: [1, 2] }],
  ['s2', { [SubsystemTag.members]: [3] }],
  ['empty', {}],
])

/** Let the token promise settle */
const flush = async (): Promise<void> => {
  await act(async () => {
    await Promise.resolve()
  })
}

describe('useSubsystemPrefetch', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.mocked(prefetchSubnetworkCx2).mockReset()
    useTableStore.setState({
      tables: {
        [HIERARCHY_ID]: { nodeTable: { rows }, edgeTable: { rows: new Map() } },
      },
    } as any)
    useNetworkSummaryStore.setState({
      summaries: { [HIERARCHY_ID]: summary },
    } as any)
    useCredentialStore.setState({ getToken: async () => 'token' } as any)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const hook = () =>
    renderHook(() => useSubsystemPrefetch(HIERARCHY_ID)).result.current

  it('downloads a subsystem the pointer rests on', async () => {
    const hover = hook()

    hover('s1')
    vi.advanceTimersByTime(SUBSYSTEM_PREFETCH_DELAY_MS - 1)
    await flush()
    expect(prefetchSubnetworkCx2).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    await flush()
    expect(prefetchSubnetworkCx2).toHaveBeenCalledTimes(1)
    expect(prefetchSubnetworkCx2).toHaveBeenCalledWith(
      {
        interactionNetworkUuid: '',
        rootNetworkUuid: 'interaction-uuid',
        query: '1,2',
        ndexUrl: 'host.ndexbio.org',
      },
      'token',
    )
  })

  it('downloads nothing while the pointer sweeps across subsystems', async () => {
    const hover = hook()

    hover('s1')
    vi.advanceTimersByTime(SUBSYSTEM_PREFETCH_DELAY_MS / 2)
    hover('s2')
    vi.advanceTimersByTime(SUBSYSTEM_PREFETCH_DELAY_MS)
    await flush()

    expect(prefetchSubnetworkCx2).toHaveBeenCalledTimes(1)
    expect(vi.mocked(prefetchSubnetworkCx2).mock.calls[0][0].query).toBe('3')
  })

  it('cancels when the pointer moves to the root or a gene', async () => {
    const hover = hook()

    hover('s1')
    hover(undefined)
    vi.advanceTimersByTime(SUBSYSTEM_PREFETCH_DELAY_MS * 2)
    await flush()

    expect(prefetchSubnetworkCx2).not.toHaveBeenCalled()
  })

  it('downloads nothing for a subsystem with no members or network', async () => {
    const hover = hook()

    hover('empty')
    vi.advanceTimersByTime(SUBSYSTEM_PREFETCH_DELAY_MS)
    await flush()

    expect(prefetchSubnetworkCx2).not.toHaveBeenCalled()
  })

  it('keeps its identity across renders', () => {
    const { result, rerender } = renderHook(() =>
      useSubsystemPrefetch(HIERARCHY_ID),
    )
    const first = result.current

    rerender()

    expect(result.current).toBe(first)
  })
})
