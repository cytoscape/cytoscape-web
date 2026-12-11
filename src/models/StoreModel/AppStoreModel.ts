import { AppCatalogEntry } from '../AppModel/AppCatalogEntry'
import { AppLoadFailure } from '../AppModel/AppLoadFailure'
import { AppLoadState, SettableAppLoadState } from '../AppModel/AppLoadState'
import { AppStatus } from '../AppModel/AppStatus'
import { CyApp } from '../AppModel/CyApp'
import {
  AppSource,
  InstalledApp,
  InstalledClientApp,
} from '../AppModel/InstalledApp'
import { ManifestSource } from '../AppModel/ManifestSource'
import { ServiceApp } from '../AppModel/ServiceApp'
import { ServiceAppTask } from '../AppModel/ServiceAppTask'

export interface AppState {
  apps: Record<string, CyApp>

  // Installed service apps, keyed by the service URL. The session copy of the
  // `service` records in the profile database (#1026).
  serviceApps: Record<string, ServiceApp>

  // Installed client apps, keyed by app id. The session copy of the `client`
  // records in the profile database (#1026), and the durable on/off state the
  // App Manager seeds the session from.
  installedClientApps: Record<string, InstalledClientApp>

  // True when the profile database could not be read at startup. Installs and
  // changes then last for this session only, so nothing is written over
  // records this session could not see.
  installedAppsReadOnly: boolean

  // Status of the remote task
  currentTask?: ServiceAppTask

  // Merged app catalog (manifest ∪ installed client apps), session-local
  catalog: Record<string, AppCatalogEntry>

  // Provenance of each merged catalog entry (manifest | appstore | snapshot),
  // session-local; records which entry won the merge, not whether the manifest
  // still ships the app
  catalogSources: Record<string, AppSource>

  // Ids the resolved manifest carries, independent of which entry won the
  // merge; consumed by the App Manager UI to decide removability (§12.3)
  manifestIds: string[]

  // Per-app runtime load state (session-local, not persisted)
  loadStates: Record<string, AppLoadState>

  // Why each failed app failed, keyed by the same catalog id as loadStates.
  // Session-local like loadStates; only ids whose loadState is 'failed' have
  // an entry (§719). Kept beside loadStates rather than folded into
  // AppLoadState so the four bare string comparisons in the UI keep working.
  loadErrors: Record<string, AppLoadFailure>

  // The catalog entry each loaded module came from, keyed by app id
  // (session-local). It differs from catalog[id] while an older version keeps
  // running after a Refresh brought another (runtime spec §7.5), so the App
  // Manager names the running version from here, and a different catalog URL
  // tells activation to swap the module.
  loadedEntries: Record<string, AppCatalogEntry>

  // User-configured manifest source (persisted to the profile database)
  manifestSource?: ManifestSource
}

export interface AppAction {
  /**
   * Seed the session apps map with the given records, built by the caller
   * from the installed client apps (§8.4) and the core apps.
   */
  restore: (apps: CyApp[]) => Promise<void>

  /**
   * Replace the session copy of the installed apps with the records read
   * from the profile database. `undefined` means the database could not be
   * read: the session starts with none and `installedAppsReadOnly` is set.
   */
  setInstalledApps: (records: readonly InstalledApp[] | undefined) => void

  /**
   * Add or replace an installed client app, in the session and the profile
   * database. Rejects when the database cannot take the write; the session
   * copy is updated either way.
   */
  putInstalledClientApp: (record: InstalledClientApp) => Promise<void>

  /**
   * Record an installed client app's on/off state. A no-op (with a warning)
   * for an id with no record.
   */
  setInstalledClientAppStatus: (id: string, status: AppStatus) => Promise<void>

  /** Remove an installed client app, from the session and the database. */
  removeInstalledClientApp: (id: string) => Promise<void>

  /**
   * Add an app from the external module
   *
   * @param app
   * @returns
   */
  add: (app: CyApp) => Promise<void>

  /**
   * Fetch service metadata and add it to the store
   *
   * @param url - ServiceApp endpoint to be added
   */
  addService: (url: string) => Promise<void>

  /**
   * Remove an app from the store
   *
   * @param id
   * @returns
   */
  removeService: (url: string) => void

  /**
   * Re-fetch the metadata for an already-registered service app and replace it
   * in the store, so UI/parameter changes made on the service are picked up
   * without removing and re-adding the app.
   *
   * @param url - ServiceApp endpoint to refresh
   */
  refreshService: (url: string) => Promise<void>

  /**
   * Re-fetch the metadata for every registered service app. Individual
   * failures are logged and do not abort the others.
   */
  refreshAllServices: () => Promise<void>

  /**
   * Set current status of the app
   *
   * @param id
   * @param status
   * @returns
   */
  setStatus: (id: string, status: AppStatus) => void

  /**
   * Set current task of the app
   *
   * @param task
   * @returns
   */
  setCurrentTask: (task: ServiceAppTask) => void

  /**
   * Clear current task
   *
   * @returns
   */
  clearCurrentTask: () => void

  /**
   * Update one parameter value for the service call. `key` follows the
   * parameter key rule (`parameterKeys`): the parameter's displayName, or
   * its group path joined with '/' when two parameters share a displayName.
   * Values stay strings, as the service protocol sends and receives them.
   */
  updateServiceParameter: (url: string, key: string, value: string) => void

  /**
   * Update the input column (selected column in the table)
   * name for the service call
   *
   * @param url - Service App ID
   * @param name - Input column name (key)
   * @param columnName - New column name to be used in the service call
   *
   */
  updateInputColumn: (url: string, name: string, columnName: string) => void

  /**
   * Replace the entire catalog with new entries plus their provenance.
   * When `sources` is omitted, every entry defaults to `'manifest'`.
   * When `manifestIds` is omitted, it falls back to the entries whose
   * resolved source is `'manifest'`.
   *
   * Drops any `'failed'` state whose recorded failure names a URL the new
   * entry no longer uses — a refreshed manifest that fixes the bundle URL
   * must not leave the row without a control (#719).
   */
  setCatalog: (
    entries: AppCatalogEntry[],
    sources?: Record<string, AppSource>,
    manifestIds?: string[],
  ) => void

  /**
   * Set the runtime load state for a specific app. Clears any recorded
   * failure — a new state supersedes the last reason.
   *
   * `'failed'` is excluded: it would clear the reason it needs. Use
   * `setLoadFailed`.
   */
  setLoadState: (id: string, state: SettableAppLoadState) => void

  /**
   * Mark an app failed and record why. Writes both `loadStates[id] = 'failed'`
   * and `loadErrors[id]`, so a failed app always has a reason to show.
   */
  setLoadFailed: (id: string, failure: AppLoadFailure) => void

  /**
   * Record the catalog entry a loaded module came from, or clear it with
   * `undefined` when the module is dropped from memory.
   */
  setLoadedEntry: (id: string, entry: AppCatalogEntry | undefined) => void

  /**
   * Set or clear the manifest source (persisted to the profile database)
   */
  setManifestSource: (source: ManifestSource | undefined) => void

  /**
   * Remove an app's session state: apps, loadStates, loadErrors and
   * loadedEntries. Its install record is removed by
   * `removeInstalledClientApp`.
   */
  remove: (id: string) => void
}

export type AppStore = AppState & AppAction
