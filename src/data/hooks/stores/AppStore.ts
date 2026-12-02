import { create } from 'zustand'
import { immer } from 'zustand/middleware/immer'

import { logStore } from '../../../debug'
import { AppCatalogEntry } from '../../../models/AppModel/AppCatalogEntry'
import { AppLoadFailure } from '../../../models/AppModel/AppLoadFailure'
import { SettableAppLoadState } from '../../../models/AppModel/AppLoadState'
import { AppStatus } from '../../../models/AppModel/AppStatus'
import { CyApp } from '../../../models/AppModel/CyApp'
import {
  AppSource,
  InstalledApp,
  InstalledAppType,
  InstalledClientApp,
} from '../../../models/AppModel/InstalledApp'
import {
  installedClientAppById,
  withoutUrl,
} from '../../../models/AppModel/impl/installedAppRecord'
import { ManifestSource } from '../../../models/AppModel/ManifestSource'
import { ServiceApp } from '../../../models/AppModel/ServiceApp'
import { ServiceAppTask } from '../../../models/AppModel/ServiceAppTask'
import { parseServiceMetadata } from '../../../models/AppModel/serviceMetadataSchema'
import { AppStore } from '../../../models/StoreModel/AppStoreModel'
import { parameterKeys } from '../../../models/AppModel/impl/parameters'
import * as AppStoreImpl from '../../../models/StoreModel/impl/appStoreImpl'
import { RootMenu } from '../../../models/AppModel/RootMenu'
import { resolveRootMenu } from '../../../models/AppModel/impl/menuRouting'
import {
  deleteInstalledApp,
  deleteProfileSetting,
  MANIFEST_SOURCE_SETTING,
  putInstalledApp,
  putProfileSetting,
  saveInstalledServiceApp,
} from '../../db/profileDb'

export const serviceFetcher = async (url: string): Promise<ServiceApp> => {
  // Fetch the service app metadata from the given URL

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
    },
  })
  if (!response.ok) {
    throw new Error('Failed to fetch the service metadata.')
  }

  // The endpoint is user-supplied, so the payload is external input: validate it
  // rather than casting. Without this, a malformed response registers as a
  // service app and fails later, deep in the menu or the input dialog.
  const metadata = parseServiceMetadata(await response.json())
  if (metadata === undefined) {
    throw new Error('The response is not valid service app metadata.')
  }

  const serviceApp: ServiceApp = {
    url,
    ...metadata,
  }

  const { root } = resolveRootMenu(serviceApp.cyWebMenuItem?.root)
  if (root === RootMenu.Layout) {
    const actions = serviceApp.cyWebActions || []
    if (actions.some((action) => action !== 'updateLayouts')) {
      throw new Error(
        `Service apps under the Layout menu may only declare the "updateLayouts" action.`,
      )
    }
  }

  return serviceApp
}

export const useAppStore = create(
  immer<AppStore>((set, get) => {
    /**
     * Write an installed-app change to the profile database (#1026), unless
     * the database could not be read at startup: the change then lasts for
     * this session only, so it never replaces a record this session did not
     * see. Rejects when the write fails, after logging it.
     */
    const persist = async (
      what: string,
      write: () => Promise<unknown>,
    ): Promise<void> => {
      if (get().installedAppsReadOnly) {
        logStore.warn(
          `[${useAppStore.name}]: Not saving ${what}: the profile database could not be read at startup`,
        )
        return
      }
      try {
        await write()
      } catch (error) {
        logStore.error(`[${useAppStore.name}]: Failed to save ${what}`, error)
        throw error
      }
    }

    /** Save the session's copy of one service app (metadata and values). */
    const persistService = (url: string): Promise<void> => {
      const serviceApp = get().serviceApps[url]
      if (serviceApp === undefined) return Promise.resolve()
      return persist(`service app ${url}`, () =>
        saveInstalledServiceApp(url, withoutUrl(serviceApp)),
      )
    }

    const persistClient = (record: InstalledClientApp): Promise<void> =>
      persist(`app ${record.id}`, () => putInstalledApp(record))

    return {
      apps: {},
      serviceApps: {},
      installedClientApps: {},
      installedAppsReadOnly: false,
      currentTask: undefined,
      catalog: {},
      catalogSources: {},
      manifestIds: [],
      loadStates: {},
      loadErrors: {},
      loadedEntries: {},
      manifestSource: undefined,

      restore: async (apps: CyApp[]) => {
        // Seeded by the caller from the installed client apps (the durable
        // status source, §8.4) and the core apps.
        set((state) => {
          const newState = AppStoreImpl.restore(state, apps)
          state.apps = newState.apps
          return state
        })
      },

      setInstalledApps: (records: readonly InstalledApp[] | undefined) => {
        set((state) => {
          const newState = AppStoreImpl.setInstalledApps(state, records ?? [])
          state.installedClientApps = newState.installedClientApps
          state.serviceApps = newState.serviceApps
          state.installedAppsReadOnly = records === undefined
          return state
        })
      },

      putInstalledClientApp: async (record: InstalledClientApp) => {
        set((state) => {
          const newState = AppStoreImpl.putInstalledClientApp(state, record)
          state.installedClientApps = newState.installedClientApps
          return state
        })
        await persistClient(record)
      },

      setInstalledClientAppStatus: async (id: string, status: AppStatus) => {
        const existing = installedClientAppById(get().installedClientApps, id)
        if (existing === undefined) {
          logStore.warn(
            `[${useAppStore.name}]: setInstalledClientAppStatus: app "${id}" is not installed`,
          )
          return
        }
        if (existing.status === status) return
        await get().putInstalledClientApp({ ...existing, status })
      },

      removeInstalledClientApp: async (id: string) => {
        set((state) => {
          const newState = AppStoreImpl.removeInstalledClientApp(state, id)
          state.installedClientApps = newState.installedClientApps
          return state
        })
        await persist(`removal of app ${id}`, () =>
          deleteInstalledApp(InstalledAppType.Client, id),
        )
      },

      add: async (app: CyApp) => {
        // No persistence: the durable record is the installed client app in
        // the profile database (§6.3). apps/CyApp are session-local.
        set((state) => {
          const newState = AppStoreImpl.add(state, app, undefined)
          state.apps = newState.apps
          return state
        })
      },

      addService: async (url: string) => {
        // Do not register the same service app multiple times
        if (get().serviceApps[url] !== undefined) {
          logStore.warn(
            `[${useAppStore.name}]: Service app already registered: ${url}`,
          )
          return
        }
        const serviceApp = await serviceFetcher(url)
        await persist(`service app ${url}`, () =>
          saveInstalledServiceApp(url, withoutUrl(serviceApp)),
        )

        set((state) => {
          const newState = AppStoreImpl.addService(state, serviceApp)
          state.serviceApps = newState.serviceApps
          return state
        })
      },

      removeService: (url: string) => {
        set((state) => {
          const newState = AppStoreImpl.removeService(state, url)
          state.serviceApps = newState.serviceApps
          return state
        })
        // Logged by persist; nothing else to do with a failed delete.
        persist(`removal of service app ${url}`, () =>
          deleteInstalledApp(InstalledAppType.Service, url),
        ).catch(() => {})
      },

      refreshService: async (url: string) => {
        if (get().serviceApps[url] === undefined) {
          logStore.warn(
            `[${useAppStore.name}]: Cannot refresh unregistered service app: ${url}`,
          )
          return
        }
        const serviceApp = await serviceFetcher(url)
        await persist(`service app ${url}`, () =>
          saveInstalledServiceApp(url, withoutUrl(serviceApp)),
        )

        set((state) => {
          const newState = AppStoreImpl.refreshService(state, serviceApp)
          state.serviceApps = newState.serviceApps
          return state
        })
      },

      refreshAllServices: async () => {
        const urls = Object.keys(get().serviceApps)
        await Promise.all(
          urls.map(async (url) => {
            try {
              const serviceApp = await serviceFetcher(url)
              await persist(`service app ${url}`, () =>
                saveInstalledServiceApp(url, withoutUrl(serviceApp)),
              )
              set((state) => {
                const newState = AppStoreImpl.refreshService(state, serviceApp)
                state.serviceApps = newState.serviceApps
                return state
              })
            } catch (error) {
              logStore.error(
                `[${useAppStore.name}]: Failed to refresh service app: ${url}`,
                error,
              )
            }
          }),
        )
      },

      setStatus: (id: string, status: AppStatus) => {
        // Session-only: the durable status is the installed client app record,
        // reconciled by useAppManager (§8.4).
        set((state) => {
          const newState = AppStoreImpl.setStatus(state, id, status)
          state.apps = newState.apps
          return state
        })
      },

      setCurrentTask: (task: ServiceAppTask) => {
        set((state) => {
          const newState = AppStoreImpl.setCurrentTask(state, task)
          state.currentTask = newState.currentTask
          return state
        })
      },

      clearCurrentTask: () => {
        set((state) => {
          const newState = AppStoreImpl.clearCurrentTask(state)
          state.currentTask = newState.currentTask
          return state
        })
      },

      updateServiceParameter(url: string, key: string, value: string) {
        set((state) => {
          const serviceApp = state.serviceApps[url]
          if (serviceApp === undefined) {
            throw new Error(`Service not found for URL: ${url}`)
          }

          // Addressed by the key rule (displayName, or the group path on a
          // collision) — the key the ParameterForm reports.
          if (!parameterKeys(serviceApp.parameters).includes(key)) {
            throw new Error(`Parameter not found for key: ${key}`)
          }

          const newState = AppStoreImpl.updateServiceParameter(
            state,
            url,
            key,
            value,
          )
          state.serviceApps = newState.serviceApps
          return state
        })
        // Saved from the committed state, never from the draft: Immer revokes
        // the draft's proxies when the producer returns.
        persistService(url).catch(() => {})
      },

      updateInputColumn(url: string, name: string, columnName: string) {
        set((state) => {
          const serviceApp = state.serviceApps[url]
          if (serviceApp === undefined) {
            throw new Error(`Service not found for URL: ${url}`)
          }

          const inputColumn =
            serviceApp.serviceInputDefinition?.inputColumns.find(
              (c) => c.name === name,
            )
          if (inputColumn === undefined) {
            throw new Error(`Input column not found for name: ${name}`)
          }

          const newState = AppStoreImpl.updateInputColumn(
            state,
            url,
            name,
            columnName,
          )
          state.serviceApps = newState.serviceApps
          return state
        })
        persistService(url).catch(() => {})
      },

      setCatalog: (
        entries: AppCatalogEntry[],
        sources?: Record<string, AppSource>,
        manifestIds?: string[],
      ) => {
        set((state) => {
          const newState = AppStoreImpl.setCatalog(
            state,
            entries,
            sources,
            manifestIds,
          )
          state.catalog = newState.catalog
          state.catalogSources = newState.catalogSources
          state.manifestIds = newState.manifestIds
          // A corrected bundle URL retires the failure recorded against the
          // old one, so the row gets its Enable control back (#719).
          state.loadStates = newState.loadStates
          state.loadErrors = newState.loadErrors
          return state
        })
      },

      setLoadState: (id: string, loadState: SettableAppLoadState) => {
        set((state) => {
          const newState = AppStoreImpl.setLoadState(state, id, loadState)
          state.loadStates = newState.loadStates
          state.loadErrors = newState.loadErrors
          return state
        })
      },

      setLoadFailed: (id: string, failure: AppLoadFailure) => {
        set((state) => {
          const newState = AppStoreImpl.setLoadFailed(state, id, failure)
          state.loadStates = newState.loadStates
          state.loadErrors = newState.loadErrors
          return state
        })
      },

      setLoadedEntry: (id: string, entry: AppCatalogEntry | undefined) => {
        set((state) => {
          const newState = AppStoreImpl.setLoadedEntry(state, id, entry)
          state.loadedEntries = newState.loadedEntries
          return state
        })
      },

      setManifestSource: (source: ManifestSource | undefined) => {
        if (get().manifestSource === source) return
        set((state) => {
          const newState = AppStoreImpl.setManifestSource(state, source)
          state.manifestSource = newState.manifestSource
          return state
        })
        // A browser setting, like the apps it lists: the profile database.
        persist('the manifest source', () =>
          source !== undefined
            ? putProfileSetting(MANIFEST_SOURCE_SETTING, source)
            : deleteProfileSetting(MANIFEST_SOURCE_SETTING),
        ).catch(() => {})
      },

      remove: (id: string) => {
        set((state) => {
          const newState = AppStoreImpl.removeApp(state, id)
          state.apps = newState.apps
          state.loadStates = newState.loadStates
          state.loadErrors = newState.loadErrors
          state.loadedEntries = newState.loadedEntries
          return state
        })
      },
    }
  }),
)
