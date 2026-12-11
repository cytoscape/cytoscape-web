import Dexie, { DexieOptions, Table as DxTable } from 'dexie'

import { logDb } from '../../debug'
import {
  InstalledApp,
  InstalledAppType,
  InstalledServiceApp,
} from '../../models/AppModel/InstalledApp'
import { parseInstalledApps } from '../../models/AppModel/impl/installedAppRecord'
import { ServiceMetadata } from '../../models/AppModel/ServiceMetadata'
import { IdType } from '../../models/IdType'
import { SharedStyle } from '../../models/VisualStyleModel'
import { isFavoriteStyle } from '../../models/VisualStyleModel/impl/sharedStyleImpl'
import { currentDbScope, isInMemoryScope, profileDbNameFor } from './dbScope'
import { loadInMemoryBackend } from './inMemoryBackend'
import { toPlainObject } from './serialization/immerSerialization'
import {
  rowToSharedStyle,
  SharedStyleRow,
  sharedStyleToRow,
} from './serialization/sharedStyleRows'

/**
 * The browser-level database: settings, installed apps and edited built-in
 * styles that belong to this browser, not to a workspace (#705, #849, #1026,
 * #1071).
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
//
// - 1: `settings` (#849)
// - 2: `installedApps` (#1026). v1.1.1 and every `development` deploy since
//   #849 shipped version 1, and Dexie 3 does not create a store added to a
//   version a browser already has on disk.
// - 3: `styles` (#1071). Every `development` deploy since #1026 has version 2.
export const profileDbVersion: number = 3

export const ProfileStoreNames = {
  // Key/value rows. A new setting is a new key, with no version bump.
  Settings: 'settings',
  // Client and service apps installed in this browser, one record type keyed
  // by `[type+id]` (`InstalledApp`).
  InstalledApps: 'installedApps',
  // One `SharedStyleRow` per style id: edited built-in styles (presets), kept
  // only while the preset differs from what it ships with (#1071), and the
  // user's favorite styles (#1070). Open Workspace from NDEx deletes
  // `cyweb-db`, so styles stored there are lost with every workspace loaded.
  Styles: 'styles',
} as const

export type ProfileStoreNames =
  (typeof ProfileStoreNames)[keyof typeof ProfileStoreNames]

interface ProfileSettingRow {
  key: string
  value: unknown
}

/** The settings key of the App Manager's catalog source (`ManifestSource`). */
export const MANIFEST_SOURCE_SETTING = 'manifestSource'

class CyProfileDB extends Dexie {
  [ProfileStoreNames.Settings]!: DxTable<ProfileSettingRow, string>;
  [ProfileStoreNames.InstalledApps]!: DxTable<
    InstalledApp,
    [InstalledAppType, string]
  >;
  [ProfileStoreNames.Styles]!: DxTable<SharedStyleRow, IdType>

  constructor(dbName: string, options: DexieOptions = { addons: [] }) {
    // `addons: []` keeps dexie-observable off this database. It registers
    // itself globally when `./index` loads, and would add its `_changes` and
    // `_syncNodes` stores and track every write for a cross-tab sync nothing
    // here subscribes to.
    super(dbName, { ...options, addons: [] })
    this.version(1).stores({
      [ProfileStoreNames.Settings]: 'key',
    })
    this.version(2).stores({
      [ProfileStoreNames.Settings]: 'key',
      [ProfileStoreNames.InstalledApps]: '[type+id], type',
    })
    this.version(3).stores({
      [ProfileStoreNames.Settings]: 'key',
      [ProfileStoreNames.InstalledApps]: '[type+id], type',
      [ProfileStoreNames.Styles]: 'id',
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

/**
 * Read every installed app, client and service. Rejects when the database
 * cannot be read, so the caller can tell "nothing installed" from "could not
 * read": the App Manager must not write over records it could not see.
 *
 * Rows are validated, never cast: an invalid one is skipped and logged.
 */
export const readInstalledApps = async (): Promise<InstalledApp[]> => {
  const db = await getProfileDb()
  const rows: unknown[] = await db[ProfileStoreNames.InstalledApps].toArray()
  return parseInstalledApps(rows, PROFILE_DB_NAME)
}

/** Save one installed app, replacing the record with the same key. */
export const putInstalledApp = async (record: InstalledApp): Promise<void> => {
  try {
    const db = await getProfileDb()
    await db[ProfileStoreNames.InstalledApps].put(toPlainObject(record))
  } catch (e) {
    logDb.error(
      `[putInstalledApp] Could not save ${record.type} app "${record.id}"`,
      e,
    )
    throw e
  }
}

/**
 * Save several installed apps, adding or replacing by key and removing
 * nothing. Snapshot import merges with this.
 */
export const putInstalledApps = async (
  records: readonly InstalledApp[],
): Promise<void> => {
  if (records.length === 0) return
  try {
    const db = await getProfileDb()
    await db[ProfileStoreNames.InstalledApps].bulkPut(
      records.map((record) => toPlainObject(record)),
    )
  } catch (e) {
    logDb.error('[putInstalledApps] Could not save installed apps', e)
    throw e
  }
}

/** Remove one installed app. Rejects when the database cannot take it. */
export const deleteInstalledApp = async (
  type: InstalledAppType,
  id: string,
): Promise<void> => {
  try {
    const db = await getProfileDb()
    await db[ProfileStoreNames.InstalledApps].delete([type, id])
  } catch (e) {
    logDb.error(`[deleteInstalledApp] Could not delete ${type} app "${id}"`, e)
    throw e
  }
}

/**
 * Save a service app's metadata, keeping the provenance and install time of
 * the record already stored under its URL. A new record is marked
 * `appstore`, installed now.
 *
 * @returns the record as saved
 */
export const saveInstalledServiceApp = async (
  url: string,
  metadata: ServiceMetadata,
): Promise<InstalledServiceApp> => {
  try {
    const db = await getProfileDb()
    const table = db[ProfileStoreNames.InstalledApps]
    return await db.transaction('rw', table, async () => {
      const existing: unknown = await table.get([InstalledAppType.Service, url])
      const [kept] = parseInstalledApps(
        existing === undefined ? [] : [existing],
        PROFILE_DB_NAME,
      )
      const record: InstalledServiceApp = {
        type: InstalledAppType.Service,
        id: url,
        metadata: toPlainObject(metadata),
        source: kept?.source ?? 'appstore',
        installedAt: kept?.installedAt ?? new Date().toISOString(),
      }
      await table.put(record)
      return record
    })
  } catch (e) {
    logDb.error(`[saveInstalledServiceApp] Could not save service "${url}"`, e)
    throw e
  }
}

/**
 * Write the installed apps moved out of an older `cyweb-db` (#1026), and the
 * settings moved with them, in one transaction.
 *
 * Adds only: a record or setting already stored under the same key is kept.
 * The move runs at boot before `cyweb-db` is upgraded to v15, and runs again
 * if that upgrade did not happen, so it must never replace what an earlier
 * run, or the user since, saved. Rejects when the database cannot take the
 * write, and then nothing is written.
 *
 * @param settings settings moved with the apps (the manifest source); an
 *   undefined value is skipped
 */
export const commitAppsMove = async (
  records: readonly InstalledApp[],
  settings: Readonly<Record<string, unknown>> = {},
): Promise<void> => {
  const db = await getProfileDb()
  const settingsTable = db[ProfileStoreNames.Settings]
  const appsTable = db[ProfileStoreNames.InstalledApps]
  await db.transaction('rw', settingsTable, appsTable, async () => {
    const keys = records.map((r): [InstalledAppType, string] => [r.type, r.id])
    const existing = await appsTable.bulkGet(keys)
    const added = records.filter((_record, i) => existing[i] === undefined)
    if (added.length > 0) {
      await appsTable.bulkAdd(added.map((record) => toPlainObject(record)))
    }
    for (const [key, value] of Object.entries(settings)) {
      if (value === undefined) continue
      if ((await settingsTable.get(key)) === undefined) {
        await settingsTable.put({ key, value: toPlainObject(value) })
      }
    }
  })
}

/**
 * Whether a style belongs in this database: an edited built-in (preset), or
 * a workspace style the user made a favorite (#1070).
 */
export const isProfileStyle = (style: SharedStyle): boolean =>
  style.kind === 'builtin' || isFavoriteStyle(style)

/**
 * A stored style row, or undefined (logged) when it is unreadable or neither
 * a preset nor a favorite.
 */
const profileStyleOfRow = (row: unknown): SharedStyle | undefined => {
  const result = rowToSharedStyle(row)
  if (!result.ok) {
    logDb.warn(`[profileDb] Skipping an unreadable style: ${result.reason}`)
    return undefined
  }
  if (!isProfileStyle(result.value)) {
    logDb.warn(
      `[profileDb] Skipping style ${result.value.id}: only presets and favorites are stored here`,
    )
    return undefined
  }
  return result.value
}

/**
 * Every stored preset and favorite. Rejects when the database cannot be
 * read, so the caller can tell "nothing stored" from "could not read".
 *
 * Rows are checked like `cyStyles` rows (`rowToSharedStyle`); an unreadable
 * one, or one that is neither a preset nor a favorite, is skipped and logged.
 */
export const readProfileStyles = async (): Promise<SharedStyle[]> => {
  const db = await getProfileDb()
  const rows: unknown[] = await db[ProfileStoreNames.Styles].toArray()
  return rows
    .map(profileStyleOfRow)
    .filter((style): style is SharedStyle => style !== undefined)
}

/**
 * One stored preset or favorite, or undefined when absent or unreadable.
 * Rejects like {@link readProfileStyles}.
 */
export const readProfileStyle = async (
  id: IdType,
): Promise<SharedStyle | undefined> => {
  const db = await getProfileDb()
  const row: unknown = await db[ProfileStoreNames.Styles].get(id)
  return row === undefined ? undefined : profileStyleOfRow(row)
}

const profileRow = (style: SharedStyle): SharedStyleRow => {
  if (!isProfileStyle(style)) {
    throw new Error(`Style ${style.id} is neither a preset nor a favorite`)
  }
  return sharedStyleToRow(style)
}

/** Save one edited preset or favorite, replacing the row with the same id. */
export const putProfileStyle = async (style: SharedStyle): Promise<void> => {
  try {
    const row = profileRow(style)
    const db = await getProfileDb()
    await db[ProfileStoreNames.Styles].put(row)
  } catch (e) {
    logDb.error(`[putProfileStyle] Could not save style "${style.id}"`, e)
    throw e
  }
}

/**
 * Save several edited presets or favorites, adding or replacing by id and removing
 * nothing. Snapshot import merges with this.
 */
export const putProfileStyles = async (
  styles: readonly SharedStyle[],
): Promise<void> => {
  if (styles.length === 0) return
  try {
    const rows = styles.map(profileRow)
    const db = await getProfileDb()
    await db[ProfileStoreNames.Styles].bulkPut(rows)
  } catch (e) {
    logDb.error('[putProfileStyles] Could not save styles', e)
    throw e
  }
}

/**
 * Remove one style's row: a preset back to what it ships with, or a style
 * that is no longer a favorite.
 */
export const deleteProfileStyle = async (id: IdType): Promise<void> => {
  try {
    const db = await getProfileDb()
    await db[ProfileStoreNames.Styles].delete(id)
  } catch (e) {
    logDb.error(`[deleteProfileStyle] Could not delete style "${id}"`, e)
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
