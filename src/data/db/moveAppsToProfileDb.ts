import Dexie from 'dexie'

import { logDb } from '../../debug'
import { InstalledApp } from '../../models/AppModel/InstalledApp'
import {
  clientAppFromWorkspaceRecord,
  parseManifestSource,
  serviceAppFromLegacyRow,
} from '../../models/AppModel/impl/installedAppRecord'
import { DB_NAME, getDexieOptions } from './index'
import { commitAppsMove, MANIFEST_SOURCE_SETTING } from './profileDb'

/**
 * The `cyweb-db` version that dropped the app tables (#1026). A database
 * below it may still hold installed apps; one at or above it holds none.
 * Fixed: it names a schema that shipped, not the current one.
 */
export const APP_TABLES_DROPPED_IN_VERSION = 15

/** The app data `cyweb-db` held before v15, exactly as stored. */
export interface LegacyAppData {
  /** Every workspace row's `installedApps` field (client apps), unparsed */
  readonly installedApps: readonly unknown[]
  /** Every row of the `serviceApps` table */
  readonly serviceApps: readonly unknown[]
  /** The `manifestSource` value of the `appSettings` table, if any */
  readonly manifestSource?: unknown
}

/** What {@link moveAppsBeforeUpgrade} did. */
export type MoveAppsOutcome = 'nothing-to-move' | 'moved' | 'failed'

/**
 * The installed-app records the old data describes. Invalid entries are
 * skipped and logged; a key that appears twice keeps its first record.
 * Also used by snapshot import for snapshots made before #1026.
 */
export const recordsFromLegacyAppData = (
  legacy: LegacyAppData,
  installedAt: string,
): InstalledApp[] => {
  const records: InstalledApp[] = []
  const seen = new Set<string>()
  const keep = (record: InstalledApp | undefined, what: string): void => {
    if (record === undefined) {
      logDb.warn(`[moveAppsToProfileDb] Skipping an invalid ${what}`)
      return
    }
    const key = `${record.type}\u0000${record.id}`
    if (seen.has(key)) return
    seen.add(key)
    records.push(record)
  }

  for (const raw of legacy.installedApps) {
    keep(clientAppFromWorkspaceRecord(raw), 'installed client app')
  }
  for (const raw of legacy.serviceApps) {
    keep(serviceAppFromLegacyRow(raw, installedAt), 'service app')
  }
  return records
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

let failedThisSession = false

/**
 * True when this session's boot could not keep the installed apps of an
 * older `cyweb-db`: the profile database refused them, and the v15 upgrade
 * then dropped them. The App Manager tells the user once.
 */
export const appsMoveFailedAtBoot = (): boolean => failedThisSession

export const resetAppsMoveFailureForTesting = (): void => {
  failedThisSession = false
}

/**
 * Read the app data of a `cyweb-db` below v15, without upgrading it.
 *
 * A Dexie instance with no `.version()` call opens at whatever version is on
 * disk and never migrates (as `readOnDiskVersion` in startupOpen.ts does).
 * `addons: []` keeps dexie-observable off it. Returns undefined when there
 * is nothing to read: no database yet, or one already at v15 or above.
 */
const readLegacyAppData = async (): Promise<LegacyAppData | undefined> => {
  // The same backend the real open uses: in embed scope, an in-memory one
  // that holds no older database (see getDexieOptions).
  const old = new Dexie(DB_NAME, { ...(await getDexieOptions()), addons: [] })
  try {
    try {
      await old.open()
    } catch {
      // No database yet (a first visit), or one IndexedDB will not open.
      // Either way there is nothing to move; the real open reports failures.
      return undefined
    }
    if (old.verno >= APP_TABLES_DROPPED_IN_VERSION) return undefined

    const tables = new Set(old.tables.map((table) => table.name))
    const rowsOf = async (name: string): Promise<unknown[]> =>
      tables.has(name) ? await old.table(name).toArray() : []

    const installedApps = (await rowsOf('workspace')).flatMap((row) => {
      const field = isRecord(row) ? row.installedApps : undefined
      return Array.isArray(field) ? field : []
    })
    const serviceApps = await rowsOf('serviceApps')
    const settings = await rowsOf('appSettings')
    const manifestSourceRow = settings.find(
      (row) => isRecord(row) && row.key === MANIFEST_SOURCE_SETTING,
    )
    return {
      installedApps,
      serviceApps,
      ...(isRecord(manifestSourceRow) && {
        manifestSource: manifestSourceRow.value,
      }),
    }
  } finally {
    // Before the real open: an open connection at the old version would
    // block the upgrade.
    old.close()
  }
}

/**
 * Move installed apps out of a `cyweb-db` older than v15 into
 * `cyweb-profile-db` (#1026). Called at boot by `openDatabaseForStartup`,
 * before the database is opened at the current version.
 *
 * The v15 upgrade drops `serviceApps`, `appSettings` and `apps` and removes
 * the workspace rows' `installedApps`, and a Dexie upgrade function cannot
 * write to another database. So this reads the old database at its on-disk
 * version first and copies:
 *
 * - every workspace row's `installedApps` (client apps)
 * - every `serviceApps` row (service apps, marked `appstore`)
 * - the `manifestSource` row of `appSettings`
 *
 * The on-disk version is the marker: once the database is at v15 there is
 * nothing left to read. If the upgrade does not happen after a move, the next
 * boot moves again, adding only what is missing (`commitAppsMove`).
 *
 * The legacy `apps` table is not read: nothing has written it since
 * 2026-06-16, startup has emptied it since, and its rows carry no URL.
 *
 * If the profile database cannot take the records, they are lost when the
 * upgrade drops the tables. The boot goes on: an app the user re-adds is a
 * smaller cost than a Cytoscape Web that will not start. The failure is
 * logged and reported by {@link appsMoveFailedAtBoot}. Never throws.
 */
export const moveAppsBeforeUpgrade = async (): Promise<MoveAppsOutcome> => {
  let legacy: LegacyAppData | undefined
  try {
    legacy = await readLegacyAppData()
  } catch (e) {
    logDb.warn('[moveAppsToProfileDb] Cannot read the old app data', e)
    return 'nothing-to-move'
  }
  if (legacy === undefined) return 'nothing-to-move'

  const records = recordsFromLegacyAppData(legacy, new Date().toISOString())
  const manifestSource = parseManifestSource(legacy.manifestSource)
  if (records.length === 0 && manifestSource === undefined) {
    return 'nothing-to-move'
  }

  try {
    await commitAppsMove(records, {
      [MANIFEST_SOURCE_SETTING]: manifestSource,
    })
  } catch (e) {
    failedThisSession = true
    logDb.error(
      `[moveAppsToProfileDb] Cannot write ${records.length} installed app(s) to the profile database; the upgrade will drop them`,
      e,
    )
    return 'failed'
  }
  logDb.info(
    `[moveAppsToProfileDb] Moved ${records.length} installed app(s) to the profile database`,
  )
  return 'moved'
}
