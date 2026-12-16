# useLoadWorkspace Hook Documentation

## Overview

The `useLoadWorkspace` hook provides a function to load a remote workspace from NDEx into the local IndexedDB database (`cyweb-db`). It clears the database and writes the workspace's metadata; the caller then reloads the page, and the networks load through the normal network-loading path.

## Purpose

This hook solves the problem of **workspace restoration**: replacing the local workspace with one saved to NDEx. It ensures that:

- All existing workspace data is cleared before loading (prevents conflicts)
- Workspace metadata is correctly restored
- This browser's installed apps, and which of them are on, are left exactly as they were

## Architecture

1. **Database Clearing** - Deletes `cyweb-db`, after asking other tabs to let go of it, and puts favorite styles and edited presets back
2. **Workspace Import** - Writes the workspace metadata to the fresh database

## How It Works

### Installed Apps Kept in `cyweb-db`

If boot could not copy the installed apps out of an older `cyweb-db` (see `moveAppsToProfileDb.ts`), they are still there, and clearing the database would delete them. The hook then tries the copy again first, and if it still fails it throws without deleting anything: the dialog reports that the workspace could not be opened because the installed apps could not be saved.

### Database Clearing

The hook calls `deleteDbKeepingStyles()` (`src/data/db/keptStyles.ts`), which copies the favorite styles and edited presets to `cyweb-profile-db`, deletes the whole `cyweb-db` database with `deleteDb()`, and writes those styles back (#1070, #1071). If they cannot be copied first, it throws and nothing is deleted. If the tab stops halfway, the next start puts them back. This ensures a clean slate for the imported workspace and prevents data conflicts or inconsistencies.

If `deleteDb()` reports anything other than `'deleted'`, the import throws instead of continuing: the database was not cleared, so the workspace would either be written into a database whose delete is still queued (and about to be destroyed underneath it) or fail row by row against a connection that never reopened.

`deleteDb()` never touches `cyweb-profile-db`, the browser-level database, so the settings and installed apps kept there survive.

### Workspace Import

The remote workspace data is transformed into the local `Workspace` model and written to the database. The transformation includes:

- Workspace ID and name
- Network IDs (which networks are in the workspace)
- Current network ID (which network is active)
- Creation and modification timestamps
- Remote flag (marks this as a remote workspace)

### Installed Apps Are Not Touched (#1026)

Before #1026 this hook deleted every install record with the database, then reinstalled client apps from the remote `options.installedApps`, set statuses from `options.activeApps` and fetched and installed every URL in `options.serviceApps`, all without asking.

Installed apps now live in `cyweb-profile-db` › `installedApps`, and the hook ignores all three remote lists:

- **Installing is the user's decision for their browser.** A client app passes the origin allow-list and a confirmation dialog, a service app a confirmation dialog. A workspace opened from NDEx is untrusted input and must not change which code runs in this browser.
- **On/off state follows the user, not the workspace.** Switching workspaces no longer turns apps, including core apps the user turned off, on or off.

Save Workspace no longer writes them either: `options` holds only `currentNetwork`. Workspaces saved earlier still carry them, and they are ignored. An older Cytoscape Web (v1.1.1 and before) that opens a workspace saved now deletes its own installed apps, as it always did, and finds no list to reinstall, so its user is left with the core apps only.

## Usage

```typescript
const loadWorkspace = useLoadWorkspace()

await loadWorkspace(remoteWorkspace)
window.location.reload()
```

## Parameters

### loadWorkspace Function

- `selectedWorkspace: RemoteWorkspace` - The remote workspace to load from NDEx

## Design Decisions

### Why Clear the Database First?

Clearing the database before import ensures:

- No data conflicts between old and new workspace
- Clean state that matches the remote workspace exactly
- Prevents orphaned data from previous sessions
- Simplifies the import process (no merge logic needed)

### Why Suspend Writes?

The stores still hold the old workspace until the page reloads. `suspendWritesUntilReload()` stops a delayed store write from putting it back into the database being filled.

## Limitations

1. **No Network Data Import**: The hook only imports workspace metadata. Network data must be loaded separately through the normal network loading mechanisms.

2. **No Rollback**: If the workspace import fails after database clearing, there's no automatic rollback. The database remains cleared.

3. **No Validation**: The hook doesn't validate that network IDs in the workspace actually exist or are accessible.

## Integration

- **Used by**: `LoadWorkspaceDialog` component
- **Depends on**: Database operations (`deleteDbKeepingStyles`, `putWorkspaceToDb`), the cross-tab reset handshake (`announceDatabaseReset`), `suspendWritesUntilReload`

## Related Files

- `useLoadWorkspace.ts` - Hook implementation
- `useLoadWorkspace.test.ts` - Test suite
- `LoadWorkspaceDialog.tsx` - UI component that uses the hook
