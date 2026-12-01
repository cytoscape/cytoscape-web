import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { logApp, logDb } from '../../debug'
import { AppStatus } from '../../models/AppModel/AppStatus'
import { CyApp } from '../../models/AppModel/CyApp'
import { ServiceApp } from '../../models/AppModel/ServiceApp'
import {
  deleteDb,
  getAllAppsFromDb,
  getAllServiceAppsFromDb,
  getAppSettingFromDb,
  getWorkspaceFromDb,
  initializeDb,
  putAppSettingToDb,
  putAppToDb,
  putWorkspaceToDb,
  WORKSPACE_RESTORE_APP_NOTICE_KEY,
} from '../db'
vi.mock('../db', async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import('../db')
  return {
    ...actual,
    putAppSettingToDb: vi.fn(actual.putAppSettingToDb),
    putAppToDb: vi.fn(actual.putAppToDb),
    putWorkspaceToDb: vi.fn(actual.putWorkspaceToDb),
  }
})

// The cross-tab reset handshake sleeps PEER_CLOSE_GRACE_MS (300ms) waiting for
// peer tabs that do not exist under jsdom; that alone made this the slowest
// unit test file. The handshake has its own coverage in lifecycle.test.ts.
vi.mock('../db/lifecycle', () => ({
  announceDatabaseReset: vi.fn(async () => () => {}),
}))

import { RemoteWorkspace, useLoadWorkspace } from './useLoadWorkspace'

// Mock window.location.reload
const mockReload = vi.fn()
Object.defineProperty(window, 'location', {
  value: {
    reload: mockReload,
  },
  writable: true,
})

// Mock serviceFetcher
const mockServiceFetcher = vi.fn()
vi.mock('./stores/AppStore', () => ({
  serviceFetcher: (...args: any[]) => mockServiceFetcher(...args),
}))

const setupFreshDb = async () => {
  await deleteDb()
  await initializeDb()
}

const createCyApp = (
  id: string,
  status: AppStatus = AppStatus.Active,
): CyApp => {
  return {
    id,
    name: `App ${id}`,
    description: 'Test application',
    status,
  }
}

const createServiceApp = (url: string): ServiceApp => {
  return {
    url,
    name: `Service ${url}`,
    version: '1.0.0',
    author: 'Test Author',
    citation: 'Test Citation',
    cyWebActions: [],
    cyWebMenuItem: {
      root: 'Tools' as any,
      path: [
        {
          name: 'Test Service',
          gravity: 0,
        },
      ],
    },
    parameters: [],
  }
}

const createRemoteWorkspace = (
  workspaceId: string,
  activeApps: string[] = [],
  serviceApps: string[] = [],
): RemoteWorkspace => {
  return {
    workspaceId,
    name: `Workspace ${workspaceId}`,
    networkIDs: ['network-1', 'network-2'],
    modificationTime: new Date(),
    creationTime: new Date(),
    options: {
      currentNetwork: 'network-1',
      activeApps,
      serviceApps,
    },
  }
}

const createInstalledApp = (
  id: string,
  status: AppStatus,
  url = `https://apps.cytoscape.org/web/${id}/1.0.0/remoteEntry.js`,
): any => ({
  entry: { id, url, author: 'Test', name: `App ${id}`, version: '1.0.0' },
  status,
  source: 'appstore',
  installedAt: '2026-06-01T00:00:00.000Z',
})

const createRemoteWorkspaceWithInstalled = (
  workspaceId: string,
  installedApps: any[],
  activeApps: string[] = [],
): RemoteWorkspace => ({
  workspaceId,
  name: `Workspace ${workspaceId}`,
  networkIDs: ['network-1'],
  modificationTime: new Date(),
  creationTime: new Date(),
  options: {
    currentNetwork: 'network-1',
    activeApps,
    serviceApps: [],
    installedApps,
  },
})

const ALLOWED = ['https://apps.cytoscape.org']

describe('useLoadWorkspace', () => {
  beforeEach(async () => {
    await setupFreshDb()
    mockReload.mockClear()
    mockServiceFetcher.mockClear()
    vi.mocked(putAppSettingToDb).mockClear()
    vi.mocked(putWorkspaceToDb).mockClear()
  })

  it('should clear database and write workspace', async () => {
    const loadWorkspace = useLoadWorkspace()
    const workspace = createRemoteWorkspace('workspace-1')

    await loadWorkspace(workspace, {}, {})

    const savedWorkspace = await getWorkspaceFromDb('workspace-1')
    expect(savedWorkspace).toBeDefined()
    expect(savedWorkspace.id).toBe('workspace-1')
    expect(savedWorkspace.name).toBe('Workspace workspace-1')
    expect(savedWorkspace.isRemote).toBe(true)
    expect(savedWorkspace.networkIds).toEqual(['network-1', 'network-2'])
    expect(savedWorkspace.currentNetworkId).toBe('network-1')
  })

  it('should update app statuses in database', async () => {
    // Setup: Add apps to DB
    const app1 = createCyApp('app-1', AppStatus.Active)
    const app2 = createCyApp('app-2', AppStatus.Inactive)
    await putAppToDb(app1)
    await putAppToDb(app2)

    const loadWorkspace = useLoadWorkspace()
    const workspace = createRemoteWorkspace('workspace-1', ['app-1', 'app-2'])

    // Current apps: app-1 is active, app-2 is inactive
    const currentApps = {
      'app-1': app1,
      'app-2': app2,
    }

    await loadWorkspace(workspace, currentApps, {})

    // Check app statuses in DB
    const dbApp1 = await getAllAppsFromDb()
    const app1InDb = dbApp1.find((app) => app.id === 'app-1')
    const app2InDb = dbApp1.find((app) => app.id === 'app-2')

    expect(app1InDb?.status).toBe(AppStatus.Active)
    expect(app2InDb?.status).toBe(AppStatus.Active) // Should be activated
  })

  it('should deactivate apps not in workspace activeApps list', async () => {
    const app1 = createCyApp('app-1', AppStatus.Active)
    const app2 = createCyApp('app-2', AppStatus.Active)
    await putAppToDb(app1)
    await putAppToDb(app2)

    const loadWorkspace = useLoadWorkspace()
    const workspace = createRemoteWorkspace('workspace-1', ['app-1']) // Only app-1 should be active

    const currentApps = {
      'app-1': app1,
      'app-2': app2,
    }

    await loadWorkspace(workspace, currentApps, {})

    const dbApps = await getAllAppsFromDb()
    const app1InDb = dbApps.find((app) => app.id === 'app-1')
    const app2InDb = dbApps.find((app) => app.id === 'app-2')

    expect(app1InDb?.status).toBe(AppStatus.Active)
    expect(app2InDb?.status).toBe(AppStatus.Inactive) // Should be deactivated
  })

  it('should add new apps to database if they exist in currentApps', async () => {
    const loadWorkspace = useLoadWorkspace()
    const workspace = createRemoteWorkspace('workspace-1', ['app-1'])

    const currentApps = {
      'app-1': createCyApp('app-1', AppStatus.Active),
    }

    await loadWorkspace(workspace, currentApps, {})

    const dbApps = await getAllAppsFromDb()
    expect(dbApps).toHaveLength(1)
    expect(dbApps[0].id).toBe('app-1')
    expect(dbApps[0].status).toBe(AppStatus.Active)
  })

  it('should only add service apps that are in workspace list', async () => {
    const serviceApp1 = createServiceApp('https://service1.com')
    const serviceApp2 = createServiceApp('https://service2.com')

    const loadWorkspace = useLoadWorkspace()
    const workspace = createRemoteWorkspace(
      'workspace-1',
      [],
      ['https://service1.com'],
    )

    // Provide both in currentServiceApps - only serviceApp1 should be added since it's in workspace
    // The logic prefers store data over fetching, so serviceApp1 will be added from currentServiceApps
    const currentServiceApps = {
      'https://service1.com': serviceApp1,
      'https://service2.com': serviceApp2,
    }

    await loadWorkspace(workspace, {}, currentServiceApps)

    // After deleteDb() and import, only serviceApp1 should be in DB (from workspace list)
    // serviceApp2 should not be added because it's not in the workspace list
    const dbServiceApps = await getAllServiceAppsFromDb()
    expect(dbServiceApps).toHaveLength(1)
    expect(dbServiceApps[0].url).toBe('https://service1.com')
  })

  it('should fetch and add new service apps from workspace list', async () => {
    const newServiceApp = createServiceApp('https://newservice.com')
    mockServiceFetcher.mockResolvedValue(newServiceApp)

    const loadWorkspace = useLoadWorkspace()
    const workspace = createRemoteWorkspace(
      'workspace-1',
      [],
      ['https://newservice.com'],
    )

    await loadWorkspace(workspace, {}, {})

    expect(mockServiceFetcher).toHaveBeenCalledWith('https://newservice.com')
    const dbServiceApps = await getAllServiceAppsFromDb()
    expect(dbServiceApps).toHaveLength(1)
    expect(dbServiceApps[0].url).toBe('https://newservice.com')
  })

  it('should handle service app fetch errors gracefully', async () => {
    mockServiceFetcher.mockRejectedValue(new Error('Failed to fetch'))

    const loadWorkspace = useLoadWorkspace()
    const workspace = createRemoteWorkspace(
      'workspace-1',
      [],
      ['https://failingservice.com'],
    )

    // Should not throw
    await expect(loadWorkspace(workspace, {}, {})).resolves.not.toThrow()

    // Workspace should still be saved
    const savedWorkspace = await getWorkspaceFromDb('workspace-1')
    expect(savedWorkspace).toBeDefined()
  })

  it('should continue with workspace write even if app updates fail', async () => {
    // Mock putAppToDb to fail
    vi.mocked(putAppToDb).mockRejectedValueOnce(new Error('DB error'))

    const loadWorkspace = useLoadWorkspace()
    const workspace = createRemoteWorkspace('workspace-1', ['app-1'])

    const currentApps = {
      'app-1': createCyApp('app-1'),
    }

    // Should not throw
    await expect(
      loadWorkspace(workspace, currentApps, {}),
    ).resolves.not.toThrow()

    // Workspace should still be saved
    const savedWorkspace = await getWorkspaceFromDb('workspace-1')
    expect(savedWorkspace).toBeDefined()

    vi.restoreAllMocks()
  })

  it('should complete successfully without errors', async () => {
    const loadWorkspace = useLoadWorkspace()
    const workspace = createRemoteWorkspace('workspace-1')

    // Should not throw
    await expect(loadWorkspace(workspace, {}, {})).resolves.not.toThrow()

    // Workspace should be saved
    const savedWorkspace = await getWorkspaceFromDb('workspace-1')
    expect(savedWorkspace).toBeDefined()
  })

  it('should handle workspace with no options', async () => {
    const loadWorkspace = useLoadWorkspace()
    const workspace: RemoteWorkspace = {
      workspaceId: 'workspace-1',
      name: 'Workspace 1',
      networkIDs: [],
      modificationTime: new Date(),
      creationTime: new Date(),
    }

    await loadWorkspace(workspace, {}, {})

    const savedWorkspace = await getWorkspaceFromDb('workspace-1')
    expect(savedWorkspace).toBeDefined()
    expect(savedWorkspace.currentNetworkId).toBe('')
  })

  it('should use custom service fetcher when provided', async () => {
    const customFetcher = vi
      .fn()
      .mockResolvedValue(createServiceApp('https://custom.com'))
    const loadWorkspace = useLoadWorkspace(customFetcher)
    const workspace = createRemoteWorkspace(
      'workspace-1',
      [],
      ['https://custom.com'],
    )

    await loadWorkspace(workspace, {}, {})

    expect(customFetcher).toHaveBeenCalledWith('https://custom.com')
    expect(mockServiceFetcher).not.toHaveBeenCalled()
  })

  describe('installedApps (snapshot restore)', () => {
    it('imports an allow-listed active app keeping Active status, as snapshot', async () => {
      const loadWorkspace = useLoadWorkspace()
      const workspace = createRemoteWorkspaceWithInstalled('ws-i', [
        createInstalledApp('hello', AppStatus.Active),
      ])

      await loadWorkspace(workspace, {}, {}, ALLOWED)

      const saved = await getWorkspaceFromDb('ws-i')
      expect(saved.installedApps).toHaveLength(1)
      expect(saved.installedApps?.[0].entry.id).toBe('hello')
      expect(saved.installedApps?.[0].status).toBe(AppStatus.Active)
      expect(saved.installedApps?.[0].source).toBe('snapshot')
    })

    it('imports a non-allow-listed app as inactive', async () => {
      const loadWorkspace = useLoadWorkspace()
      const workspace = createRemoteWorkspaceWithInstalled('ws-i', [
        createInstalledApp(
          'evil',
          AppStatus.Active,
          'https://evil.example.com/remoteEntry.js',
        ),
      ])

      await loadWorkspace(workspace, {}, {}, ALLOWED)

      const saved = await getWorkspaceFromDb('ws-i')
      expect(saved.installedApps).toHaveLength(1)
      expect(saved.installedApps?.[0].status).toBe(AppStatus.Inactive)
    })

    it('skips an invalid installed app entry', async () => {
      const loadWorkspace = useLoadWorkspace()
      const bad = {
        entry: { id: '123-invalid', url: 'not-a-url', author: 'x' },
        status: AppStatus.Active,
        source: 'appstore',
        installedAt: '2026-06-01T00:00:00.000Z',
      }
      const workspace = createRemoteWorkspaceWithInstalled('ws-i', [
        bad,
        createInstalledApp('ok', AppStatus.Inactive),
      ])

      await loadWorkspace(workspace, {}, {}, ALLOWED)

      const saved = await getWorkspaceFromDb('ws-i')
      expect(saved.installedApps).toHaveLength(1)
      expect(saved.installedApps?.[0].entry.id).toBe('ok')
    })

    it('skips the legacy activeApps path when installedApps is present', async () => {
      // loadWorkspace clears the DB first, so the legacy record is supplied via
      // currentApps. With installedApps present, the legacy path is skipped, so
      // nothing is written to the apps table.
      const loadWorkspace = useLoadWorkspace()
      const workspace = createRemoteWorkspaceWithInstalled(
        'ws-i',
        [createInstalledApp('hello', AppStatus.Active)],
        ['legacy'], // activeApps — ignored because installedApps is present
      )

      await loadWorkspace(
        workspace,
        { legacy: createCyApp('legacy', AppStatus.Inactive) },
        {},
        ALLOWED,
      )

      const dbApps = await getAllAppsFromDb()
      expect(dbApps.find((a) => a.id === 'legacy')).toBeUndefined()
    })

    it('keeps the legacy activeApps behavior when installedApps is absent', async () => {
      const loadWorkspace = useLoadWorkspace()
      const workspace = createRemoteWorkspace('ws-legacy', ['legacy'])

      await loadWorkspace(
        workspace,
        { legacy: createCyApp('legacy', AppStatus.Inactive) },
        {},
        ALLOWED,
      )

      const dbApps = await getAllAppsFromDb()
      const legacy = dbApps.find((a) => a.id === 'legacy')
      expect(legacy?.status).toBe(AppStatus.Active) // activated via activeApps
    })

    it('records a notice when active apps are turned off or invalid entries are skipped', async () => {
      const loadWorkspace = useLoadWorkspace()
      const incompatible = {
        entry: {
          id: 'future',
          url: 'https://apps.cytoscape.org/web/future/1.0.0/remoteEntry.js',
          author: 'Test',
          name: 'Future App',
          version: '1.0.0',
          compatibleHostVersions: '>=999.0.0',
        },
        status: AppStatus.Active,
        source: 'appstore',
        installedAt: '2026-06-01T00:00:00.000Z',
      }
      const badWithName = {
        entry: { id: '123-bad', name: 'Broken App', url: 'not-a-url' },
        status: AppStatus.Active,
        source: 'appstore',
      }
      const badUnnamed = {
        entry: { url: 'not-a-url' },
        status: AppStatus.Active,
        source: 'appstore',
      }
      const workspace = createRemoteWorkspaceWithInstalled('ws-notice', [
        createInstalledApp(
          'evil',
          AppStatus.Active,
          'https://evil.example.com/remoteEntry.js',
        ),
        incompatible,
        badWithName,
        badUnnamed,
      ])

      await loadWorkspace(workspace, {}, {}, ALLOWED)

      expect(
        await getAppSettingFromDb(WORKSPACE_RESTORE_APP_NOTICE_KEY),
      ).toEqual([
        { name: 'App evil', reason: 'origin-blocked' },
        { name: 'Future App', reason: 'incompatible-host' },
        { name: 'Broken App', reason: 'invalid' },
        { name: 'invalid app', reason: 'invalid' },
      ])
    })

    it('does not record a notice for apps that were already inactive or allowed', async () => {
      const loadWorkspace = useLoadWorkspace()
      const workspace = createRemoteWorkspaceWithInstalled('ws-quiet', [
        createInstalledApp('ok', AppStatus.Active),
        createInstalledApp(
          'alreadyOffEvil',
          AppStatus.Inactive,
          'https://evil.example.com/remoteEntry.js',
        ),
        {
          entry: {
            id: 'alreadyOffFuture',
            url: 'https://apps.cytoscape.org/web/future/1.0.0/remoteEntry.js',
            author: 'Test',
            name: 'Future Off',
            version: '1.0.0',
            compatibleHostVersions: '>=999.0.0',
          },
          status: AppStatus.Inactive,
          source: 'appstore',
          installedAt: '2026-06-01T00:00:00.000Z',
        },
      ])

      await loadWorkspace(workspace, {}, {}, ALLOWED)

      expect(
        await getAppSettingFromDb(WORKSPACE_RESTORE_APP_NOTICE_KEY),
      ).toBeUndefined()
    })

    it('succeeds and logs when saving the restore notice fails', async () => {
      const dbError = new Error('notice write failed')
      vi.mocked(putAppSettingToDb).mockRejectedValueOnce(dbError)
      const errorSpy = vi
        .spyOn(logDb, 'error')
        .mockImplementation(() => undefined)
      const loadWorkspace = useLoadWorkspace()
      const workspace = createRemoteWorkspaceWithInstalled('ws-notice-fail', [
        createInstalledApp(
          'evil',
          AppStatus.Active,
          'https://evil.example.com/remoteEntry.js',
        ),
      ])

      try {
        await expect(
          loadWorkspace(workspace, {}, {}, ALLOWED),
        ).resolves.toBeUndefined()
        expect(putWorkspaceToDb).toHaveBeenCalledTimes(1)
        expect(errorSpy).toHaveBeenCalledWith(
          '[loadWorkspace] Failed to save restore notice',
          dbError,
        )
      } finally {
        errorSpy.mockRestore()
      }
    })
  })
  describe('installedApps from localhost (opted-in deployment)', () => {
    const DEV1 = 'https://dev1.ndexbio.org'
    const LOCAL_APP = 'http://localhost:6000/remoteEntry.js'

    // The module-level location stub carries only `reload`, so hostname and
    // origin are undefined by default — which is already "not localhost, no
    // opt-in", the production shape.
    const serveFrom = (origin?: string): void => {
      const loc = window.location as unknown as Record<string, unknown>
      loc.origin = origin
      loc.hostname = origin === undefined ? undefined : new URL(origin).hostname
    }

    afterEach(() => serveFrom(undefined))

    it('keeps a localhost app Active when this deployment opted in', async () => {
      serveFrom(DEV1)
      const loadWorkspace = useLoadWorkspace()
      const workspace = createRemoteWorkspaceWithInstalled('ws-local', [
        createInstalledApp('devapp', AppStatus.Active, LOCAL_APP),
      ])

      await loadWorkspace(workspace, {}, {}, ALLOWED, DEV1)

      const saved = await getWorkspaceFromDb('ws-local')
      expect(saved.installedApps?.[0].status).toBe(AppStatus.Active)
    })

    // Workspaces travel between hosts through NDEx, so this is not a corner
    // case: a developer's saved workspace opened anywhere else must degrade,
    // and must say why.
    it('imports it inactive on a deployment that did not opt in, naming the reason', async () => {
      serveFrom('https://web.cytoscape.org')
      const warn = vi.spyOn(logApp, 'warn').mockImplementation(() => undefined)
      const loadWorkspace = useLoadWorkspace()
      const workspace = createRemoteWorkspaceWithInstalled('ws-local', [
        createInstalledApp('devapp', AppStatus.Active, LOCAL_APP),
      ])

      await loadWorkspace(workspace, {}, {}, ALLOWED)

      const saved = await getWorkspaceFromDb('ws-local')
      expect(saved.installedApps?.[0].status).toBe(AppStatus.Inactive)
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('origin is not allow-listed'),
      )
      warn.mockRestore()
    })

    it('does nothing when the committed dev1 value reaches another deployment', async () => {
      serveFrom('https://web.cytoscape.org')
      const loadWorkspace = useLoadWorkspace()
      const workspace = createRemoteWorkspaceWithInstalled('ws-local', [
        createInstalledApp('devapp', AppStatus.Active, LOCAL_APP),
      ])

      await loadWorkspace(workspace, {}, {}, ALLOWED, DEV1)

      const saved = await getWorkspaceFromDb('ws-local')
      expect(saved.installedApps?.[0].status).toBe(AppStatus.Inactive)
    })
  })
})
