/**
 * @deprecated The Module Federation exposure of this store (cyweb/WorkspaceStore) is deprecated for external apps.
 * This store is still actively used internally by the host application — it is NOT being removed.
 * External apps should use the App API (e.g., `cyweb/NetworkApi`) instead of importing this store directly.
 * This cyweb/WorkspaceStore Module Federation export will be removed after 2 release cycles.
 */
import { create, StateCreator, StoreApi } from 'zustand'
import { subscribeWithSelector } from 'zustand/middleware'
import { immer } from 'zustand/middleware/immer'

import { logStore } from '../../../debug'
import { IdType } from '../../../models/IdType'
import { WorkspaceStore } from '../../../models/StoreModel/WorkspaceStoreModel'
import * as UiImpl from '../../../models/UiModel/impl/uiImpl'
import { Workspace } from '../../../models/WorkspaceModel'
import * as WorkspaceImpl from '../../../models/WorkspaceModel/impl/workspaceImpl'
import { saveWorkspaceToDb } from '../../db'
import { toPlainObject } from '../../db/serialization'
import { isHydrating } from './hydrationContext'
import { useUiStateStore } from './UiStateStore'

const EMPTY_WORKSPACE: Workspace = {
  id: '',
  name: '',
  isRemote: false,
  networkIds: [],
  networkModified: {},
  creationTime: new Date(),
  localModificationTime: new Date(),
  currentNetworkId: '',
}

/**
 * Blank `currentNetworkId` before the workspace goes to IndexedDB.
 *
 * Which network a tab is looking at is per-tab view state — every tab has its
 * own address bar — but it was being written to the single shared workspace row,
 * so tabs overwrote each other's navigation. Hydration used to mask the field on
 * read, which was not enough: the next local workspace mutation wrote this tab's
 * value straight back into the shared row.
 *
 * The per-tab sources of truth are the URL and the sessionStorage backstop in
 * `src/data/tabState/tabNetwork.ts`; the field is kept in the in-memory store (lots
 * of code reads it) but is no longer shared. Blanked rather than omitted so the
 * row still satisfies `validateWorkspace`.
 */
const withoutTabNetworkId = (workspace: Workspace): Workspace => ({
  ...workspace,
  currentNetworkId: '',
})

/**
 * Compare two workspace rows ignoring `localModificationTime`, which changes on
 * every mutation and would defeat the no-op check.
 */
const isSameSharedWorkspace = (a: Workspace, b: Workspace): boolean =>
  JSON.stringify({ ...a, localModificationTime: 0 }) ===
  JSON.stringify({ ...b, localModificationTime: 0 })

/** What `setStartupWorkspace` is publishing changes to, only while it runs. */
let startupSnapshot: Workspace | undefined

/**
 * Save the workspace under its new id again, once, after the first attempt
 * failed. Without this, later saves would find the row still under the old id
 * and take it for one that another tab renamed.
 */
const retryIdChange = async (id: IdType, previous: Workspace) => {
  const { workspace } = useWorkspaceStore.getState()
  if (workspace.id === id) {
    await saveWorkspaceToDb(
      toPlainObject(withoutTabNetworkId(workspace)),
      previous,
    )
  }
}

const persist =
  (config: StateCreator<WorkspaceStore>) =>
  (
    set: StoreApi<WorkspaceStore>['setState'],
    get: StoreApi<WorkspaceStore>['getState'],
    api: StoreApi<WorkspaceStore>,
  ) => {
    return config(
      (args) => {
        logStore.info('[WorkspaceStore]: Persisting workspace store')
        const stateBefore = get().workspace
        const snapshot = stateBefore.id === '' ? startupSnapshot : undefined
        const lastWorkspace = snapshot ?? stateBefore
        set(args)
        const newWorkspace = get().workspace
        if (
          !isHydrating() &&
          stateBefore !== newWorkspace &&
          newWorkspace.id !== ''
        ) {
          // Convert Immer proxy to plain object before saving
          const plainWorkspace = toPlainObject(
            withoutTabNetworkId(newWorkspace),
          )
          // Switching networks changes only per-tab state, so it leaves the
          // shared row byte-identical — skip the write rather than mint a
          // change record every other tab would then hydrate.
          if (
            !isSameSharedWorkspace(
              plainWorkspace,
              // The snapshot is the stored row, which can still hold a network
              // id to blank
              toPlainObject(snapshot ?? withoutTabNetworkId(lastWorkspace)),
            )
          ) {
            const isIdChange =
              lastWorkspace.id !== '' && lastWorkspace.id !== newWorkspace.id
            void saveWorkspaceToDb(plainWorkspace, lastWorkspace)
              .catch((e) => {
                if (isIdChange) {
                  logStore.warn(
                    '[WorkspaceStore]: Failed to change the workspace id; retrying',
                    e,
                  )
                  return retryIdChange(newWorkspace.id, lastWorkspace)
                }
                throw e
              })
              .catch((e) => {
                logStore.error(
                  `[${useWorkspaceStore.name}]: Failed to persist workspace`,
                  e,
                )
              })
          }
        }
      },
      get,
      api,
    )
  }
export const useWorkspaceStore = create(
  subscribeWithSelector(
    immer<WorkspaceStore>(
      persist((set) => ({
        workspace: EMPTY_WORKSPACE,
        set: (workspace: Workspace) => {
          set((state) => {
            state.workspace = workspace
            return state
          })
        },
        setId: (id: IdType) => {
          set((state) => {
            state.workspace = WorkspaceImpl.setId(state.workspace, id)
            return state
          })
        },
        setCurrentNetworkId: (newId: IdType) => {
          set((state) => {
            state.workspace = WorkspaceImpl.setCurrentNetworkId(
              state.workspace,
              newId,
            )
            return state
          })
          // The active view follows, or the table browser, layout tools and
          // search act on the network shown before. Only a URL-driven load
          // used to set it, so App API switches never did (#927). A view of
          // the new network is kept: a selected subnetwork, or the boot
          // restore of ?activeNetworkView=. Read the committed id, not newId:
          // subscribers run inside set(), and one that switched again (a
          // network:switched listener) has already moved the view on.
          const currentId =
            useWorkspaceStore.getState().workspace.currentNetworkId
          const ui = useUiStateStore.getState()
          if (!UiImpl.isViewOfNetwork(ui.ui.activeNetworkView, currentId)) {
            ui.setActiveNetworkView(currentId)
          }
        },
        setName: (name: string) => {
          set((state) => {
            state.workspace = WorkspaceImpl.setName(state.workspace, name)
            return state
          })
        },
        setIsRemote: (isRemote: boolean) => {
          set((state) => {
            state.workspace = WorkspaceImpl.setIsRemote(
              state.workspace,
              isRemote,
            )
            return state
          })
        },
        addNetworkIds: (ids: IdType | IdType[]) => {
          set((state) => {
            state.workspace = WorkspaceImpl.addNetworkIds(state.workspace, ids)
            return state
          })
        },
        deleteCurrentNetwork: () => {
          set((state) => {
            state.workspace = WorkspaceImpl.deleteCurrentNetwork(
              state.workspace,
            )
            return state
          })
        },
        deleteAllNetworks: () => {
          set((state) => {
            state.workspace = WorkspaceImpl.deleteAllNetworks(state.workspace)
            return state
          })
        },
        deleteNetwork: (id: IdType | IdType[]) => {
          set((state) => {
            state.workspace = WorkspaceImpl.deleteNetwork(state.workspace, id)
            return state
          })
        },
        setNetworkModified: (networkId: IdType, isModified: boolean) => {
          set((state) => {
            state.workspace = WorkspaceImpl.setNetworkModified(
              state.workspace,
              networkId,
              isModified,
            )
            return state
          })
        },

        deleteNetworkModifiedStatus: (networkId: IdType) => {
          set((state) => {
            state.workspace = WorkspaceImpl.deleteNetworkModifiedStatus(
              state.workspace,
              networkId,
            )
            return state
          })
        },

        deleteAllNetworkModifiedStatuses: () => {
          set((state) => {
            state.workspace = WorkspaceImpl.deleteAllNetworkModifiedStatuses(
              state.workspace,
            )
            return state
          })
        },
      })),
    ),
  ),
)

/**
 * Publish the workspace that startup read from the database, with the networks
 * the URL added to it. Only those are persisted: `stored`, the workspace as it
 * was read, can be out of date, since another tab may have changed the row
 * while the URL's networks were fetched.
 */
export const setStartupWorkspace = (
  workspace: Workspace,
  stored: Workspace,
): void => {
  startupSnapshot = stored
  try {
    useWorkspaceStore.getState().set(workspace)
  } finally {
    startupSnapshot = undefined
  }
}
