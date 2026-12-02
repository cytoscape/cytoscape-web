import { z } from 'zod'

import { logModel } from '../../../debug'
import { AppStatus } from '../AppStatus'
import {
  AppSource,
  InstalledApp,
  InstalledAppType,
  InstalledClientApp,
  InstalledServiceApp,
} from '../InstalledApp'
import { ManifestSource } from '../ManifestSource'
import { ServiceApp } from '../ServiceApp'
import { ServiceMetadata } from '../ServiceMetadata'
import { parseServiceMetadata } from '../serviceMetadataSchema'
import { parseManifest } from './parseManifest'

/**
 * Validation for installed-app records read back from storage (#1026).
 *
 * A stored row is input like any other: the user can edit it in DevTools, an
 * imported snapshot can carry anything, and a row outlives the build that
 * wrote it. Every row is parsed into a fresh object here and never cast. A
 * row that fails is skipped by the caller, which logs it.
 */

const APP_SOURCES: readonly AppSource[] = ['manifest', 'appstore', 'snapshot']
const APP_STATUSES: readonly string[] = Object.values(AppStatus)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isAppSource = (value: unknown): value is AppSource =>
  typeof value === 'string' && (APP_SOURCES as string[]).includes(value)

const isAppStatus = (value: unknown): value is AppStatus =>
  typeof value === 'string' && APP_STATUSES.includes(value)

/**
 * True for an absolute http(s) URL. A client app's entry URL is code this
 * host loads, and a service app's id is the URL every run is posted to, so
 * anything else (a `javascript:` URL, a relative path) is not an app this
 * host can use. The manifest parser accepts any absolute URL.
 */
export const isHttpUrl = (value: unknown): value is string => {
  if (typeof value !== 'string' || value === '') return false
  try {
    const { protocol } = new URL(value)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

const parseClientApp = (
  row: Record<string, unknown>,
): InstalledClientApp | undefined => {
  if (!isAppStatus(row.status)) return undefined
  if (!isAppSource(row.source)) return undefined
  if (typeof row.installedAt !== 'string') return undefined
  // The manifest parser is the one gate every client entry passes, whatever
  // path it arrived by. One entry in, so one entry out or none.
  const [entry] = parseManifest([row.entry])
  if (entry === undefined || entry.id !== row.id) return undefined
  if (!isHttpUrl(entry.url)) return undefined
  return {
    type: InstalledAppType.Client,
    id: entry.id,
    entry,
    status: row.status,
    source: row.source,
    installedAt: row.installedAt,
  }
}

const parseServiceApp = (
  row: Record<string, unknown>,
): InstalledServiceApp | undefined => {
  if (!isHttpUrl(row.id)) return undefined
  if (!isAppSource(row.source)) return undefined
  if (typeof row.installedAt !== 'string') return undefined
  const metadata = parseServiceMetadata(row.metadata)
  if (metadata === undefined) return undefined
  return {
    type: InstalledAppType.Service,
    id: row.id,
    metadata: withoutUrl(metadata),
    source: row.source,
    installedAt: row.installedAt,
  }
}

/**
 * Parse one stored row into an installed-app record, or undefined when it is
 * not a valid one.
 */
export const parseInstalledApp = (row: unknown): InstalledApp | undefined => {
  if (!isRecord(row)) return undefined
  if (row.type === InstalledAppType.Client) return parseClientApp(row)
  if (row.type === InstalledAppType.Service) return parseServiceApp(row)
  return undefined
}

/**
 * Parse every row, skipping (and logging) the invalid ones.
 *
 * @param where names the source in the log line, e.g. `profile database`
 */
export const parseInstalledApps = (
  rows: readonly unknown[],
  where: string,
): InstalledApp[] => {
  const records: InstalledApp[] = []
  rows.forEach((row, index) => {
    const record = parseInstalledApp(row)
    if (record === undefined) {
      logModel.warn(
        `[parseInstalledApps]: Skipping invalid installed app at index ${index} of the ${where}`,
      )
      return
    }
    records.push(record)
  })
  return records
}

/**
 * The record for a client app as the workspace row kept it before #1026
 * (`workspace.installedApps`): an `InstalledClientApp` without `type` and
 * `id`. Read by the boot move and by import of older snapshots.
 */
export const clientAppFromWorkspaceRecord = (
  raw: unknown,
): InstalledClientApp | undefined => {
  if (!isRecord(raw) || !isRecord(raw.entry)) return undefined
  const record = parseInstalledApp({
    type: InstalledAppType.Client,
    id: raw.entry.id ?? raw.entry.name,
    entry: raw.entry,
    status: raw.status,
    source: raw.source,
    installedAt: raw.installedAt,
  })
  return record?.type === InstalledAppType.Client ? record : undefined
}

/**
 * The record for a service app as the old `serviceApps` table kept it: the
 * URL beside the fetched metadata, with no provenance or install time.
 */
export const serviceAppFromLegacyRow = (
  raw: unknown,
  installedAt: string,
): InstalledServiceApp | undefined => {
  if (!isRecord(raw)) return undefined
  const record = parseInstalledApp({
    type: InstalledAppType.Service,
    id: raw.url,
    metadata: raw,
    // Same mark as anything the user installed from a URL or a link.
    source: 'appstore',
    installedAt,
  })
  return record?.type === InstalledAppType.Service ? record : undefined
}

/** The metadata of a service app, without its URL. */
export const withoutUrl = (
  serviceApp: ServiceMetadata | ServiceApp,
): ServiceMetadata => {
  // `url` belongs to the record's key, not to the metadata the service sent.
  const { url: _url, ...metadata } = serviceApp as ServiceApp
  return metadata
}

/** The session's view of a service record: its URL beside the metadata. */
export const toServiceApp = (record: InstalledServiceApp): ServiceApp => ({
  ...record.metadata,
  url: record.id,
})

/**
 * The installed client app with this id, or undefined. An own-property
 * lookup: app ids are any JS identifier, and `constructor` or `toString`
 * would otherwise find what every object inherits.
 */
export const installedClientAppById = (
  apps: Readonly<Record<string, InstalledClientApp>>,
  id: string,
): InstalledClientApp | undefined =>
  Object.prototype.hasOwnProperty.call(apps, id) ? apps[id] : undefined

/** The client records among `records`. */
export const clientApps = (
  records: readonly InstalledApp[],
): InstalledClientApp[] =>
  records.filter(
    (record): record is InstalledClientApp =>
      record.type === InstalledAppType.Client,
  )

/** The service records among `records`. */
export const serviceApps = (
  records: readonly InstalledApp[],
): InstalledServiceApp[] =>
  records.filter(
    (record): record is InstalledServiceApp =>
      record.type === InstalledAppType.Service,
  )

const ManifestSourceSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('url'), url: z.string().url() }),
  z.object({ type: z.literal('inline'), content: z.string() }),
])

/**
 * Parse a stored manifest source, or undefined when it is not a valid one
 * (the caller then uses the deployment's default catalog).
 */
export const parseManifestSource = (
  value: unknown,
): ManifestSource | undefined => {
  if (value === undefined) return undefined
  const result = ManifestSourceSchema.safeParse(value)
  if (!result.success) {
    logModel.warn(
      '[parseManifestSource]: Ignoring an invalid stored manifest source',
    )
    return undefined
  }
  return result.data
}
