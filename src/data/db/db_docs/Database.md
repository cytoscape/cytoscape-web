# Database

## Overview

The database module provides local persistence for Cytoscape Web using IndexedDB via Dexie. It handles storage and retrieval of networks, tables, visual styles, views, workspace state, UI state, and application configuration.

## Architecture

### Database Structure

The database uses Dexie (IndexedDB wrapper) with the following object stores:

- **`workspace`**: Workspace configuration and metadata
- **`summaries`**: Network summary metadata (NDEx and local networks)
- **`cyNetworks`**: Network topology (nodes and edges)
- **`cyTables`**: Node and edge attribute tables
- **`cyVisualStyles`**: Visual style definitions
- **`cyNetworkViews`**: Network view configurations (camera, selection, decorators)
- **`uiState`**: UI panel visibility and layout state
- **`timestamp`**: Last modification timestamp
- **`filters`**: Filter configurations
- **`apps`**: External app definitions
- **`serviceApps`**: Service app configurations
- **`opaqueAspects`**: Non-core aspects attached to networks
- **`undoStacks`**: Undo/redo stack data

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
rather than to a workspace (#705, #849):

| Scope | Database |
| --- | --- |
| `app` | `cyweb-profile-db` |
| `manual` | `cyweb-manual-profile-db` |

- **Only Clear Local Cache deletes it.** `deleteDb()` deletes `DB_NAME` only, so
  Load Workspace leaves it alone (`deleteDb.test.ts` guards this). Clear Local
  Cache (`clearLocalCache.ts`: Help › Developer, the Error page and the
  boot-failure shell) deletes it with every other Cytoscape Web database.
- **Schema.** One key/value store, `settings` (`{ key, value }`), at version 1. A
  new setting is a new key and needs no version bump. A new store needs a new
  version number.
- **API.** `getProfileSetting(key)` returns `unknown`, or `undefined` when the
  setting is missing or the database cannot be read. Callers validate what
  they get: a stored row can be edited by the user and outlives the build
  that wrote it. `putProfileSetting` and `deleteProfileSetting` reject on
  failure.
- **Not part of boot.** It opens on first use and a failure is never fatal.
  `openDatabaseForStartup`, the boot error shell, `lifecycle.ts` and
  `SyncTabs` know nothing about it. There is no cross-tab sync.
- **`addons: []`.** `dexie-observable` registers itself globally when
  `index.ts` loads. Without the opt-out, this database would get `_changes`
  and `_syncNodes` stores and have every write tracked.
- **Not written through `scheduleWrite`.** `suspendWritesUntilReload()` is
  global and a workspace reset flips it.
- **Not in snapshots or crash reports.** Both read `getDb()` only.
- **No secrets.** IndexedDB is plaintext on disk, readable by every script in
  the origin, with no expiry. API keys stay in sessionStorage (see
  `src/features/LLMQuery/LLMQuery_docs/LLMQuery.md`).

Today it holds one row: `llmQueryOptions` (the LLM Query provider, endpoint
and model).

### Database Versioning

The database uses version-based migrations. The current version is defined in `currentVersion` (currently version 7). When the database schema changes:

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

### Visual Style Operations

Since DB v10 a `cyVisualStyles` row holds a network's complete named-style
set (`{ id, activeStyleId, styles }`). Legacy single-style rows
(`{ id, visualStyle }`) are normalized on read. See
`docs/specifications/MULTIPLE_VISUAL_STYLES.md`.

- `putVisualStyleSetToDb(id, styleSet)`: Persist a network's complete style set
- `getVisualStyleSetFromDb(id)`: Retrieve the style set (wraps legacy rows)
- `putVisualStyleToDb(id, visualStyle)`: Update the ACTIVE style only (preserves inactive styles)
- `getVisualStyleFromDb(id)`: Retrieve the ACTIVE style only
- `deleteVisualStyleFromDb(id)`: Delete a network's style row
- `clearVisualStyleFromDb()`: Clear all visual styles

### Style Library Operations (from v10)

- `putStyleTemplateToDb(template)`: Add or update a workspace-level style template
- `getAllStyleTemplatesFromDb()`: List all templates
- `deleteStyleTemplateFromDb(id)`: Delete a template
- `clearStyleLibraryFromDb()`: Clear the library

### Network View Operations

- `putNetworkViewToDb(id, view)`: Add or update a network view
- `putNetworkViewsToDb(id, views)`: Update multiple views at once
- `getNetworkViewsFromDb(id)`: Retrieve all views for a network
- `deleteNetworkViewsFromDb(id)`: Delete all views for a network
- `clearNetworkViewsFromDb()`: Clear all network views

### Workspace Operations

- `putWorkspaceToDb(workspace)`: Persist workspace
- `updateWorkspaceDb(id, value)`: Update workspace fields
- `getWorkspaceFromDb(id?)`: Retrieve workspace (creates default if none exists)

### UI State Operations

- `putUiStateToDb(uiState)`: Persist UI state
- `getUiStateFromDb()`: Retrieve UI state
- `deleteUiStateFromDb()`: Delete UI state

### Filter Operations

- `putFilterToDb(filterName, filterConfig)`: Persist filter configuration
- `getFilterFromDb(filterName)`: Retrieve filter configuration
- `deleteFilterFromDb(filterName)`: Delete filter

### App Operations

- `putAppToDb(app)`: Persist external app definition
- `getAppFromDb(appId)`: Retrieve app definition
- `deleteAppFromDb(appId)`: Delete app

### Service App Operations

- `putServiceAppToDb(serviceApp)`: Persist service app configuration
- `getAllServiceAppsFromDb()`: Retrieve all service apps
- `deleteServiceAppFromDb(url)`: Delete service app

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
