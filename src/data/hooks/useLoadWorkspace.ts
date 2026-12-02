import { logDb } from '../../debug'
import { WorkspaceInstalledApp } from '../../models/AppModel/InstalledApp'
import { Workspace } from '../../models/WorkspaceModel'
import { deleteDb, type DeleteDbOutcome, putWorkspaceToDb } from '../db'
import { announceDatabaseReset } from '../db/lifecycle'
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
    // The app lists the saving browser wrote. Read by nothing since #1026:
    // loading a workspace leaves this browser's installed apps as they are.
    activeApps?: string[]
    serviceApps?: string[]
    installedApps?: WorkspaceInstalledApp[]
  }
}

/**
 * Hook that provides a function to load a remote workspace into the database.
 *
 * This function:
 * - Clears the current database (`cyweb-db`)
 * - Writes the workspace to the database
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
   */
  const loadWorkspace = async (
    selectedWorkspace: RemoteWorkspace,
  ): Promise<void> => {
    try {
      // Step 1: Clear the database
      logDb.info('[loadWorkspace] Clearing database')
      // Same handshake Clear Local Cache uses: other tabs hold this database open,
      // and IndexedDB will not delete one with live connections. Without it an
      // import with a second tab open reliably returns 'delete-blocked' and
      // fails below.
      const releasePeers = await announceDatabaseReset()
      let outcome: DeleteDbOutcome
      try {
        outcome = await deleteDb()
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
      // The remote options' activeApps, serviceApps and installedApps are
      // ignored.

      logDb.info('[loadWorkspace] Writing workspace to database', workspace)
      await putWorkspaceToDb(workspace)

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
