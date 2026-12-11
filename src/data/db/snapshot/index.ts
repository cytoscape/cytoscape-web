/**
 * @fileoverview Database Snapshot Module
 *
 * This module provides functionality to export and import the entire IndexedDB
 * database as a JSON snapshot file.
 *
 * @module db/snapshot
 */

import packageJson from '../../../../package.json'
import { logDb, registerDebugTool } from '../../../debug'
import { InstalledApp } from '../../../models/AppModel/InstalledApp'
import { parseInstalledApps } from '../../../models/AppModel/impl/installedAppRecord'
import { IdType } from '../../../models/IdType'
import { Network } from '../../../models/NetworkModel'
import { SharedStyle } from '../../../models/VisualStyleModel'
import {
  createBuiltinStyles,
  isBuiltinStyleId,
  isFavoriteStyle,
  uniqueRegistryStyleName,
} from '../../../models/VisualStyleModel/impl/sharedStyleImpl'
import { createStyleId } from '../../../models/VisualStyleModel/impl/visualStyleSetImpl'
import {
  getDatabaseVersion,
  getDb,
  getStoredStyle,
  ObjectStoreNames,
  type ObjectStoreNames as ObjectStoreNamesType,
  usesLegacyStyleTable,
} from '../index'
import {
  MAX_SNAPSHOT_SIZE_BYTES,
  sanitizeRecord,
  validateSnapshotFile,
  validateSnapshotStructure,
} from './snapshotValidator'
import {
  migrateLegacyStyleRows,
  clearHistoryWithStyleSwitches,
} from '../legacyStyleRows'
import { recordsFromLegacyAppData } from '../moveAppsToProfileDb'
import {
  getProfileSetting,
  isProfileStyle,
  putInstalledApps,
  putProfileSetting,
  putProfileStyle,
  readInstalledApps,
  readProfileStyles,
} from '../profileDb'
import { announceProfileStyleChange } from '../profileStyleChannel'
import { withStyleWriteLock } from '../styleWriteLock'
import {
  rowToSharedStyle,
  SharedStyleRow,
  sharedStyleToRow,
} from '../serialization/sharedStyleRows'

/**
 * Snapshot format version (REVIEW.md R2-14).
 * - (absent / 1): legacy format — raw JSON, Maps exported as {} and Dates
 *   as bare ISO strings.
 * - 2: rich values are tagged ({ __cywebType: 'Map' | 'Set' | 'Date', ... })
 *   so they survive the export → import round-trip. The reviver is
 *   self-describing, so version-2 importers read legacy snapshots too.
 */
export const SNAPSHOT_FORMAT_VERSION = 2

/**
 * Metadata included in database exports for version tracking and validation.
 */
export interface DatabaseExportMetadata {
  version: number // Database schema version
  formatVersion?: number // Snapshot format version (absent = legacy 1)
  exportDate: string // ISO timestamp
  exportVersion: string // App version (from package.json)
  buildId?: string // Build ID (git commit hash + commit date)
  buildDate?: string // Build timestamp (ISO string)
}

const TYPE_TAG = '__cywebType'

// JSON.stringify replacer: tag Maps, Sets and Dates so they survive the
// round-trip (REVIEW.md R2-6 — raw stringify turned undo-stack Maps into {}
// and summary Dates into bare strings). Must be a `function`: Date.toJSON
// runs before the replacer sees the value, so the original is `this[key]`.
function snapshotReplacer(this: any, key: string, value: any): any {
  const original = this[key]
  if (original instanceof Date) {
    return { [TYPE_TAG]: 'Date', iso: original.toISOString() }
  }
  if (original instanceof Map) {
    return { [TYPE_TAG]: 'Map', entries: Array.from(original.entries()) }
  }
  if (original instanceof Set) {
    return { [TYPE_TAG]: 'Set', values: Array.from(original.values()) }
  }
  return value
}

// JSON.parse reviver for snapshotReplacer's tags. Self-describing: legacy
// (untagged) snapshots pass through unchanged.
const snapshotReviver = (key: string, value: any): any => {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    switch (value[TYPE_TAG]) {
      case 'Date':
        return new Date(value.iso)
      case 'Map':
        return new Map(value.entries)
      case 'Set':
        return new Set(value.values)
    }
  }
  return value
}

/**
 * Result of a database import operation.
 */
export interface ImportResult {
  success: boolean
  importedCounts: Record<ObjectStoreNamesType, number>
  /** Installed apps merged into the profile database (#1026) */
  importedInstalledApps?: number
  /** Keys of the profile settings the import saved */
  importedSettings?: string[]
  /** Edited built-in styles merged into the profile database (#1071) */
  importedProfileStyles?: number
  skippedCounts?: Record<ObjectStoreNamesType, number>
  errors?: string[]
}

/**
 * Full database snapshot format containing all object stores.
 */
export interface DatabaseSnapshot {
  metadata: DatabaseExportMetadata
  data: {
    [ObjectStoreNames.Workspace]?: any[]
    [ObjectStoreNames.Summaries]?: any[]
    [ObjectStoreNames.CyNetworks]?: Network[]
    [ObjectStoreNames.CyTables]?: any[]
    /** Before DB v17 (#1060): per-network style sets, migrated on import. */
    cyVisualStyles?: any[]
    [ObjectStoreNames.CyNetworkViews]?: any[]
    [ObjectStoreNames.UiState]?: any[]
    [ObjectStoreNames.ViewSelections]?: any[]
    [ObjectStoreNames.Filters]?: any[]
    [ObjectStoreNames.OpaqueAspects]?: any[]
    [ObjectStoreNames.UndoStacks]?: any[]
    /** Before DB v17 (#1060): the style library, migrated on import. */
    cyStyleLibrary?: any[]
    [ObjectStoreNames.WorkspaceFilters]?: any[]
    [ObjectStoreNames.AppliedWorkspaceFilters]?: any[]
    [ObjectStoreNames.SharedStyles]?: any[]
    [ObjectStoreNames.StyleBindings]?: any[]
  }
  /**
   * Rows of the browser-level profile database (#1026). Only the installed
   * apps: the one exception to the profile database's "not in snapshots"
   * rule, because they used to live in `cyweb-db` and so were in every
   * snapshot. Absent from snapshots made before #1026, whose apps are in
   * `data.workspace[].installedApps` and `data.serviceApps` instead.
   */
  profile?: {
    installedApps?: InstalledApp[]
    /**
     * Browser-level settings, by key: only those the exporting caller listed
     * (see {@link SnapshotProfileSetting}). The user's own Export Database
     * Snapshot lists them; crash reports and the debug state export do not.
     */
    settings?: Record<string, unknown>
    /**
     * Edited built-in styles (presets, #1071) and favorite styles (#1070),
     * as `cyStyles`-shaped rows. They live outside `cyweb-db`, and a backup
     * of the workspace should still bring back the look of its networks.
     */
    styles?: SharedStyleRow[]
  }
}

/**
 * A profile setting a snapshot may carry (`profile.settings`), and how to
 * check it.
 *
 * Settings are opt-in, per caller, by key. The snapshot module cannot know
 * them itself: their validators belong to the features that own them, and
 * `src/data` may not import `src/features`. And not every snapshot should
 * carry them: a crash report goes to a server, and the LLM Query endpoint
 * can be an address the user would not send there.
 */
export interface SnapshotProfileSetting {
  /** The key in the profile database's `settings` table */
  readonly key: string
  /**
   * The value to keep, built fresh from a stored or imported one, or
   * undefined when it is not valid. Applied on export, so a snapshot holds
   * only what this build would accept (and nothing a row picked up beside
   * it), and again on import, because a snapshot file is untrusted input.
   */
  readonly parse: (value: unknown) => unknown
}

/** Which profile settings a snapshot export or import includes. */
export interface ProfileSettingsOption {
  /** None when absent */
  profileSettings?: readonly SnapshotProfileSetting[]
}

/**
 * Import options for database snapshot import.
 */
export interface ImportOptions {
  /**
   * If true, merge with existing data (skip conflicts).
   * If false, replace existing data (overwrite conflicts).
   * Default: false (replace)
   */
  merge?: boolean

  /**
   * If true, skip records that already exist (based on primary key).
   * Only used when merge is true.
   * Default: false
   */
  skipConflicts?: boolean

  /**
   * List of object stores to import. If undefined, imports all stores.
   * Default: undefined (import all)
   */
  objectStores?: ObjectStoreNamesType[]

  /**
   * If true, clear ALL existing app object stores before importing —
   * true "replace" semantics (previously only the workspace store was
   * cleared, leaving networks absent from the snapshot orphaned forever;
   * REVIEW.md R2-8). The clear only happens AFTER the snapshot has been
   * parsed and validated, so a corrupt file never destroys existing data
   * (REVIEW.md R2-3).
   * Default: false
   */
  clearExisting?: boolean

  /**
   * Profile settings to restore from `profile.settings`, each validated by
   * its own `parse`. A setting the snapshot does not carry, or carries in a
   * form `parse` rejects, is left as it is. None when absent.
   */
  profileSettings?: readonly SnapshotProfileSetting[]
}

/**
 * Builds the database snapshot as an in-memory object.
 *
 * All object stores are exported in their current serialized format.
 * The result includes metadata for version tracking. Callers that need a
 * JSON string should use exportDatabaseSnapshot; consumers embedding the
 * snapshot in a larger structure (e.g. the app-state debug export) can
 * use this directly to avoid a stringify → parse round-trip (REVIEW.md A6).
 *
 * @returns Promise resolving to the DatabaseSnapshot object
 * @throws Error if export fails
 */
export const buildDatabaseSnapshot = async (
  options: ProfileSettingsOption = {},
): Promise<DatabaseSnapshot> => {
  try {
    const db = await getDb()
    const currentVersion = getDatabaseVersion()
    const appVersion = packageJson.version || '1.0.0'

    // Get build information from environment variables (if available)
    const gitCommit = process.env.REACT_APP_GIT_COMMIT
    const lastCommitTime = process.env.REACT_APP_LAST_COMMIT_TIME
    const buildTime = process.env.REACT_APP_BUILD_TIME

    // Format build ID similar to AboutCytoscapeWebMenuItem
    const formatDateForHash = (dateString: string): string => {
      const date = new Date(dateString)
      const pad = (num: number) => String(num).padStart(2, '0')
      const month = pad(date.getMonth() + 1)
      const day = pad(date.getDate())
      const year = date.getFullYear()
      const hours = pad(date.getHours())
      const minutes = pad(date.getMinutes())
      const seconds = pad(date.getSeconds())
      return `${month}-${day}-${year}-${hours}-${minutes}-${seconds}`
    }

    const buildId =
      gitCommit && lastCommitTime
        ? `${gitCommit.substring(0, 7)}-${formatDateForHash(lastCommitTime)}`
        : undefined

    const metadata: DatabaseExportMetadata = {
      version: currentVersion,
      formatVersion: SNAPSHOT_FORMAT_VERSION,
      exportDate: new Date().toISOString(),
      exportVersion: appVersion,
      ...(buildId && { buildId }),
      ...(buildTime && { buildDate: buildTime }),
    }

    // Export all app object stores. dexie-observable's internal tables
    // (_changes, _syncNodes, _intercomm, _uncommittedChanges) are
    // deliberately excluded — they are per-browser change-tracking state,
    // and importing them into another profile corrupts cross-tab sync
    // (REVIEW.md R2-7).
    // A session held at v14 keeps its styles in the pre-v17 tables; import
    // migrates them (withLegacyStylesMigrated). At v17 they do not exist.
    const appStoreNames = new Set<string>([
      ...Object.values(ObjectStoreNames),
      'cyVisualStyles',
      'cyStyleLibrary',
    ])
    const data: Record<string, any[]> = {}
    for (const table of db.tables) {
      if (!appStoreNames.has(table.name)) {
        logDb.info(
          `[exportDatabaseSnapshot] Skipping internal table: ${table.name}`,
        )
        continue
      }
      try {
        data[table.name] = await table.toArray()
        logDb.info(
          `[exportDatabaseSnapshot] Exported ${data[table.name].length} records from ${table.name}`,
        )
      } catch (error) {
        logDb.warn(
          `[exportDatabaseSnapshot] Failed to export ${table.name}:`,
          error,
        )
        data[table.name] = []
      }
    }

    const section = await profileSection(options.profileSettings)
    await addMissingBoundStyles(data, section)
    const snapshot: DatabaseSnapshot = {
      metadata,
      data: data as DatabaseSnapshot['data'],
      ...section,
    }

    return snapshot
  } catch (e) {
    logDb.error('[exportDatabaseSnapshot] error:', e)
    throw e
  }
}

/**
 * Styles that a binding row names but neither the `cyStyles` rows nor the
 * profile section holds, read again and added where they belong (review on
 * #1083). The two databases are read at different moments, and a favorite
 * moving between them in that gap would be in neither. Built-ins are always
 * there, so they are never missing. A style still found nowhere is left out:
 * the binding then names a deleted style, as it would have anyway.
 */
const addMissingBoundStyles = async (
  data: Record<string, any[]>,
  section: Pick<DatabaseSnapshot, 'profile'>,
): Promise<void> => {
  const rowId = (row: unknown): unknown =>
    typeof row === 'object' && row !== null
      ? (row as { id?: unknown }).id
      : undefined
  const present = new Set<unknown>([
    ...(data[ObjectStoreNames.SharedStyles] ?? []).map(rowId),
    ...(section.profile?.styles ?? []).map(rowId),
  ])
  const missing = new Set<IdType>()
  for (const binding of data[ObjectStoreNames.StyleBindings] ?? []) {
    const styleId: unknown =
      typeof binding === 'object' && binding !== null
        ? (binding as { styleId?: unknown }).styleId
        : undefined
    if (
      typeof styleId === 'string' &&
      !present.has(styleId) &&
      !isBuiltinStyleId(styleId)
    ) {
      missing.add(styleId)
    }
  }
  for (const styleId of missing) {
    let style: SharedStyle | undefined
    try {
      style = await getStoredStyle(styleId)
    } catch (error) {
      logDb.warn(
        `[exportDatabaseSnapshot] Could not read style ${styleId}; leaving it out`,
        error,
      )
      continue
    }
    if (style === undefined) {
      continue
    }
    if (isFavoriteStyle(style)) {
      section.profile ??= {}
      ;(section.profile.styles ??= []).push(sharedStyleToRow(style))
    } else {
      ;(data[ObjectStoreNames.SharedStyles] ??= []).push(
        sharedStyleToRow(style),
      )
    }
  }
}

/**
 * The profile section of a snapshot: this browser's installed apps, or no
 * section when the profile database cannot be read (an export must not fail
 * over it). Exported for the error report's partial snapshot.
 */
export const profileSection = async (
  settingsToExport: readonly SnapshotProfileSetting[] = [],
): Promise<Pick<DatabaseSnapshot, 'profile'>> => {
  const profile: NonNullable<DatabaseSnapshot['profile']> = {}
  try {
    profile.installedApps = await readInstalledApps()
  } catch (error) {
    logDb.warn(
      '[exportDatabaseSnapshot] Cannot read installed apps from the profile database; leaving them out',
      error,
    )
  }
  try {
    profile.styles = (await readProfileStyles()).map(sharedStyleToRow)
  } catch (error) {
    logDb.warn(
      '[exportDatabaseSnapshot] Cannot read edited styles from the profile database; leaving them out',
      error,
    )
  }
  const settings: Record<string, unknown> = {}
  for (const { key, parse } of settingsToExport) {
    // getProfileSetting never rejects: an unreadable setting is not saved.
    const value = parse(await getProfileSetting(key))
    if (value !== undefined) settings[key] = value
  }
  if (settingsToExport.length > 0) profile.settings = settings
  return Object.keys(profile).length > 0 ? { profile } : {}
}

/**
 * Where a snapshot made before #1026 kept the App Manager's catalog source:
 * a row of `appSettings`, keyed `manifestSource`. Read only when the snapshot
 * has no `profile.settings`.
 */
const LEGACY_APP_SETTINGS_STORE = 'appSettings'

/**
 * The profile settings a snapshot carries, among those listed, each parsed
 * by its own `parse`; a key absent or rejected is left out. From
 * `profile.settings`, or, in a snapshot made before #1026, from the
 * `appSettings` rows. Only listed keys are read, and only own properties, so
 * a `__proto__` key in the file reaches nothing.
 */
export const profileSettingsOfSnapshot = (
  snapshot: DatabaseSnapshot,
  listed: readonly SnapshotProfileSetting[],
): Record<string, unknown> => {
  const raw: Record<string, unknown> = {}
  const profile: unknown = (snapshot as { profile?: unknown }).profile
  const section: unknown =
    typeof profile === 'object' && profile !== null
      ? (profile as { settings?: unknown }).settings
      : undefined
  if (typeof section === 'object' && section !== null) {
    for (const { key } of listed) {
      if (Object.prototype.hasOwnProperty.call(section, key)) {
        raw[key] = (section as Record<string, unknown>)[key]
      }
    }
  } else {
    const rows = (snapshot.data as Record<string, unknown>)[
      LEGACY_APP_SETTINGS_STORE
    ]
    for (const row of Array.isArray(rows) ? rows : []) {
      const record = sanitizeRecord(row)
      if (
        typeof record?.key === 'string' &&
        listed.some((setting) => setting.key === record.key)
      ) {
        raw[record.key] = record.value
      }
    }
  }
  const settings: Record<string, unknown> = {}
  for (const { key, parse } of listed) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue
    const value = parse(sanitizeRecord(raw[key]))
    if (value === undefined) {
      logDb.warn(
        `[importDatabaseSnapshot] Skipping the invalid setting "${key}" in the snapshot`,
      )
      continue
    }
    settings[key] = value
  }
  return settings
}

/**
 * The edited built-in styles (presets) and favorites a snapshot carries in
 * `profile.styles`, checked like stored rows (`rowToSharedStyle`) after
 * sanitizing. An unreadable row, or one that is neither a preset nor a
 * favorite, is skipped and logged.
 */
export const profileStylesOfSnapshot = (
  snapshot: DatabaseSnapshot,
): SharedStyle[] => {
  const profile: unknown = (snapshot as { profile?: unknown }).profile
  const rows: unknown =
    typeof profile === 'object' && profile !== null
      ? (profile as { styles?: unknown }).styles
      : undefined
  if (!Array.isArray(rows)) {
    return []
  }
  const styles: SharedStyle[] = []
  for (const row of rows) {
    const result = rowToSharedStyle(sanitizeRecord(row))
    if (!result.ok) {
      logDb.warn(
        `[importDatabaseSnapshot] Skipping an unreadable style: ${result.reason}`,
      )
    } else if (!isProfileStyle(result.value)) {
      logDb.warn(
        `[importDatabaseSnapshot] Skipping style ${result.value.id}: only presets and favorites go to the profile database`,
      )
    } else {
      styles.push(result.value)
    }
  }
  return styles
}

/**
 * The snapshot's data with each `cyStyles` row whose id a favorite in this
 * browser's profile database has moved to a new id, and the binding rows
 * naming it updated; a row whose id the snapshot's own favorites carry is
 * dropped as their leftover copy. Unchanged when the profile database
 * cannot be read: the import then restores the rows as they are.
 */
const withFavoriteIdsFreed = async (
  data: Record<string, any>,
  importedProfileIds: ReadonlySet<IdType>,
): Promise<Record<string, any>> => {
  const rows: unknown = data[ObjectStoreNames.SharedStyles]
  if (!Array.isArray(rows) || rows.length === 0) {
    return data
  }
  let favoriteIds: Set<IdType>
  try {
    favoriteIds = new Set(
      (await readProfileStyles())
        .filter(isFavoriteStyle)
        .map((style) => style.id),
    )
  } catch {
    return data
  }
  for (const id of importedProfileIds) {
    favoriteIds.add(id)
  }
  const moved = new Map<IdType, IdType>()
  const styles = rows.flatMap((row: unknown) => {
    const id: unknown =
      typeof row === 'object' && row !== null
        ? (row as { id?: unknown }).id
        : undefined
    if (typeof id !== 'string' || !favoriteIds.has(id)) {
      return [row]
    }
    if (importedProfileIds.has(id)) {
      return []
    }
    const newId = createStyleId()
    moved.set(id, newId)
    return [{ ...(row as object), id: newId }]
  })
  if (styles.length === rows.length && moved.size === 0) {
    return data
  }
  const bindings: unknown = data[ObjectStoreNames.StyleBindings]
  return {
    ...data,
    [ObjectStoreNames.SharedStyles]: styles,
    ...(Array.isArray(bindings) && {
      [ObjectStoreNames.StyleBindings]: bindings.map((binding: unknown) => {
        const styleId: unknown =
          typeof binding === 'object' && binding !== null
            ? (binding as { styleId?: unknown }).styleId
            : undefined
        return typeof styleId === 'string' && moved.has(styleId)
          ? { ...(binding as object), styleId: moved.get(styleId) }
          : binding
      }),
    }),
  }
}

/**
 * The imported styles, with each favorite renamed when a style already in
 * the profile database (another id) or a built-in has its name, compared
 * case-insensitively as the registry does (review on #1083). A row with the
 * same id replaces the one here, so its name is not a clash. When the profile
 * database cannot be read, the names are kept: the next boot's `hydrate()`
 * resolves any clash the same way.
 */
const withUniqueFavoriteNames = async (
  styles: readonly SharedStyle[],
): Promise<SharedStyle[]> => {
  let stored: SharedStyle[]
  try {
    stored = await readProfileStyles()
  } catch {
    return [...styles]
  }
  const importedIds = new Set(styles.map((style) => style.id))
  const storedIds = new Set(stored.map((style) => style.id))
  const taken: SharedStyle[] = [
    ...createBuiltinStyles(),
    ...stored.filter((style) => !importedIds.has(style.id)),
  ]
  const named = new Map<IdType, SharedStyle>()
  const claim = (style: SharedStyle): void => {
    if (!isFavoriteStyle(style)) {
      named.set(style.id, style)
      return
    }
    const name = uniqueRegistryStyleName(
      style.name,
      taken,
      style.name,
      style.id,
    )
    const result = name === style.name ? style : { ...style, name }
    taken.push(result)
    named.set(style.id, result)
  }
  // Rows replacing a style already here keep their claim to its name ahead
  // of new ones
  styles.filter((style) => storedIds.has(style.id)).forEach(claim)
  styles.filter((style) => !storedIds.has(style.id)).forEach(claim)
  return styles.map((style) => named.get(style.id) ?? style)
}

/**
 * Where a snapshot made before #1026 kept service apps. `cyweb-db` v15
 * dropped the store, so import skips it as an unknown store and converts its
 * rows into installed-app records instead (see
 * {@link installedAppsOfSnapshot}). Its `apps` and `appSettings` stores are
 * skipped the same way.
 */
const LEGACY_SERVICE_APPS_STORE = 'serviceApps'

/**
 * The installed apps a snapshot carries, validated. A snapshot from #1026 on
 * has them in `profile.installedApps`. An older one has client apps in its
 * workspace rows' `installedApps` and service apps in `serviceApps`; those
 * are converted the way the startup move converts them. Every row is
 * sanitized and parsed; invalid ones are skipped.
 */
export const installedAppsOfSnapshot = (
  snapshot: DatabaseSnapshot,
): InstalledApp[] => {
  const profileRows: unknown = (snapshot as { profile?: unknown }).profile
  if (typeof profileRows === 'object' && profileRows !== null) {
    const rows: unknown = (profileRows as { installedApps?: unknown })
      .installedApps
    return Array.isArray(rows)
      ? parseInstalledApps(rows.map(sanitizeRecord), 'snapshot')
      : []
  }
  const data = snapshot.data as Record<string, unknown>
  const workspaces = Array.isArray(data[ObjectStoreNames.Workspace])
    ? (data[ObjectStoreNames.Workspace] as unknown[])
    : []
  const services = Array.isArray(data[LEGACY_SERVICE_APPS_STORE])
    ? (data[LEGACY_SERVICE_APPS_STORE] as unknown[])
    : []
  const clients = workspaces.flatMap((row) => {
    const installed = sanitizeRecord(row)?.installedApps
    return Array.isArray(installed) ? installed : []
  })
  return recordsFromLegacyAppData(
    { installedApps: clients, serviceApps: services.map(sanitizeRecord) },
    new Date().toISOString(),
  )
}

/**
 * Exports the entire database as a JSON string (snapshot).
 *
 * Output is compact (no pretty-printing): indentation roughly doubled the
 * size and serialization time of large payloads (REVIEW.md A6).
 */
export const exportDatabaseSnapshot = async (
  options: ProfileSettingsOption = {},
): Promise<string> => {
  const snapshot = await buildDatabaseSnapshot(options)
  return JSON.stringify(snapshot, snapshotReplacer)
}

/**
 * Exports the database snapshot and triggers a browser download.
 *
 * @param filename - Optional filename (default: cyweb-db-snapshot-VERSION-YYYY-MM-DD.json)
 * @param options - Profile settings to include (none by default)
 * @throws Error if export or download fails
 */
export const exportDatabaseSnapshotToFile = async (
  filename?: string,
  options: ProfileSettingsOption = {},
): Promise<void> => {
  try {
    const snapshotJson = await exportDatabaseSnapshot(options)

    // Generate filename if not provided
    if (!filename) {
      const date = new Date().toISOString().split('T')[0] // YYYY-MM-DD
      const appVersion = packageJson.version || '1.0.0'
      filename = `cyweb-db-snapshot-${appVersion}-${date}.json`
    }

    // Create blob and download
    const blob = new Blob([snapshotJson], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)

    logDb.info('[exportDatabaseSnapshotToFile] Database exported to:', filename)
  } catch (e) {
    logDb.error('[exportDatabaseSnapshotToFile] error:', e)
    throw e
  }
}

/**
 * A snapshot made before DB v17 (#1060) holds per-network style sets
 * (`cyVisualStyles`) and a style library (`cyStyleLibrary`) instead of shared
 * styles. They are migrated as the v17 upgrade does, for the snapshot's own
 * workspace networks, into `cyStyles` / `cyStyleBindings` rows added to what
 * the snapshot already has; the old tables are not imported.
 *
 * Runs before anything is cleared: it throws on a legacy table that is present
 * but not an array, which must leave the current data alone. A migrated style
 * whose id is in `takenStyleIds` (a style the destination already has, when
 * importing without clearing) gets a fresh id, and its bindings follow: style
 * rows are keyed by style id now, not by network id, so they can collide.
 */
export const withLegacyStylesMigrated = (
  data: Record<string, any>,
  takenStyleIds: ReadonlySet<string> = new Set(),
): Record<string, any> => {
  for (const key of ['cyVisualStyles', 'cyStyleLibrary']) {
    if (data[key] !== undefined && !Array.isArray(data[key])) {
      throw new Error(`Snapshot validation failed: ${key} must be an array`)
    }
  }
  const legacyStyles: unknown[] = data.cyVisualStyles ?? []
  const legacyTemplates: unknown[] = data.cyStyleLibrary ?? []
  const {
    cyVisualStyles: _styles,
    cyStyleLibrary: _library,
    ...withoutLegacy
  } = data
  // Any snapshot: history holding a pre-v17 style switch cannot be replayed
  // safely (clearHistoryWithStyleSwitches); the rest is kept
  const rest: Record<string, any> = Array.isArray(
    withoutLegacy[ObjectStoreNames.UndoStacks],
  )
    ? {
        ...withoutLegacy,
        [ObjectStoreNames.UndoStacks]: (
          withoutLegacy[ObjectStoreNames.UndoStacks] as unknown[]
        ).map(clearHistoryWithStyleSwitches),
      }
    : withoutLegacy
  if (legacyStyles.length === 0 && legacyTemplates.length === 0) {
    return rest
  }
  const workspaces: unknown[] = Array.isArray(data[ObjectStoreNames.Workspace])
    ? data[ObjectStoreNames.Workspace]
    : []
  const networkIds = new Set<string>(
    workspaces.flatMap((row) =>
      typeof row === 'object' &&
      row !== null &&
      Array.isArray((row as { networkIds?: unknown }).networkIds)
        ? (row as { networkIds: unknown[] }).networkIds.filter(
            (id): id is string => typeof id === 'string',
          )
        : [],
    ),
  )
  const converted = migrateLegacyStyleRows(
    legacyStyles,
    legacyTemplates,
    networkIds,
  )
  const renamedIds = new Map<string, string>()
  for (const style of converted.styles) {
    if (takenStyleIds.has(style.id)) {
      renamedIds.set(style.id, createStyleId())
    }
  }
  const migrated = {
    styles: converted.styles.map((style) =>
      renamedIds.has(style.id)
        ? { ...style, id: renamedIds.get(style.id)! }
        : style,
    ),
    bindings: converted.bindings.map((binding) =>
      renamedIds.has(binding.styleId)
        ? { ...binding, styleId: renamedIds.get(binding.styleId)! }
        : binding,
    ),
  }
  logDb.info(
    `[importDatabaseSnapshot] Migrated the snapshot's styles: ${migrated.bindings.length} network(s), ${migrated.styles.length} style(s)`,
  )
  const existing = (key: string): unknown[] =>
    Array.isArray(rest[key]) ? rest[key] : []
  return {
    ...rest,
    [ObjectStoreNames.SharedStyles]: [
      ...existing(ObjectStoreNames.SharedStyles),
      ...migrated.styles,
    ],
    [ObjectStoreNames.StyleBindings]: [
      ...existing(ObjectStoreNames.StyleBindings),
      ...migrated.bindings,
    ],
  }
}

/**
 * Imports a database snapshot from a JSON string.
 *
 * @param snapshotJson - JSON string containing the database snapshot
 * @param options - Import options (merge, skipConflicts, objectStores)
 * @returns Promise resolving to ImportResult with statistics
 * @throws Error if import fails or snapshot format is invalid
 */
export const importDatabaseSnapshot = async (
  snapshotJson: string,
  options: ImportOptions = {},
): Promise<ImportResult> => {
  const {
    merge = false,
    skipConflicts = false,
    objectStores = undefined,
    clearExisting = false,
    profileSettings = [],
  } = options

  try {
    const db = await getDb()

    // A session held at v14 has no shared-style tables: the snapshot's
    // styles and bindings would be dropped, and a replace import would clear
    // the current data first. Refuse before anything is touched.
    if (usesLegacyStyleTable()) {
      throw new Error(
        'This browser could not finish upgrading its local database. Reload Cytoscape Web and try the import again.',
      )
    }

    // Parse JSON with size check
    if (snapshotJson.length > MAX_SNAPSHOT_SIZE_BYTES) {
      throw new Error(
        `Snapshot size (${snapshotJson.length} bytes) exceeds maximum allowed size (${MAX_SNAPSHOT_SIZE_BYTES} bytes)`,
      )
    }

    let snapshot: DatabaseSnapshot
    try {
      snapshot = JSON.parse(snapshotJson, snapshotReviver)
    } catch (parseError) {
      throw new Error(
        `Invalid JSON format: ${parseError instanceof Error ? parseError.message : 'Unknown parse error'}`,
      )
    }

    // Comprehensive validation
    const validation = validateSnapshotStructure(snapshot, snapshotJson.length)

    if (!validation.isValid) {
      logDb.error(
        '[importDatabaseSnapshot] Snapshot validation failed:',
        validation.errors,
      )
      throw new Error(`Snapshot validation failed: ${validation.errorMessage}`)
    }

    // Log warnings
    if (validation.warnings.length > 0) {
      logDb.warn(
        '[importDatabaseSnapshot] Snapshot validation warnings:',
        validation.warnings,
      )
    }

    // Parse what goes to the profile database now, before anything is
    // cleared: a snapshot that fails here must leave the current data alone.
    const profileImport =
      objectStores === undefined
        ? {
            installed: installedAppsOfSnapshot(snapshot),
            styles: profileStylesOfSnapshot(snapshot),
            settings:
              profileSettings.length > 0
                ? profileSettingsOfSnapshot(snapshot, profileSettings)
                : {},
          }
        : undefined

    // Converted before anything is cleared: a snapshot whose legacy styles
    // cannot be converted must leave the current data alone. Without
    // clearing, migrated styles must not take an id the destination uses.
    const legacyData = snapshot.data as Record<string, unknown>
    const hasLegacyStyles = ['cyVisualStyles', 'cyStyleLibrary'].some(
      (key) =>
        Array.isArray(legacyData[key]) &&
        (legacyData[key] as unknown[]).length > 0,
    )
    let takenStyleIds = new Set<string>()
    if (!clearExisting && hasLegacyStyles) {
      try {
        takenStyleIds = new Set(
          (await db.cyStyles.toCollection().primaryKeys()).map(String),
        )
      } catch (e) {
        // Unchecked, a migrated style could take a destination style's id:
        // stop before anything is written
        logDb.error('[importDatabaseSnapshot] Could not read style ids', e)
        throw new Error(
          'Could not check the snapshot styles against the current ones',
        )
      }
    }
    const importedCounts: Record<string, number> = {}
    const skippedCounts: Record<string, number> = {}
    const errors: string[] = []

    let snapshotData = withLegacyStylesMigrated(
      snapshot.data as Record<string, any>,
      takenStyleIds,
    )

    // Edited built-in styles and favorites belong to the profile database too
    // (#1071, #1070). They are merged: the snapshot's version of a style
    // replaces this browser's, and one the snapshot does not carry is kept.
    // Written before any cyweb-db row (review on #1083): a tab that boots
    // meanwhile must not find bindings to a favorite whose row is not there
    // yet, and call them orphaned. Each style is written under its write
    // lock, so a move of the same style in another tab cannot interleave.
    let importedProfileStyles: number | undefined
    if (profileImport !== undefined && profileImport.styles.length > 0) {
      try {
        const styles = await withUniqueFavoriteNames(profileImport.styles)
        for (const style of styles) {
          await withStyleWriteLock(style.id, () => putProfileStyle(style))
        }
        importedProfileStyles = styles.length
        // Only the importing tab reloads: the others re-read these styles
        // (review on #1077). Announced after the write, so they find it.
        styles.forEach((style) => announceProfileStyleChange(style.id))
      } catch (profileError) {
        errors.push(
          `Styles: ${profileError instanceof Error ? profileError.message : String(profileError)}`,
        )
      }
    }

    // A workspace style whose id a favorite here has would be hidden by it:
    // the next start lets the profile row win (review on #1083). It gets a
    // new id, and its bindings follow, so the snapshot's look is restored.
    // One the snapshot itself carries as a favorite is that favorite's
    // leftover copy, and is dropped.
    if (
      objectStores === undefined ||
      objectStores.includes(ObjectStoreNames.SharedStyles)
    ) {
      snapshotData = await withFavoriteIdsFreed(
        snapshotData,
        new Set((profileImport?.styles ?? []).map((style) => style.id)),
      )
    }

    // Only clear existing data once the snapshot is known to be valid —
    // never before (a corrupt file must not destroy user data). All app
    // stores are cleared, not just workspace, so "replace" really replaces
    // (R2-8); dexie-observable internals are left alone.
    if (clearExisting) {
      for (const storeName of Object.values(ObjectStoreNames)) {
        try {
          await (db as any)[storeName].clear()
        } catch (clearError) {
          logDb.warn(
            `[importDatabaseSnapshot] Failed to clear ${storeName}:`,
            clearError,
          )
        }
      }
      logDb.info('[importDatabaseSnapshot] Existing app stores cleared')
    }

    // Keys mapping for each object store (primary keys)
    // This is a fallback for known stores; we'll try to get the primary key from the table schema if not found
    const Keys: Record<string, string> = {
      [ObjectStoreNames.Workspace]: 'id',
      [ObjectStoreNames.Summaries]: 'externalId',
      [ObjectStoreNames.CyNetworks]: 'id',
      [ObjectStoreNames.CyTables]: 'id',
      [ObjectStoreNames.CyNetworkViews]: 'id',
      [ObjectStoreNames.UiState]: 'id',
      [ObjectStoreNames.ViewSelections]: 'id',
      [ObjectStoreNames.Filters]: 'id',
      [ObjectStoreNames.OpaqueAspects]: 'id',
      [ObjectStoreNames.UndoStacks]: 'id',
      [ObjectStoreNames.WorkspaceFilters]: 'id',
      [ObjectStoreNames.AppliedWorkspaceFilters]: 'id',
      [ObjectStoreNames.SharedStyles]: 'id',
      [ObjectStoreNames.StyleBindings]: 'id',
    }

    // Helper function to get primary key for a store
    const getPrimaryKey = (storeName: string): string | null => {
      // First try the Keys mapping
      if (Keys[storeName]) {
        return Keys[storeName]
      }
      // Fallback: try to get from table schema
      try {
        const table = (db as any)[storeName]
        if (table && table.schema && table.schema.primKey) {
          return table.schema.primKey.name
        }
      } catch (error) {
        logDb.warn(
          `[importDatabaseSnapshot] Could not get primary key for ${storeName}:`,
          error,
        )
      }
      return null
    }

    // Determine which stores to import.
    // Only known app object stores are ever imported — legacy snapshots
    // contain dexie-observable's internal tables (_changes, _syncNodes, …),
    // and putting another profile's change-log into the local tables
    // corrupts cross-tab sync (REVIEW.md R2-7).
    const knownStoreNames = new Set<string>(Object.values(ObjectStoreNames))
    const requestedStores =
      objectStores ||
      Object.keys(snapshotData).filter((key) => snapshotData[key] !== undefined)
    const storesToImport = requestedStores.filter((storeName) => {
      if (knownStoreNames.has(storeName)) {
        return true
      }
      logDb.info(
        `[importDatabaseSnapshot] Ignoring unknown/internal store: ${storeName}`,
      )
      return false
    })

    // Import each object store
    for (const storeName of storesToImport) {
      if (!snapshotData[storeName]) {
        logDb.info(
          `[importDatabaseSnapshot] Store ${storeName} not found in snapshot, skipping`,
        )
        continue
      }

      try {
        const records = snapshotData[storeName]
        if (!Array.isArray(records)) {
          errors.push(`Store ${storeName}: data is not an array`)
          continue
        }

        await db.transaction('rw', (db as any)[storeName], async () => {
          // Get primary key for this store
          const primaryKey = getPrimaryKey(storeName)
          if (!primaryKey) {
            errors.push(
              `Store ${storeName}: Could not determine primary key. Skipping store.`,
            )
            importedCounts[storeName] = 0
            return
          }

          // Sanitize records (prototype-pollution protection) and drop
          // records without a primary key
          const sanitizedRecords: any[] = []
          for (const record of records) {
            const sanitizedRecord = sanitizeRecord(record)
            if (storeName === ObjectStoreNames.Workspace) {
              // Installed apps no longer live in the workspace row (#1026);
              // they are merged into the profile database below.
              delete sanitizedRecord?.installedApps
            }
            if (!sanitizedRecord[primaryKey]) {
              errors.push(
                `Store ${storeName}: Record missing required key "${primaryKey}"`,
              )
              continue
            }
            sanitizedRecords.push(sanitizedRecord)
          }

          // Bulk existence check + bulkPut instead of a per-record
          // await get()/put() loop (REVIEW.md A6)
          let recordsToImport = sanitizedRecords
          let skipped = 0
          if (merge && skipConflicts) {
            const keys = sanitizedRecords.map((record) => record[primaryKey])
            const existing = await (db as any)[storeName].bulkGet(keys)
            recordsToImport = sanitizedRecords.filter(
              (_record, index) => existing[index] === undefined,
            )
            skipped = sanitizedRecords.length - recordsToImport.length
          }

          try {
            await (db as any)[storeName].bulkPut(recordsToImport)
            importedCounts[storeName] = recordsToImport.length
          } catch (bulkError: any) {
            // Dexie BulkError carries per-record failures; the rest of
            // the batch is still written
            const failureCount = bulkError?.failures
              ? Object.keys(bulkError.failures).length
              : recordsToImport.length
            importedCounts[storeName] = recordsToImport.length - failureCount
            errors.push(
              `Store ${storeName}: Failed to import ${failureCount} record(s): ${bulkError instanceof Error ? bulkError.message : String(bulkError)}`,
            )
          }

          if (merge && skipConflicts) {
            skippedCounts[storeName] = skipped
          }
        })
      } catch (storeError) {
        errors.push(`Store ${storeName}: ${storeError}`)
      }
    }

    // Installed apps belong to the profile database (#1026). They are merged:
    // added or updated, never removed, so a replace-import keeps the apps
    // this browser already has.
    let importedInstalledApps: number | undefined
    if (profileImport !== undefined) {
      const { installed } = profileImport
      try {
        await putInstalledApps(installed)
        importedInstalledApps = installed.length
      } catch (profileError) {
        errors.push(
          `Installed apps: ${profileError instanceof Error ? profileError.message : String(profileError)}`,
        )
      }
    }

    // Settings the caller listed, each validated by its own parse. Saved
    // over the current value; one the snapshot lacks is left as it is.
    const importedSettings: string[] = []
    if (profileImport !== undefined) {
      for (const [key, value] of Object.entries(profileImport.settings)) {
        try {
          await putProfileSetting(key, value)
          importedSettings.push(key)
        } catch (profileError) {
          errors.push(
            `Setting ${key}: ${profileError instanceof Error ? profileError.message : String(profileError)}`,
          )
        }
      }
    }

    const result: ImportResult = {
      success: errors.length === 0,
      importedCounts: importedCounts as Record<ObjectStoreNamesType, number>,
      ...(importedInstalledApps !== undefined && { importedInstalledApps }),
      ...(importedSettings.length > 0 && { importedSettings }),
      ...(importedProfileStyles !== undefined && { importedProfileStyles }),
      ...(Object.keys(skippedCounts).length > 0 && { skippedCounts }),
      ...(errors.length > 0 && { errors }),
    }

    logDb.info('[importDatabaseSnapshot] Import completed:', result)
    return result
  } catch (e) {
    logDb.error('[importDatabaseSnapshot] error:', e)
    throw e
  }
}

/**
 * Imports a database snapshot from a File object.
 *
 * @param file - File object containing the JSON snapshot
 * @param options - Import options
 * @returns Promise resolving to ImportResult
 * @throws Error if file validation, read, or import fails
 */
export const importDatabaseSnapshotFromFile = async (
  file: File,
  options: ImportOptions = {},
): Promise<ImportResult> => {
  try {
    // Validate file before reading
    const fileValidation = validateSnapshotFile(file)
    if (!fileValidation.isValid) {
      throw new Error(`File validation failed: ${fileValidation.errorMessage}`)
    }

    if (fileValidation.warnings.length > 0) {
      logDb.warn(
        '[importDatabaseSnapshotFromFile] File validation warnings:',
        fileValidation.warnings,
      )
    }

    // Read file with size check
    if (file.size > MAX_SNAPSHOT_SIZE_BYTES) {
      throw new Error(
        `File size (${file.size} bytes) exceeds maximum allowed size (${MAX_SNAPSHOT_SIZE_BYTES} bytes)`,
      )
    }

    // Use file.text() if available, otherwise fall back to FileReader for test compatibility
    let text: string
    if (typeof file.text === 'function') {
      text = await file.text()
    } else {
      // Fallback for environments where file.text() is not available (e.g., some test environments)
      text = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as string)
        reader.onerror = () => reject(reader.error)
        reader.readAsText(file)
      })
    }
    // Replace semantics ("This will replace all existing data" in the UI):
    // the clear happens inside importDatabaseSnapshot, only after the
    // snapshot validates
    return await importDatabaseSnapshot(text, {
      ...options,
      clearExisting: true,
    })
  } catch (e) {
    logDb.error('[importDatabaseSnapshotFromFile] error:', e)
    throw e
  }
}

/**
 * Manual database snapshot export function for browser console.
 * Exposed on window.debug.exportSnapshot when debug mode is enabled.
 *
 * This is a convenience wrapper around exportDatabaseSnapshotToFile that provides
 * console-friendly output and allows overriding the app version.
 *
 * Usage in browser console:
 *   await window.debug.exportSnapshot('1.0.4')
 *
 * @param exportVersion - Optional app version string (defaults to package.json version)
 */
export const manualExportSnapshot = async (
  exportVersion?: string,
): Promise<void> => {
  try {
    console.log('🚀 Starting database snapshot export...')

    // Get database info for logging
    const db = await getDb()
    const dbVersion = getDatabaseVersion()
    const objectStoreNames = db.tables.map((table) => table.name)
    const appVersion = exportVersion || packageJson.version || '1.0.0'

    console.log(`📦 Database: cyweb-db`)
    console.log(`🔢 Database Version: ${dbVersion}`)
    console.log(
      `📋 Object Stores (${objectStoreNames.length}):`,
      objectStoreNames.join(', '),
    )
    console.log(`📱 App Version: ${appVersion}`)

    // Generate filename with custom version if provided
    let filename: string | undefined
    if (exportVersion) {
      const date = new Date().toISOString().split('T')[0] // YYYY-MM-DD
      filename = `cyweb-db-snapshot-${exportVersion}-${date}.json`
    }

    console.log('\n📊 Exporting database...')

    // Export and get snapshot JSON for stats
    const snapshotJson = await exportDatabaseSnapshot()
    const snapshot = JSON.parse(snapshotJson)

    // Generate filename if not provided
    if (!filename) {
      const date = new Date().toISOString().split('T')[0] // YYYY-MM-DD
      filename = `cyweb-db-snapshot-${appVersion}-${date}.json`
    }

    // Download the file
    const blob = new Blob([snapshotJson], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)

    // Calculate stats
    const totalRecords = Object.values(snapshot.data).reduce(
      (sum: number, arr: any) => sum + (Array.isArray(arr) ? arr.length : 0),
      0,
    )
    const snapshotSize = snapshotJson.length
    const snapshotSizeMB = (snapshotSize / (1024 * 1024)).toFixed(2)

    console.log('\n✅ Snapshot exported successfully!')
    if (filename) {
      console.log(`📁 Filename: ${filename}`)
    }
    console.log(`📊 Total records: ${totalRecords}`)
    console.log(`💾 File size: ${snapshotSizeMB} MB`)
    console.log('\n📋 Snapshot structure:')
    console.log('  - metadata.version:', snapshot.metadata.version)
    console.log('  - metadata.exportDate:', snapshot.metadata.exportDate)
    console.log('  - metadata.exportVersion:', snapshot.metadata.exportVersion)
    if (snapshot.metadata.buildId) {
      console.log('  - metadata.buildId:', snapshot.metadata.buildId)
    }
    if (snapshot.metadata.buildDate) {
      console.log('  - metadata.buildDate:', snapshot.metadata.buildDate)
    }
    console.log('  - data keys:', Object.keys(snapshot.data).join(', '))
  } catch (error) {
    console.error('\n❌ Export failed:', error)
    if (error instanceof Error) {
      console.error('Stack:', error.stack)

      if (error.name === 'VersionError') {
        console.error('\n💡 Tip: The database version may have changed.')
      }

      if (error.name === 'InvalidStateError') {
        console.error(
          '\n💡 Tip: The database may be in use. Close other tabs and try again.',
        )
      }
    }
    throw error
  }
}

registerDebugTool('exportSnapshot', manualExportSnapshot)
