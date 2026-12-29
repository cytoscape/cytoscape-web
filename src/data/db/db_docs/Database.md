# Database

## Overview

The database module provides local persistence for Cytoscape Web using IndexedDB via Dexie. It handles storage and retrieval of networks, tables, visual styles, views, workspace state, UI state, and application configuration.

## Architecture

### Database Structure

The database uses Dexie (IndexedDB wrapper) with the following object stores
(`ObjectStoreNames` in `index.ts`, schema v17):

- **`workspace`**: Workspace configuration and metadata
- **`summaries`**: Network summary metadata (NDEx and local networks)
- **`cyNetworks`**: Network topology (nodes and edges)
- **`cyTables`**: Node and edge attribute tables
- **`cyNetworkViews`**: Network view configurations (camera, selection, decorators). Node positions are stored; per-element computed `values` are written as empty lists and recomputed on render. Older rows that still hold them load unchanged.
- **`uiState`**: UI panel visibility and layout state
- **`filters`**: Filter configurations
- **`opaqueAspects`**: Non-core aspects attached to networks
- **`undoStacks`**: Undo/redo stack data
- **`viewSelections`**: Per-view selections (from v11)
- **`appData`**: Data apps save through the app API (from v12)
- **`workspaceFilters`**: The FILTER tab's filters (from v13)
- **`appliedWorkspaceFilters`**: The workspace filter last applied to each network (from v14)
- **`cyStyles`**: Shared visual styles, one row per style (from v16, #1060). Favorites (#1070) are kept when Open Workspace deletes the database (`keptStyles.ts`); edited built-ins go back to the originals (#1072).
- **`cyStyleBindings`**: Which shared style each network uses, with its bypasses (from v16, #1060)

v17 migrated and dropped the per-network `cyVisualStyles` rows and the
`cyStyleLibrary` templates (see Shared Style Operations below).

Installed apps are not here: they live in the profile database (see below).
v15 dropped `apps`, `serviceApps` and `appSettings`; a database opened at
v14 because boot could not copy them still has them, for that session only.
`timestamp` was dropped at v10.

### Database Scope

A tab opens one of three databases, chosen once from the URL at page load
(`dbScope.ts`):

| Scope    | URL                                      | Database          | Backend                      | Reset channel            |
| -------- | ---------------------------------------- | ----------------- | ---------------------------- | ------------------------ |
| `app`    | everything except `/manual/*`, `/embed*` | `cyweb-db`        | browser IndexedDB            | `cyweb-ui-events`        |
| `manual` | `/manual/*` under the base URL           | `cyweb-manual-db` | browser IndexedDB            | `cyweb-manual-ui-events` |
| `embed`  | `/embed`, `/embed/*` under the base URL  | `cyweb-embed-db`  | in memory (`fake-indexeddb`) | `cyweb-embed-ui-events`  |

The embed runs in a third-party iframe. Its database lives in memory
(`inMemoryBackend.ts`), so nothing it writes reaches disk, the visitor's
workspace or another embed on the same page. `fake-indexeddb` loads with a
dynamic import, so only the embed downloads it. In that scope `initializeDb`
creates the Dexie instance once the backend has loaded, and every instance on
the name (`reopenDb`, the delete, the version probe) gets the same options
(`getDexieOptions`). dexie-observable is off there: it serves cross-tab sync,
which the embed does not run.

The manual renders real components on a fixture network, and every store
mutation persists. A separate database keeps those writes out of the user's
workspace, and cross-tab sync cannot carry them into an editor tab. The
separate channel keeps a manual reset from reloading editor tabs.

`DB_NAME` and `UI_EVENTS_CHANNEL` are resolved at module evaluation and never
change. Links between the manual and the editor are full page loads.

localStorage keys (onboarding, crash consent, network search, debug flag) stay
shared across scopes. They are per-browser preferences, not workspace data.

### Profile Database

`profileDb.ts` holds a second database, for what belongs to this browser
rather than to a workspace (#705, #849, #1026):

| Scope    | Database                  |
| -------- | ------------------------- |
| `app`    | `cyweb-profile-db`        |
| `manual` | `cyweb-manual-profile-db` |

- **Only Clear Local Cache deletes it.** `deleteDb()` deletes `DB_NAME` only, so
  Load Workspace leaves it alone (`deleteDb.test.ts` guards this). Clear Local
  Cache (`clearLocalCache.ts`: Help › Developer, the Error page and the
  boot-failure shell) deletes it with every other Cytoscape Web database.
- **Schema.** Version 3. `settings` is a key/value store (`{ key, value }`): a
  new setting is a new key and needs no version bump. `installedApps` (added in
  version 2, #1026) holds installed apps, keyed by `[type+id]`. `styles`
  (added in version 3, #1071) holds a copy of the favorite styles while Open
  Workspace replaces `cyweb-db`, and the built-ins edited in a session held at
  v14, until the next start. It is empty at any other time
  (`keptStyles.ts`; `saveKeptStyles`, `readKeptStyles`,
  `deleteKeptStyles`). Rows have the `cyStyles` shape and are read with
  `rowToSharedStyle`. A new store needs a new version number: version 1 is on
  disk in every browser that ran v1.1.1 or a `development` deploy since #849,
  versions 2 and 3 in later `development` deploys, and Dexie 3 does not add a
  store to a version a browser already has (`profileDb.test.ts` guards the
  upgrades).
- **API.** `getProfileSetting(key)` returns `unknown`, or `undefined` when the
  setting is missing or the database cannot be read. Callers validate what
  they get: a stored row can be edited by the user and outlives the build
  that wrote it. `putProfileSetting` and `deleteProfileSetting` reject on
  failure.
- **Not part of boot.** It opens on first use and a failure is never fatal.
  `openDatabaseForStartup`, the boot error shell, `lifecycle.ts` and
  `SyncTabs` know nothing about it. There is no cross-tab sync. The style
  store's `hydrate()` looks for styles an interrupted Open Workspace left
  there.
- **`addons: []`.** `dexie-observable` registers itself globally when
  `index.ts` loads. Without the opt-out, this database would get `_changes`
  and `_syncNodes` stores and have every write tracked.
- **Not written through `scheduleWrite`.** `suspendWritesUntilReload()` is
  global and a workspace reset flips it.
- **In snapshots: installed apps always, settings only when listed.** A
  snapshot carries the settings its caller lists, each validated by its
  owner (`profile.settings`, see the snapshot docs): the user's own Export
  Database Snapshot lists the LLM Query options and the catalog source; crash
  reports and the debug state export list none. Everything else in snapshots
  comes from `getDb()`. Installed apps used to live in `cyweb-db`
  and so were in every snapshot; to keep that, a snapshot carries the
  profile's `installedApps` rows under `profile.installedApps`, and import
  merges them (adds or updates, never removes). A snapshot made before #1026
  has them in `workspace[].installedApps` and `serviceApps`: import converts
  those, and writes neither back into `cyweb-db`.
- **No secrets.** IndexedDB is plaintext on disk, readable by every script in
  the origin, with no expiry. API keys stay in sessionStorage (see
  `src/features/LLMQuery/LLMQuery_docs/LLMQuery.md`).

It holds:

| Store           | Key                | What                                                                           |
| --------------- | ------------------ | ------------------------------------------------------------------------------ |
| `settings`      | `llmQueryOptions`  | The LLM Query provider, endpoint and model                                     |
| `settings`      | `manifestSource`   | The App Manager's catalog source (`ManifestSource`)                            |
| `installedApps` | `['client', id]`   | A client app: catalog entry, on/off status, source, install time               |
| `installedApps` | `['service', url]` | A service app: metadata with the user's parameter values, source, install time |

`InstalledApp` (`src/models/AppModel/InstalledApp.ts`) is the record type.
Rows are validated when read (`readInstalledApps` → `parseInstalledApps`) and
an invalid one is skipped. `readInstalledApps` rejects when the database
cannot be read, so the App Manager can tell "nothing installed" from "could
not read" and write nothing over records it could not see.

#### Moving installed apps out of `cyweb-db` (#1026)

Before #1026, client apps lived in the workspace rows' `installedApps`,
service apps in the `serviceApps` table and the catalog source in
`appSettings`. `cyweb-db` v15 drops `apps`, `serviceApps` and `appSettings`
and removes the `installedApps` field, and a Dexie upgrade function cannot
write to another database. So the boot's DATABASE phase moves them first
(`moveAppsToProfileDb.ts`, called by `openDatabaseForStartup` before
`initializeDb`):

1. It opens `cyweb-db` without a version, which opens it at its on-disk
   version without upgrading. If that is v15 or above, there is nothing to
   move.
2. It reads every workspace row's `installedApps`, every `serviceApps` row and
   `appSettings.manifestSource`, and parses them into records.
3. It writes them to the profile database in one transaction
   (`commitAppsMove`), adding only what is not there already, then closes the
   old connection so the upgrade can run.

The on-disk version is the marker: after the upgrade nothing is left to read.
If the upgrade does not happen, the next boot moves again, and the add-only
write keeps what is already there. The legacy global `apps` table is not
moved: nothing has written it since 2026-06-16, and startup emptied it from
then on. If the old tables cannot be read, or the profile database refuses the
records, boot opens `cyweb-db` at v14 for that session instead
(`keepAppTablesThisSession`, `APP_TABLES_LAST_VERSION`): nothing is dropped,
and the next start tries again. Nothing else reads the app tables, so the app
works the same at v14; the session just starts without installed apps, and
`appsMoveFailedAtBoot()` lets the App Manager say so. Only a database that
does not exist yet counts as nothing to move; any other failure to open the old
one keeps it at v14 too. While the tables are kept:

- Load Workspace, which deletes `cyweb-db`, tries the copy again first and
  refuses to load if it still fails.
- A reset whose delete fails reopens at v14; only a successful delete (nothing
  left to keep) lets the next open use v15.
- Clear Local Cache deletes them with everything else, as asked.
- The v14 schema has no shared-style tables (#1060), and opening at v14 does
  not create them. `usesLegacyStyleTable()` is true for the session:
  - `getNetworkStyleFromDb` reads a network's style from its legacy
    `cyVisualStyles` row.
  - `useSharedStyleStore` writes each changed network's effective style to
    that row (`putLegacyNetworkStyleToDb`), as the active entry named after
    its shared style. The row's other styles stay in it, so the v17 upgrade
    still migrates them.
  - The shared-style reads return nothing and the shared-style writes store
    nothing.
  - The binding deletes (`deleteStyleBindingFromDb`,
    `deleteStyleBindingsFromDb`, `clearStyleBindingsFromDb`) delete the
    networks' legacy rows. `clearSharedStylesFromDb` empties
    `cyVisualStyles` and `cyStyleLibrary`.
  - `exportDatabaseSnapshot` includes `cyVisualStyles` and `cyStyleLibrary`.
    Import migrates them as it does a pre-v17 snapshot.
  - `importDatabaseSnapshot` refuses to run and asks for a reload. The
    snapshot's styles and bindings would have no table to go to.
  - The next start's v17 upgrade migrates the legacy rows. It keeps any
    shared-style row already on disk rather than overwrite it. A legacy
    entry merges into a stored style only when the content matches. A
    clashing id gets a new id. A network with a stored binding keeps it, and
    only its inactive legacy entries migrate.

### Database Versioning

The database uses version-based migrations. The current version is defined in `currentVersion` (currently version 17). When the database schema changes:

1. Increment `currentVersion`
2. Update `ObjectStoreNames` if adding new stores
3. Update `Keys` to define primary keys for new stores
4. Add migration logic in `migrations.ts`

## Key Functions

### Database Management

- `initializeDb()`: Opens and initializes the database connection
- `getDb()`: Returns the database instance
- `closeDb()`: Closes the database connection
- `deleteDb()`: Deletes the entire database and reopens a fresh one (use with
  caution). Never throws; returns a `DeleteDbOutcome` — only `'deleted'` means the
  reset completed, and the other three values each need different handling by the
  caller. The delete is bounded by `DELETE_TIMEOUT_MS` because IndexedDB waits
  indefinitely for other connections to close.
- `getDatabaseVersion()`: Returns the current database version

### Clear Local Cache

`clearLocalCache()` (`clearLocalCache.ts`) deletes everything Cytoscape Web
keeps in this browser: the four databases named in
`browserStorageInventory.ts` (`cyweb-db`, `cyweb-profile-db` and the manual's
two), then the localStorage and sessionStorage keys listed there. Keys other
code put on the origin are left alone. It announces on both scopes' channels
(`ALL_UI_EVENTS_CHANNELS`), so the other tabs release their connections,
drop their own sessionStorage keys and reload. They hear it through
`listenForDatabaseReset()`, which the boot installs for the life of every
document (`src/boot/databaseResetListener.ts`), so a tab on the Error page or
the startup failure screen takes part too. A delete that
another tab blocks is waited for, not abandoned: after `CLEAR_WAIT_NOTICE_MS`
the `onWaiting` callback names the databases, and each caller shows
`waitingForOtherTabsMessage()`. Peers keep waiting as long as the
announcement's heartbeat (`RESET_HEARTBEAT_MS`) arrives, and both sides call
`suspendProfileWritesUntilReload()` so a profile write cannot re-create the
profile database. Only dexie-observable keys for Cytoscape Web's own databases
are removed. A delete IndexedDB refuses makes the whole call
`failed`, naming the database, and the storage keys stay. It imports no React, router or store code, because the boot-failure
shell calls it before React mounts. `features/Manual/components/browserStorageInventory.test.ts` fails when
a file starts writing Web Storage without being listed.

### Network Operations

- `putNetworkToDb(network)`: Persist network topology to IndexedDB
- `getNetworkFromDb(id)`: Retrieve network by ID
- `getCyNetworkFromDb(id)`: Retrieve complete CyNetwork (network + tables + styles)
- `deleteNetworkFromDb(id)`: Delete network from database
- `clearNetworksFromDb()`: Clear all networks
- `getAllNetworkKeys()`: Get all network IDs

### Table Operations

- `putTablesToDb(id, nodeTable, edgeTable)`: Persist node and edge tables
- `getTablesFromDb(id)`: Retrieve tables for a network
- `deleteTablesFromDb(id)`: Delete tables for a network
- `clearTablesFromDb()`: Clear all tables

### Network Summary Operations

- `putNetworkSummaryToDb(summary)`: Persist network summary metadata
- `getNetworkSummaryFromDb(externalId)`: Retrieve summary by external ID
- `getNetworkSummariesFromDb(externalIds)`: Bulk retrieve summaries
- `deleteNetworkSummaryFromDb(externalId)`: Delete summary
- `clearNetworkSummaryFromDb()`: Clear all summaries

### Shared Style Operations (from v16)

Shared visual styles (#1060, `docs/specifications/SHARED_VISUAL_STYLES.md`).
`useSharedStyleStore` (aliased as `useVisualStyleStore`) writes through to
these tables. Rows are converted and checked in
`serialization/sharedStyleRows.ts`: a snapshot import can write anything here,
so an unreadable row is logged and skipped, never repaired.

- `cyStyles` row: `{ id, name, kind, createdAt, visualStyle, dependencies }` (Maps
  as entry lists; a missing or non-boolean dependency reads as its default), plus `favorite: true` on a favorite (#1070) and `carriedOver: true` on
  a favorite that came from another workspace (#1072). A built-in has a row only
  while its content differs from the original.
- `cyStyleBindings` row: `{ id: networkId, styleId, bypasses }`, bypasses as
  `[visualPropertyName, [[elementId, value], …]]`; plus `pending: true` while
  the network has not been opened and its bypasses are only in its CX2, and
  `networkModified` (ms), the version of the network its style goes with, or null if NDEx did not tell (#1072).
- `getAllSharedStylesFromDb()` / `getSharedStyleFromDb(id)`
- `putSharedStyleToDb(style)` / `deleteSharedStyleFromDb(id)`
- `addMissingSharedStylesToDb(styles)`: adds only those with no row
- `clearReplaceableStylesFromDb()`: deletes every style except favorites, which
  it marks `carriedOver`, and edited built-ins
- `clearStylesButFavoritesFromDb()`: the same, but edited built-ins and every
  binding go too (Data → Clear Workspace)
- `putOpenedWorkspaceToDb(workspace, plan)`: writes a workspace opened from NDEx
  with its styles and bindings, in one transaction (#1072)
- `getAllStyleBindingsFromDb()` / `getStyleBindingFromDb(networkId)`
- `putStyleBindingToDb(binding)` / `deleteStyleBindingFromDb(networkId)`
- `clearSharedStylesFromDb()`: empty both tables in one transaction
- `deleteStyleBindingsFromDb(networkIds)`: unbind several networks at once
- `clearStyleBindingsFromDb()`: delete every binding row (every network removed)
- `clearMatchingUndoStacksInDb(matches)`: empty the stored undo stacks a
  predicate matches and return their network ids (deleting a style clears the
  history of networks not loaded in this tab); a row with no stack is skipped
- `getNetworkStyleFromDb(networkId)`: the network's effective style (its
  binding projected onto the stored style, a built-in, or Minimal when
  unbound) and a one-entry style set; `getCyNetworkFromDb` uses it

**The v17 upgrade** reads the workspace's `networkIds`, the old
`cyVisualStyles` rows, the networks' options in the `uiState` row and the
`cyStyleLibrary` templates inside the upgrade transaction (Dexie keeps a table a version deletes readable during that
version's upgrade), converts them with `legacyStyleRows.ts` and
`sharedStyleMigration.ts` (`migrateLegacyStyles`), writes `cyStyles` /
`cyStyleBindings`, and the old tables are dropped. `legacyStyleRows.ts`
checks every row, accepts the pre-v10 `{ id, visualStyle }` shape, and gives
a style written before a visual property existed that property's default.
The options (`nodeSizeLocked`, `arrowColorMatchesEdge`,
`nodeCustomGraphicsSizeSync`) become the `dependencies` of the network's styles
and leave the `uiState` row (#1155).
Only workspace networks are migrated. A failed migration is logged; the
networks then use Minimal. `Keys` declares both old tables `null`, and
`KeysWithAppTables` restores them, so a reset that keeps app tables (v14)
does not drop them before the upgrade has read them. Undo history holding a
pre-v17 style switch (`SWITCH_STYLE`, no longer replayed) is cleared; the rest
is kept. The snapshot import converts a pre-v17 snapshot's rows the same way.

### Network View Operations

- `putNetworkViewToDb(id, view)`: Add or update a network view
- `putNetworkViewsToDb(id, views)`: Update multiple views at once
- `getNetworkViewsFromDb(id)`: Retrieve all views for a network
- `deleteNetworkViewsFromDb(id)`: Delete all views for a network
- `clearNetworkViewsFromDb()`: Clear all network views

### Workspace Operations

- `putWorkspaceToDb(workspace)`: Write one row, whatever else is stored
- `saveWorkspaceToDb(workspace, previous)`: What `WorkspaceStore` persists
  with. It keeps the table at one row, because startup opens the row with the
  lowest id. When the id changed (Save Workspace As, or saving over another NDEx
  workspace), the new row replaces every other one in the same transaction.
  Otherwise only what the edit changed is applied to the stored row
  (`applyWorkspaceChanges`), so a tab that has not heard of another tab's change
  does not undo it. When that change was a new id, the row is found by
  `creationTime`, and the old one is not written back. Clear Workspace resets
  the row. The edit is dropped when a different workspace was opened meanwhile.
  Startup saves the same way, against the workspace as it read it
  (`setStartupWorkspace`). Extra rows left by earlier versions
  stay until the next id change.
- `updateWorkspaceDb(id, value)`: Update workspace fields
- `getWorkspaceFromDb(id?)`: Retrieve workspace (creates default if none exists).
  Without an id, or with one that is not stored, returns the row with the lowest
  id. `localModificationTime` cannot pick a newer one: edits do not update it.

### UI State Operations

- `putUiStateToDb(uiState)`: Persist UI state
- `getUiStateFromDb()`: Retrieve UI state
- `deleteUiStateFromDb()`: Delete UI state

### Filter Operations

- `putFilterToDb(filterName, filterConfig)`: Persist filter configuration
- `getFilterFromDb(filterName)`: Retrieve filter configuration
- `deleteFilterFromDb(filterName)`: Delete filter

### App Tables

`cyweb-db` holds no app installs since v15 (#1026): see Profile Database
above. Nothing here reads or writes `apps`, `serviceApps` or `appSettings`.

### Opaque Aspects Operations

- `putOpaqueAspectsToDb(id, aspects)`: Persist opaque aspects
- `getOpaqueAspectsFromDb(id)`: Retrieve opaque aspects
- `deleteOpaqueAspectsFromDb(id)`: Delete opaque aspects
- `clearOpaqueAspectsFromDb()`: Clear all opaque aspects

### Undo/Redo Stack Operations

- `putUndoRedoStackToDb(id, stack)`: Persist undo/redo stack
- `getUndoRedoStackFromDb(id)`: Retrieve undo/redo stack
- `deleteUndoRedoStackFromDb(id)`: Delete undo/redo stack
- `clearUndoRedoStackFromDb()`: Clear all undo/redo stacks

## Serialization

The database uses custom serialization for complex objects:

- **Tables**: Serialized to JSON-compatible format (Map → Array)
- **Network Views**: Serialized with view-specific transformations
- **Visual Styles**: Serialized with style-specific transformations
- **Filter Configs**: Serialized filter definitions

Serialization functions are in `serialization.ts`:

- `serializeTable`, `deserializeTable`
- `serializeNetworkView`, `deserializeNetworkView`
- `serializeVisualStyle`, `deserializeVisualStyle`
- `serializeFilterConfig`, `deserializeFilterConfig`

### Immer Proxy Handling

All objects written to IndexedDB are converted from Immer proxies to plain objects using `toPlainObject` from `src/data/db/serialization`. This prevents "Cannot perform 'Object.prototype.toString' on a proxy that has been revoked" errors when serializing Zustand state (which uses Immer) to IndexedDB.

The `toPlainObject` function:

- Uses `structuredClone` when available (modern browsers)
- Falls back to `JSON.parse(JSON.stringify())` for older browsers
- Performs manual deep copy as a last resort for edge cases

All store operations that write to IndexedDB automatically use `deepClone` to ensure safe serialization.

## Snapshot Functionality

The database supports full export/import via snapshots. See `snapshot/` directory and [Snapshot Documentation](../snapshot/snapshot_docs/snapshot.md) for details.

## Data Validation

The `validator.ts` module provides validation for:

- Network data integrity
- Table structure validation
- Visual style validation
- View model validation

## Usage Examples

### Basic Network Persistence

```typescript
import { putNetworkToDb, getNetworkFromDb } from '../data/db'

// Save network
await putNetworkToDb(network)

// Retrieve network
const network = await getNetworkFromDb(networkId)
```

### Complete Network with Tables and Styles

```typescript
import { getCyNetworkFromDb } from '../data/db'

// Get complete network (network + tables + styles)
const cyNetwork = await getCyNetworkFromDb(networkId)
```

### Workspace Management

```typescript
import { getWorkspaceFromDb, putWorkspaceToDb } from '../data/db'

// Get or create workspace
const workspace = await getWorkspaceFromDb()

// Update workspace
workspace.name = 'New Workspace'
await putWorkspaceToDb(workspace)
```

## Error Handling

All database operations use try-catch blocks and log errors via `logDb`. Operations that fail will:

1. Log the error with context
2. Throw the error for upstream handling
3. Maintain transaction integrity (failed transactions are rolled back)

## Performance Considerations

- **Transactions**: Operations use Dexie transactions for atomicity
- **Bulk Operations**: Use bulk methods when available (`bulkGet`, `bulkPut`)
- **Lazy Loading**: Networks are stored separately from tables/styles for efficient loading
- **Caching**: Frequently accessed data is cached in memory stores

## Testing

See `db.test.ts` for comprehensive test coverage including:

- CRUD operations for all object stores
- Serialization/deserialization
- Migration handling
- Error cases

## Related Documentation

- [Snapshot Documentation](../snapshot/snapshot_docs/snapshot.md)
- [Serialization Documentation](./serialization.ts)
- [Migrations Documentation](./migrations.ts)
- [Validator Documentation](./validator.ts)
