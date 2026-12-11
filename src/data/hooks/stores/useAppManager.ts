import { useContext, useEffect, useRef, useState } from 'react'

import { buildPerAppApis } from '../../../app-api/core/perAppApis'
import { createResourceApi } from '../../../app-api/core/resourceApi'
import type { CyAppWithLifecycle } from '../../../app-api/types/AppContext'
import type {
  RegisterLayoutOptions,
  RegisterMenuItemOptions,
  RegisterModalOptions,
  RegisterNetworkSearchProviderOptions,
  RegisterPanelOptions,
} from '../../../app-api/types/AppResourceTypes'
import { AppConfigContext } from '../../../AppConfigContext'
import { logApp } from '../../../debug'
import {
  incompatibleHostFailure,
  isAllowedOrigin,
  isCatalogEntryAllowed,
  runsOnThisHost,
} from '../../../features/AppManager/install/installGate'
import { loadRemoteApp } from '../../../features/AppManager/loader/loadRemoteApp'
import { composeCatalog } from '../../../features/AppManager/manifest/composeCatalog'
import { obtainCatalogEntries } from '../../../features/AppManager/manifest/obtainCatalogEntries'
import { AppCatalogEntry } from '../../../models/AppModel/AppCatalogEntry'
import { AppLoadFailure } from '../../../models/AppModel/AppLoadFailure'
import { AppStatus } from '../../../models/AppModel/AppStatus'
import { AppInstallOutcome } from '../../../models/AppModel/AppVersionChange'
import { CyApp } from '../../../models/AppModel/CyApp'
import {
  InstalledApp,
  InstalledAppType,
  InstalledClientApp,
} from '../../../models/AppModel/InstalledApp'
import { appLoadFailureToast } from '../../../models/AppModel/impl/appLoadFailureMessage'
import { appVersionChange } from '../../../models/AppModel/impl/appVersion'
import {
  installedClientAppById,
  parseManifestSource,
} from '../../../models/AppModel/impl/installedAppRecord'
import { startupAppStatus } from '../../../models/AppModel/impl/startupAppStatus'
import { ManifestSource } from '../../../models/AppModel/ManifestSource'
import { MessageSeverity } from '../../../models/MessageModel'
import { appsMoveFailedAtBoot } from '../../db/moveAppsToProfileDb'
import {
  getProfileSetting,
  MANIFEST_SOURCE_SETTING,
  readInstalledApps,
} from '../../db/profileDb'
import { cleanupAllForApp } from './AppCleanupRegistry'
import { mountApp, unmountAllApps, unmountApp } from './appLifecycle'
import { useAppStore } from './AppStore'
import { useMessageStore } from './MessageStore'
import { waitForWorkspaceHydration } from './waitForWorkspaceHydration'

// Fast ID-to-CyApp lookup for lifecycle calls.
// Starts empty — apps are loaded dynamically at runtime (Phase 4).
export const appRegistry = new Map<string, CyApp>()

/**
 * Command surface exposed by useAppManager.
 * UI components call these instead of manipulating AppStore directly.
 */
export interface AppManagerCommands {
  activateApp: (id: string) => Promise<void>
  deactivateApp: (id: string) => Promise<void>
  retryApp: (id: string) => Promise<void>
  refreshCatalog: () => Promise<void>
  setManifestSource: (source: ManifestSource | undefined) => void
  removeOrphan: (id: string) => void
  installApp: (
    entry: AppCatalogEntry,
    opts?: { activate?: boolean },
  ) => Promise<AppInstallOutcome>
  /**
   * What `installApp` would do with this entry now, for the install dialog to
   * promise: the same origin check and version decision, without installing.
   */
  installPreview: (entry: AppCatalogEntry) => AppInstallOutcome
  uninstallApp: (id: string) => Promise<void>
}

interface Deferred {
  readonly promise: Promise<void>
  readonly resolve: () => void
}

const createDeferred = (): Deferred => {
  let resolve: () => void = () => {}
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

/**
 * Process declarative `resources` on CyAppWithLifecycle. Registers each
 * entry in AppResourceStore before mountApp is called, so declarative
 * resources are available to renderers immediately.
 */
export function processDeclarativeResources(cyApp: CyApp): void {
  const lifecycle = cyApp as CyAppWithLifecycle
  if (!lifecycle.resources || lifecycle.resources.length === 0) return

  const resourceApi = createResourceApi(cyApp.id)
  for (const entry of lifecycle.resources) {
    if (entry.slot === 'right-panel') {
      resourceApi.registerPanel(entry as RegisterPanelOptions)
    } else if (entry.slot === 'apps-menu') {
      resourceApi.registerMenuItem(entry as RegisterMenuItemOptions)
    } else if (entry.slot === 'search-bar') {
      resourceApi.registerNetworkSearchProvider(
        entry as RegisterNetworkSearchProviderOptions,
      )
    } else if (entry.slot === 'modal-launcher') {
      resourceApi.registerModal(entry as RegisterModalOptions)
    } else if (entry.slot === 'layout-algorithm') {
      resourceApi.registerLayout(entry as RegisterLayoutOptions)
    } else {
      // Statically unreachable (the union is exhaustive), but declarations
      // can arrive from untyped JS apps with any slot string at runtime.
      const unknownSlot = (entry as { slot: string }).slot
      logApp.warn(
        `[useAppManager]: Unsupported slot '${unknownSlot}' in declarative resources for ${cyApp.id}`,
      )
    }
  }
}

export const useAppManager = (): AppManagerCommands => {
  // Raised the moment the startup pass begins, so it runs once per hook
  // instance. StrictMode re-runs the init effect straight after its first
  // run; a guard raised any later (it used to wait for restore()) let a
  // second pass start alongside the first (#992).
  const initRef = useRef<boolean>(false)
  // Track last processed app state to prevent unnecessary re-runs
  const lastAppsState = useRef<string>('')
  // Track apps where mount() was successfully called
  const mountedApps = useRef<Set<string>>(new Set())
  // Per-app async guard to prevent concurrent mount attempts
  const mountingApps = useRef<Set<string>>(new Set())
  // True once restore() has completed. The lifecycle useEffect must not run
  // before this, because apps would still be empty ({}) and every app would
  // incorrectly appear as a fresh (never-registered) registration, causing
  // mount() to be called before the persisted Inactive status is known.
  const [restored, setRestored] = useState<boolean>(false)
  // Manifest entries from the last catalog load, used to recompose the catalog
  // (manifest ∪ installed client apps) after install/uninstall.
  const manifestEntriesRef = useRef<AppCatalogEntry[]>([])
  // Settles once the init pass has composed the catalog and seeded the app
  // statuses. installApp compares the offered version with the catalog's, and
  // an install link can be confirmed before init gets there.
  const [catalogReady] = useState(createDeferred)
  // The tail of the load/activate work queued for each app id. Activation runs
  // after it, so an activation never races a load of the same app already in
  // flight (the startup auto-load included): it starts from the module that
  // load left in memory, and a version swap replaces it cleanly.
  const appWork = useRef(new Map<string, Promise<void>>())

  const apps: Record<string, CyApp> = useAppStore((state) => state.apps)
  const restore = useAppStore((state) => state.restore)
  const registerApp = useAppStore((state) => state.add)
  const setCatalog = useAppStore((state) => state.setCatalog)
  const setLoadState = useAppStore((state) => state.setLoadState)
  const setLoadFailed = useAppStore((state) => state.setLoadFailed)
  const setLoadedEntry = useAppStore((state) => state.setLoadedEntry)
  const storeSetManifestSource = useAppStore((state) => state.setManifestSource)
  const setStatus = useAppStore((state) => state.setStatus)
  const removeApp = useAppStore((state) => state.remove)
  const setInstalledApps = useAppStore((state) => state.setInstalledApps)
  const addMessage = useMessageStore((state) => state.addMessage)
  const { appInstallAllowedOrigins, allowsLocalhostAppsOn } =
    useContext(AppConfigContext)

  /**
   * True if this catalog entry is one the deployment's own default manifest
   * currently lists — the only class `isCatalogEntryAllowed` exempts.
   *
   * Decided against the manifest as loaded, and matched on **url as well as
   * id**: `composeCatalog` lets an installed `appstore`/`snapshot` entry win a
   * collision with a manifest entry of the same id, so id alone would vouch for
   * a URL the manifest never named.
   */
  const isFromDefaultManifest = (
    id: string,
    url: string,
    manifestSource: ManifestSource | undefined,
  ): boolean =>
    manifestSource === undefined &&
    manifestEntriesRef.current.some((e) => e.id === id && e.url === url)

  /**
   * True if `id` is a core app: its catalog entry is one the deployment's own
   * `apps.json` lists. Core apps are on unless this browser records that the
   * user turned them off (see `startupAppStatus`).
   */
  const isCoreApp = (id: string): boolean => {
    const { catalog, manifestSource } = useAppStore.getState()
    const entry = catalog[id]
    return (
      entry !== undefined &&
      isFromDefaultManifest(id, entry.url, manifestSource)
    )
  }

  /**
   * True if this Cytoscape Web would load `entry`: it runs on this host version
   * and passes the origin check activation applies (`isCatalogEntryAllowed`,
   * which exempts the deployment's own default catalog). The catalog merge and
   * the install decide with it, so neither picks a version that activation
   * then refuses over one it would load (§7.5, §8.1).
   */
  const canLoadHere = (entry: AppCatalogEntry): boolean =>
    runsOnThisHost(entry) &&
    isCatalogEntryAllowed(
      entry.url,
      isFromDefaultManifest(
        entry.id,
        entry.url,
        useAppStore.getState().manifestSource,
      ),
      appInstallAllowedOrigins,
      allowsLocalhostAppsOn,
    )

  /** The installed client apps, as this session holds them. */
  const installedClientApps = (): InstalledClientApp[] =>
    Object.values(useAppStore.getState().installedClientApps)

  /**
   * Recompose the catalog (manifest ∪ installed client apps) and write it
   * back. Used after install/uninstall so the change is immediately visible.
   */
  const recomposeCatalog = (): void => {
    const installed = installedClientApps()
    const { entries, sources, manifestIds } = composeCatalog(
      manifestEntriesRef.current,
      installed,
      canLoadHere,
    )
    setCatalog(entries, sources, manifestIds)
  }

  /**
   * Record why an app failed and tell the user once, in a toast.
   *
   * Activation runs from three places the App Manager list is not open for —
   * startup auto-load, the `?installApp` URL intent, and a fast re-enable — so
   * the row caption alone would leave a failure unseen. `setLoadFailed` keeps
   * the reason for the row; the toast carries it now. Pass `toast: false`
   * where a more specific message is already raised.
   */
  const failApp = (
    id: string,
    failure: AppLoadFailure,
    opts?: { toast?: boolean },
  ): void => {
    setLoadFailed(id, failure)
    if (opts?.toast === false) return
    const name = useAppStore.getState().catalog[id]?.name ?? id
    addMessage({
      message: appLoadFailureToast(name, failure),
      duration: 8000,
      severity: MessageSeverity.ERROR,
    })
  }

  /**
   * Raise one toast for a whole startup pass.
   *
   * `SnackbarMessageList` shows messages one at a time with a gap between
   * them, so N broken apps queueing N toasts would block the UI on a wall of
   * errors. A single failure still names its cause; several are counted and
   * the reasons are read off the rows.
   */
  const reportStartupFailures = (ids: string[]): void => {
    if (ids.length === 0) return
    const { catalog, loadErrors } = useAppStore.getState()
    if (ids.length === 1) {
      const failure = loadErrors[ids[0]]
      if (failure !== undefined) {
        addMessage({
          message: appLoadFailureToast(
            catalog[ids[0]]?.name ?? ids[0],
            failure,
          ),
          duration: 8000,
          severity: MessageSeverity.ERROR,
        })
        return
      }
    }
    addMessage({
      message: `${ids.length} apps failed to load — open App Manager for details.`,
      duration: 8000,
      severity: MessageSeverity.ERROR,
    })
  }

  /**
   * Mirror an app's runtime status into its durable install record in the
   * profile database (§8.4, #1026). Updates an existing record. If none
   * exists, a `source: 'manifest'` record is created for a successful
   * activation (first activation of a manifest app) and for turning off a
   * core app: a core app with no record starts on, so without one it would
   * come back at the next startup. Other changes with no record (failures,
   * turning off any other app) are no-ops.
   *
   * The write is not awaited: the session state is already right, and a
   * failed write is logged by the store.
   */
  const reconcileInstalledStatus = (id: string, status: AppStatus): void => {
    const store = useAppStore.getState()
    const ignoreFailure = (): void => {}
    if (installedClientAppById(store.installedClientApps, id) !== undefined) {
      store.setInstalledClientAppStatus(id, status).catch(ignoreFailure)
      return
    }
    const turnedOffCoreApp = status === AppStatus.Inactive && isCoreApp(id)
    if (status === AppStatus.Active || turnedOffCoreApp) {
      const entry = store.catalog[id]
      if (entry !== undefined) {
        store
          .putInstalledClientApp({
            type: InstalledAppType.Client,
            id,
            entry,
            status,
            source: 'manifest',
            installedAt: new Date().toISOString(),
          })
          .catch(ignoreFailure)
      }
    }
  }

  /**
   * Activate and mount a single app. Handles async guard to prevent
   * concurrent mount attempts for the same app.
   *
   * Both startup auto-load and user-initiated activation call this helper.
   */
  const activateAndMount = async (id: string): Promise<void> => {
    if (mountedApps.current.has(id)) return
    if (mountingApps.current.has(id)) return

    mountingApps.current.add(id)
    try {
      const cyApp = appRegistry.get(id)
      if (cyApp === undefined) {
        logApp.warn(
          `[useAppManager]: activateAndMount called for "${id}" but not in appRegistry`,
        )
        return
      }

      await registerApp(cyApp)
      processDeclarativeResources(cyApp)

      const context = { appId: id, apis: buildPerAppApis(id) }
      await mountApp(cyApp, context, mountedApps.current)
    } finally {
      mountingApps.current.delete(id)
    }
  }

  /**
   * Run `task` after the work already queued for app `id` settles, whatever
   * its outcome, and make it the new tail of that queue.
   */
  const queueAppWork = (
    id: string,
    task: () => Promise<void>,
  ): Promise<void> => {
    const previous = appWork.current.get(id) ?? Promise.resolve()
    const next = previous.then(
      () => task(),
      () => task(),
    )
    appWork.current.set(id, next)
    const forget = (): void => {
      if (appWork.current.get(id) === next) appWork.current.delete(id)
    }
    next.then(forget, forget)
    return next
  }

  // ── Command implementations ──────────────────────────────────────

  const activateApp = (id: string): Promise<void> =>
    queueAppWork(id, () => activateAppNow(id))

  const activateAppNow = async (id: string): Promise<void> => {
    const {
      catalog,
      manifestSource,
      loadStates,
      apps: currentApps,
    } = useAppStore.getState()
    const catalogEntry = catalog[id]
    if (catalogEntry === undefined) {
      logApp.warn(`[useAppManager]: activateApp: "${id}" not found in catalog`)
      return
    }

    // The trust boundary the catalog path used to skip entirely (§9/G-6).
    // Checked before the fast re-enable path too: a module already in memory
    // was loaded under whatever configuration applied then, and re-mounting it
    // under a configuration that now forbids it would keep the old decision
    // alive for the life of the tab.
    if (
      !isCatalogEntryAllowed(
        catalogEntry.url,
        isFromDefaultManifest(id, catalogEntry.url, manifestSource),
        appInstallAllowedOrigins,
        allowsLocalhostAppsOn,
      )
    ) {
      addMessage({
        message: `Cannot load "${catalogEntry.name ?? id}": its URL is not from an allowed origin.`,
        duration: 5000,
        severity: MessageSeverity.ERROR,
      })
      logApp.warn(
        `[useAppManager]: activateApp: "${id}" blocked — ${catalogEntry.url} is not from an allowed origin`,
      )
      // toast: false — the message above is already specific to this cause.
      failApp(
        id,
        { code: 'origin-blocked', url: catalogEntry.url },
        { toast: false },
      )
      return
    }

    // The entry's compatibleHostVersions excludes this Cytoscape Web: loading
    // it would run code written for another host.
    if (!runsOnThisHost(catalogEntry)) {
      addMessage({
        message: `Cannot turn on "${catalogEntry.name ?? id}": it needs Cytoscape Web ${catalogEntry.compatibleHostVersions}.`,
        duration: 5000,
        severity: MessageSeverity.ERROR,
      })
      logApp.warn(
        `[useAppManager]: activateApp: "${id}" needs host ${catalogEntry.compatibleHostVersions}`,
      )
      failApp(id, incompatibleHostFailure(catalogEntry), { toast: false })
      return
    }

    let currentLoadState = loadStates[id]
    const existedBefore = currentApps[id] !== undefined

    // A version update (#810): the catalog now names a different remote entry
    // than the module in memory came from. Re-enabling that module would keep
    // the old version running until a reload, so retire it and load anew.
    const loadedUrl = useAppStore.getState().loadedEntries[id]?.url
    if (
      currentLoadState === 'loaded' &&
      loadedUrl !== undefined &&
      loadedUrl !== catalogEntry.url
    ) {
      const previous = appRegistry.get(id)
      if (previous !== undefined) {
        await unmountApp(previous, mountedApps.current)
      }
      appRegistry.delete(id)
      setLoadedEntry(id, undefined)
      currentLoadState = 'unloaded'
      logApp.info(
        `[useAppManager]: App "${id}" changed from ${loadedUrl} to ${catalogEntry.url}; reloading`,
      )
    }

    if (currentLoadState === 'loaded') {
      // Fast re-enable path — module already in memory
      try {
        await activateAndMount(id)
        setStatus(id, AppStatus.Active)
        reconcileInstalledStatus(id, AppStatus.Active)
        logApp.info(`[useAppManager]: App "${id}" re-enabled (fast path)`)
      } catch (error) {
        cleanupAllForApp(id)
        failApp(id, {
          code: 'mount-failed',
          message: error instanceof Error ? error.message : String(error),
        })
        logApp.warn(
          `[useAppManager]: App "${id}" re-enable mount failed:`,
          error,
        )
      }
      return
    }

    // Full load path (unloaded or failed)
    setLoadState(id, 'loading')

    const loaded = await loadRemoteApp(id, catalogEntry.url, appRegistry)
    if (!loaded.ok) {
      failApp(id, loaded.failure)
      if (existedBefore) {
        setStatus(id, AppStatus.Error)
        reconcileInstalledStatus(id, AppStatus.Error)
      }
      logApp.warn(
        `[useAppManager]: activateApp: failed to load "${id}" — ${loaded.failure.code}`,
      )
      return
    }
    setLoadedEntry(id, catalogEntry)

    try {
      await activateAndMount(id)
      setStatus(id, AppStatus.Active)
      reconcileInstalledStatus(id, AppStatus.Active)
      setLoadState(id, 'loaded')
      logApp.info(`[useAppManager]: App "${id}" activated`)
    } catch (error) {
      cleanupAllForApp(id)
      if (!existedBefore) {
        removeApp(id)
      }
      failApp(id, {
        code: 'mount-failed',
        message: error instanceof Error ? error.message : String(error),
      })
      logApp.warn(
        `[useAppManager]: activateApp: mount failed for "${id}":`,
        error,
      )
    }
  }

  const deactivateApp = async (id: string): Promise<void> => {
    setStatus(id, AppStatus.Inactive)
    reconcileInstalledStatus(id, AppStatus.Inactive)
    // A failed app that is turned off is no longer being tried; the failure
    // would only keep its row marked failed (setLoadState clears the reason).
    if (useAppStore.getState().loadStates[id] === 'failed') {
      setLoadState(id, 'unloaded')
    }
    const cyApp = appRegistry.get(id)
    if (cyApp !== undefined && mountedApps.current.has(id)) {
      await unmountApp(cyApp, mountedApps.current)
    }
    logApp.info(`[useAppManager]: App "${id}" deactivated`)
  }

  const retryApp = async (id: string): Promise<void> => {
    await activateApp(id)
  }

  const refreshCatalog = async (): Promise<void> => {
    const { manifestSource } = useAppStore.getState()
    const manifestEntries = await obtainCatalogEntries(manifestSource)
    manifestEntriesRef.current = manifestEntries
    const { entries, sources, manifestIds } = composeCatalog(
      manifestEntries,
      installedClientApps(),
      canLoadHere,
    )
    setCatalog(entries, sources, manifestIds)
    logApp.info(
      `[useAppManager]: Catalog refreshed with ${entries.length} entries`,
    )
  }

  /**
   * Install an app in this browser (§7.1, #1026). Validates the entry
   * against the origin allow-list and host-version compatibility, persists it
   * to the profile database (upsert → idempotent), merges it into the
   * catalog, and optionally activates it. Transport-agnostic: the URL install
   * intent and the App Manager "Install from URL" both call this.
   *
   * The offered version is compared with the catalog's entry for the same id
   * (§7.5, `appVersionChange`), ranking by what this Cytoscape Web can load
   * (`canLoadHere`). A newer version replaces it, swapping the running module
   * in place, and an app that was on stays on. The same or an older version
   * leaves the installed one and its record alone; with `activate` it is
   * turned on, or swapped in when an older module still runs after a Refresh.
   * `installPreview` makes the same decision for the install dialog.
   *
   * @returns what the install did, for the caller to tell the user
   */
  /** Whether an install may take `entry` at all (§9): its origin is allowed. */
  const isInstallableOrigin = (entry: AppCatalogEntry): boolean =>
    isAllowedOrigin(entry.url, appInstallAllowedOrigins, allowsLocalhostAppsOn)

  const installPreview = (entry: AppCatalogEntry): AppInstallOutcome =>
    isInstallableOrigin(entry)
      ? appVersionChange(
          entry,
          useAppStore.getState().catalog[entry.id],
          canLoadHere,
        )
      : { kind: 'rejected' }

  const installApp = async (
    entry: AppCatalogEntry,
    opts?: { activate?: boolean },
  ): Promise<AppInstallOutcome> => {
    // 1. Trust boundary (§9)
    if (!isInstallableOrigin(entry)) {
      addMessage({
        message: `Cannot install "${entry.name ?? entry.id}": its URL is not from an allowed origin.`,
        duration: 5000,
        severity: MessageSeverity.ERROR,
      })
      logApp.warn(
        `[useAppManager]: installApp rejected "${entry.id}" — origin not allowed: ${entry.url}`,
      )
      return { kind: 'rejected' }
    }

    // 2. Compare with what the catalog carries under this id (§7.5). The
    //    catalog is composed by the init pass, which an install link can
    //    outrun.
    await catalogReady.promise
    const {
      catalog,
      apps: currentApps,
      loadStates,
      loadedEntries,
    } = useAppStore.getState()
    const current = catalog[entry.id]
    const change = appVersionChange(entry, current, canLoadHere)
    const keepInstalled =
      current !== undefined &&
      (change.kind === 'same' ||
        change.kind === 'older' ||
        change.kind === 'incompatible')
    const wasActive = currentApps[entry.id]?.status === AppStatus.Active
    const target = keepInstalled ? current : entry

    // An update keeps a running app running, on the new version.
    let activate = (opts?.activate ?? false) || wasActive
    if (activate && !runsOnThisHost(target)) {
      activate = false
      addMessage({
        message: `"${target.name ?? target.id}" is not compatible with this host version; installed but not enabled.`,
        duration: 5000,
        severity: MessageSeverity.WARNING,
      })
    }

    if (keepInstalled) {
      logApp.info(
        `[useAppManager]: Kept installed "${entry.id}" ${current.version ?? ''} over offered ${entry.version ?? entry.url} (${change.kind})`,
      )
      // A Refresh leaves a running app on the version it loaded (runtime spec
      // §7.5), so the kept catalog entry may not be what runs: activating
      // swaps it in.
      const runsAnotherVersion =
        loadStates[entry.id] === 'loaded' &&
        loadedEntries[entry.id] !== undefined &&
        loadedEntries[entry.id].url !== current.url
      if (activate && (!wasActive || runsAnotherVersion)) {
        await activateApp(entry.id)
      }
      return change
    }

    // Never leave the old version running under the new entry: an update
    // that will not be activated stops what is running first.
    if (wasActive && !activate) {
      await deactivateApp(entry.id)
    }

    // 3. Persist in this browser's profile database (upsert → idempotent).
    //    A failed write leaves the install in place for this session.
    try {
      await useAppStore.getState().putInstalledClientApp({
        type: InstalledAppType.Client,
        id: entry.id,
        entry,
        status: activate ? AppStatus.Active : AppStatus.Inactive,
        source: 'appstore',
        installedAt: new Date().toISOString(),
      })
    } catch {
      addMessage({
        message: `"${entry.name ?? entry.id}" is installed for this session only: it could not be saved in this browser.`,
        duration: 8000,
        severity: MessageSeverity.WARNING,
      })
    }

    // 4. Merge into the catalog so it appears immediately
    recomposeCatalog()
    logApp.info(
      `[useAppManager]: Installed app "${entry.id}" ${entry.version ?? ''} (${change.kind}, activate=${activate})`,
    )

    // 5. Optionally load + mount. A newer version of a running app is swapped
    //    in by activateApp's version-update path.
    if (activate) {
      await activateApp(entry.id)
    }
    return change
  }

  /**
   * Uninstall an installed app (§12.7). Deactivates it if running, removes
   * its record from the profile database, clears session state, and drops
   * it from the catalog.
   *
   * Manifest apps are refused (§12.3): `recomposeCatalog` re-adds them from
   * the manifest, so the uninstall would only discard the pinned URL and leave
   * the row in place. `AppListPanel` hides the affordance; this guards the
   * command for every other caller.
   */
  const uninstallApp = async (id: string): Promise<void> => {
    if (useAppStore.getState().manifestIds.includes(id)) {
      logApp.warn(
        `[useAppManager]: uninstallApp refused "${id}" — it is provided by the manifest and can only be disabled`,
      )
      return
    }
    await deactivateApp(id)
    // Logged by the store; the uninstall goes on for this session either way.
    await useAppStore
      .getState()
      .removeInstalledClientApp(id)
      .catch(() => {})
    removeApp(id)
    appRegistry.delete(id)
    recomposeCatalog()
    logApp.info(`[useAppManager]: Uninstalled app "${id}"`)
  }

  const cmdSetManifestSource = (source: ManifestSource | undefined): void => {
    storeSetManifestSource(source)
  }

  const removeOrphan = (id: string): void => {
    removeApp(id)
    appRegistry.delete(id)
    logApp.info(`[useAppManager]: Orphan app "${id}" removed`)
  }

  // ── Effects ──────────────────────────────────────────────────────

  // Call unmount() on all mounted apps when the page is about to unload
  useEffect(() => {
    const handleUnload = (): void => {
      void unmountAllApps(appRegistry, mountedApps.current)
    }
    window.addEventListener('beforeunload', handleUnload)
    return () => {
      window.removeEventListener('beforeunload', handleUnload)
    }
  }, [])

  useEffect(() => {
    if (initRef.current === false) {
      initRef.current = true
      const init = async (): Promise<void> => {
        // Installed apps are per browser (#1026). Boot moves them out of an
        // older cyweb-db before upgrading it (startupOpen); say so if it could
        // not, and kept them there for the next start.
        if (appsMoveFailedAtBoot()) {
          addMessage({
            message:
              'Your installed apps could not be loaded after an update. They are kept, and Cytoscape Web tries again the next time it starts.',
            duration: 10000,
            severity: MessageSeverity.WARNING,
          })
        }

        // 1. Read the persisted manifestSource from the profile database
        const savedSource = parseManifestSource(
          await getProfileSetting(MANIFEST_SOURCE_SETTING),
        )
        if (savedSource !== undefined) {
          storeSetManifestSource(savedSource)
        }

        // 2. Resolve manifest (fetch or parse inline) and cache the manifest
        //    entries so installApp/uninstallApp can recompose the catalog.
        const manifestEntries = await obtainCatalogEntries(savedSource)
        manifestEntriesRef.current = manifestEntries

        // 3. Wait for workspace hydration before composing the catalog and
        //    restoring the session (§8.3).
        await waitForWorkspaceHydration()

        // 4. Read this browser's installed apps. A database that cannot be
        //    read starts the session with none, and the store then writes
        //    nothing over the records it could not see. Core apps still start
        //    on, as they do with no record.
        let records: InstalledApp[] | undefined
        try {
          records = await readInstalledApps()
        } catch (error) {
          logApp.warn(
            `[${useAppManager.name}]: Cannot read installed apps from the profile database`,
            error,
          )
          addMessage({
            message:
              'Installed apps could not be read from this browser. Changes to apps will not be saved until the page is reloaded.',
            duration: 8000,
            severity: MessageSeverity.WARNING,
          })
        }
        setInstalledApps(records)

        // 5. Populate catalog in AppStore as manifest ∪ installed apps (§8.1)
        const { entries, sources, manifestIds } = composeCatalog(
          manifestEntries,
          installedClientApps(),
          canLoadHere,
        )
        setCatalog(entries, sources, manifestIds)
        logApp.info(
          `[${useAppManager.name}]: Catalog loaded with ${entries.length} entries`,
        )

        // 6. Restore the session apps map by seeding it from the installed
        //    client apps (the durable status source, §8.4). Core apps (the default apps.json's entries)
        //    are seeded too: on unless their record says the user turned them
        //    off, so one with no record starts on. Nothing is written here;
        //    only the user turning a core app off creates its record
        //    (reconcileInstalledStatus). Non-fatal on failure.
        const installedById = useAppStore.getState().installedClientApps
        const seedApps: CyApp[] = []
        for (const catalogEntry of entries) {
          const { id } = catalogEntry
          const recorded: InstalledClientApp | undefined =
            installedClientAppById(installedById, id)
          const status = startupAppStatus(recorded?.status, isCoreApp(id))
          if (status === undefined) continue
          const seedEntry = recorded?.entry ?? catalogEntry
          seedApps.push({
            id,
            name: seedEntry.name ?? id,
            ...(seedEntry.description !== undefined && {
              description: seedEntry.description,
            }),
            ...(seedEntry.version !== undefined && {
              version: seedEntry.version,
            }),
            status,
          })
        }
        try {
          await restore(seedApps)
          logApp.info(
            `[${useAppManager.name}]: Apps restored from the installed apps`,
          )
        } catch (error) {
          logApp.warn(
            `[${useAppManager.name}]: restore() failed, continuing with empty state:`,
            error,
          )
        }

        // 7. Unblock the lifecycle useEffect
        setRestored(true)

        // 8. Startup auto-load: the apps seeded active above — those the
        //     installed apps record as active (the durable source of truth,
        //     §8.4) and the core apps not turned off.
        const { catalog, manifestSource } = useAppStore.getState()
        // Ids that failed anywhere in this startup pass, collapsed into one
        // toast at the end. Before #719 this path raised none at all, so a
        // mis-packaged active app failed silently on every page load.
        const startupFailures: string[] = []
        // Same gate as activateApp, and needed separately: this path loads
        // `catalog[id].url`, not the installed record's URL, so a user-set
        // manifest declaring an existing app's id would otherwise decide where
        // an already-trusted app is fetched from.
        // seedApps holds catalog ids only, so catalog[id] is defined below.
        const activeAppIds = seedApps
          .filter((app) => app.status === AppStatus.Active)
          .map((app) => app.id)
          .filter((id) => {
            const allowed = isCatalogEntryAllowed(
              catalog[id].url,
              isFromDefaultManifest(id, catalog[id].url, manifestSource),
              appInstallAllowedOrigins,
              allowsLocalhostAppsOn,
            )
            if (!allowed) {
              // Counted into the single startup toast below, not toasted
              // individually — N broken apps would otherwise queue N toasts,
              // which SnackbarMessageList shows one at a time.
              failApp(
                id,
                { code: 'origin-blocked', url: catalog[id].url },
                { toast: false },
              )
              startupFailures.push(id)
              logApp.warn(
                `[useAppManager]: startup auto-load: "${id}" blocked — ${catalog[id].url} is not from an allowed origin`,
              )
            }
            return allowed
          })
          .filter((id) => {
            // Not loaded on a host the entry excludes. Stated on the row only:
            // the user cannot fix it, and a toast would recur at every start.
            // The record is left alone, so a later host that fits loads it.
            if (runsOnThisHost(catalog[id])) return true
            failApp(id, incompatibleHostFailure(catalog[id]), { toast: false })
            setStatus(id, AppStatus.Inactive)
            logApp.info(
              `[useAppManager]: startup auto-load: "${id}" skipped — needs host ${catalog[id].compatibleHostVersions}`,
            )
            return false
          })

        if (activeAppIds.length === 0) {
          logApp.info(
            `[${useAppManager.name}]: No active apps to auto-load at startup`,
          )
          catalogReady.resolve()
          reportStartupFailures(startupFailures)
          return
        }

        // Set loadStates to 'loading' for all active apps, and queue each
        // load as that app's work, so an activation of the same app (an
        // install link confirmed meanwhile) waits for it rather than loading
        // alongside it.
        const startupLoads = new Map<string, Deferred>()
        for (const id of activeAppIds) {
          setLoadState(id, 'loading')
          const done = createDeferred()
          startupLoads.set(id, done)
          void queueAppWork(id, () => done.promise)
        }

        // The catalog is composed and the startup loads are queued, with no
        // await since: an install can now compare versions and queue behind
        // the load of the app it replaces.
        catalogReady.resolve()

        try {
          // Load all active apps in parallel. loadRemoteApp resolves with the
          // failure rather than throwing, so the reason survives to the store
          // instead of being flattened into a synthetic Error.
          const results = await Promise.all(
            activeAppIds.map(async (id) => ({
              id,
              loaded: await loadRemoteApp(id, catalog[id].url, appRegistry),
            })),
          )

          // Process results
          for (const { id, loaded } of results) {
            try {
              if (!loaded.ok) {
                failApp(id, loaded.failure, { toast: false })
                startupFailures.push(id)
                setStatus(id, AppStatus.Error)
                logApp.warn(
                  `[${useAppManager.name}]: Failed to load app "${id}" — ${loaded.failure.code}`,
                )
                continue
              }
              setLoadedEntry(id, catalog[id])
              try {
                await activateAndMount(id)
                setLoadState(id, 'loaded')
                logApp.info(
                  `[${useAppManager.name}]: App "${id}" auto-loaded and mounted`,
                )
              } catch (error) {
                failApp(
                  id,
                  {
                    code: 'mount-failed',
                    message:
                      error instanceof Error ? error.message : String(error),
                  },
                  { toast: false },
                )
                startupFailures.push(id)
                setStatus(id, AppStatus.Error)
                logApp.warn(
                  `[${useAppManager.name}]: App "${id}" loaded but mount failed:`,
                  error,
                )
              }
            } finally {
              startupLoads.get(id)?.resolve()
            }
          }
        } finally {
          for (const done of startupLoads.values()) done.resolve()
        }

        reportStartupFailures(startupFailures)
      }

      // An init that throws must not leave installApp waiting for ever.
      void init().finally(catalogReady.resolve)
    }

    return () => {
      logApp.info(`[${useAppManager.name}]: App Manager unmounted`)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restore, setCatalog, setInstalledApps, storeSetManifestSource])

  useEffect(() => {
    // Do not process any apps until restore() has completed. Without this guard,
    // the effect fires with apps={} (empty store) and treats every app as a fresh
    // registration, calling mount() before the persisted Inactive status is known.
    if (!restored) return

    // Create a stable string representation of apps state to detect actual changes
    const currentAppsState = JSON.stringify(
      Object.keys(apps).map((id) => ({
        id,
        status: apps[id]?.status,
      })),
    )

    // Skip if state hasn't actually changed (prevents unnecessary re-runs)
    if (currentAppsState === lastAppsState.current) {
      return
    }
    lastAppsState.current = currentAppsState

    // Monitor unmount triggers only — mounting is handled by startup auto-load
    // and user-initiated activation (Phase 4, Steps 4–5).
    for (const appId of Object.keys(apps)) {
      if (
        apps[appId]?.status === AppStatus.Inactive &&
        mountedApps.current.has(appId)
      ) {
        const cyApp = appRegistry.get(appId)
        if (cyApp !== undefined) {
          void unmountApp(cyApp, mountedApps.current)
        }
      }
    }
  }, [apps, restored])

  return {
    activateApp,
    deactivateApp,
    retryApp,
    refreshCatalog,
    setManifestSource: cmdSetManifestSource,
    removeOrphan,
    installApp,
    installPreview,
    uninstallApp,
  }
}
