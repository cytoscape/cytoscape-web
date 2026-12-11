import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { logDb, logModel } from '../../debug'
import { InstalledClientApp } from '../../models/AppModel/InstalledApp'
import { createWorkspace } from '../../models/WorkspaceModel/impl/workspaceImpl'
import {
  closeDb,
  currentVersion,
  DB_NAME,
  deleteDb,
  getDb,
  initializeDb,
  keepAppTablesThisSession,
} from './index'
import {
  appsMoveFailedAtBoot,
  moveAppsBeforeUpgrade,
  resetAppsMoveFailureForTesting,
} from './moveAppsToProfileDb'
import * as profileModule from './profileDb'
import {
  deleteProfileDb,
  getProfileSetting,
  MANIFEST_SOURCE_SETTING,
  putInstalledApp,
  readInstalledApps,
} from './profileDb'
import { openDatabaseForStartup } from './startupOpen'

const clientEntry = (id: string) => ({
  id,
  url: `https://apps.cytoscape.org/web/${id}/1.0.0/remoteEntry.js`,
  author: 'Test',
})

const serviceRow = (url: string) => ({
  url,
  name: `Service ${url}`,
  version: '1.0.0',
  cyWebActions: [],
  cyWebMenuItem: { root: 'Apps', path: [] },
  author: null,
  citation: null,
  parameters: [{ displayName: 'Threshold', type: 'text', value: '0.5' }],
})

const SOURCE = { type: 'url', url: 'https://apps.example.org/apps.json' }

/** Remove every trace of `cyweb-db`, so a test can lay down an old one. */
const noDatabase = async (): Promise<void> => {
  // deleteDb reopens the database at the current schema; close it first.
  await deleteDb()
  await closeDb()
  await Dexie.delete(DB_NAME)
}

/**
 * Lay down a `cyweb-db` as a v14 build (before #1026) left it: every v14
 * store, opened through the app itself so dexie-observable's stores are
 * there too, then the app data.
 */
const seedV14 = async (): Promise<void> => {
  await noDatabase()
  await keepAppTablesThisSession(true)
  await initializeDb()
  const db = await getDb()
  await db.table('workspace').put({
    ...createWorkspace(),
    id: 'ws-1',
    installedApps: [
      {
        entry: clientEntry('hello'),
        status: 'inactive',
        source: 'manifest',
        installedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        entry: clientEntry('mcode'),
        status: 'active',
        source: 'appstore',
        installedAt: '2026-02-01T00:00:00.000Z',
      },
      // Invalid: no entry URL. Skipped, never moved.
      { entry: { id: 'broken' }, status: 'active' },
    ],
  })
  await db.table('cyNetworks').put({ id: 'net-1' })
  await db
    .table('serviceApps')
    .put(serviceRow('https://service.example.org/v1'))
  await db.table('appSettings').put({ key: 'manifestSource', value: SOURCE })
  // A row of the legacy global table, which carries no URL. Not moved.
  await db.table('apps').put({ id: 'legacy', name: 'Legacy', status: 'active' })
  await closeDb()
  // Boot decides this for itself; start each scenario from the default.
  await keepAppTablesThisSession(false)
}

const storesOnDisk = async (): Promise<string[]> =>
  await new Promise<string[]>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME)
    request.onsuccess = () => {
      const names = [...request.result.objectStoreNames]
      request.result.close()
      resolve(names)
    }
    request.onerror = () => reject(request.error)
  })

describe('moving installed apps at boot (#1026)', () => {
  beforeEach(async () => {
    await deleteProfileDb()
    resetAppsMoveFailureForTesting()
    vi.spyOn(logModel, 'warn').mockImplementation(() => {})
    vi.spyOn(logDb, 'warn').mockImplementation(() => {})
    vi.spyOn(logDb, 'error').mockImplementation(() => {})
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await closeDb()
    await deleteProfileDb()
  })

  it('moves client apps, service apps and the manifest source, then the upgrade drops the old tables', async () => {
    await seedV14()

    expect(await openDatabaseForStartup()).toEqual({ kind: 'ok' })

    const records = await readInstalledApps()
    const clients = records.filter((r) => r.type === 'client')
    const services = records.filter((r) => r.type === 'service')
    expect(clients.map((r) => [r.id, r.status, r.source])).toEqual([
      ['hello', 'inactive', 'manifest'],
      ['mcode', 'active', 'appstore'],
    ])
    expect(services).toHaveLength(1)
    expect(services[0]).toMatchObject({
      id: 'https://service.example.org/v1',
      // Moved service apps carry the App Store mark (#1026).
      source: 'appstore',
      metadata: { name: 'Service https://service.example.org/v1' },
    })
    // The user's parameter values come along.
    expect(
      services[0].type === 'service' && services[0].metadata.parameters,
    ).toEqual([{ displayName: 'Threshold', type: 'text', value: '0.5' }])
    expect(await getProfileSetting(MANIFEST_SOURCE_SETTING)).toEqual(SOURCE)

    // The upgrade ran: the tables are gone, the field too, the rest is kept.
    const stores = await storesOnDisk()
    expect(stores).not.toContain('serviceApps')
    expect(stores).not.toContain('appSettings')
    expect(stores).not.toContain('apps')
    const db = await getDb()
    expect('installedApps' in (await db.workspace.get('ws-1'))).toBe(false)
    expect(await db.table('cyNetworks').get('net-1')).toMatchObject({
      id: 'net-1',
    })
    expect(appsMoveFailedAtBoot()).toBe(false)
  })

  it('reads nothing once the database is at v15', async () => {
    await seedV14()
    await openDatabaseForStartup()
    // The user changes an app after the move.
    const hello = (await readInstalledApps()).find((r) => r.id === 'hello')
    await putInstalledApp({
      ...(hello as InstalledClientApp),
      status: 'active',
    })
    await closeDb()
    const commit = vi.spyOn(profileModule, 'commitAppsMove')

    expect(await moveAppsBeforeUpgrade()).toBe('nothing-to-move')

    expect(commit).not.toHaveBeenCalled()
    const after = (await readInstalledApps()).find((r) => r.id === 'hello')
    expect(after?.type === 'client' && after.status).toBe('active')
  })

  it('moves again, adding only what is missing, when the upgrade did not happen', async () => {
    await seedV14()
    expect(await moveAppsBeforeUpgrade()).toBe('moved')
    const hello = (await readInstalledApps()).find((r) => r.id === 'hello')
    await putInstalledApp({
      ...(hello as InstalledClientApp),
      status: 'active',
    })

    expect(await moveAppsBeforeUpgrade()).toBe('moved')

    const after = (await readInstalledApps()).find((r) => r.id === 'hello')
    expect(after?.type === 'client' && after.status).toBe('active')
    expect(await readInstalledApps()).toHaveLength(3)
  })

  // Review on #1029: a copy that failed must not be followed by the upgrade
  // that drops what it could not copy.
  it('keeps the app tables at v14, and copies them at the next start, when the profile database refuses the apps', async () => {
    await seedV14()
    vi.spyOn(profileModule, 'commitAppsMove').mockRejectedValueOnce(
      new Error('QuotaExceededError'),
    )

    expect(await openDatabaseForStartup()).toEqual({ kind: 'ok' })

    expect(appsMoveFailedAtBoot()).toBe(true)
    expect((await getDb()).verno).toBe(14)
    expect(await storesOnDisk()).toEqual(
      expect.arrayContaining(['serviceApps', 'appSettings', 'apps']),
    )
    expect(
      (await (await getDb()).workspace.get('ws-1')).installedApps,
    ).toHaveLength(3)
    expect(await readInstalledApps()).toEqual([])

    // The next start: the profile database takes them, and the upgrade runs.
    await closeDb()
    resetAppsMoveFailureForTesting()

    expect(await openDatabaseForStartup()).toEqual({ kind: 'ok' })

    expect(appsMoveFailedAtBoot()).toBe(false)
    // The upgrade runs to the current schema (v15 dropped the app tables).
    expect((await getDb()).verno).toBe(currentVersion)
    expect(await storesOnDisk()).not.toContain('serviceApps')
    expect(await readInstalledApps()).toHaveLength(3)
    expect(await getProfileSetting(MANIFEST_SOURCE_SETTING)).toEqual(SOURCE)
  })

  it('keeps the app tables when they cannot be read', async () => {
    await seedV14()
    const read = vi
      .spyOn(Dexie.prototype, 'table')
      .mockImplementationOnce(() => {
        throw new Error('the old tables cannot be read')
      })
    const commit = vi.spyOn(profileModule, 'commitAppsMove')

    expect(await openDatabaseForStartup()).toEqual({ kind: 'ok' })

    expect(read).toHaveBeenCalled()
    expect(commit).not.toHaveBeenCalled()
    expect(appsMoveFailedAtBoot()).toBe(true)
    expect((await getDb()).verno).toBe(14)
    expect(await storesOnDisk()).toContain('serviceApps')
  })

  // Review on #1029: only "no such database" means a first visit.
  it('keeps the app tables when the old database fails to open', async () => {
    await seedV14()
    vi.spyOn(Dexie.prototype, 'open').mockRejectedValueOnce(
      new Error('UnknownError: a passing failure'),
    )

    expect(await openDatabaseForStartup()).toEqual({ kind: 'ok' })

    expect(appsMoveFailedAtBoot()).toBe(true)
    expect((await getDb()).verno).toBe(14)
    expect(await storesOnDisk()).toContain('serviceApps')
  })

  // Review on #1029: a failed delete must not reopen at v15 and drop them.
  it('keeps the app tables when a workspace reset fails to delete the database', async () => {
    await seedV14()
    vi.spyOn(profileModule, 'commitAppsMove').mockRejectedValueOnce(
      new Error('QuotaExceededError'),
    )
    await openDatabaseForStartup()
    vi.spyOn(Dexie.prototype, 'delete').mockRejectedValueOnce(
      new Error('the delete failed'),
    )

    expect(await deleteDb()).toBe('delete-failed')

    expect((await getDb()).verno).toBe(14)
    expect(await storesOnDisk()).toContain('serviceApps')

    // A delete that succeeds takes the tables with it, so v15 is safe.
    expect(await deleteDb()).toBe('deleted')
    // The upgrade runs to the current schema (v15 dropped the app tables).
    expect((await getDb()).verno).toBe(currentVersion)
  })

  it('does nothing on a first visit', async () => {
    await noDatabase()
    const commit = vi.spyOn(profileModule, 'commitAppsMove')

    expect(await openDatabaseForStartup()).toEqual({ kind: 'ok' })

    expect(commit).not.toHaveBeenCalled()
    expect(await readInstalledApps()).toEqual([])
  })

  it('does nothing for an old database that holds no apps', async () => {
    await noDatabase()
    const v14 = new Dexie(DB_NAME, { addons: [] })
    v14.version(14).stores({ workspace: 'id', serviceApps: 'url' })
    await v14.open()
    await v14.table('workspace').put({ ...createWorkspace(), id: 'ws-1' })
    v14.close()

    expect(await moveAppsBeforeUpgrade()).toBe('nothing-to-move')
  })
})
