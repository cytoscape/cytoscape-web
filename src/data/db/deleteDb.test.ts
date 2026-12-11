import { afterEach, describe, expect, it, vi } from 'vitest'

import { logDb } from '../../debug'
import { InstalledApp } from '../../models/AppModel/InstalledApp'
import { RootMenu } from '../../models/AppModel/RootMenu'
import { DB_NAME, deleteDb, getDb, initializeDb } from './index'
import {
  closeProfileDb,
  deleteProfileDb,
  getProfileSetting,
  MANIFEST_SOURCE_SETTING,
  PROFILE_DB_NAME,
  putInstalledApps,
  putProfileSetting,
  readInstalledApps,
} from './profileDb'

/**
 * `deleteDb` used to return a single boolean and wait forever.
 *
 * IndexedDB will not delete a database that still has open connections: it fires
 * `blocked` and waits, with no timeout of its own. A database reset hands
 * peers a 300ms grace period to let go (`src/data/db/lifecycle.ts`) and then
 * deletes regardless, so a peer whose main thread is busy — mid-parse of a large
 * network, say — leaves the delete waiting on it with nothing to bound the wait.
 * The reset dialog had no spinner and no error path, so the user saw nothing at
 * all.
 */

/** Open a plain IndexedDB connection that ignores `versionchange`. */
const openUncooperativeConnection = async (): Promise<IDBDatabase> =>
  await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    // Deliberately no onversionchange handler: Dexie installs one that closes
    // the connection, and this test needs a connection that does NOT release.
  })

afterEach(async () => {
  vi.restoreAllMocks()
  await deleteProfileDb()
})

describe('deleteDb', () => {
  it('reports a successful delete and leaves an open database behind', async () => {
    await initializeDb()

    expect(await deleteDb()).toBe('deleted')

    const db = await getDb()
    expect(db.isOpen()).toBe(true)
  })

  it('gives up with delete-blocked when another connection holds the database', async () => {
    await initializeDb()
    const blocker = await openUncooperativeConnection()
    const warn = vi.spyOn(logDb, 'warn')

    try {
      expect(await deleteDb({ timeoutMs: 50 })).toBe('delete-blocked')
      expect(
        warn.mock.calls.some((args) =>
          String(args[0]).includes('delete is blocked'),
        ),
        'the blocked event must be reported rather than swallowed',
      ).toBe(true)
    } finally {
      // Releasing the blocker lets the still-queued delete complete.
      blocker.close()
    }

    // The delete request stays queued in IndexedDB after we stop waiting for
    // it, which is exactly why the caller must not keep writing: it lands as
    // soon as the blocker lets go.
    await initializeDb()
  })
})

/**
 * Browser-level settings live in a second database so that no workspace reset
 * takes them along (#705, #849). `deleteDb` is what Load Workspace calls; only
 * Clear Local Cache deletes the profile database (`clearLocalCache.test.ts`).
 */
describe('deleteDb and the profile database', () => {
  it('leaves browser-level settings in place', async () => {
    await initializeDb()
    await putProfileSetting('llmQueryOptions', { provider: 'ollama' })

    expect(await deleteDb()).toBe('deleted')

    expect(await getProfileSetting('llmQueryOptions')).toEqual({
      provider: 'ollama',
    })
  })

  it('keeps dexie-observable out of the profile database', async () => {
    // `./index` has loaded dexie-observable by now, and it attaches itself to
    // every Dexie instance that does not opt out.
    await initializeDb()
    await putProfileSetting('k', 'v')
    closeProfileDb()

    const stores = await new Promise<string[]>((resolve, reject) => {
      const request = indexedDB.open(PROFILE_DB_NAME)
      request.onsuccess = () => {
        const names = Array.from(request.result.objectStoreNames)
        request.result.close()
        resolve(names)
      }
      request.onerror = () => reject(request.error)
    })

    // No `_changes` or `_syncNodes`: only the profile database's own stores
    expect(stores).toEqual(['installedApps', 'settings', 'styles'])
  })

  // #1026: Load Workspace calls deleteDb(). It must not uninstall anything.
  it('leaves installed client and service apps and the catalog source in place', async () => {
    await initializeDb()
    const apps: InstalledApp[] = [
      {
        type: 'client' as const,
        id: 'hello',
        entry: {
          id: 'hello',
          url: 'https://apps.cytoscape.org/web/hello/1.0.0/remoteEntry.js',
          author: 'Test',
        },
        status: 'inactive' as const,
        source: 'appstore' as const,
        installedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        type: 'service' as const,
        id: 'https://service.example.org/v1',
        metadata: {
          name: 'Service',
          version: '1.0.0',
          cyWebActions: [],
          cyWebMenuItem: { root: RootMenu.Apps, path: [] },
          author: null,
          citation: null,
          parameters: [],
        },
        source: 'appstore' as const,
        installedAt: '2026-12-01T00:00:00.000Z',
      },
    ]
    const source = { type: 'url', url: 'https://apps.example.org/apps.json' }
    await putInstalledApps(apps)
    await putProfileSetting(MANIFEST_SOURCE_SETTING, source)

    expect(await deleteDb()).toBe('deleted')

    expect(
      (await readInstalledApps()).sort((a, b) => a.type.localeCompare(b.type)),
    ).toEqual(apps)
    expect(await getProfileSetting(MANIFEST_SOURCE_SETTING)).toEqual(source)
  })
})
