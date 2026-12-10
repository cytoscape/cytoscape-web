import 'dexie-observable'

import Dexie, { DexieOptions, IndexableType, Table as DxTable } from 'dexie'

import { logDb, registerDebugTool } from '../../debug'
import { currentDbScope, dbNameFor, isInMemoryScope } from './dbScope'
import { loadInMemoryBackend } from './inMemoryBackend'
import { getTabId } from '@/data/tabState/tabId'
import { APP_DATA_GLOBAL_SCOPE, AppDataRow } from '@/models/AppDataModel'
import { CyNetwork } from '../../models/CyNetworkModel'
import { FilterConfig } from '../../models/FilterModel/FilterConfig'
import type {
  AppliedWorkspaceFilter,
  WorkspaceFilter,
} from '../../models/FilterModel/FilterTree'
import { IdType } from '../../models/IdType'
// Type-only: the NetworkModel implementation is built on cytoscape.js, and a
// value import here would put cytoscape on the boot-critical DATABASE phase.
// The one implementation call site loads it dynamically (getNetworkFromDb).
import type { Edge, Network, Node } from '@/models/NetworkModel'
import { NetworkSummary } from '../../models/NetworkSummaryModel'
import { OpaqueAspects } from '../../models/OpaqueAspectModel'
import { UndoRedoStack } from '../../models/StoreModel/UndoStoreModel'
import { Table } from '../../models/TableModel'
import { Ui } from '../../models/UiModel'
import { NetworkView } from '../../models/ViewModel'
import {
  NetworkStyleBinding,
  SharedStyle,
  StyleTemplate,
  VisualStyle,
  VisualStyleSet,
} from '../../models/VisualStyleModel'
import {
  createStyleSet,
  isValidStyleSet,
} from '../../models/VisualStyleModel/impl/visualStyleSetImpl'
import { describeValue } from '@/models/VisualStyleModel/impl/sharedStyleImpl'
import { DEFAULT_STYLE_NAME } from '../../models/VisualStyleModel/VisualStyleSet'
import { VisualStyleOptions } from '../../models/VisualStyleModel/VisualStyleOptions'
import { Workspace } from '../../models/WorkspaceModel'
import { createWorkspace } from '../../models/WorkspaceModel/impl/workspaceImpl'
import { getNetworkViewId } from '../hooks/stores/ViewModelStore'
import { registerMigrations } from './migrations'
import { toPlainObject } from './serialization'
import { decodeRichValues, encodeRichValues } from './serialization/richValues'
import {
  bindingToRow,
  rowToBinding,
  rowToSharedStyle,
  SharedStyleRow,
  sharedStyleToRow,
  StyleBindingRow,
} from './serialization/sharedStyleRows'
import {
  validateAppDataRow,
  validateAppliedWorkspaceFilterRow,
  validateNetwork,
  validateNetworkSummary,
  validateNetworkView,
  validateOpaqueAspectsDb,
  validateSerializedFilterConfig,
  validateStoredUiState,
  validateTable,
  validateUndoRedoStackDb,
  validateViewSelection,
  validateVisualStyle,
  validateWorkspace,
} from './validator'
import {
  deserializeFilterConfig,
  deserializeNetworkView,
  deserializeTable,
  deserializeVisualStyle,
  serializeFilterConfig,
  serializeNetworkView,
  serializeTable,
  serializeVisualStyle,
} from './serialization/mapSerialization'
import {
  deserializeWorkspaceFilter,
  serializeWorkspaceFilter,
  WorkspaceFilterRow,
} from './serialization/workspaceFilter'
// `cyweb-db` for the editor, `cyweb-manual-db` for the in-app manual,
// `cyweb-embed-db` for the embed. Fixed for the life of the document: see
// dbScope.ts.
export const DB_NAME: string = dbNameFor(currentDbScope())

// Whether the database is held in memory (the embed scope). Its backend loads
// asynchronously, so the instance is created in initializeDb instead of at
// module load.
const IN_MEMORY: boolean = isInMemoryScope(currentDbScope())

// Current version of the DB (integer only).
// If older version is found, the migration
// function will upgrade the existing data to this version.
// v10 adds the `cyStyleLibrary` store (workspace-level visual style templates).
// v11 adds the `viewSelections` store (node/edge selection moved out of the
// `cyNetworkViews` row — see ViewModelStore). It is a separate version rather
// than an edit to v10 because v10 already shipped to branch deploys, and Dexie
// will not re-run a version whose number a client already has on disk.
// v12 adds the `appData` store (the app API's local per-app data tier — see
// AppDataStore).
// v13 adds the `workspaceFilters` store (the FILTER tab's filters — see
// FilterStore).
// v14 adds the `appliedWorkspaceFilters` store (the workspace filter last
// applied to each network). Like v11, it is a separate version because v13
// was already on disk in local databases: Dexie 3 does not create a store added
// to a version a database already has, it only warns "Schema was extended
// without increasing the number passed to db.version()".
// v15 drops `apps`, `serviceApps` and `appSettings`, and removes the workspace
// rows' `installedApps` field (#1026). Installed apps live in the profile
// database (`profileDb.ts`); `openDatabaseForStartup` moves them there from an
// older database before opening it at v15 (`moveAppsToProfileDb.ts`).
// v16 adds `cyStyles` and `cyStyleBindings` (shared visual styles, #1060). The
// old `cyVisualStyles` and `cyStyleLibrary` stay as they are: the running
// VisualStyleStore still reads and writes them until the switch-over.
export const currentVersion: number = 16

/**
 * Predefined object store names.
 * Once this is updated, the upgrade / migration is needed
 *
 * If you need to add a new object store, you need to add the name here
 *
 * */
export const ObjectStoreNames = {
  Workspace: 'workspace',
  Summaries: 'summaries',
  CyNetworks: 'cyNetworks',
  CyTables: 'cyTables',
  CyVisualStyles: 'cyVisualStyles',
  CyNetworkViews: 'cyNetworkViews',
  UiState: 'uiState',
  Filters: 'filters',

  // From V4
  OpaqueAspects: 'opaqueAspects',

  UndoStacks: 'undoStacks',

  // From v10: workspace-level visual style template library
  StyleLibrary: 'cyStyleLibrary',

  // From v11
  ViewSelections: 'viewSelections',

  // From v12
  AppData: 'appData',

  // From v13
  WorkspaceFilters: 'workspaceFilters',

  // From v14
  AppliedWorkspaceFilters: 'appliedWorkspaceFilters',

  // From v16: shared visual styles (#1060)
  SharedStyles: 'cyStyles',
  StyleBindings: 'cyStyleBindings',
} as const

// The type derived from the names of object stores
export type ObjectStoreNames =
  (typeof ObjectStoreNames)[keyof typeof ObjectStoreNames]

/**
 * Object stores (for V3).
 *
 * This defines the primary key for each object store.
 *
 */
const Keys = {
  [ObjectStoreNames.Workspace]: 'id',
  [ObjectStoreNames.Summaries]: 'externalId',
  [ObjectStoreNames.CyNetworks]: 'id',
  [ObjectStoreNames.CyTables]: 'id',
  [ObjectStoreNames.CyVisualStyles]: 'id',
  [ObjectStoreNames.CyNetworkViews]: 'id',
  [ObjectStoreNames.UiState]: 'id',
  timestamp: null, // explicit drop from v9 -> v10
  [ObjectStoreNames.Filters]: 'id',
  // Explicit drops at v15 (#1026): installed apps moved to the profile
  // database. `apps` held legacy app records, `serviceApps` service apps and
  // `appSettings` the App Manager's manifest source.
  apps: null,
  serviceApps: null,
  appSettings: null,

  [ObjectStoreNames.OpaqueAspects]: 'id',

  [ObjectStoreNames.UndoStacks]: 'id',

  [ObjectStoreNames.StyleLibrary]: 'id',

  [ObjectStoreNames.ViewSelections]: 'id',

  // Rows are keyed by appDataRowId(appId, networkId, key); `networkId` is
  // indexed so a network deletion can sweep every app's entries in one query.
  [ObjectStoreNames.AppData]: 'id, networkId',

  // Rows are keyed by the filter's id, which a rename does not change
  [ObjectStoreNames.WorkspaceFilters]: 'id',

  // Rows are keyed by network id (subnetworks: `<networkId>_<nodeId>`)
  [ObjectStoreNames.AppliedWorkspaceFilters]: 'id',

  // Rows are keyed by style id
  [ObjectStoreNames.SharedStyles]: 'id',

  // Rows are keyed by network id
  [ObjectStoreNames.StyleBindings]: 'id',
} as const

/**
 * The last schema that had the app tables (#1026). Boot opens the database
 * at it, instead of the current one, for a session whose copy of installed
 * apps to the profile database failed: the v15 upgrade would drop what was
 * not copied. See {@link keepAppTablesThisSession}.
 */
export const APP_TABLES_LAST_VERSION = 14

const KeysWithAppTables = {
  ...Keys,
  apps: 'id',
  serviceApps: 'url',
  appSettings: 'key',
}

/**
 * Tag every transaction with the id of the tab that opened it.
 *
 * dexie-observable copies `trans.source` onto each row it appends to its
 * `_changes` table, and `db.on('changes')` fires in EVERY tab for EVERY change
 * — own writes included, because `readChanges()` replays all `_changes` rows
 * above that tab's own revision. Without an origin marker a tab cannot tell its
 * own echo from a peer's edit, and re-applying its own write clobbers local
 * state (the cross-tab selection desync).
 *
 * Stamping here rather than at each of the ~34 write helpers means a write
 * helper added later is tagged by construction; the failure mode of forgetting
 * one is a re-emergent echo loop, which is exactly the bug that is hard to
 * trace back to its cause.
 *
 * `_createTransaction` is a Dexie internal, and `source` is typed by
 * dexie-observable (`dexie-observable/api.d.ts`) rather than Dexie itself,
 * hence the casts. This is the same hook dexie-observable overrides
 * (dexie-observable.js:60-75), so a Dexie change that moved it would break the
 * addon first and louder. `db.test.ts` asserts `_changes` rows carry the tab
 * id, so a silent regression fails the suite instead of shipping. If the hook
 * ever stops firing, every change reads as foreign and behavior degrades to
 * self-hydration — wasteful, but not corrupting.
 */
const stampTransactionSource = (database: Dexie): void => {
  const target = database as any
  const createTransaction = target._createTransaction
  if (typeof createTransaction !== 'function') {
    logDb.warn(
      '[stampTransactionSource] Dexie._createTransaction is unavailable; cross-tab changes will not carry an origin tab id',
    )
    return
  }

  target._createTransaction = function (...args: unknown[]) {
    const trans = createTransaction.apply(this, args)
    // Never overwrite an explicit source (e.g. a future sync addon).
    if (trans !== undefined && trans !== null && trans.source === undefined) {
      trans.source = getTabId()
    }
    return trans
  }
}

/**
 * DB will be initialized to the current version.
 */
class CyDB extends Dexie {
  [ObjectStoreNames.Workspace]!: DxTable<any>;
  [ObjectStoreNames.CyNetworks]!: DxTable<Network>;
  [ObjectStoreNames.CyTables]!: DxTable<any>;
  [ObjectStoreNames.CyVisualStyles]!: DxTable<any>;
  [ObjectStoreNames.Summaries]!: DxTable<any>;
  [ObjectStoreNames.CyNetworkViews]!: DxTable<any>;
  [ObjectStoreNames.UiState]!: DxTable<any>;
  [ObjectStoreNames.Filters]!: DxTable<any>;
  // From v4
  [ObjectStoreNames.OpaqueAspects]!: DxTable<any>;

  [ObjectStoreNames.UndoStacks]!: DxTable<any>;

  // From v10
  [ObjectStoreNames.StyleLibrary]!: DxTable<any>;

  // From v11
  [ObjectStoreNames.ViewSelections]!: DxTable<any>;

  // From v12
  [ObjectStoreNames.AppData]!: DxTable<AppDataRow>;

  // From v13
  [ObjectStoreNames.WorkspaceFilters]!: DxTable<WorkspaceFilterRow>;
  [ObjectStoreNames.AppliedWorkspaceFilters]!: DxTable<
    AppliedWorkspaceFilter & { id: IdType }
  >;

  // From v16
  [ObjectStoreNames.SharedStyles]!: DxTable<SharedStyleRow>;
  [ObjectStoreNames.StyleBindings]!: DxTable<StyleBindingRow>

  /**
   * @param keepAppTables open at {@link APP_TABLES_LAST_VERSION}, keeping
   *   the app tables, instead of upgrading to the current version
   */
  constructor(dbName: string, options?: DexieOptions, keepAppTables = false) {
    super(dbName, options)
    if (keepAppTables) {
      this.version(APP_TABLES_LAST_VERSION).stores(KeysWithAppTables)
    } else {
      this.version(currentVersion)
        .stores(Keys)
        // v15 (#1026): the workspace row no longer carries installed apps.
        // They were copied to the profile database before this open
        // (startupOpen).
        .upgrade(async (tx) => {
          await tx
            .table(ObjectStoreNames.Workspace)
            .toCollection()
            .modify((row: Record<string, unknown>) => {
              delete row.installedApps
            })
        })
    }

    stampTransactionSource(this)

    // Register upgrade functions before open(); Dexie decides at open time
    // which ones the on-disk version needs
    try {
      registerMigrations(this)
    } catch (err) {
      logDb.error('[registerMigrations] Failed to register migrations', err)
    }
  }
}

/**
 * Observe-mode validation for IndexedDB reads (REVIEW.md round-1 P0,
 * wired in round 7). Runs the model-shape validator against data read
 * from the DB and logs a warning on mismatch — it NEVER alters or
 * rejects the data, so corrupt or old-shape rows cannot brick a
 * workspace. Escalate to enforcement only once field warnings are quiet.
 */
const observeValidation = <T>(
  label: string,
  value: T,
  validate: (value: unknown) => unknown,
): T => {
  if (value === undefined || value === null) {
    return value
  }
  try {
    validate(value)
  } catch (e) {
    logDb.warn(`[db] Read-path validation failed for ${label}:`, e)
  }
  return value
}

// Memoized in-memory backend options for embed scope; empty for on-disk scopes.
let inMemoryOptionsPromise: Promise<DexieOptions> | undefined

/**
 * Options for any Dexie instance opened on DB_NAME (see startupOpen.ts).
 * Always awaits the in-memory backend in embed scope so no caller can open
 * DB_NAME against the browser's real IndexedDB before initializeDb() runs.
 */
export const getDexieOptions = async (): Promise<DexieOptions> => {
  if (!IN_MEMORY) {
    return {}
  }
  if (inMemoryOptionsPromise === undefined) {
    inMemoryOptionsPromise = loadInMemoryBackend()
  }
  return inMemoryOptionsPromise
}

// Initialize the DB. In memory, initializeDb creates it once the backend has
// loaded; nothing reads the database before that phase.
let db: CyDB
if (!IN_MEMORY) {
  try {
    db = new CyDB(DB_NAME)
  } catch (err) {
    logDb.error('[initializeDb] Failed to create Dixie instance', err)
    throw err
  }
}

let keepAppTables = false

/**
 * Open the database at {@link APP_TABLES_LAST_VERSION} this session, keeping
 * the app tables, instead of upgrading it (#1026). Boot calls this before
 * `initializeDb`, with `true` when copying the installed apps to the profile
 * database failed, so the next start can try again. Nothing else reads the
 * app tables, so the session works the same at that version.
 */
export const keepAppTablesThisSession = async (
  keep: boolean,
): Promise<void> => {
  if (keep === keepAppTables) return
  keepAppTables = keep
  if (db !== undefined && !db.isOpen()) {
    db = new CyDB(DB_NAME, await getDexieOptions(), keepAppTables)
  }
}

export const initializeDb = async (): Promise<void> => {
  if (db === undefined) {
    db = new CyDB(DB_NAME, await getDexieOptions(), keepAppTables)
  }
  await db.open()
  logDb.info('[initializeDb] IndexedDB is opened')

  // Check all object stores are available
  const currentNames = new Set<string>(db.tables.map((table) => table.name))
  Object.values(ObjectStoreNames).forEach((name) => {
    if (!currentNames.has(name)) {
      logDb.warn(`[initializeDb] Object store ${name} is not found`)
    }
  })

  db.on('ready', () => {
    logDb.info(`[initializeDb] Indexed DB version ${db.verno} is ready`)
  })

  db.on('versionchange', function (event) {
    logDb.info(
      `[initializeDb] IndexedDB version change has been detected.`,
      event,
    )
  })

  registerDebugTool('db', db)
}

/**
 * Verify at runtime that {@link stampTransactionSource}'s hook is still firing.
 *
 * `db.test.ts` asserts the same property, but a unit test only protects a build
 * someone remembered to run the suite against. This makes the regression visible
 * in the field: if a Dexie upgrade moves `_createTransaction`, cross-tab sync
 * silently degrades to every tab hydrating its own writes, and nothing else in
 * the app would say so.
 *
 * Uses a READ transaction on purpose — it writes no rows and creates no
 * `_changes` records, so the check itself cannot perturb what it is checking.
 *
 * Never throws: a failed self-check means degraded sync, not an unusable app.
 */
export const verifyTransactionSourceStamp = async (): Promise<boolean> => {
  try {
    const expected = getTabId()
    const observed = await db.transaction(
      'r',
      db.workspace,
      async () => (Dexie.currentTransaction as any)?.source,
    )

    if (observed === expected) {
      return true
    }

    logDb.error(
      `[verifyTransactionSourceStamp] Dexie transactions are not carrying this tab's origin id ` +
        `(expected "${expected}", saw "${String(observed)}"). Cross-tab sync will treat this tab's ` +
        'own writes as foreign and re-hydrate them. See stampTransactionSource in src/data/db/index.ts.',
    )
    return false
  } catch (err) {
    logDb.error('[verifyTransactionSourceStamp] Self-check failed to run', err)
    return false
  }
}

export const getDatabaseVersion = (): number => {
  return db.verno
}

export const getDb = async (): Promise<CyDB> => {
  return await Promise.resolve(db)
}

export const closeDb = async (): Promise<void> => {
  await db.close()
}

/**
 * What actually happened in {@link deleteDb}.
 *
 * A single boolean used to cover all of these, which meant "the delete failed
 * and your data is intact" and "your data is gone but I could not reopen the
 * database" were reported identically — and the caller guessed wrong about
 * which one it had. Only `deleted` is safe to treat as a completed reset.
 */
export type DeleteDbOutcome =
  /** Destroyed, and a fresh empty database is open and ready. */
  | 'deleted'
  /** Nothing was destroyed. The previous data is intact and the DB is open. */
  | 'delete-failed'
  /**
   * The delete did not finish within {@link DELETE_TIMEOUT_MS} — another
   * connection is holding the database open. IndexedDB keeps the request
   * queued, so it may still complete at any moment: the data must be treated
   * as gone, and this tab has no usable connection.
   */
  | 'delete-blocked'
  /**
   * The database is gone (or in an unknown state) and no usable connection
   * remains. Callers must not keep in-memory state that could be written back.
   */
  | 'reopen-failed'

/**
 * How long to wait for `deleteDatabase` before giving up on it.
 *
 * IndexedDB will not delete a database that still has open connections: it
 * fires `blocked` and waits — with no timeout of its own — until every
 * connection closes. `src/data/db/lifecycle.ts` asks the other tabs to let go
 * first, but that handshake is best-effort by design (there is no tab census),
 * so this is the backstop that keeps a wedged peer from hanging the reset
 * forever with no way out for the user.
 */
export const DELETE_TIMEOUT_MS = 5000

/**
 * Delete the database, bounded in time, reporting whether it was blocked.
 *
 * `Dexie.delete()` is not used because it builds its own throwaway instance,
 * which leaves no way to subscribe to `blocked`. Same work, one observable
 * instance.
 */
const deleteDatabaseBounded = async (
  timeoutMs: number,
): Promise<'deleted' | 'blocked'> => {
  // `addons: []` keeps dexie-observable off the throwaway deleter instance;
  // this is what Dexie's own static `delete()` does.
  const deleter = new Dexie(DB_NAME, {
    ...(await getDexieOptions()),
    addons: [],
  })
  const onBlocked = (): void => {
    logDb.warn(
      `[DeleteDB] ${DB_NAME} delete is blocked: another connection still has ` +
        'it open. Waiting for it to close.',
    )
  }
  deleter.on('blocked', onBlocked)

  let timer: ReturnType<typeof setTimeout> | undefined
  const deletion = deleter.delete().then((): 'deleted' => 'deleted')

  // A rejection here propagates to the caller through the race, which is also
  // what keeps it handled.
  const result = await Promise.race([
    deletion,
    new Promise<'blocked'>((resolve) => {
      timer = setTimeout(() => resolve('blocked'), timeoutMs)
    }),
  ])
  clearTimeout(timer)

  if (result === 'blocked') {
    // The request stays queued in IndexedDB after we stop waiting for it, so
    // its eventual settlement must not surface as an unhandled rejection.
    void deletion.catch((err) => {
      logDb.error('[DeleteDB] The queued delete request later failed', err)
    })
    // Nothing reads this instance again, and its `blocked` handler would keep
    // logging for as long as the peer holds on. Detach and close it; the queued
    // delete request lives in IndexedDB, not in the Dexie object.
    deleter.on('blocked').unsubscribe(onBlocked)
    deleter.close()
  }

  return result
}

/** Point the module-level `db` at a fresh, open instance. */
const reopenDb = async (): Promise<boolean> => {
  try {
    // At v14 while the app tables are being kept: a failed delete leaves
    // them in place, and reopening at v15 would drop them.
    db = new CyDB(DB_NAME, await getDexieOptions(), keepAppTables)
    await db.open()
    logDb.info(`[DeleteDB] ${DB_NAME} is opened and ready to use`)
    return true
  } catch (err) {
    logDb.error(`[DeleteDB] Failed to reopen ${DB_NAME}`, err)
    return false
  }
}

/**
 * Delete the current DB and create a new one.
 *
 * Never throws: existing callers (workspace import, tests) await this without a
 * try/catch. Callers that must not proceed on failure check the outcome — see
 * {@link DeleteDbOutcome}, and note that three of the four values mean "do not
 * treat this as a completed reset".
 */
export const deleteDb = async (
  options: { timeoutMs?: number } = {},
): Promise<DeleteDbOutcome> => {
  const timeoutMs = options.timeoutMs ?? DELETE_TIMEOUT_MS

  try {
    if (db) {
      db.close()
      logDb.info('[DeleteDB] DB is closed')
    }
  } catch (err) {
    logDb.warn('[DeleteDB] Failed to close the database before deleting', err)
  }

  let result: 'deleted' | 'blocked'
  try {
    result = await deleteDatabaseBounded(timeoutMs)
  } catch (err) {
    logDb.error('[DeleteDB] Failed to delete DB', err)
    // Nothing was destroyed, but `db.close()` above set Dexie's `autoOpen` to
    // false and a sticky DatabaseClosed error, so without this the tab would
    // keep its data on disk and be unable to read or write any of it.
    return (await reopenDb()) ? 'delete-failed' : 'reopen-failed'
  }

  if (result === 'blocked') {
    // Deliberately not reopened: an open() issued now queues behind the
    // still-pending delete, so it would block for as long as the peer does.
    logDb.error(
      `[DeleteDB] ${DB_NAME} was not deleted within ${timeoutMs}ms — another ` +
        'tab is holding it open. The delete is still queued.',
    )
    return 'delete-blocked'
  }

  logDb.info(`[DeleteDB]  ${DB_NAME} is deleted`)
  // A deleted database has no app tables left to keep.
  keepAppTables = false
  return (await reopenDb()) ? 'deleted' : 'reopen-failed'
}
/**
 * Empties every object store of the manual's sandbox database.
 *
 * The manual never reads its database back — it has no workspace boot — so
 * rows from earlier visits only take space. Clearing the stores, rather than
 * deleting the database, never blocks on another manual tab's open
 * connection.
 *
 * Refuses outside the manual scope and returns false: in the editor this
 * would destroy the user's workspace.
 */
export const clearSandboxDb = async (): Promise<boolean> => {
  // Both checks: a scope bug that pointed the manual at the editor's name
  // must still not clear the user's workspace.
  if (DB_NAME !== dbNameFor('manual') || DB_NAME === dbNameFor('app')) {
    logDb.warn(`[clearSandboxDb] refused: ${DB_NAME} is not the sandbox`)
    return false
  }
  const tables = Object.values(ObjectStoreNames).map((name) => db.table(name))
  await db.transaction('rw', tables, async () => {
    await Promise.all(tables.map((table) => table.clear()))
  })
  logDb.info(`[clearSandboxDb] ${DB_NAME} cleared`)
  return true
}

export const getAllNetworkKeys = async (): Promise<IdType[]> => {
  return (await db.cyNetworks.toCollection().primaryKeys()) as IdType[]
}
/**
 *
 * Persist network to indexedDB
 *
 * @param network Network object
 * @returns
 */
export const putNetworkToDb = async (network: Network): Promise<void> => {
  try {
    await db.transaction('rw', db.cyNetworks, async () => {
      // Store plain network topology only
      await db.cyNetworks.put(cyNetwork2Network(network))
    })
  } catch (e) {
    logDb.error('[putNetworkToDb] error:', e, network)
    throw e
  }
}

const cyNetwork2Network = (cyNetwork: Network): Network => {
  const { id } = cyNetwork
  const nodes: Node[] = cyNetwork.nodes
  const edges: Edge[] = cyNetwork.edges

  return {
    id,
    nodes,
    edges,
  }
}

export const getNetworkFromDb = async (
  id: IdType,
): Promise<Network | undefined> => {
  const network: Network | undefined = await db.cyNetworks.get({ id })
  if (network !== undefined) {
    observeValidation(`network ${id}`, network, validateNetwork)
    const { default: NetworkFn } = await import('@/models/NetworkModel')
    return NetworkFn.networkModelToImplNetwork(network)
  }
}

export const deleteNetworkFromDb = async (id: IdType): Promise<void> => {
  await db
    .transaction('rw', db.cyNetworks, async () => {
      await db.cyNetworks.delete(id)
    })
    .catch((err) => {
      logDb.error('[deleteNetworkFromDb] error:', err)
    })
}

export const clearNetworksFromDb = async (): Promise<void> => {
  await db.transaction('rw', db.cyNetworks, async () => {
    await db.cyNetworks.clear()
  })
}

/**
 * Deserialized tables for a network, or undefined when the network has no
 * `cyTables` row at all. Callers that must tell "no tables persisted" apart
 * from "tables persisted but empty" — network restore — use this, not
 * getTablesFromDb, whose empty defaults erase that difference.
 */
const getStoredTablesFromDb = async (id: IdType): Promise<any | undefined> => {
  const cached: any = await db.cyTables.get({ id })

  if (cached === undefined) {
    return undefined
  }

  return {
    ...cached,
    nodeTable: observeValidation(
      `node table ${id}`,
      deserializeTable(cached.nodeTable),
      validateTable,
    ),
    edgeTable: observeValidation(
      `edge table ${id}`,
      deserializeTable(cached.edgeTable),
      validateTable,
    ),
  }
}

/** Empty node and edge tables, the default for a network with no tables row. */
const emptyTables = (id: IdType): any => ({
  nodeTable: { id: `${id}-nodes`, columns: [], rows: new Map() },
  edgeTable: { id: `${id}-edges`, columns: [], rows: new Map() },
})

export const getTablesFromDb = async (id: IdType): Promise<any> =>
  (await getStoredTablesFromDb(id)) ?? emptyTables(id)
/**
 *
 * @param id associated with the network
 * @param nodeTable node table
 * @param nodeTable edge table
 * @returns
 */
export const putTablesToDb = async (
  id: IdType,
  nodeTable: Table,
  edgeTable: Table,
): Promise<void> => {
  try {
    await db.transaction('rw', db.cyTables, async () => {
      logDb.info(
        '[putTablesToDb] putting tables for ID:',
        id,
        serializeTable(nodeTable),
        serializeTable(edgeTable),
      )
      await db.cyTables.put({
        id,
        nodeTable: serializeTable(nodeTable),
        edgeTable: serializeTable(edgeTable),
      })
    })
  } catch (e) {
    logDb.error('[putTablesToDb] error:', e, id, nodeTable, edgeTable)
    throw e
  }
}

export const deleteTablesFromDb = async (id: IdType): Promise<void> => {
  await db.cyTables.delete(id)
}

export const clearTablesFromDb = async (): Promise<void> => {
  await db.transaction('rw', db.cyTables, async () => {
    await db.cyTables.clear()
  })
}

// Workspace management

export const putWorkspaceToDb = async (workspace: Workspace): Promise<void> => {
  try {
    await db.workspace.put({ ...workspace })
  } catch (e) {
    logDb.error('[putWorkspaceToDb] error:', e, workspace)
    throw e
  }
}

export const updateWorkspaceDb = async (
  id: IdType,
  value: Record<string, any>,
): Promise<IndexableType> => {
  return await db.workspace.update(id, value)
}

export const getWorkspaceFromDb = async (id?: IdType): Promise<Workspace> => {
  // Check if there is any workspace in the DB
  const workspaceCount: number = await db.workspace.count()
  logDb.info('[getWorkspaceFromDb] workspace count:', workspaceCount)

  if (id === undefined || id === '') {
    logDb.info('[getWorkspaceFromDb] Workspace ID is not specified.')

    if (workspaceCount === 0) {
      logDb.info(
        '[getWorkspaceFromDb] No workspace found. Initializing a new workspace.',
      )
      // Initialize all data
      const newWs: Workspace = createWorkspace()
      await db.transaction('rw', db.workspace, async () => {
        await putWorkspaceToDb(newWs)
        logDb.info('[getWorkspaceFromDb] New workspace created')
      })
      logDb.info('[getWorkspaceFromDb] New workspace created:', newWs)
      return newWs
    } else {
      logDb.info('[getWorkspaceFromDb] Workspace(s) found in the DB.')
      const allWS: Workspace[] = await db.workspace.toArray()
      logDb.info('[getWorkspaceFromDb] All workspaces:', allWS)

      // TODO: pick the newest one in production
      const lastWs: Workspace = allWS[0]
      logDb.info('[getWorkspaceFromDb] Returning the first workspace:', lastWs)
      return observeValidation(
        `workspace ${lastWs.id}`,
        lastWs,
        validateWorkspace,
      )
    }
  }

  logDb.info('[getWorkspaceFromDb] Workspace ID is specified:', id)

  const cachedWorkspace: Workspace = await db.workspace.get(id)
  if (cachedWorkspace !== undefined) {
    logDb.info(
      '[getWorkspaceFromDb] Found workspace with ID:',
      id,
      cachedWorkspace,
    )
    return observeValidation(
      `workspace ${id}`,
      cachedWorkspace,
      validateWorkspace,
    )
  } else {
    logDb.info('[getWorkspaceFromDb] No workspace found with ID:', id)

    if (workspaceCount === 0) {
      logDb.info(
        '[getWorkspaceFromDb] No workspaces in DB. Creating a new workspace.',
      )
      const newWs: Workspace = createWorkspace()
      await putWorkspaceToDb(newWs)
      logDb.info('[getWorkspaceFromDb] New workspace created:', newWs)
      return newWs
    } else {
      logDb.info(
        '[getWorkspaceFromDb] Returning the first workspace from the DB.',
      )
      const allWS: Workspace[] = await db.workspace.toArray()
      const lastWs: Workspace = allWS[0]
      logDb.info('[getWorkspaceFromDb] Returning workspace:', lastWs)
      return observeValidation(
        `workspace ${lastWs.id}`,
        lastWs,
        validateWorkspace,
      )
    }
  }
}

// Network Summaries. For now, it is NDEx Summary

export const getNetworkSummaryFromDb = async (
  externalId: IdType,
): Promise<NetworkSummary | undefined> => {
  const summary = await db.summaries.get({ externalId })
  return observeValidation(
    `network summary ${externalId}`,
    summary,
    validateNetworkSummary,
  )
}

export const getNetworkSummariesFromDb = async (
  externalIds: IdType[],
): Promise<(NetworkSummary | undefined)[]> => {
  const summaries = await db.summaries.bulkGet(externalIds)
  summaries.forEach((summary) =>
    observeValidation(
      `network summary ${summary?.externalId}`,
      summary,
      validateNetworkSummary,
    ),
  )
  return summaries
}

export const putNetworkSummaryToDb = async (
  summary: NetworkSummary,
): Promise<void> => {
  try {
    // ExternalId will be used as the primary key
    await db.summaries.put({ ...summary })
  } catch (e) {
    logDb.error('[putNetworkSummaryToDb] error:', e, summary)
    throw e
  }
}

export const deleteNetworkSummaryFromDb = async (
  externalId: IdType,
): Promise<void> => {
  await db.summaries.delete(externalId)
}

export const clearNetworkSummaryFromDb = async (): Promise<void> => {
  await db.transaction('rw', db.summaries, async () => {
    await db.summaries.clear()
  })
}

// Visual Styles
//
// Since DB v10 a row holds the complete named-style set of a network:
//   { id: <networkId>, activeStyleId, styles: { [styleId]: {id, name, visualStyle} } }
// Rows written before v10 have the legacy single-style shape
//   { id: <networkId>, visualStyle }
// and are normalized on read (no Dexie data migration needed — the row is
// rewritten in the new shape on its next write).

/** Legacy (pre-v10) row shape. */
interface VisualStyleWithId {
  id: IdType
  visualStyle: VisualStyle
}

interface NamedVisualStyleRow {
  id: IdType
  name: string
  visualStyle: ReturnType<typeof serializeVisualStyle>
}

/** Current (v10+) row shape. */
interface VisualStyleSetRow {
  id: IdType
  activeStyleId: IdType
  styles: Record<IdType, NamedVisualStyleRow>
}

const isLegacyVisualStyleRow = (
  row: VisualStyleWithId | VisualStyleSetRow,
): row is VisualStyleWithId =>
  (row as VisualStyleSetRow).styles === undefined ||
  (row as VisualStyleSetRow).activeStyleId === undefined

/** Normalize any row shape into a deserialized VisualStyleSet. */
const rowToVisualStyleSet = (
  row: VisualStyleWithId | VisualStyleSetRow,
): VisualStyleSet => {
  if (isLegacyVisualStyleRow(row)) {
    return createStyleSet(
      observeValidation(
        `visual style ${row.id}`,
        deserializeVisualStyle(row.visualStyle as any),
        validateVisualStyle,
      ),
    )
  }
  return {
    activeStyleId: row.activeStyleId,
    styles: Object.fromEntries(
      Object.entries(row.styles).map(([styleId, namedStyle]) => [
        styleId,
        {
          id: namedStyle.id,
          name: namedStyle.name,
          visualStyle: observeValidation(
            `visual style ${row.id}/${styleId}`,
            deserializeVisualStyle(namedStyle.visualStyle as any),
            validateVisualStyle,
          ),
        },
      ]),
    ),
  }
}

/**
 * Get the complete visual style set of a network.
 * Legacy single-style rows are transparently wrapped as a one-entry set.
 * Corrupted rows return undefined instead of throwing so callers can fall
 * back (e.g. re-fetch the network from NDEx).
 */
export const getVisualStyleSetFromDb = async (
  id: IdType,
): Promise<VisualStyleSet | undefined> => {
  const row: VisualStyleWithId | VisualStyleSetRow | undefined =
    await db.cyVisualStyles.get({ id })
  if (row === undefined) {
    return undefined
  }
  if (isLegacyVisualStyleRow(row) && row.visualStyle === undefined) {
    logDb.error(
      `[getVisualStyleSetFromDb] Corrupted style row for network ${id}`,
    )
    return undefined
  }
  try {
    const styleSet = rowToVisualStyleSet(row)
    if (!isValidStyleSet(styleSet)) {
      logDb.error(
        `[getVisualStyleSetFromDb] Invalid style set row for network ${id}`,
      )
      return undefined
    }
    return styleSet
  } catch (e) {
    logDb.error(
      `[getVisualStyleSetFromDb] Failed to deserialize style row for network ${id}: ${e}`,
    )
    return undefined
  }
}

/**
 * Stand-in style id for a legacy (pre-v10) row.
 *
 * Such a row stores a bare style with no id of its own, and
 * getVisualStyleSetFromDb mints a FRESH uuid for it on every read — so there is
 * no id a metadata listing could hand back that would still resolve later.
 * Metadata reports this sentinel as both the entry id and the activeStyleId,
 * which makes "look the style up by id, falling back to the set's active style"
 * the correct resolution strategy for every row shape.
 */
export const LEGACY_STYLE_ID = 'legacy-default-style'

/**
 * Just the names of a network's named styles — no style content.
 */
export interface StyleSetMetadata {
  networkId: IdType
  activeStyleId: IdType
  styles: Array<{ id: IdType; name: string }>
}

/**
 * List the named styles of several networks WITHOUT deserializing any of them.
 *
 * The style picker shows every workspace network's styles, but only the current
 * network's styles are in memory — the rest are only ever loaded when their
 * network is opened. This is the cheap read that fills the gap.
 *
 * Cheap because a stored style's `name` is a plain string sitting in the row, so
 * this skips both `deserializeVisualStyle` and the zod `validateVisualStyle`
 * pass that `rowToVisualStyleSet` performs — the two expensive halves of reading
 * a style row. Deserialization is deferred to whoever actually needs content
 * (`getVisualStyleSetFromDb`), i.e. rendering a thumbnail or applying a style.
 *
 * One `bulkGet` for all ids, in a single IndexedDB transaction (same shape as
 * getNetworkSummariesFromDb). Note that IndexedDB cannot project columns, so the
 * rows still arrive whole; the saving is in not parsing them, not in transfer.
 *
 * Networks with no row — never opened, so their style exists only in the CX2 on
 * the server — are simply absent from the result rather than reported as an
 * error. Callers use that to distinguish "no styles here" from "not local yet".
 */
export const getStyleSetMetadataFromDb = async (
  ids: IdType[],
): Promise<StyleSetMetadata[]> => {
  if (ids.length === 0) {
    return []
  }
  const rows = await db.cyVisualStyles.bulkGet(ids)
  const metadata: StyleSetMetadata[] = []

  rows.forEach((row: VisualStyleWithId | VisualStyleSetRow | undefined, i) => {
    if (row === undefined) {
      return
    }
    if (isLegacyVisualStyleRow(row)) {
      // Pre-v10 rows hold a single unnamed style; getVisualStyleSetFromDb
      // presents it as "Default" and so must this, or the picker would show a
      // different name than the one that appears after the row is rewritten.
      metadata.push({
        networkId: ids[i],
        activeStyleId: LEGACY_STYLE_ID,
        styles: [{ id: LEGACY_STYLE_ID, name: DEFAULT_STYLE_NAME }],
      })
      return
    }
    metadata.push({
      networkId: ids[i],
      activeStyleId: row.activeStyleId,
      styles: Object.values(row.styles).map((namedStyle) => ({
        id: namedStyle.id,
        name: namedStyle.name,
      })),
    })
  })

  return metadata
}

/**
 * Store the complete visual style set of a network.
 */
export const putVisualStyleSetToDb = async (
  id: IdType,
  styleSet: VisualStyleSet,
): Promise<void> => {
  try {
    await db.transaction('rw', db.cyVisualStyles, async () => {
      const row: VisualStyleSetRow = {
        id,
        activeStyleId: styleSet.activeStyleId,
        styles: Object.fromEntries(
          Object.entries(styleSet.styles).map(([styleId, namedStyle]) => [
            styleId,
            {
              id: namedStyle.id,
              name: namedStyle.name,
              visualStyle: serializeVisualStyle(namedStyle.visualStyle),
            },
          ]),
        ),
      }
      return await db.cyVisualStyles.put(row)
    })
  } catch (e) {
    logDb.error('[putVisualStyleSetToDb] error:', e, id, styleSet)
    throw e
  }
}

/**
 * Get the ACTIVE visual style of a network.
 *
 * @deprecated Prefer getVisualStyleSetFromDb — kept for callers that only
 * care about the currently active style.
 */
export const getVisualStyleFromDb = async (
  id: IdType,
): Promise<VisualStyle | undefined> => {
  const styleSet = await getVisualStyleSetFromDb(id)
  return styleSet?.styles[styleSet.activeStyleId]?.visualStyle
}

/**
 * Update the ACTIVE visual style of a network, preserving the other named
 * styles in the row. Creates a fresh single-style set when no row exists.
 *
 * @deprecated Prefer putVisualStyleSetToDb — kept for callers that only
 * mutate the currently active style.
 */
export const putVisualStyleToDb = async (
  id: IdType,
  visualStyle: VisualStyle,
): Promise<void> => {
  try {
    // One transaction across the read and the write: without it a concurrent
    // writer can land between them and have its named styles overwritten by
    // the set built from the stale read. Dexie reuses the parent transaction
    // for the two nested calls, both of which touch only `cyVisualStyles`.
    await db.transaction('rw', db.cyVisualStyles, async () => {
      const existing = await getVisualStyleSetFromDb(id)
      const styleSet: VisualStyleSet =
        existing === undefined
          ? createStyleSet(visualStyle)
          : {
              ...existing,
              styles: {
                ...existing.styles,
                [existing.activeStyleId]: {
                  ...existing.styles[existing.activeStyleId],
                  visualStyle,
                },
              },
            }
      await putVisualStyleSetToDb(id, styleSet)
    })
  } catch (e) {
    logDb.error('[putVisualStyleToDb] error:', e, id, visualStyle)
    throw e
  }
}

export const deleteVisualStyleFromDb = async (id: IdType): Promise<void> => {
  await db.cyVisualStyles.delete(id)
}

export const clearVisualStyleFromDb = async (): Promise<void> => {
  await db.transaction('rw', db.cyVisualStyles, async () => {
    await db.cyVisualStyles.clear()
  })
}

//
// Style Library (workspace-level visual style templates, from DB v10)
//

interface StyleTemplateRow {
  id: IdType
  name: string
  visualStyle: ReturnType<typeof serializeVisualStyle>
}

export const getAllStyleTemplatesFromDb = async (): Promise<
  StyleTemplate[]
> => {
  const rows: StyleTemplateRow[] = await db.cyStyleLibrary.toArray()
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    visualStyle: deserializeVisualStyle(row.visualStyle as any),
  }))
}

export const putStyleTemplateToDb = async (
  template: StyleTemplate,
): Promise<void> => {
  try {
    await db.transaction('rw', db.cyStyleLibrary, async () => {
      const row: StyleTemplateRow = {
        id: template.id,
        name: template.name,
        visualStyle: serializeVisualStyle(template.visualStyle),
      }
      return await db.cyStyleLibrary.put(row)
    })
  } catch (e) {
    logDb.error('[putStyleTemplateToDb] error:', e, template.id)
    throw e
  }
}

export const deleteStyleTemplateFromDb = async (id: IdType): Promise<void> => {
  await db.cyStyleLibrary.delete(id)
}

export const clearStyleLibraryFromDb = async (): Promise<void> => {
  await db.transaction('rw', db.cyStyleLibrary, async () => {
    await db.cyStyleLibrary.clear()
  })
}

//
// Shared visual styles (#1060, from DB v16)
//
// Write-through from useSharedStyleStore. Reads check every row (see
// serialization/sharedStyleRows.ts): a snapshot import can put anything here,
// so a row that fails is logged and skipped, never repaired.
//

/** The readable rows of a list of `cyStyles` rows; the rest are logged. */
const readableStyles = (rows: unknown[]): SharedStyle[] => {
  const styles: SharedStyle[] = []
  for (const row of rows) {
    const result = rowToSharedStyle(row)
    if (result.ok) {
      styles.push(result.value)
    } else {
      logDb.warn(
        `[sharedStyles] Skipped style row ${describeValue((row as any)?.id)}: ${result.reason}`,
      )
    }
  }
  return styles
}

/** The readable rows of a list of `cyStyleBindings` rows; the rest are logged. */
const readableBindings = (rows: unknown[]): NetworkStyleBinding[] => {
  const bindings: NetworkStyleBinding[] = []
  for (const row of rows) {
    const result = rowToBinding(row)
    if (result.ok) {
      bindings.push(result.value)
    } else {
      logDb.warn(
        `[sharedStyles] Skipped binding row ${describeValue((row as any)?.id)}: ${result.reason}`,
      )
    }
  }
  return bindings
}

/** Every readable `cyStyles` row. */
export const getAllSharedStylesFromDb = async (): Promise<SharedStyle[]> =>
  readableStyles(await db.cyStyles.toArray())

/**
 * Both shared-style tables, read in ONE transaction. Two separate reads can
 * straddle another tab's write of a style and the binding that names it, and
 * a binding read without its style looks orphaned (review on #1062).
 */
export const getSharedStyleTablesFromDb = async (): Promise<{
  styles: SharedStyle[]
  bindings: NetworkStyleBinding[]
}> =>
  db.transaction('r', db.cyStyles, db.cyStyleBindings, async () => {
    const [styleRows, bindingRows] = await Promise.all([
      db.cyStyles.toArray(),
      db.cyStyleBindings.toArray(),
    ])
    return {
      styles: readableStyles(styleRows),
      bindings: readableBindings(bindingRows),
    }
  })

/**
 * Point a network's binding at `fallbackStyleId` only if, inside one
 * transaction, it still names `missingStyleId` and that style still has no
 * row. Another tab may have written the style, or rebound the network, since
 * the binding was found orphaned; then nothing is written. Returns whether it
 * wrote.
 */
export const repairStyleBindingInDb = async (
  networkId: IdType,
  missingStyleId: IdType,
  fallbackStyleId: IdType,
): Promise<boolean> =>
  db.transaction('rw', db.cyStyles, db.cyStyleBindings, async () => {
    const row = await db.cyStyleBindings.get(networkId)
    if (row === undefined || row.styleId !== missingStyleId) {
      return false
    }
    if ((await db.cyStyles.get(missingStyleId)) !== undefined) {
      return false
    }
    await db.cyStyleBindings.put({ ...row, styleId: fallbackStyleId })
    return true
  })

/** One `cyStyles` row, or undefined when absent or unreadable. */
export const getSharedStyleFromDb = async (
  id: IdType,
): Promise<SharedStyle | undefined> => {
  const row = await db.cyStyles.get(id)
  if (row === undefined) {
    return undefined
  }
  const result = rowToSharedStyle(row)
  if (!result.ok) {
    logDb.warn(
      `[getSharedStyleFromDb] Skipped style row ${id}: ${result.reason}`,
    )
    return undefined
  }
  return result.value
}

export const putSharedStyleToDb = async (style: SharedStyle): Promise<void> => {
  await db.cyStyles.put(sharedStyleToRow(style))
}

export const deleteSharedStyleFromDb = async (id: IdType): Promise<void> => {
  await db.cyStyles.delete(id)
}

/** Every readable `cyStyleBindings` row. */
export const getAllStyleBindingsFromDb = async (): Promise<
  NetworkStyleBinding[]
> => readableBindings(await db.cyStyleBindings.toArray())

/** One network's binding, or undefined when absent or unreadable. */
export const getStyleBindingFromDb = async (
  networkId: IdType,
): Promise<NetworkStyleBinding | undefined> => {
  const row = await db.cyStyleBindings.get(networkId)
  if (row === undefined) {
    return undefined
  }
  const result = rowToBinding(row)
  if (!result.ok) {
    logDb.warn(
      `[getStyleBindingFromDb] Skipped binding row ${networkId}: ${result.reason}`,
    )
    return undefined
  }
  return result.value
}

export const putStyleBindingToDb = async (
  binding: NetworkStyleBinding,
): Promise<void> => {
  await db.cyStyleBindings.put(bindingToRow(binding))
}

export const deleteStyleBindingFromDb = async (
  networkId: IdType,
): Promise<void> => {
  await db.cyStyleBindings.delete(networkId)
}

export const deleteStyleBindingsFromDb = async (
  networkIds: readonly IdType[],
): Promise<void> => {
  await db.cyStyleBindings.bulkDelete([...networkIds])
}

/** Empty both shared-style tables in one transaction. */
export const clearSharedStylesFromDb = async (): Promise<void> => {
  await db.transaction('rw', db.cyStyles, db.cyStyleBindings, async () => {
    await db.cyStyles.clear()
    await db.cyStyleBindings.clear()
  })
}

//
// Functions for Network Views
//
// Now the multiple views are supported
//

/**
 * Get all network views for the given network ID
 * @param id Network ID
 * @returns NetworkView[] | undefined
 *
 **/
/**
 * Node/edge selection for one network.
 *
 * Stored apart from `cyNetworkViews` (v11). Selection is the highest-frequency
 * thing a user changes, and while it lived inside the view row every click
 * rewrote the whole view model — node positions included — and made every other
 * tab replace its view model on hydration. Splitting it means a click writes a
 * couple of id arrays, and the view row it no longer touches stays
 * byte-identical, so dexie-observable records no change for it at all.
 */
export interface ViewSelection {
  selectedNodes: IdType[]
  selectedEdges: IdType[]
}

export const getViewSelectionFromDb = async (
  id: IdType,
): Promise<ViewSelection | undefined> => {
  const entry = await db.viewSelections.get({ id })
  if (entry === undefined) {
    return undefined
  }
  return observeValidation(
    `view selection ${id}`,
    { selectedNodes: entry.selectedNodes, selectedEdges: entry.selectedEdges },
    validateViewSelection,
  )
}

export const putViewSelectionToDb = async (
  id: IdType,
  selection: ViewSelection,
): Promise<void> => {
  try {
    await db.viewSelections.put({
      id,
      selectedNodes: [...selection.selectedNodes],
      selectedEdges: [...selection.selectedEdges],
    })
  } catch (e) {
    logDb.error('[putViewSelectionToDb] error:', e, id)
    throw e
  }
}

export const deleteViewSelectionFromDb = async (id: IdType): Promise<void> => {
  await db.viewSelections.delete(id)
}

export const clearViewSelectionsFromDb = async (): Promise<void> => {
  await db.transaction('rw', db.viewSelections, async () => {
    await db.viewSelections.clear()
  })
}

/**
 * Read a network's views, with selection merged back in from `viewSelections`.
 *
 * Merging here rather than at each call site keeps `NetworkView` whole for
 * consumers, so the v11 split is invisible above the DB layer. Rows written
 * before v11 still carry their own selection; it is used when no selection row
 * exists yet.
 */
const readNetworkViewsRow = async (
  id: IdType,
): Promise<NetworkView[] | undefined> => {
  const entry = await db.cyNetworkViews.get({ id })
  return entry?.views.map((v: any) =>
    observeValidation(
      `network view ${id}`,
      deserializeNetworkView(v),
      validateNetworkView,
    ),
  ) as NetworkView[] | undefined
}

export const getNetworkViewsFromDb = async (
  id: IdType,
): Promise<NetworkView[] | undefined> => {
  const views = await readNetworkViewsRow(id)
  if (views === undefined) {
    return undefined
  }

  let storedSelection = await getViewSelectionFromDb(id)

  if (storedSelection === undefined) {
    // Pre-v11 row: selection is still inline. Reading it is not enough — the
    // inline copy is the ONLY copy, and the next write of this row strips it
    // (`withoutSelection` in ViewModelStore), so a node move or a layout would
    // silently discard the user's selection. Move it to its new home now.
    //
    // A lazy back-fill rather than a Dexie upgrade function on purpose: an
    // upgrade would have to read every `cyNetworkViews` row at open time, and it
    // buys nothing. A view row is only ever rewritten for a network whose slice
    // is in the store, which means a network the user opened, which means this
    // read already ran for it. The loss window is exactly this call.
    const inline: ViewSelection = {
      selectedNodes: views[0]?.selectedNodes ?? [],
      selectedEdges: views[0]?.selectedEdges ?? [],
    }
    storedSelection = inline

    // Only when there is something to preserve: writing an empty row for every
    // legacy network would mint a change record each peer tab then hydrates.
    if (inline.selectedNodes.length > 0 || inline.selectedEdges.length > 0) {
      try {
        await putViewSelectionToDb(id, inline)
        logDb.info(
          `[getNetworkViewsFromDb] Migrated inline selection for ${id} to viewSelections (v11)`,
        )
      } catch (e) {
        // Non-fatal: the caller still gets the selection this time round, and
        // the next read retries. Failing the network load over it would be worse.
        logDb.warn(
          `[getNetworkViewsFromDb] Failed to back-fill selection for ${id}`,
          e,
        )
      }
    }
  }

  const selection = storedSelection
  return views.map((view) => ({
    ...view,
    selectedNodes: selection.selectedNodes,
    selectedEdges: selection.selectedEdges,
  }))
}
/**
 * Add a new network view to the DB
 *
 * @param id Network model ID
 * @param view Network View to be added
 */
export const putNetworkViewToDb = async (
  id: IdType,
  view: NetworkView,
): Promise<void> => {
  try {
    await db.transaction('rw', db.cyNetworkViews, async () => {
      if (view === undefined) {
        logDb.info(
          '[putNetworkViewToDb] view is undefined, exiting early for id:',
          id,
        )
        return
      }
      const viewList = await readNetworkViewsRow(id)
      if (viewList !== undefined) {
        // Add only if the view does not exist
        let found = false
        viewList.forEach((v: NetworkView, idx: number) => {
          const key1 = v.viewId
          const key2 = view.viewId
          if (key1 === key2) {
            viewList[idx] = view
            found = true
          }
        })

        if (!found) {
          if (view.viewId === undefined) {
            view.viewId = getNetworkViewId(view, viewList)
          }
          viewList.push(view)
        }

        const serializedViewList = viewList.map((v) => serializeNetworkView(v))

        await db.cyNetworkViews.put({
          id,
          views: serializedViewList,
        })
      } else {
        if (view.viewId === undefined) {
          // Add ID if not given
          view.viewId = getNetworkViewId(view, [])
        }

        const serializedView = serializeNetworkView(view)
        await db.cyNetworkViews.put({ id, views: [serializedView] })
      }
    })
  } catch (e) {
    logDb.error('[putNetworkViewToDb] error:', e, id, view)
    throw e
  }
}

/**
 *
 * Update multiple network views to the DB at once
 *
 * @param id Network model ID
 * @param views Network Views to be updated
 */
export const putNetworkViewsToDb = async (
  id: IdType,
  views: NetworkView[],
): Promise<void> => {
  try {
    await db.transaction('rw', db.cyNetworkViews, async () => {
      await db.cyNetworkViews.put({
        id,
        views: views
          .filter((v) => v.type !== 'circlePacking')
          .map((v) => serializeNetworkView(v)),
      })
    })
  } catch (e) {
    logDb.error('[putNetworkViewsToDb] error:', e, id, views)
    throw e
  }
}

/**
 * Delete all network views from the DB for the given network ID
 */
export const deleteNetworkViewsFromDb = async (id: IdType): Promise<void> => {
  // Both stores in one transaction: since DB v11 the view and its selection are
  // two rows describing one thing, and a crash between two transactions would
  // leave the selection row orphaned.
  await db.transaction('rw', db.cyNetworkViews, db.viewSelections, async () => {
    await db.cyNetworkViews.delete(id)
    await db.viewSelections.delete(id)
  })
}

/**
 * Delete all network views from the DB for the given network ID
 */
export const clearNetworkViewsFromDb = async (): Promise<void> => {
  await db.transaction('rw', db.cyNetworkViews, db.viewSelections, async () => {
    await db.cyNetworkViews.clear()
    await db.viewSelections.clear()
  })
}

// UI State
export const DEFAULT_UI_STATE_ID = 'uistate'
export const getUiStateFromDb = async (): Promise<Ui | undefined> => {
  const uiState = await db.uiState.get({ id: DEFAULT_UI_STATE_ID })
  if (uiState !== undefined) {
    return observeValidation('ui state', uiState, validateStoredUiState)
  } else {
    return undefined
  }
}

export const putUiStateToDb = async (uiState: Ui): Promise<void> => {
  try {
    await db.transaction('rw', db.uiState, async () => {
      await db.uiState.put({ id: DEFAULT_UI_STATE_ID, ...uiState })
    })
  } catch (e) {
    logDb.error('[putUiStateToDb] error:', e, uiState)
    throw e
  }
}

export const deleteUiStateFromDb = async (): Promise<void> => {
  await db.transaction('rw', db.uiState, async () => {
    await db.uiState.delete(DEFAULT_UI_STATE_ID)
  })
}

/**
 * Store filter settings to the DB
 *
 * @param filterConfig
 */
export const putFilterToDb = async (
  filterConfig: FilterConfig,
): Promise<void> => {
  try {
    const serializedFilterConfig = serializeFilterConfig(filterConfig)
    await db.transaction('rw', db.filters, async () => {
      await db.filters.put({ id: filterConfig.name, ...serializedFilterConfig })
    })
  } catch (e) {
    logDb.error('[putFilterToDb] error:', e, filterConfig)
    throw e
  }
}

/**
 * Get filter settings from the DB
 */
export const getFilterFromDb = async (
  filterName: string,
): Promise<FilterConfig | undefined> => {
  const filterConfig = await db.filters.get({ id: filterName })
  if (filterConfig === undefined) {
    return undefined
  }
  return deserializeFilterConfig(filterConfig)
}

/**
 * Delete filter settings from the DB
 */
export const deleteFilterFromDb = async (filterName: string): Promise<void> => {
  await db.transaction('rw', db.filters, async () => {
    await db.filters.delete(filterName)
  })
}

/**
 * Get every stored filter configuration, to hydrate FilterStore at startup
 * (#774). Rows are validated: a malformed row is logged and dropped rather
 * than failing the boot.
 */
export const getAllFilterConfigsFromDb = async (): Promise<FilterConfig[]> => {
  try {
    const rows = await db.filters.toArray()
    const configs: FilterConfig[] = []
    rows.forEach((row) => {
      try {
        // Parsing also strips the row's `id` key and anything unknown
        configs.push(
          deserializeFilterConfig(validateSerializedFilterConfig(row)),
        )
      } catch (e) {
        logDb.warn(
          '[getAllFilterConfigsFromDb] dropping malformed row:',
          row,
          e,
        )
      }
    })
    return configs
  } catch (e) {
    logDb.warn('[getAllFilterConfigsFromDb] Failed to read filters', e)
    return []
  }
}

/**
 * Delete the filter configurations of a network and its subnetworks, whose
 * ids are `<networkId>_<subsystemNodeId>`. Called by the delete cascade.
 */
export const deleteNetworkFiltersFromDb = async (
  networkId: IdType,
): Promise<void> => {
  await db.transaction('rw', db.filters, async () => {
    await db.filters
      .where('id')
      .equals(networkId)
      .or('id')
      .startsWith(`${networkId}_`)
      .delete()
  })
}

/**
 * Delete filter configurations by name
 */
export const deleteFiltersFromDb = async (
  filterNames: string[],
): Promise<void> => {
  await db.transaction('rw', db.filters, async () => {
    await db.filters.bulkDelete(filterNames)
  })
}

/**
 * Delete every filter configuration
 */
export const clearFiltersFromDb = async (): Promise<void> => {
  await db.transaction('rw', db.filters, async () => {
    await db.filters.clear()
  })
}

// Workspace filters (the FILTER tab — see FilterStore)

export const putWorkspaceFilterToDb = async (
  filter: WorkspaceFilter,
): Promise<void> => {
  try {
    const row = serializeWorkspaceFilter(toPlainObject(filter))
    await db.transaction('rw', db.workspaceFilters, async () => {
      await db.workspaceFilters.put(row)
    })
  } catch (e) {
    logDb.error('[putWorkspaceFilterToDb] error:', e, filter.id)
    throw e
  }
}

/**
 * Read one workspace filter, or undefined when it is missing or malformed
 */
export const getWorkspaceFilterFromDb = async (
  id: IdType,
): Promise<WorkspaceFilter | undefined> => {
  const row = await db.workspaceFilters.get(id)
  if (row === undefined) {
    return undefined
  }
  try {
    return deserializeWorkspaceFilter(row)
  } catch (e) {
    logDb.warn('[getWorkspaceFilterFromDb] ignoring malformed row:', id, e)
    return undefined
  }
}

/**
 * Every stored workspace filter, to hydrate FilterStore at startup. A
 * malformed row is logged and dropped rather than failing the boot.
 */
export const getAllWorkspaceFiltersFromDb = async (): Promise<
  WorkspaceFilter[]
> => {
  try {
    const rows = await db.workspaceFilters.toArray()
    const filters: WorkspaceFilter[] = []
    rows.forEach((row) => {
      try {
        filters.push(deserializeWorkspaceFilter(row))
      } catch (e) {
        logDb.warn(
          '[getAllWorkspaceFiltersFromDb] dropping malformed row:',
          row,
          e,
        )
      }
    })
    return filters
  } catch (e) {
    logDb.warn('[getAllWorkspaceFiltersFromDb] Failed to read filters', e)
    return []
  }
}

export const deleteWorkspaceFilterFromDb = async (
  id: IdType,
): Promise<void> => {
  await db.transaction('rw', db.workspaceFilters, async () => {
    await db.workspaceFilters.delete(id)
  })
}

// Applied workspace filters: the one last applied to each network, which in
// show mode owns the visibility bypasses saved with the network's style

export const putAppliedWorkspaceFilterToDb = async (
  networkId: IdType,
  applied: AppliedWorkspaceFilter,
): Promise<void> => {
  const row = {
    id: networkId,
    filterId: applied.filterId,
    displayMode: applied.displayMode,
  }
  await db.transaction('rw', db.appliedWorkspaceFilters, async () => {
    await db.appliedWorkspaceFilters.put(row)
  })
}

const toAppliedWorkspaceFilter = (
  row: unknown,
): [IdType, AppliedWorkspaceFilter] => {
  const { id, filterId, displayMode } = validateAppliedWorkspaceFilterRow(row)
  return [id, { filterId, displayMode }]
}

/**
 * The record of one network, or undefined when it is missing or malformed
 */
export const getAppliedWorkspaceFilterFromDb = async (
  networkId: IdType,
): Promise<AppliedWorkspaceFilter | undefined> => {
  const row = await db.appliedWorkspaceFilters.get(networkId)
  if (row === undefined) return undefined
  try {
    return toAppliedWorkspaceFilter(row)[1]
  } catch (e) {
    logDb.warn(
      '[getAppliedWorkspaceFilterFromDb] ignoring malformed row:',
      networkId,
      e,
    )
    return undefined
  }
}

/**
 * Every record, by network id, to hydrate FilterStore at startup. A
 * malformed row is logged and dropped.
 */
export const getAllAppliedWorkspaceFiltersFromDb = async (): Promise<
  Record<IdType, AppliedWorkspaceFilter>
> => {
  const records: Record<IdType, AppliedWorkspaceFilter> = {}
  try {
    const rows = await db.appliedWorkspaceFilters.toArray()
    rows.forEach((row) => {
      try {
        const [networkId, applied] = toAppliedWorkspaceFilter(row)
        records[networkId] = applied
      } catch (e) {
        logDb.warn(
          '[getAllAppliedWorkspaceFiltersFromDb] dropping malformed row:',
          row,
          e,
        )
      }
    })
  } catch (e) {
    logDb.warn('[getAllAppliedWorkspaceFiltersFromDb] Failed to read', e)
  }
  return records
}

export const deleteAppliedWorkspaceFiltersFromDb = async (
  networkIds: IdType[],
): Promise<void> => {
  await db.transaction('rw', db.appliedWorkspaceFilters, async () => {
    await db.appliedWorkspaceFilters.bulkDelete(networkIds)
  })
}

/**
 * Delete the records of a network and its subnetworks (delete cascade)
 */
export const deleteNetworkAppliedWorkspaceFiltersFromDb = async (
  networkId: IdType,
): Promise<void> => {
  await db.transaction('rw', db.appliedWorkspaceFilters, async () => {
    await db.appliedWorkspaceFilters
      .where('id')
      .equals(networkId)
      .or('id')
      .startsWith(`${networkId}_`)
      .delete()
  })
}

export const clearAppliedWorkspaceFiltersFromDb = async (): Promise<void> => {
  await db.transaction('rw', db.appliedWorkspaceFilters, async () => {
    await db.appliedWorkspaceFilters.clear()
  })
}

// opaque aspects
export interface OpaqueAspectsDB {
  id: IdType
  aspects: Record<string, any[]>
}

export const putOpaqueAspectsToDb = async (
  networkId: IdType,
  aspects: Record<string, any[]>,
): Promise<void> => {
  try {
    await db.transaction('rw', db.opaqueAspects, async () => {
      await db.opaqueAspects.put({ id: networkId, aspects })
    })
  } catch (e) {
    logDb.error('[putOpaqueAspectsToDb] error:', e, networkId, aspects)
    throw e
  }
}

export const getOpaqueAspectsFromDb = async (
  networkId: IdType,
): Promise<OpaqueAspectsDB | undefined> => {
  const aspects = await db.opaqueAspects.get({ id: networkId })
  return observeValidation(
    `opaque aspects ${networkId}`,
    aspects,
    validateOpaqueAspectsDb,
  )
}

export const deleteOpaqueAspectsFromDb = async (
  networkId: IdType,
): Promise<void> => {
  await db.opaqueAspects.delete(networkId)
}

export const clearOpaqueAspectsFromDb = async (): Promise<void> => {
  await db.transaction('rw', db.opaqueAspects, async () => {
    await db.opaqueAspects.clear()
  })
}

// App data (the app API's local per-app tier — see AppDataStore)

export const putAppDataToDb = async (row: AppDataRow): Promise<void> => {
  try {
    await db.transaction('rw', db.appData, async () => {
      await db.appData.put(toPlainObject(row))
    })
  } catch (e) {
    logDb.error('[putAppDataToDb] error:', e, row.id)
    throw e
  }
}

/**
 * Every persisted local-tier row, for the one boot-time hydration read.
 *
 * Read in full rather than per network: `appData.get()` is synchronous, so
 * every row an app might ask for has to be in the store before the app API is
 * marked ready. The per-entry size cap in `appDataApi` is what bounds this.
 */
export const getAllAppDataFromDb = async (): Promise<AppDataRow[]> => {
  try {
    const rows = await db.appData.toArray()
    return rows.filter((row) => {
      try {
        validateAppDataRow(row)
        return true
      } catch (e) {
        logDb.warn('[getAllAppDataFromDb] dropping malformed row:', row, e)
        return false
      }
    })
  } catch (e) {
    logDb.warn('[getAllAppDataFromDb] Failed to read app data', e)
    return []
  }
}

export const deleteAppDataFromDb = async (id: string): Promise<void> => {
  await db.appData.delete(id)
}

/** Drop every app's entries for one network. Called by the delete cascade. */
export const deleteNetworkAppDataFromDb = async (
  networkId: IdType,
): Promise<void> => {
  await db.transaction('rw', db.appData, async () => {
    await db.appData.where('networkId').equals(networkId).delete()
  })
}

/**
 * Drop every network-scoped row, keeping the app-scoped ones (networkId
 * `APP_DATA_GLOBAL_SCOPE`). Called by the "delete all networks" cascade.
 */
export const deleteNetworkScopedAppDataFromDb = async (): Promise<void> => {
  await db.transaction('rw', db.appData, async () => {
    await db.appData.where('networkId').notEqual(APP_DATA_GLOBAL_SCOPE).delete()
  })
}

export const clearAppDataFromDb = async (): Promise<void> => {
  await db.transaction('rw', db.appData, async () => {
    await db.appData.clear()
  })
}

export interface UndoRedoStackDB {
  id: IdType
  undoRedoStack: UndoRedoStack
}

/**
 * Represents cached network data retrieved from IndexedDB.
 *
 * All fields are optional because data may be partially cached or missing.
 * This type aggregates all network-related data from the database cache.
 */
export interface CachedNetworkData {
  network?: Network
  nodeTable?: Table
  edgeTable?: Table
  visualStyle?: VisualStyle
  visualStyleSet?: VisualStyleSet
  networkViews?: NetworkView[]
  visualStyleOptions?: VisualStyleOptions
  otherAspects?: OpaqueAspects[]
  undoRedoStack?: UndoRedoStack
}

export const putUndoRedoStackToDb = async (
  networkId: IdType,
  undoRedoStack: UndoRedoStack,
): Promise<void> => {
  try {
    await db.transaction('rw', db.undoStacks, async () => {
      // Undo params carry arbitrarily nested Maps; encode them to plain
      // objects so the row is storable on Safari IndexedDB, which cannot
      // structured-clone Maps (REVIEW.md R2-10)
      await db.undoStacks.put({
        id: networkId,
        undoRedoStack: encodeRichValues(undoRedoStack),
      })
    })
  } catch (e) {
    logDb.error('[putUndoRedoStackToDb] error:', e, networkId, undoRedoStack)
    throw e
  }
}

export const getUndoRedoStackFromDb = async (
  networkId: IdType,
): Promise<UndoRedoStackDB | undefined> => {
  const result = await db.undoStacks.get({ id: networkId })
  const decoded =
    result === undefined
      ? undefined
      : { ...result, undoRedoStack: decodeRichValues(result.undoRedoStack) }
  return observeValidation(
    `undo stack ${networkId}`,
    decoded,
    validateUndoRedoStackDb,
  )
}

export const deleteUndoRedoStackFromDb = async (
  networkId: IdType,
): Promise<void> => {
  await db.undoStacks.delete(networkId)
}

export const clearUndoRedoStackFromDb = async (): Promise<void> => {
  await db.transaction('rw', db.undoStacks, async () => {
    await db.undoStacks.clear()
  })
}

/**
 * Retrieves a CyNetwork from IndexedDB.
 *
 * Attempts to load all network-related data from the cache, including:
 * - Network structure
 * - Tables (node and edge)
 * - Network views
 * - Visual styles and style options
 * - Opaque aspects
 * - Undo/redo stack
 *
 * @param id - Network ID to retrieve from cache
 * @returns Promise resolving to CyNetwork object
 * @throws Error if data retrieval fails or required fields are missing
 */
/**
 * The network is absent from IndexedDB, or only partially written (a debounced
 * persist that has not landed yet). Distinguished from a validation,
 * deserialization or Dexie failure so callers can fall back to another source
 * on a miss while letting real failures surface.
 */
export class CyNetworkCacheMissError extends Error {
  constructor(id: string, missing: string) {
    super(`${missing} not found in IndexedDB for network ${id}`)
    this.name = 'CyNetworkCacheMissError'
  }
}

export const getCyNetworkFromDb = async (id: string): Promise<CyNetwork> => {
  try {
    const network = await getNetworkFromDb(id)
    // Row-aware read: getTablesFromDb() invents empty tables for a missing
    // row, which made a partially persisted network look fully cached.
    const tables = await getStoredTablesFromDb(id)
    // Through getNetworkViewsFromDb, not a raw row read: since DB v11 selection
    // lives in `viewSelections`, and only that helper merges it back in. Reading
    // the row directly restored every network with an empty selection.
    const networkViews: NetworkView[] | undefined =
      await getNetworkViewsFromDb(id)
    const visualStyleSet = await getVisualStyleSetFromDb(id)
    const visualStyle =
      visualStyleSet?.styles[visualStyleSet.activeStyleId]?.visualStyle
    const uiState: Ui | undefined = await getUiStateFromDb()
    const vsOptions: Record<IdType, VisualStyleOptions> =
      uiState?.visualStyleOptions ?? {}
    // Fall back to an empty object if the visual style options are not found
    const visualStyleOptions: VisualStyleOptions = vsOptions[id] ?? {}
    const opaqueAspects: OpaqueAspectsDB | undefined =
      await getOpaqueAspectsFromDb(id)
    const otherAspects: OpaqueAspects[] = opaqueAspects
      ? Object.entries(opaqueAspects.aspects).map(([key, value]) => ({
          [key]: value,
        }))
      : []

    const undoStackDbResult = await getUndoRedoStackFromDb(id)

    const undoRedoStack = undoStackDbResult?.undoRedoStack ?? {
      undoStack: [],
      redoStack: [],
    }

    // Ensure all required fields are present
    if (!network) {
      throw new CyNetworkCacheMissError(id, 'Network')
    }
    if (!tables || !tables.nodeTable || !tables.edgeTable) {
      throw new CyNetworkCacheMissError(id, 'Tables')
    }
    if (!visualStyle) {
      throw new CyNetworkCacheMissError(id, 'Visual style')
    }
    if (!networkViews) {
      throw new CyNetworkCacheMissError(id, 'Network views')
    }

    return {
      network,
      nodeTable: tables.nodeTable,
      edgeTable: tables.edgeTable,
      visualStyle,
      visualStyleSet,
      networkViews: networkViews,
      visualStyleOptions: visualStyleOptions,
      otherAspects: otherAspects,
      undoRedoStack: undoRedoStack,
    }
  } catch (e) {
    logDb.error(
      `[${getCyNetworkFromDb.name}]:[${id}]: Failed to restore data from IndexedDB for network ${id} ${e}`,
    )
    throw e
  }
}

// Database snapshot import/export lives in ./snapshot and is deliberately NOT
// re-exported here: this module is on the boot-critical DATABASE phase, and a
// re-export would drag the whole snapshot graph into the pre-render bundle.
// Import from '@/data/db/snapshot' (dynamically, where possible) instead.
