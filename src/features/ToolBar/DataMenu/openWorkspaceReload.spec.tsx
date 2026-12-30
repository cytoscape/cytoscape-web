import {
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AppShellBootContext } from '@/boot/steps/appShellBootContext'
import { runAppShellBoot } from '@/boot/steps/runAppShellBoot'
import { deleteDb, getWorkspaceFromDb, initializeDb } from '@/data/db'
import { useCredentialStore } from '@/data/hooks/stores/CredentialStore'
import { useMessageStore } from '@/data/hooks/stores/MessageStore'
import { useNetworkSummaryStore } from '@/data/hooks/stores/NetworkSummaryStore'
import { resumeWritesForTesting } from '@/data/hooks/stores/persistenceScheduler'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import { useLoadNetworkSummaries } from '@/data/hooks/useLoadNetworkSummaries'
import { createWorkspace } from '@/models/WorkspaceModel/impl/workspaceImpl'
import { LoadWorkspaceDialog } from './LoadWorkspaceDialog'

// Opening a workspace and the page load that follows, together: the dialog
// writes the new workspace to the database, and the next boot reads it along
// with the address the dialog left. Only NDEx, the login and the browser's
// navigation are replaced.

const OLD_NETWORK = 'old-network'
const NEW_NETWORKS = ['new-1', 'new-2']

const { mockSummaries, mockWorkspaces } = vi.hoisted(() => ({
  mockSummaries: vi.fn(),
  mockWorkspaces: vi.fn(),
}))
vi.mock('@/data/external-api/ndex', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchNdexSummaries: mockSummaries,
  fetchMyNdexWorkspaces: mockWorkspaces,
}))
vi.mock('@/app-api/event-bus/initEventBus', () => ({ initEventBus: vi.fn() }))
// Reads the current network ahead of the editor, which is not mounted here
vi.mock('@/data/prefetch/networkPrefetch', () => ({
  prefetchCyNetworkFromDb: vi.fn(),
}))
// Waits 300 ms for other tabs, which do not exist here
vi.mock('@/data/db/lifecycle', () => ({
  announceDatabaseReset: vi.fn(async () => () => {}),
}))

/** NDEx leaves out of its answer the networks the user cannot read. */
const ndexReturns = (readable: string[]): void => {
  mockSummaries.mockImplementation(async (ids: string | string[]) =>
    [ids]
      .flat()
      .filter((id) => readable.includes(id))
      .map((id) => ({ externalId: id, name: id, isNdex: true })),
  )
}

/** Open the workspace in the dialog. Returns the path the page then loads. */
const openWorkspace = async (path: string): Promise<string> => {
  let nextPath: string | undefined
  vi.stubGlobal('location', {
    ...window.location,
    pathname: path,
    reload: () => (nextPath = path),
    assign: (to: string) => (nextPath = to),
    replace: (to: string) => (nextPath = to),
  })
  const { unmount } = render(<LoadWorkspaceDialog open handleClose={vi.fn()} />)
  fireEvent.click(await screen.findByText('New workspace'))
  fireEvent.click(screen.getByTestId('load-workspace-open-button'))
  fireEvent.click(await screen.findByTestId('confirmation-dialog-confirm'))
  await waitFor(() => expect(nextPath).toBeDefined())
  unmount()
  return nextPath as string
}

/** What the next page load does with that path. */
const boot = async (path: string): Promise<void> => {
  // A new page: nothing in memory
  useWorkspaceStore.setState({ workspace: { ...createWorkspace(), id: '' } })
  useNetworkSummaryStore.setState({ summaries: {} })
  useMessageStore.setState({ messages: [] })
  resumeWritesForTesting()

  const ctx: AppShellBootContext = {
    search: new URLSearchParams(),
    networkIdParam: path.match(/\/networks\/([^/?#]+)/)?.[1],
    pathname: path,
    navigate: vi.fn(),
    loadNetworkSummaries: renderHook(() => useLoadNetworkSummaries()).result
      .current,
    appInstallAllowedOrigins: [],
  }
  await runAppShellBoot(ctx)
}

describe('the page load after opening a workspace from NDEx', () => {
  beforeEach(async () => {
    await deleteDb()
    await initializeDb()
    window.sessionStorage.clear()
    useCredentialStore.setState({ getToken: async () => 'token' })
    mockWorkspaces.mockResolvedValue([
      {
        workspaceId: 'new-ws',
        name: 'New workspace',
        networkIDs: NEW_NETWORKS,
        creationTime: 1000,
        modificationTime: 2000,
      },
    ])
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    resumeWritesForTesting()
  })

  it.each([
    ['signed in', [OLD_NETWORK, ...NEW_NETWORKS]],
    // Private networks are then missing from the answer of NDEx
    ['signed out, with private networks', [OLD_NETWORK]],
    ['with a local network on screen before', NEW_NETWORKS],
  ])(
    'keeps nothing of the previous workspace: %s',
    async (_label, readable) => {
      const path = await openWorkspace(`/old-ws/networks/${OLD_NETWORK}`)
      ndexReturns(readable)
      await boot(path)

      const { workspace } = useWorkspaceStore.getState()
      expect(workspace.id).toBe('new-ws')
      expect(workspace.networkIds).toEqual(NEW_NETWORKS)
      expect(workspace.currentNetworkId).toBe('new-1')
      expect((await getWorkspaceFromDb('new-ws')).networkIds).toEqual(
        NEW_NETWORKS,
      )
    },
  )

  it('keeps the opened workspace when NDEx does not answer about its networks', async () => {
    const path = await openWorkspace(`/old-ws/networks/${OLD_NETWORK}`)
    mockSummaries.mockRejectedValue(new Error('Network Error'))
    await boot(path)

    expect(useWorkspaceStore.getState().workspace.id).toBe('new-ws')
  })

  it('says so when networks of the workspace could not be loaded', async () => {
    const path = await openWorkspace('/old-ws/networks')
    ndexReturns([])
    await boot(path)

    expect(useMessageStore.getState().messages).toHaveLength(1)
  })
})
