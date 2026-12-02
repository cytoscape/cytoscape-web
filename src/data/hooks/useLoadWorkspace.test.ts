import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AppStatus } from '../../models/AppModel/AppStatus'
import {
  InstalledClientApp,
  InstalledServiceApp,
} from '../../models/AppModel/InstalledApp'
import { deleteDb, getWorkspaceFromDb, initializeDb } from '../db'
import {
  deleteProfileDb,
  getProfileSetting,
  MANIFEST_SOURCE_SETTING,
  putInstalledApps,
  putProfileSetting,
  readInstalledApps,
} from '../db/profileDb'

// The cross-tab reset handshake sleeps PEER_CLOSE_GRACE_MS (300ms) waiting for
// peer tabs that do not exist under jsdom; that alone made this the slowest
// unit test file. The handshake has its own coverage in lifecycle.test.ts.
vi.mock('../db/lifecycle', () => ({
  announceDatabaseReset: vi.fn(async () => () => {}),
}))

import { RemoteWorkspace, useLoadWorkspace } from './useLoadWorkspace'

const setupFreshDb = async () => {
  await deleteDb()
  await initializeDb()
}

const clientApp = (id: string, status: AppStatus): InstalledClientApp => ({
  type: 'client',
  id,
  entry: {
    id,
    url: `https://apps.cytoscape.org/web/${id}/1.0.0/remoteEntry.js`,
    author: 'Test',
    name: `App ${id}`,
    version: '1.0.0',
  },
  status,
  source: 'appstore',
  installedAt: '2026-06-01T00:00:00.000Z',
})

const serviceApp = (url: string): InstalledServiceApp => ({
  type: 'service',
  id: url,
  metadata: {
    name: `Service ${url}`,
    version: '1.0.0',
    author: 'Test Author',
    citation: null,
    cyWebActions: [],
    cyWebMenuItem: { root: 'Apps', path: [] },
    parameters: [],
  },
  source: 'appstore',
  installedAt: '2026-06-01T00:00:00.000Z',
})

/**
 * A workspace as NDEx returns it. `options` is untyped JSON: a workspace
 * saved before #1026 also carries `activeApps`, `serviceApps` and
 * `installedApps`, which `RemoteWorkspace` no longer names.
 */
const remoteWorkspace = (
  workspaceId: string,
  options: Record<string, unknown> = { currentNetwork: 'network-1' },
): RemoteWorkspace => ({
  workspaceId,
  name: `Workspace ${workspaceId}`,
  networkIDs: ['network-1', 'network-2'],
  modificationTime: new Date(),
  creationTime: new Date(),
  options: options as RemoteWorkspace['options'],
})

/** The installed apps, in a stable order for comparison. */
const installedNow = async () =>
  (await readInstalledApps()).sort((a, b) =>
    `${a.type}${a.id}`.localeCompare(`${b.type}${b.id}`),
  )

describe('useLoadWorkspace', () => {
  const fetchSpy = vi.fn()

  beforeEach(async () => {
    await setupFreshDb()
    await deleteProfileDb()
    vi.stubGlobal('fetch', fetchSpy)
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    fetchSpy.mockReset()
    await deleteProfileDb()
  })

  it('clears the database and writes the workspace', async () => {
    const loadWorkspace = useLoadWorkspace()

    await loadWorkspace(remoteWorkspace('workspace-1'))

    const savedWorkspace = await getWorkspaceFromDb('workspace-1')
    expect(savedWorkspace.id).toBe('workspace-1')
    expect(savedWorkspace.name).toBe('Workspace workspace-1')
    expect(savedWorkspace.isRemote).toBe(true)
    expect(savedWorkspace.networkIds).toEqual(['network-1', 'network-2'])
    expect(savedWorkspace.currentNetworkId).toBe('network-1')
  })

  it('handles a workspace with no options', async () => {
    const loadWorkspace = useLoadWorkspace()
    const workspace: RemoteWorkspace = {
      workspaceId: 'workspace-1',
      name: 'Workspace 1',
      networkIDs: [],
      modificationTime: new Date(),
      creationTime: new Date(),
    }

    await loadWorkspace(workspace)

    const savedWorkspace = await getWorkspaceFromDb('workspace-1')
    expect(savedWorkspace.currentNetworkId).toBe('')
  })

  // #1026: installs and on/off states belong to this browser. A workspace
  // from NDEx is untrusted input and must not change them.
  describe('installed apps', () => {
    it('leaves installs and on/off states as they were, whatever the remote options list', async () => {
      const before = [
        clientApp('kept', AppStatus.Active),
        clientApp('off', AppStatus.Inactive),
        serviceApp('https://service.example.org/kept'),
      ]
      await putInstalledApps(before)
      const loadWorkspace = useLoadWorkspace()

      await loadWorkspace(
        remoteWorkspace('workspace-1', {
          currentNetwork: 'network-1',
          // Turns 'off' on and 'kept' off, adds 'remote', and lists another
          // service while leaving out the one installed here.
          activeApps: ['off', 'remote'],
          serviceApps: ['https://attacker.example.org/service'],
          installedApps: [
            {
              ...clientApp('remote', AppStatus.Active),
              entry: {
                id: 'remote',
                url: 'https://attacker.example.org/remoteEntry.js',
                author: 'x',
              },
            },
            { ...clientApp('kept', AppStatus.Inactive) },
          ],
        }),
      )

      expect(await installedNow()).toEqual(
        [...before].sort((a, b) =>
          `${a.type}${a.id}`.localeCompare(`${b.type}${b.id}`),
        ),
      )
      // Not even fetched: nothing from the remote lists is acted on.
      expect(fetchSpy).not.toHaveBeenCalled()
    })

    it('installs nothing in a browser that has no apps', async () => {
      const loadWorkspace = useLoadWorkspace()

      await loadWorkspace(
        remoteWorkspace('workspace-1', {
          activeApps: ['a'],
          serviceApps: ['https://service.example.org/v1'],
          installedApps: [clientApp('a', AppStatus.Active)],
        }),
      )

      expect(await readInstalledApps()).toEqual([])
      expect(fetchSpy).not.toHaveBeenCalled()
    })

    it('keeps the App Manager catalog source', async () => {
      const source = { type: 'url', url: 'https://apps.example.org/apps.json' }
      await putProfileSetting(MANIFEST_SOURCE_SETTING, source)
      const loadWorkspace = useLoadWorkspace()

      await loadWorkspace(remoteWorkspace('workspace-1'))

      expect(await getProfileSetting(MANIFEST_SOURCE_SETTING)).toEqual(source)
    })
  })
})
