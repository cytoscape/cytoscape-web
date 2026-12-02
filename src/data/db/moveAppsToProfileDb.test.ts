import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { logDb, logModel } from '../../debug'
import { InstalledClientApp } from '../../models/AppModel/InstalledApp'
import { createWorkspace } from '../../models/WorkspaceModel/impl/workspaceImpl'
import { closeDb, DB_NAME, deleteDb, getDb } from './index'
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

/** Lay down a `cyweb-db` as a v14 build (before #1026) left it. */
const seedV14 = async (): Promise<void> => {
  await noDatabase()
  const v14 = new Dexie(DB_NAME, { addons: [] })
  v14.version(14).stores({
    workspace: 'id',
    cyNetworks: 'id',
    apps: 'id',
    serviceApps: 'url',
    appSettings: 'key',
  })
  await v14.open()
  await v14.table('workspace').put({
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
  await v14.table('cyNetworks').put({ id: 'net-1' })
  await v14
    .table('serviceApps')
    .put(serviceRow('https://service.example.org/v1'))
  await v14.table('appSettings').put({ key: 'manifestSource', value: SOURCE })
  // A row of the legacy global table, which carries no URL. Not moved.
  await v14
    .table('apps')
    .put({ id: 'legacy', name: 'Legacy', status: 'active' })
  v14.close()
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
    expect(await db.table('cyNetworks').get('net-1')).toEqual({ id: 'net-1' })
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

  it('still opens the database, and reports the loss, when the profile database refuses the apps', async () => {
    await seedV14()
    vi.spyOn(profileModule, 'commitAppsMove').mockRejectedValueOnce(
      new Error('QuotaExceededError'),
    )

    expect(await openDatabaseForStartup()).toEqual({ kind: 'ok' })

    expect(appsMoveFailedAtBoot()).toBe(true)
    expect(await storesOnDisk()).not.toContain('serviceApps')
    expect(await readInstalledApps()).toEqual([])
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
