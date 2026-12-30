import { logDb } from '../../debug'
import { IdType } from '../../models/IdType'
import { Workspace } from '../../models/WorkspaceModel'
import { withTimeout } from '../../utils/withTimeout'
import { type DeleteDbOutcome, putOpenedWorkspaceToDb } from '../db'
import { deleteDbKeepingStyles, getKeptStyles } from '../db/keptStyles'
import { announceDatabaseReset } from '../db/lifecycle'
import {
  appsMoveFailedAtBoot,
  moveAppsBeforeUpgrade,
} from '../db/moveAppsToProfileDb'
import { fetchNdexSummaries } from '../external-api/ndex'
import { parseWorkspaceFilters } from '../workspaceFilters/workspaceFiltersDocument'
import {
  type ParsedWorkspaceStyles,
  parseWorkspaceStyles,
  planWorkspaceStyles,
  toTime,
} from '../workspaceStyles/workspaceStylesDocument'
import { suspendWritesUntilReload } from './stores/persistenceScheduler'

/**
 * Interface for a remote workspace from NDEx
 */
export interface RemoteWorkspace {
  workspaceId: string
  name: string
  networkIDs: string[]
  modificationTime: Date
  creationTime: Date
  options?: {
    currentNetwork?: string
    /**
     * The shared styles and which network uses which (#1072). Untrusted:
     * read it only with `parseWorkspaceStyles`.
     */
    visualStyles?: unknown
    /**
     * The FILTER tab's filters (#1162). Untrusted: read it only with
     * `parseWorkspaceFilters`.
     */
    filters?: unknown
    // A workspace saved before #1026 also carries `activeApps`, `serviceApps`
    // and `installedApps`. They are not read: loading a workspace leaves this
    // browser's installed apps as they are.
  }
}

/**
 * How long opening a workspace waits for the times of its networks. The NDEx
 * client alone would try for minutes, and the workspace can open without them.
 */
export const NETWORK_TIMES_TIMEOUT_MS = 15000

/**
 * The networks modified on NDEx since the workspace last had them (in Cytoscape
 * Desktop, or from another workspace): their CX2 is newer than the style the
 * workspace says they use. Compared with the version the workspace recorded
 * (`networkModified`), since it can be saved again without seeing the change;
 * with its own time if it recorded none. None when the times cannot be read: the
 * workspace then opens as it was saved. The bindings keep the recorded version,
 * so a later opening still finds the change.
 */
const findNetworksChangedSince = async (
  { bindings }: ParsedWorkspaceStyles,
  workspaceTime: unknown,
  accessToken: string | undefined,
): Promise<ReadonlySet<IdType>> => {
  if (bindings.length === 0) {
    return new Set()
  }
  const savedAt = toTime(workspaceTime)
  const knownTimes = new Map(
    bindings.map(({ networkId, networkModified }) => [
      networkId,
      networkModified ?? savedAt ?? Infinity,
    ]),
  )
  try {
    const summaries = await withTimeout(
      fetchNdexSummaries(
        bindings.map((binding) => binding.networkId),
        accessToken,
      ),
      NETWORK_TIMES_TIMEOUT_MS,
      'NDEx did not respond',
    )
    return new Set(
      summaries
        .filter(
          (summary) =>
            (toTime(summary.modificationTime) ?? 0) >
            (knownTimes.get(summary.externalId) ?? Infinity),
        )
        .map((summary) => summary.externalId),
    )
  } catch (e) {
    logDb.warn(
      '[loadWorkspace] Could not read when the networks were modified; using the styles of the workspace',
      e,
    )
    return new Set()
  }
}

/**
 * Hook that provides a function to load a remote workspace into the database.
 *
 * This function:
 * - Clears the current database (`cyweb-db`), keeping favorite styles
 *   (`keptStyles.ts`). Edited presets go back to the originals.
 * - Writes the workspace to the database, with its styles and which network uses
 *   which (`planWorkspaceStyles`, #1072), and its filters
 *   (`parseWorkspaceFilters`, #1162). No filter is applied.
 * - Handles errors gracefully
 *
 * The caller reloads the page after it completes. Installed apps and their
 * on/off states are left as they are: they belong to this browser, in the
 * profile database, which this path never touches (#1026).
 *
 * @returns Function to load a workspace
 */
export const useLoadWorkspace = () => {
  /**
   * Loads a remote workspace into the database.
   *
   * @param selectedWorkspace - The remote workspace to load
   * @param accessToken - To read when its networks were last modified
   */
  const loadWorkspace = async (
    selectedWorkspace: RemoteWorkspace,
    accessToken?: string,
  ): Promise<void> => {
    try {
      // Step 0: If boot could not copy the installed apps to the profile
      // database, they are still in cyweb-db, which Step 1 deletes. Copy them
      // first; if that still fails, load nothing rather than lose them.
      if (
        appsMoveFailedAtBoot() &&
        (await moveAppsBeforeUpgrade()) === 'failed'
      ) {
        throw new Error(
          'your installed apps could not be saved in this browser, and opening a workspace would delete them. Reload Cytoscape Web and try again.',
        )
      }

      // Read the styles, and ask NDEx about the networks, before anything is
      // deleted
      const styles = parseWorkspaceStyles(
        selectedWorkspace.options?.visualStyles,
        selectedWorkspace.networkIDs ?? [],
      ) ?? { styles: [], bindings: [] }
      const changedNetworks = await findNetworksChangedSince(
        styles,
        selectedWorkspace.modificationTime,
        accessToken,
      )
      const filters = parseWorkspaceFilters(selectedWorkspace.options?.filters)

      // Step 1: Clear the database
      logDb.info('[loadWorkspace] Clearing database')
      // Same handshake Clear Local Cache uses: other tabs hold this database open,
      // and IndexedDB will not delete one with live connections. Without it an
      // import with a second tab open reliably returns 'delete-blocked' and
      // fails below.
      const releasePeers = await announceDatabaseReset()
      let outcome: DeleteDbOutcome
      try {
        // Puts favorite styles back before the other tabs reload and read the
        // database (#1070)
        outcome = await deleteDbKeepingStyles()
      } finally {
        // Peers have already closed and are waiting; release them either way so
        // they reload instead of stalling until their own timeout.
        releasePeers()
      }
      if (outcome !== 'deleted') {
        // Writing the imported workspace now would either land in a database
        // whose delete is still queued (it would be destroyed underneath us) or
        // fail row by row against a connection that never reopened. The outer
        // catch rethrows, so the caller reports the failure.
        throw new Error(
          `Cannot import a workspace: the local database was not cleared (${outcome})`,
        )
      }
      // The stores still hold the old workspace until the reload below; a
      // delayed write would put it back into the database being filled
      suspendWritesUntilReload()

      // Step 2: Create and write workspace to DB
      const workspace: Workspace = {
        name: selectedWorkspace.name,
        id: selectedWorkspace.workspaceId,
        currentNetworkId: selectedWorkspace.options?.currentNetwork ?? '',
        networkIds: selectedWorkspace.networkIDs,
        localModificationTime: selectedWorkspace.modificationTime,
        creationTime: selectedWorkspace.creationTime,
        networkModified: {},
        isRemote: true,
      }

      // Installed apps are not touched: they live in the profile database,
      // which deleteDb() never deletes, and a shared workspace is untrusted
      // input that must not change which code runs in this browser (#1026).
      // The app lists an older workspace carries in its options are
      // ignored.

      logDb.info('[loadWorkspace] Writing workspace to database', workspace)
      await putOpenedWorkspaceToDb(
        workspace,
        planWorkspaceStyles(
          styles,
          await getKeptStyles(),
          (networkId) => changedNetworks.has(networkId),
          toTime(selectedWorkspace.modificationTime),
        ),
        filters,
      )

      logDb.info(
        '[loadWorkspace] Workspace loaded successfully, reloading page',
      )
    } catch (error) {
      logDb.error('[loadWorkspace] Failed to load workspace', error)
      throw error
    }
  }

  return loadWorkspace
}
