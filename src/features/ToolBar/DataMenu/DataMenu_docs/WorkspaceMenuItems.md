# Workspace Menu Items Documentation

## Overview

The workspace menu items in the DataMenu provide functionality for saving and loading workspaces to/from NDEx. These menu items enable users to persist their workspace state (networks, the current network and the workspace name) to NDEx and restore it later. Installed apps and service apps are not part of a workspace: they belong to the browser (#1026).

## Purpose

These components solve the problem of **workspace persistence and sharing** - allowing users to:

- Save their current workspace state to NDEx for backup or sharing
- Load previously saved workspaces from NDEx
- Overwrite existing workspaces on NDEx
- Manage workspace naming and organization

## Components

### LoadWorkspaceMenuItem

Menu item that opens a dialog to load a workspace from NDEx.

**Behavior:**

- Only enabled when user is authenticated
- Shows tooltip explaining authentication requirement when disabled
- Opens `LoadWorkspaceDialog` when clicked
- Closes the parent menu when dialog opens

**Integration:**

- Uses `KeycloakContext` to check authentication status
- Integrates with `LoadWorkspaceDialog` for workspace selection and loading

### LoadWorkspaceDialog

Dialog component that displays a list of user's workspaces from NDEx and allows loading one.

**Behavior:**

- Fetches user's workspaces from NDEx when opened
- Shows a spinner until the first list arrives; says there are no workspaces only when NDEx returned none, and that they could not be loaded when the request failed (#1145)
- Displays workspaces in a table with name, modification date, and network count
- Allows selecting a workspace by clicking a row
- Shows confirmation dialog before loading (warns about replacing existing networks, styles and filters, and about resetting built-in styles if one was changed; favorite styles are kept)
- Calls `useLoadWorkspace` hook to load the selected workspace
- Shows progress and disables every control until the page reloads or the opening fails: NDEx is asked about the networks before the database is replaced (#1072)
- Loads the app root after successful workspace load (`appRootHref()`), not the current address, which names a network of the previous workspace
- Allows deleting workspaces (with confirmation). The dialog stays open and the page is not reloaded: the workspace leaves the list, which is then refreshed in the background, and if it was the current one, `isRemote` becomes `false`, so that Save Workspace creates a new one
- Shows error messages for failed operations

**Key Features:**

- **Confirmation Dialog**: Warns users that loading a workspace will replace all existing networks, styles and filters
- **Error Handling**: Shows user-friendly error messages for failed operations
- **Workspace Selection**: Visual feedback for selected workspace
- **Delete Functionality**: Allows removing workspaces from NDEx

**Integration:**

- Uses `useLoadWorkspace` hook for workspace loading
- Integrates with NDEx API for fetching and deleting workspaces
- Uses `useAppStore` and `useWorkspaceStore` for current state

### SaveWorkspaceToNDExMenuItem

Menu item that saves the current workspace to NDEx with a new name.

**Behavior:**

- Only enabled when user is authenticated AND workspace has at least one network
- Shows tooltip explaining requirements when disabled
- When clicked, closes the menu and has `DataMenu` open `WorkspaceNamingDialog`
- Creates a new workspace on NDEx (doesn't overwrite existing)

**Integration:**

- The row renders no dialog (#784): `DataMenu` owns `WorkspaceNamingDialog` and mounts it only while it is open
- Integrates with `useSaveWorkspaceToNDEx` hook (via dialog)

### SaveWorkspaceToNDExOverwriteMenuItem

Menu item that overwrites the current remote workspace on NDEx.

**Behavior:**

- Only enabled when user is authenticated AND workspace has at least one network AND current workspace is a remote workspace
- Shows tooltip explaining requirements when disabled
- If workspace is remote, closes the menu and saves to NDEx in the background (overwrites existing)
- If workspace is local, calls `onSaveAs`: `DataMenu` closes the menu and opens `WorkspaceNamingDialog` to create a new workspace first
- Shows error messages for failed operations

**Key Features:**

- **Conditional Behavior**: Different behavior for remote vs local workspaces
- **Direct Save**: For remote workspaces, saves immediately without dialog
- **Error Handling**: Shows user-friendly error messages

**Integration:**

- Uses `useSaveWorkspaceToNDEx` hook for saving
- Uses `useWorkspaceData` hook for current workspace state
- Hands local workspaces to `DataMenu`'s `WorkspaceNamingDialog` through `onSaveAs`

### WorkspaceNamingDialog

Dialog component for naming a workspace before saving to NDEx.

**Behavior:**

- Allows entering a workspace name
- Validates workspace name (checks for duplicates, length, etc.)
- Fetches existing workspace names to check for duplicates
- Creates new workspace on NDEx when saved
- Shows error messages for failed operations
- Handles both "save as" and "overwrite" scenarios

**Key Features:**

- **Duplicate Detection**: Checks if workspace name already exists
- **Validation**: Ensures workspace name meets requirements
- **Error Handling**: Shows user-friendly error messages

**Integration:**

- Uses `useSaveWorkspaceToNDEx` hook for saving
- Integrates with NDEx API for checking duplicates and creating workspaces

## User Flow

### Loading a Workspace

1. User clicks "Open Workspace from NDEx..." menu item
2. Dialog opens showing list of user's workspaces
3. User selects a workspace from the table
4. User clicks "Open" button
5. Confirmation dialog appears warning about replacing existing networks, styles and filters
6. User confirms
7. Workspace is loaded (database cleared, workspace imported; installed apps are left as they are)
8. Page loads again, at the app root, to show the loaded workspace

### Saving a Workspace (New)

1. User clicks "Save Workspace As..." menu item
2. Naming dialog opens
3. User enters workspace name
4. System checks for duplicate names
5. User clicks "Save"
6. Workspace is saved to NDEx
7. The local workspace takes the id of the new one, and its stored row replaces the old one, so a reload opens the saved workspace. Other open tabs follow
8. Success message is shown

### Saving a Workspace (Overwrite)

1. User clicks "Update Workspace on NDEx" menu item (only visible for remote workspaces)
2. Workspace is immediately saved to NDEx (overwrites existing)
3. Success/error message is shown

## Design Decisions

### Why Require Authentication?

All workspace operations require authentication because:

- Workspaces are user-specific data stored on NDEx
- NDEx requires authentication for workspace operations
- Prevents unauthorized access to user data
- Better security model

### Why Show Confirmation Dialog for Loading?

The confirmation dialog warns users that loading a workspace will replace all existing networks, styles and filters because:

- This is a destructive operation (clears current workspace)
- Users may not realize the impact
- Prevents accidental data loss
- Aligns with similar confirmation patterns (e.g., database import)

### Why Separate "Save As" and "Overwrite" Menu Items?

Having separate menu items for "Save As" and "Overwrite" provides:

- Clear user intent (create new vs update existing)
- Different workflows for each operation
- Better UX (no need to check if workspace exists first)
- Prevents accidental overwrites

### Why Reload Page After Loading Workspace?

The page reloads after loading a workspace because:

- Workspace loading clears the entire database
- All application state needs to be refreshed
- Ensures UI is in sync with new workspace data
- Simpler than manually updating all stores
- Prevents stale state issues

### Why Are Apps Not Saved or Loaded with a Workspace?

Installing an app is a decision the user makes for their browser (#1026):

- A workspace shared through NDEx is untrusted input, and must not change which code runs in this browser
- Switching workspaces must not turn apps on or off
- Save writes no app lists, and Load ignores the lists older workspaces carry

## Error Handling

All components use consistent error handling:

- **Network Errors**: Show user-friendly error messages with error details
- **Validation Errors**: Show specific validation messages
- **Unexpected Errors**: Show generic error message with error details
- **Error Messages**: Include the actual error message for debugging

Error messages are displayed using the `MessageStore` with appropriate severity levels (ERROR, WARNING).

## Limitations

1. **No Workspace Preview**: Users can't preview workspace contents before loading
2. **No Partial Loading**: Workspace loading is all-or-nothing (can't load specific networks)
3. **No Workspace Editing**: Can't edit workspace metadata (name, description) after creation
4. **No Workspace Sharing**: Can't share workspaces with other users directly from UI
5. **No Workspace Search**: Can't search or filter workspaces in the list

## Future Enhancements

Potential improvements:

- Workspace preview before loading
- Partial workspace loading (select specific networks)
- Workspace metadata editing
- Workspace sharing functionality
- Workspace search and filtering
- Workspace tags/categories
- Workspace versioning
- Workspace export/import as files
- Batch workspace operations

## Integration

- **Used in**: `DataMenu` component
- **Depends on**: NDEx API, `useLoadWorkspace` hook, `useSaveWorkspaceToNDEx` hook, Keycloak authentication, various stores (AppStore, WorkspaceStore, MessageStore, CredentialStore)

## Related Files

- `LoadWorkspaceMenuItem.tsx` - Menu item for loading workspace
- `LoadWorkspaceDialog.tsx` - Dialog for workspace selection and loading
- `SaveWorkspaceToNDEx.tsx` - Menu item for saving workspace as new
- `SaveWorkspaceToNDExOverwrite.tsx` - Menu item for overwriting workspace
- `WorkspaceNamingDialog.tsx` - Dialog for workspace naming
- `useLoadWorkspace.ts` - Hook for loading workspace
- `useSaveWorkspaceToNDEx.ts` - Hook for saving workspace
