import { act, render } from '@testing-library/react'
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useNavigationType,
  useParams,
} from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { workspaceApi } from '@/app-api/core/workspaceApi'
import {
  clearInternalHistory,
  navigateToNetwork,
} from '@/data/hooks/navigation/urlManager'
import { requestNetworkLoad } from '@/data/hooks/navigation/networkLoadRequests'
import { useNetworkStore } from '@/data/hooks/stores/NetworkStore'
import { useTableStore } from '@/data/hooks/stores/TableStore'
import { useViewModelStore } from '@/data/hooks/stores/ViewModelStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import NetworkFn from '@/models/NetworkModel'
import TableFn from '@/models/TableModel'
import ViewModelFn from '@/models/ViewModel'

import { useUrlFollowsNetworkLoadRequest } from './useUrlFollowsNetworkLoadRequest'

// Store persistence must not hit IndexedDB
vi.mock('@/data/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/data/db')>()
  const mocked: Record<string, any> = { ...actual }
  for (const key of Object.keys(actual)) {
    if (
      key.startsWith('put') ||
      key.startsWith('delete') ||
      key.startsWith('clear')
    ) {
      mocked[key] = vi.fn().mockResolvedValue(undefined)
    }
  }
  return mocked
})

const WS = 'ws-1'

/** What the router shows, refreshed on every render of the probe */
const seen = { pathname: '', navigationType: '' }

/** The router's own navigate, standing in for the user following a link */
let routerNavigate: (to: any) => void = () => undefined

/** The hook's answer to "did an app switch away from this network?" */
let isSwitchedAway: (networkId: string) => boolean = () => false

/** Mounted where WorkspaceEditor is, so the hook sees the editor's params */
const Probe = (): null => {
  const { networkId } = useParams()
  isSwitchedAway = useUrlFollowsNetworkLoadRequest(networkId)
  seen.pathname = useLocation().pathname
  seen.navigationType = useNavigationType()
  routerNavigate = useNavigate()
  return null
}

const renderAt = (path: string): void => {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path=":workspaceId" element={<Probe />}>
          <Route path="networks" element={<div />} />
          <Route path="networks/:networkId" element={<div />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

/** A network whose data is in the stores, the way it is once it was shown */
const seedLoaded = (networkId: string): void => {
  const network = NetworkFn.createNetworkFromLists(
    networkId,
    [{ id: 'n1' }],
    [],
  )
  useNetworkStore.getState().add(network)
  useTableStore
    .getState()
    .add(
      networkId,
      TableFn.createTable(networkId),
      TableFn.createTable(networkId),
    )
  useViewModelStore
    .getState()
    .add(networkId, ViewModelFn.createViewModel(network))
  useWorkspaceStore.getState().addNetworkIds(networkId)
}

/** A workspace entry only: after a page reload, a network not opened yet */
const seedSummaryOnly = (networkId: string): void => {
  useWorkspaceStore.getState().addNetworkIds(networkId)
}

const settle = async (): Promise<void> => {
  await act(async () => {
    await Promise.resolve()
  })
}

const advance = async (ms: number): Promise<void> => {
  await act(async () => {
    vi.advanceTimersByTime(ms)
  })
}

describe('useUrlFollowsNetworkLoadRequest', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-14T12:00:00Z'))
    // Start clear of urlManager's 300 ms throttle and same-path memory
    clearInternalHistory()
    useNetworkStore.getState().deleteAll()
    useTableStore.setState({ tables: {} } as any)
    useViewModelStore.setState({ viewModels: {} } as any)
    useWorkspaceStore.getState().deleteAllNetworks()
    useWorkspaceStore.getState().setId(WS)
    seen.pathname = ''
    seen.navigationType = ''
  })

  afterEach(() => {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
    clearInternalHistory()
  })

  // Regression: switching to a network not opened since the reload made it
  // current but left the URL, the only load trigger, on the old one. Its
  // tables never loaded: "Loading network data..." for good, and the Style
  // panel's mapping form crashed reading them.
  it('moves the URL to a network switchCurrentNetwork makes current before it loaded', async () => {
    seedLoaded('net-1')
    seedSummaryOnly('net-2')
    useWorkspaceStore.getState().setCurrentNetworkId('net-1')
    renderAt(`/${WS}/networks/net-1`)

    act(() => {
      expect(workspaceApi.switchCurrentNetwork('net-2').success).toBe(true)
    })
    await settle()

    expect(seen.pathname).toBe(`/${WS}/networks/net-2`)
    // A new history entry, as a click on the network in the list makes
    expect(seen.navigationType).toBe('PUSH')
  })

  // Navigating would reload a resident network from IndexedDB over the
  // stores, replacing what an app wrote to it right after switching.
  it('leaves the URL alone when the network is already loaded', async () => {
    seedLoaded('net-1')
    seedLoaded('net-2')
    useWorkspaceStore.getState().setCurrentNetworkId('net-1')
    renderAt(`/${WS}/networks/net-1`)

    act(() => {
      expect(workspaceApi.switchCurrentNetwork('net-2').success).toBe(true)
    })
    await settle()
    await advance(1000)

    expect(seen.pathname).toBe(`/${WS}/networks/net-1`)
    expect(seen.navigationType).toBe('POP')
  })

  // urlManager drops a navigation within 300 ms of the previous one, unless it
  // is told to go by the real URL only.
  it('is not dropped right after another navigation', async () => {
    seedLoaded('net-1')
    seedSummaryOnly('net-2')
    useWorkspaceStore.getState().setCurrentNetworkId('net-1')
    renderAt(`/${WS}/networks/net-1`)
    navigateToNetwork(
      { workspaceId: WS, networkId: 'unrelated', replace: true },
      () => undefined,
    )
    await advance(100)

    act(() => {
      expect(workspaceApi.switchCurrentNetwork('net-2').success).toBe(true)
    })
    await settle()

    expect(seen.pathname).toBe(`/${WS}/networks/net-2`)
  })

  // Back does not update the path urlManager remembers. Switching again to a
  // network whose load failed then looked like a repeat, and was dropped.
  it('moves the URL again after Back', async () => {
    seedLoaded('net-1')
    seedSummaryOnly('net-2')
    useWorkspaceStore.getState().setCurrentNetworkId('net-1')
    renderAt(`/${WS}/networks/net-1`)
    act(() => {
      workspaceApi.switchCurrentNetwork('net-2')
    })
    await settle()
    expect(seen.pathname).toBe(`/${WS}/networks/net-2`)

    await advance(1000)
    act(() => {
      routerNavigate(-1)
      useWorkspaceStore.getState().setCurrentNetworkId('net-1')
    })
    await settle()
    expect(seen.pathname).toBe(`/${WS}/networks/net-1`)

    act(() => {
      workspaceApi.switchCurrentNetwork('net-2')
    })
    await settle()
    expect(seen.pathname).toBe(`/${WS}/networks/net-2`)
  })

  // Switching to a loaded network does not move the URL, so the URL alone
  // cannot tell a load that its network is no longer the one wanted.
  describe('isSwitchedAway', () => {
    beforeEach(() => {
      seedLoaded('net-1')
      seedSummaryOnly('net-2')
      useWorkspaceStore.getState().setCurrentNetworkId('net-1')
      renderAt(`/${WS}/networks/net-1`)
    })

    it('is true once an app moved on to a loaded network', async () => {
      act(() => {
        workspaceApi.switchCurrentNetwork('net-2')
      })
      await settle()
      expect(isSwitchedAway('net-2')).toBe(false)

      act(() => {
        workspaceApi.switchCurrentNetwork('net-1')
      })

      expect(seen.pathname).toBe(`/${WS}/networks/net-2`)
      expect(isSwitchedAway('net-2')).toBe(true)
    })

    // The URL catches up with the first switch only after the second
    it('is true when both switches come in one tick', async () => {
      act(() => {
        workspaceApi.switchCurrentNetwork('net-2')
        workspaceApi.switchCurrentNetwork('net-1')
      })
      await settle()

      expect(seen.pathname).toBe(`/${WS}/networks/net-2`)
      expect(isSwitchedAway('net-2')).toBe(true)
    })

    it('is false when the app switches back to the network', async () => {
      act(() => {
        workspaceApi.switchCurrentNetwork('net-2')
        workspaceApi.switchCurrentNetwork('net-1')
        workspaceApi.switchCurrentNetwork('net-2')
      })
      await settle()

      expect(isSwitchedAway('net-2')).toBe(false)
    })

    // Back and Forward make the network they load current
    it('is false once the URL moves elsewhere', async () => {
      seedLoaded('net-3')
      act(() => {
        workspaceApi.switchCurrentNetwork('net-3')
      })
      expect(isSwitchedAway('net-1')).toBe(true)

      act(() => {
        routerNavigate(`/${WS}/networks/net-2`)
      })
      await settle()

      expect(isSwitchedAway('net-2')).toBe(false)
    })

    // The first upload to NDEx sets another network current after navigating,
    // and stays on the uploaded one because its load takes over
    it('is false when something other than an app changed the network', async () => {
      act(() => {
        useWorkspaceStore.getState().setCurrentNetworkId('net-2')
      })

      expect(isSwitchedAway('net-1')).toBe(false)
    })
  })

  it('ignores a request for a network that is not current', async () => {
    seedLoaded('net-1')
    seedSummaryOnly('net-2')
    useWorkspaceStore.getState().setCurrentNetworkId('net-1')
    renderAt(`/${WS}/networks/net-1`)

    act(() => {
      expect(requestNetworkLoad('net-2')).toBe(true)
    })
    await settle()
    await advance(1000)

    expect(seen.pathname).toBe(`/${WS}/networks/net-1`)
  })
})
