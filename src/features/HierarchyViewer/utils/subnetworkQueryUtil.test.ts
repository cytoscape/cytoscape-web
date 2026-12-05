// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  fetchNdexInterconnectQuery,
  fetchNdexNetwork,
} from '../../../data/external-api/ndex'
import type { Network } from '../../../models/NetworkModel'
import type { NetworkView } from '../../../models/ViewModel'
import { SubsystemTag } from '../model/HcxMetaTag'
import {
  clearPrefetchedSubnetworks,
  fetchNdexSubnetworkByQuery,
  getSubNetworkId,
  isValidNetworkAndViews,
  NdexSubnetworkFetchError,
  prefetchSubnetworkCx2,
  subsystemRequest,
} from './subnetworkQueryUtil'

vi.mock('../../../data/external-api/ndex', () => ({
  fetchNdexNetwork: vi.fn(),
  fetchNdexInterconnectQuery: vi.fn(),
}))
// A network with no elements, consistent with its one view
vi.mock('../../../models/CxModel/impl', () => ({
  getCyNetworkFromCx2: (id: string) => ({
    network: { id, nodes: [], edges: [] },
    networkViews: [{ nodeViews: {}, edgeViews: {} }],
  }),
}))

const network = {
  nodes: [{ id: 'n1' }, { id: 'n2' }],
  edges: [{ id: 'e1', s: 'n1', t: 'n2' }],
} as unknown as Network

const viewWith = (nodeIds: string[], edgeIds: string[]): NetworkView =>
  ({
    nodeViews: Object.fromEntries(nodeIds.map((id) => [id, { id }])),
    edgeViews: Object.fromEntries(edgeIds.map((id) => [id, { id }])),
  }) as unknown as NetworkView

describe('isValidNetworkAndViews', () => {
  it('accepts views whose node/edge IDs exactly match the network', () => {
    expect(
      isValidNetworkAndViews(network, [viewWith(['n1', 'n2'], ['e1'])]),
    ).toBe(true)
  })

  it('rejects missing or empty view lists', () => {
    expect(
      isValidNetworkAndViews(network, undefined as unknown as NetworkView[]),
    ).toBe(false)
    expect(isValidNetworkAndViews(network, [])).toBe(false)
  })

  it('rejects views with a node/edge count mismatch', () => {
    expect(isValidNetworkAndViews(network, [viewWith(['n1'], ['e1'])])).toBe(
      false,
    )
    expect(isValidNetworkAndViews(network, [viewWith(['n1', 'n2'], [])])).toBe(
      false,
    )
  })

  it('rejects views whose IDs differ even when counts match', () => {
    expect(
      isValidNetworkAndViews(network, [viewWith(['n1', 'nX'], ['e1'])]),
    ).toBe(false)
  })

  it('rejects when any one of several views is inconsistent', () => {
    expect(
      isValidNetworkAndViews(network, [
        viewWith(['n1', 'n2'], ['e1']),
        viewWith(['n1'], ['e1']),
      ]),
    ).toBe(false)
  })
})

describe('NdexSubnetworkFetchError', () => {
  it('records which fetch method failed and chains the cause', () => {
    const cause = new Error('boom')
    const error = new NdexSubnetworkFetchError('failed', 'interconnect', cause)

    expect(error.name).toBe('NdexSubnetworkFetchError')
    expect(error.fetchMethod).toBe('interconnect')
    expect(error.cause).toBe(cause)
    expect(error).toBeInstanceOf(Error)
  })
})

describe('getSubNetworkId', () => {
  it('joins the hierarchy ID and the subsystem node ID', () => {
    expect(getSubNetworkId('hier-uuid', '42')).toBe('hier-uuid_42')
  })
})

describe('subsystemRequest', () => {
  const metadata = {
    interactionNetworkUUID: 'root',
    interactionNetworkHost: 'idekerlab.ndexbio.org',
    modelFileCount: 0,
  }

  it('fetches the interaction network the row names', () => {
    expect(
      subsystemRequest(
        {
          [SubsystemTag.interactionNetworkUuid]: 'own',
          [SubsystemTag.members]: [1, 2],
        },
        metadata,
        'dev1.ndexbio.org',
      ),
    ).toEqual({
      interactionNetworkUuid: 'own',
      rootNetworkUuid: 'root',
      query: '1,2',
      ndexUrl: 'idekerlab.ndexbio.org',
    })
  })

  it('queries the members on the configured server when the hierarchy names none', () => {
    expect(
      subsystemRequest(
        { [SubsystemTag.members]: [3, 4] },
        { ...metadata, interactionNetworkHost: undefined },
        'dev1.ndexbio.org',
      ),
    ).toEqual({
      interactionNetworkUuid: '',
      rootNetworkUuid: 'root',
      query: '3,4',
      ndexUrl: 'dev1.ndexbio.org',
    })
  })

  it('gives nothing for a row with neither, or no row', () => {
    expect(subsystemRequest({}, metadata, 'x')).toBeUndefined()
    expect(subsystemRequest(undefined, metadata, 'x')).toBeUndefined()
    expect(
      subsystemRequest({ [SubsystemTag.members]: [1] }, undefined, 'x'),
    ).toBeUndefined()
  })
})

describe('prefetchSubnetworkCx2', () => {
  const request = {
    interactionNetworkUuid: '',
    rootNetworkUuid: 'root',
    query: '1,2',
    ndexUrl: 'host',
  }
  // hierarchyId, host, root, subsystemId, query, uuid, token: the
  // SubNetworkPanel query key plus the token
  const clickOn = (query: string, uuid = ''): Promise<unknown> =>
    fetchNdexSubnetworkByQuery(['h', 'host', 'root', 's', query, uuid, 't'])
  const click = (): Promise<unknown> => clickOn('1,2')

  beforeEach(() => {
    vi.useRealTimers()
    clearPrefetchedSubnetworks()
    vi.mocked(fetchNdexInterconnectQuery).mockReset()
    vi.mocked(fetchNdexNetwork).mockReset()
  })

  it('lets a click reuse the download a hover started', async () => {
    vi.mocked(fetchNdexInterconnectQuery).mockResolvedValue({} as any)

    prefetchSubnetworkCx2(request, 't')
    prefetchSubnetworkCx2(request, 't')
    await click()

    expect(fetchNdexInterconnectQuery).toHaveBeenCalledTimes(1)
    expect(fetchNdexInterconnectQuery).toHaveBeenCalledWith(
      'root',
      '1,2',
      't',
      'host',
    )
  })

  it("reuses a download of the subsystem's own network", async () => {
    vi.mocked(fetchNdexNetwork).mockResolvedValue({} as any)

    prefetchSubnetworkCx2({ ...request, interactionNetworkUuid: 'own' }, 't')
    await clickOn('1,2', 'own')

    expect(fetchNdexNetwork).toHaveBeenCalledTimes(1)
    expect(fetchNdexInterconnectQuery).not.toHaveBeenCalled()
  })

  it('downloads again on click when the prefetch failed', async () => {
    vi.mocked(fetchNdexInterconnectQuery)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({} as any)

    prefetchSubnetworkCx2(request, 't')
    await click()

    expect(fetchNdexInterconnectQuery).toHaveBeenCalledTimes(2)
  })

  it('uses each prefetched download once', async () => {
    vi.mocked(fetchNdexInterconnectQuery).mockResolvedValue({} as any)

    prefetchSubnetworkCx2(request, 't')
    await click()
    await click()

    expect(fetchNdexInterconnectQuery).toHaveBeenCalledTimes(2)
  })

  it('downloads again on click when the prefetch is a minute old', async () => {
    vi.useFakeTimers()
    vi.mocked(fetchNdexInterconnectQuery).mockResolvedValue({} as any)

    prefetchSubnetworkCx2(request, 't')
    vi.advanceTimersByTime(60_000)
    await click()

    expect(fetchNdexInterconnectQuery).toHaveBeenCalledTimes(2)
  })

  it('keeps only the four latest prefetches', async () => {
    vi.mocked(fetchNdexInterconnectQuery).mockResolvedValue({} as any)

    for (const query of ['9', '1,2', '3', '4', '5']) {
      prefetchSubnetworkCx2({ ...request, query }, 't')
    }
    await click()
    await clickOn('9')

    // Five prefetches; '1,2' reused, the dropped '9' downloaded again
    expect(fetchNdexInterconnectQuery).toHaveBeenCalledTimes(6)
  })

  it('downloads again on click when the credential changed since the hover', async () => {
    vi.mocked(fetchNdexInterconnectQuery).mockResolvedValue({} as any)

    // Hovered while logged in, clicked after logout
    prefetchSubnetworkCx2(request, 't')
    await fetchNdexSubnetworkByQuery(['h', 'host', 'root', 's', '1,2', ''])

    expect(fetchNdexInterconnectQuery).toHaveBeenCalledTimes(2)
    expect(fetchNdexInterconnectQuery).toHaveBeenLastCalledWith(
      'root',
      '1,2',
      undefined,
      'host',
    )
  })

  it('downloads again on hover when the credential changed', async () => {
    vi.mocked(fetchNdexInterconnectQuery).mockResolvedValue({} as any)

    // Hovered logged out, logged in, hovered again, clicked
    prefetchSubnetworkCx2(request)
    prefetchSubnetworkCx2(request, 't')
    await click()

    expect(fetchNdexInterconnectQuery).toHaveBeenCalledTimes(2)
    expect(fetchNdexInterconnectQuery).toHaveBeenLastCalledWith(
      'root',
      '1,2',
      't',
      'host',
    )
  })
})
