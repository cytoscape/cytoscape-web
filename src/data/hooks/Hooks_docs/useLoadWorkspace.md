# useLoadWorkspace Hook Documentation

## Overview

The `useLoadWorkspace` hook provides a function to load a remote workspace from NDEx into the local IndexedDB database (`cyweb-db`). It clears the database and writes the workspace's metadata, styles and filters; the caller then reloads the page, and the networks load through the normal network-loading path.

## Purpose

This hook solves the problem of **workspace restoration**: replacing the local workspace with one saved to NDEx. It ensures that:

- All existing workspace data is cleared before loading (prevents conflicts)
- Workspace metadata is correctly restored
- The shared styles, and which network uses which, are restored (#1072)
- The FILTER tab's filters are restored (#1162)
- This browser's installed apps, and which of them are on, are left exactly as they were

## Architecture

1. **Database Clearing** - Deletes `cyweb-db`, after asking other tabs to let go of it, and puts favorite styles back
2. **Workspace Import** - Writes the workspace metadata, its styles, which network uses which, and its filters to the fresh database

## How It Works

### Installed Apps Kept in `cyweb-db`

If boot could not copy the installed apps out of an older `cyweb-db` (see `moveAppsToProfileDb.ts`), they are still there, and clearing the database would delete them. The hook then tries the copy again first, and if it still fails it throws without deleting anything: the dialog reports that the workspace could not be opened because the installed apps could not be saved.

### Database Clearing

The hook calls `deleteDbKeepingStyles()` (`src/data/db/keptStyles.ts`), which copies the favorite styles to `cyweb-profile-db`, deletes the whole `cyweb-db` database with `deleteDb()`, and writes them back (#1070). Edited presets are not copied: they go back to the originals, whatever the workspace holds (#1072). If the favorites cannot be copied first, or old preset changes cannot be removed from the copy, it throws and nothing is deleted. If the tab stops halfway, the next start puts them back. This ensures a clean slate for the imported workspace and prevents data conflicts or inconsistencies.

If `deleteDb()` reports anything other than `'deleted'`, the import throws instead of continuing: the database was not cleared, so the workspace would either be written into a database whose delete is still queued (and about to be destroyed underneath it) or fail row by row against a connection that never reopened.

`deleteDb()` never touches `cyweb-profile-db`, the browser-level database, so the settings and installed apps kept there survive.

### Workspace Import

The remote workspace data is transformed into the local `Workspace` model and written to the database. The transformation includes:

- Workspace ID and name
- Network IDs (which networks are in the workspace)
- Current network ID (which network is active)
- Creation and modification timestamps
- Remote flag (marks this as a remote workspace)

### Styles (#1072)

`options.visualStyles` holds the shared styles and which network uses which. The rules are in `docs/specifications/SHARED_VISUAL_STYLES.md` §4.2; the hook applies them in this order:

1. Before anything is deleted, it checks the document (`parseWorkspaceStyles`) and, if it says which styles networks use, reads from NDEx when those networks were modified (`fetchNdexSummaries`). Bindings of networks that are not in the workspace are dropped. A failure to read the times, or no answer within 15 seconds, is logged and does not stop the import.
2. After the database is cleared, it merges the styles with the favorites this browser kept (`planWorkspaceStyles`): a preset gets the changes saved in the workspace, a favorite is never changed. Each binding keeps which version of its network it goes with, so a change missed in step 1 is found on a later opening.
3. It writes the styles, the bindings, the filters and the workspace in one transaction (`putOpenedWorkspaceToDb`).

In a workspace saved without styles, each network brings the style of its CX2.

### Filters (#1162)

`options.filters` holds the FILTER tab's filters. The hook checks them before anything is deleted (`parseWorkspaceFilters`) and skips those that cannot be read. They replace the filters of the current workspace, and none is applied. A workspace saved without filters opens with none. See `docs/specifications/FILTER_SPECIFICATION.md`.

### Installed Apps Are Not Touched (#1026)

Before #1026 this hook deleted every install record with the database, then reinstalled client apps from the remote `options.installedApps`, set statuses from `options.activeApps` and fetched and installed every URL in `options.serviceApps`, all without asking.

Installed apps now live in `cyweb-profile-db` › `installedApps`, and the hook ignores all three remote lists:

- **Installing is the user's decision for their browser.** A client app passes the origin allow-list and a confirmation dialog, a service app a confirmation dialog. A workspace opened from NDEx is untrusted input and must not change which code runs in this browser.
- **On/off state follows the user, not the workspace.** Switching workspaces no longer turns apps, including core apps the user turned off, on or off.

Save Workspace no longer writes them either: `options` holds only `currentNetwork`, `visualStyles` and `filters`. Workspaces saved earlier still carry them, and they are ignored. An older Cytoscape Web (v1.1.1 and before) that opens a workspace saved now deletes its own installed apps, as it always did, and finds no list to reinstall, so its user is left with the core apps only.

## Usage

```typescript
const loadWorkspace = useLoadWorkspace()

await loadWorkspace(remoteWorkspace, accessToken)
window.location.replace(appRootHref())
```

Load the app root, never the current address. That still names a network of the previous workspace, and startup treats a network the workspace does not have as a shared link: it adds it, stores it, and the next Save Workspace sends it to NDEx.

## Parameters

### loadWorkspace Function

- `selectedWorkspace: RemoteWorkspace` - The remote workspace to load from NDEx
- `accessToken?: string` - Used to read when its networks were last modified; without it, private networks cannot be read and the styles of the workspace are used. `LoadWorkspaceDialog` waits at most 5 seconds for one, then opens the workspace without it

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

1. **No Network Data Import**: The hook only imports workspace metadata, styles and filters. Network data must be loaded separately through the normal network loading mechanisms.

2. **No Rollback**: If the workspace import fails after database clearing, there's no automatic rollback. The database remains cleared.

3. **No Validation**: The hook doesn't validate that network IDs in the workspace actually exist or are accessible.

## Integration

- **Used by**: `LoadWorkspaceDialog` component, which shows progress and disables its buttons until the page reloads or the opening fails
- **Depends on**: Database operations (`deleteDbKeepingStyles`, `putOpenedWorkspaceToDb`), `workspaceStylesDocument.ts`, `workspaceFiltersDocument.ts`, `fetchNdexSummaries`, the cross-tab reset handshake (`announceDatabaseReset`), `suspendWritesUntilReload`

## Related Files

- `useLoadWorkspace.ts` - Hook implementation
- `useLoadWorkspace.test.ts` - Test suite
- `LoadWorkspaceDialog.tsx` - UI component that uses the hook
