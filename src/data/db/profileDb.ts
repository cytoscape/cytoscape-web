import Dexie, { DexieOptions, Table as DxTable } from 'dexie'

import { logDb } from '../../debug'
import { currentDbScope, isInMemoryScope, profileDbNameFor } from './dbScope'
import { loadInMemoryBackend } from './inMemoryBackend'

/**
 * The browser-level database: settings that belong to this browser, not to a
 * workspace (#705, #849).
 *
 * `cyweb-db` is deleted whole by Load Workspace. Anything the user set up once
 * for this browser has to live somewhere that path does not reach, and that is
 * this database: `deleteDb()` never touches it. Only Clear Local Cache
 * (`clearLocalCache.ts`), which deletes everything Cytoscape Web stores,
 * deletes it.
 *
 * What does NOT belong here: secrets. IndexedDB is plaintext on disk and
 * readable by every script in the origin, with no expiry. API keys stay in
 * sessionStorage (see `features/LLMQuery/store/llmKeySession.ts`).
 *
 * This module deliberately does not import `./index`, is not opened during
 * boot, and does not write through `scheduleWrite`:
 *
 * - It opens on first use, and a failure is never fatal. Reads fall back to
 *   "not saved", so the caller's defaults apply.
 * - `suspendWritesUntilReload()` is a global switch a workspace reset flips.
 *   Routed through it, a setting saved after a reset would be dropped.
 */

// `cyweb-profile-db` for the editor, `cyweb-manual-profile-db` for the in-app
// manual, `cyweb-embed-profile-db` for the embed. Fixed for the life of the
// document: see dbScope.ts.
export const PROFILE_DB_NAME: string = profileDbNameFor(currentDbScope())
const IN_MEMORY: boolean = isInMemoryScope(currentDbScope())

// Adding a store needs a new version number, never an edit to one that has
// already run in any browser: Dexie does not re-run a version it has on disk.
export const profileDbVersion: number = 1

export const ProfileStoreNames = {
  // Key/value rows. A new setting is a new key, with no version bump.
  Settings: 'settings',
} as const

export type ProfileStoreNames =
  (typeof ProfileStoreNames)[keyof typeof ProfileStoreNames]

interface ProfileSettingRow {
  key: string
  value: unknown
}

class CyProfileDB extends Dexie {
  [ProfileStoreNames.Settings]!: DxTable<ProfileSettingRow, string>

  constructor(dbName: string, options: DexieOptions = { addons: [] }) {
    // `addons: []` keeps dexie-observable off this database. It registers
    // itself globally when `./index` loads, and would add its `_changes` and
    // `_syncNodes` stores and track every write for a cross-tab sync nothing
    // here subscribes to.
    super(dbName, { ...options, addons: [] })
    this.version(profileDbVersion).stores({
      [ProfileStoreNames.Settings]: 'key',
    })
  }
}

let profileDb: CyProfileDB | undefined
let suspendedUntilReload = false
let inMemoryOptionsPromise: Promise<DexieOptions> | undefined

const getProfileDexieOptions = async (): Promise<DexieOptions> => {
  if (!IN_MEMORY) {
    return { addons: [] }
  }
  if (inMemoryOptionsPromise === undefined) {
    inMemoryOptionsPromise = loadInMemoryBackend()
  }
  return inMemoryOptionsPromise
}

const getProfileDb = async (): Promise<CyProfileDB> => {
  if (suspendedUntilReload) {
    throw new Error(
      'The profile database is being deleted by Clear Local Cache; ' +
        'settings cannot be read or saved until the page reloads.',
    )
  }
  if (profileDb === undefined) {
    const options = await getProfileDexieOptions()
    if (suspendedUntilReload) {
      throw new Error(
        'The profile database is being deleted by Clear Local Cache; ' +
          'settings cannot be read or saved until the page reloads.',
      )
    }
    // Re-check after await in case a concurrent caller already created it.
    if (profileDb === undefined) {
      profileDb = new CyProfileDB(PROFILE_DB_NAME, options)
    }
  }
  return profileDb
}

/**
 * Refuse every profile read and write until the page reloads. Clear Local
 * Cache calls this before it deletes the database, in its own tab and in its
 * peers: `closeProfileDb()` alone would let the next `putProfileSetting` open,
 * and so re-create, the database the clear has just deleted.
 *
 * Separate from `suspendWritesUntilReload()` on purpose (see the header):
 * Load Workspace flips that one, and does not delete this database. A refused
 * write rejects like any failed write; a refused read is "not saved".
 */
export const suspendProfileWritesUntilReload = (): void => {
  suspendedUntilReload = true
  closeProfileDb()
}

export const resumeProfileWritesForTesting = (): void => {
  suspendedUntilReload = false
}

/**
 * Read one setting, or undefined when it was never saved. Rejects when the
 * database cannot be read, for a caller that must tell the two apart.
 *
 * The result is `unknown` on purpose. A stored row is input like any other:
 * the user can edit it, and it outlives the build that wrote it. Every caller
 * validates before use.
 */
export const readProfileSetting = async (key: string): Promise<unknown> => {
  const db = await getProfileDb()
  const row = await db[ProfileStoreNames.Settings].get(key)
  return row?.value
}

/**
 * Read one setting, or undefined when it was never saved or the database
 * cannot be read.
 */
export const getProfileSetting = async (key: string): Promise<unknown> => {
  try {
    return await readProfileSetting(key)
  } catch (e) {
    logDb.warn(`[getProfileSetting] Could not read setting "${key}"`, e)
    return undefined
  }
}

/** Save one setting. Rejects when the database cannot take the write. */
export const putProfileSetting = async (
  key: string,
  value: unknown,
): Promise<void> => {
  try {
    const db = await getProfileDb()
    await db[ProfileStoreNames.Settings].put({ key, value })
  } catch (e) {
    logDb.error(`[putProfileSetting] Could not save setting "${key}"`, e)
    throw e
  }
}

/** Remove one setting. Rejects when the database cannot take the write. */
export const deleteProfileSetting = async (key: string): Promise<void> => {
  try {
    const db = await getProfileDb()
    await db[ProfileStoreNames.Settings].delete(key)
  } catch (e) {
    logDb.error(`[deleteProfileSetting] Could not delete setting "${key}"`, e)
    throw e
  }
}

/** Close the connection. The next call opens a new one. */
export const closeProfileDb = (): void => {
  profileDb?.close()
  profileDb = undefined
}

/**
 * Delete the whole profile database, for tests that need to start clean. The
 * product deletes it only through Clear Local Cache (`clearLocalCache.ts`),
 * which deletes every Cytoscape Web database by name.
 */
export const deleteProfileDb = async (): Promise<void> => {
  closeProfileDb()
  const options = await getProfileDexieOptions()
  await new Dexie(PROFILE_DB_NAME, { ...options, addons: [] }).delete()
}
