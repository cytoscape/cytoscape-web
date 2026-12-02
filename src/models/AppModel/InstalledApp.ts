import { AppCatalogEntry } from './AppCatalogEntry'
import { AppStatus } from './AppStatus'
import { ServiceMetadata } from './ServiceMetadata'

/**
 * How an installed app entered this browser.
 * - manifest: came from the manifest catalog (apps.json) and was activated
 * - appstore: installed from the App Store, Install from URL or a link, and
 *   every service app moved from the old `serviceApps` table (#1026)
 * - snapshot: restored from a workspace saved by an older version, which
 *   installed the apps a loaded workspace listed
 */
export type AppSource = 'manifest' | 'appstore' | 'snapshot'

/** The two kinds of installed app, the first half of the record's key. */
export const InstalledAppType = {
  Client: 'client',
  Service: 'service',
} as const

export type InstalledAppType =
  (typeof InstalledAppType)[keyof typeof InstalledAppType]

/**
 * A client (Module Federation) app installed in this browser.
 *
 * Wraps the full catalog entry, so the immutable remoteEntry URL is kept with
 * the record, plus the on/off state and provenance. Stored in
 * `cyweb-profile-db` › `installedApps` (#1026), which Load Workspace never
 * deletes: installing is a decision the user makes for their browser, not
 * for a workspace.
 */
export interface InstalledClientApp {
  readonly type: typeof InstalledAppType.Client
  /** `entry.id`: the Module Federation scope name */
  readonly id: string
  /** Full catalog entry, including the immutable versioned remoteEntry URL */
  readonly entry: AppCatalogEntry
  /** Last known on/off state (active | inactive | error) */
  readonly status: AppStatus
  /** How this app entered the browser */
  readonly source: AppSource
  /** ISO timestamp of installation */
  readonly installedAt: string
}

/**
 * A service app installed in this browser. A service app has no on/off
 * state: installed means available.
 */
export interface InstalledServiceApp {
  readonly type: typeof InstalledAppType.Service
  /** The service URL, normalized by `normalizeServiceAppUrl` */
  readonly id: string
  /** The metadata the service returned, with the user's parameter values */
  readonly metadata: ServiceMetadata
  readonly source: AppSource
  readonly installedAt: string
}

/**
 * One installed app, client or service. Keyed by `[type+id]`, so a client id
 * and a service URL can never be confused, whatever strings they hold.
 */
export type InstalledApp = InstalledClientApp | InstalledServiceApp

/**
 * A client app as Save Workspace writes it to NDEx under
 * `options.installedApps`. This is the format workspaces have carried since
 * before #1026 and is kept unchanged, so older hosts keep reading it.
 */
export interface WorkspaceInstalledApp {
  entry: AppCatalogEntry
  status: AppStatus
  source: AppSource
  installedAt: string
}
