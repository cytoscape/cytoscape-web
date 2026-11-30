import { AppLoadFailure } from '../AppLoadFailure'

/**
 * User-facing text for a load failure.
 *
 * `AppLoadFailure` carries identifiers only; this is the one place that turns
 * a code into English. It lives in the model layer, not in the AppManager
 * feature, because `useAppManager` needs it for the toast and `src/data` may
 * not import from `src/features` (see `src/data/layering.test.ts`).
 *
 * Every message names the cause and what the user can do about it. For the two
 * mis-packaging codes that is "report it to the publisher" — the user caused
 * nothing and can fix nothing.
 */
export const appLoadFailureMessage = (failure: AppLoadFailure): string => {
  switch (failure.code) {
    case 'origin-blocked':
      return `Blocked: ${failure.url} is not an allowed app origin.`
    case 'fetch-failed':
      return `Could not fetch ${failure.url} (${failure.message}). Reload the page to try again.`
    case 'no-app-config':
      return `The bundle at ${failure.url} exports no AppConfig. The app is mis-packaged — report it to its publisher.`
    case 'id-mismatch':
      return `The bundle declares the id "${failure.received}" but the catalog lists "${failure.expected}". The app is mis-packaged — report it to its publisher.`
    case 'mount-failed':
      return `The app loaded but failed to start: ${failure.message}`
    case 'incompatible-host':
      return `Needs Cytoscape Web ${failure.range}${
        failure.hostVersion === undefined
          ? ''
          : `; this is ${failure.hostVersion}`
      }. It stays off until a version that supports this Cytoscape Web is available.`
  }
}

/**
 * The same text prefixed with the app's name, for a toast shown away from the
 * App Manager list.
 */
export const appLoadFailureToast = (
  name: string,
  failure: AppLoadFailure,
): string => `Could not load "${name}". ${appLoadFailureMessage(failure)}`

export type WorkspaceRestoreAppNoticeReason =
  | 'origin-blocked'
  | 'incompatible-host'
  | 'invalid'

export interface WorkspaceRestoreAppNoticeItem {
  name: string
  reason: WorkspaceRestoreAppNoticeReason
}

const turnedOffReasonText = (item: WorkspaceRestoreAppNoticeItem): string => {
  if (item.reason === 'origin-blocked') {
    return `${item.name} isn't from an allowed source`
  }
  return `${item.name} needs a newer Cytoscape Web`
}

/**
 * Plain notice summarizing apps turned off or invalid app entries skipped when
 * restoring an NDEx workspace.
 */
export const workspaceRestoreAppNoticeMessage = (
  items: readonly WorkspaceRestoreAppNoticeItem[],
): string => {
  if (items.length === 0) return ''

  const turnedOff = items.filter(
    (item) =>
      item.reason === 'origin-blocked' || item.reason === 'incompatible-host',
  )
  const invalid = items.filter((item) => item.reason === 'invalid')

  const parts: string[] = []
  if (turnedOff.length > 0) {
    const header =
      turnedOff.length === 1
        ? '1 app from this workspace was turned off'
        : `${turnedOff.length} apps from this workspace were turned off`
    parts.push(`${header}: ${turnedOff.map(turnedOffReasonText).join('; ')}.`)
  }
  if (invalid.length > 0) {
    const scope = turnedOff.length === 0 ? ' from this workspace' : ''
    const header =
      invalid.length === 1
        ? `1 invalid app entry${scope} was skipped`
        : `${invalid.length} invalid app entries${scope} were skipped`
    parts.push(`${header}: ${invalid.map((item) => item.name).join('; ')}.`)
  }

  return parts.join(' ')
}
