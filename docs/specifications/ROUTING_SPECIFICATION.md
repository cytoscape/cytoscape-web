# Cytoscape Web Routing Specification

## Overview

This specification defines the routing behavior for the Cytoscape Web application based on the current implementation and requirements. The system uses React Router as the primary source of truth for navigation state.

## Core Principles

1. **URL as State**: Route parameters and search params represent the initial application state before any user action
2. **Consistent Navigation**: All navigation goes through React Router, not direct store manipulation
3. **Search Parameter Consumption**: Search parameters are consumed on initial load and removed from URL

## Route Structure

### Primary Routes

```
/                           → Root (AppShell)
/:workspaceId               → Workspace Editor
/:workspaceId/networks      → Workspace Editor with no network displayed
/:workspaceId/networks/:networkId → Network viewer
/error                      → Error page (no AppShell)
/manual/*                   → In-app user manual (no AppShell)
/embed/:networkId?          → Read-only embed for iframes (no AppShell)
```

### Route Parameters

- `workspaceId`: Unique identifier for the workspace (will be ignored if doesn't match cache)
- `networkId`: Unique identifier for a network within the workspace

## Route Behavior Specifications

### 1. Root Route (`/`)

**Purpose**: Application entry point and initialization

**Behavior**:

- Initialize workspace from cache or create new workspace
- Load workspace relevant UI state from cache
- Process `import` query parameters
- Handle authentication and configuration loading
- Redirect to appropriate workspace route

**Query Parameters**:

- `import`: URL to import network from
- `left`, `right`, `bottom`: Panel states (left -> network list panel, right -> subnetwork panel, bottom -> table browser panel)
- `activeTableBrowserTab`: Table browser tab index (0 -> nodes, 1 -> edges, 2 -> network)
- `activeNetworkViewTab`: Network view tab index (0, 1, 2, ...)

Query paramters will set the initial ui state and subsequently removed from the url

**Redirect Logic**:

```
/ → /:workspaceId/networks/:networkId
```

### 2. Workspace Route (`/:workspaceId`)

**Purpose**: Display workspace without specific network

**Behavior**:

- **Workspace ID in URL is ignored** - this is a key requirement
- If workspace exists in cache, load it and redirect to the loaded workspace ID
- If no workspace exists in cache, create a new one, load it, redirect to the loaded workspace ID
- It doesn't matter if the workspace ID in the original URL is found or not

**Redirect Logic**:

```
/:workspaceId → /:actualWorkspaceId/networks/:currentNetworkId
```

### 3. Networks List Route (`/:workspaceId/networks`)

**Purpose**: Display list of networks in workspace

**Behavior**:

- Currently renders an empty state for the network panel
- Intended to show network browser panel
- Handle empty workspace state
- Allow network selection and creation

### 4. Network Route (`/:workspaceId/networks/:networkId`)

**Purpose**: Display specific network with viewer

**Behavior**:

- Load network from cache or NDEx
- Apply layout if needed
- Restore relevant network UI state from search parameters
- Handle network loading errors
- Support network switching via browser navigation

**Query Parameters** (consumed on load):

- `selectednodes`: Space-separated list of selected node IDs (for main network)
- `selectededges`: Space-separated list of selected edge IDs (for main network)
- `selectedSubnetworkNodes`: Space-separated list of selected node IDs (for subnetwork/interaction network, requires `activeNetworkView` parameter)
- `selectedSubnetworkEdges`: Space-separated list of selected edge IDs (for subnetwork/interaction network, requires `activeNetworkView` parameter)
- `filterFor`: Filter target (node/edge)
- `filterBy`: Filter attribute name
- `filterRange`: Filter value range
- `activeNetworkView`: Active network view identifier (can be hierarchy network or subnetwork ID)
- `activeNetworkViewTab`: Network view tab index (0, 1, 2, ...)
- `activeTableBrowserTab`: Table browser tab index
- `accesskey`: NDEx share-link key for a private network. Read from the URL
  in the boot RUNTIME phase, before render, and passed to every NDEx summary
  and CX2 fetch for `:networkId`. Held in memory only
  (`src/data/external-api/ndex/accessKeys.ts`), never in IndexedDB. Once the
  CX2 is cached, later loads need no key.

**Error Handling**:

- Network not found in NDEx or cache → Show error, render current network
- Network loading failure → Show error message, render current network
- Invalid network ID → Show error message, render current network

### 5. Error Route (`/error`)

**Purpose**: Display error page

`/error` is a top-level route, a sibling of `/` like `/manual/*`. It mounts no
`AppShell` and runs no workspace boot. Every `errorElement` renders `Error`,
which navigates to `/error`, so an error from any route — the manual included —
ends on a page with no editor around it (#886).

**Behavior**:

- Reset workspace state
- Provide recovery options
- Allow navigation back to root

### 6. Manual Route (`/manual/*`)

**Purpose**: The in-app user manual (`src/features/Manual/`).

**Behavior**:

- A sibling of `/`, not a child: `AppShell` never mounts, and no workspace
  loads. The static segment outranks `/:workspaceId`.
- The tab opens the sandbox database `cyweb-manual-db` instead of `cyweb-db`,
  chosen once from the URL at page load (`src/data/db/dbScope.ts`). Live
  demos write only there.
- Links between the manual and the editor are full page loads (`<a href>`),
  never `navigate()`. A client-side move would keep the wrong database.
- `navigateToNetwork` does nothing in a manual tab, even with `force`. Editor
  components embedded in manual demos (Merge, network rows) call it; following
  it would boot the editor on the sandbox database.
- `/manual` redirects to the first page. Read the Docs paths
  (`/manual/en/latest/Styles.html#anchor`, `/manual/Styles.html`) redirect to
  the matching page and keep the anchor.
- Unknown paths show "Page not found" inside the manual.

### 7. Embed Route (`/embed/:networkId`, `/embed/`)

**Purpose**: One NDEx network, read-only, for an `<iframe>` on another site
(`src/features/Embed/`). Full contract: `EMBED_MODE_SPECIFICATION.md`.

**Behavior**:

- A sibling of `/`, like `/manual/*`: `AppShell` never mounts, so the saved
  workspace, URL imports, app installs and cross-tab sync never run.
- The tab uses the `embed` database scope: `cyweb-embed-db`, held in memory
  (`fake-indexeddb`). Nothing reaches the browser's IndexedDB.
- The URL is never rewritten or stripped. `navigateToNetwork` does nothing in
  an embed tab, even with `force`.
- Reads `selectednodes`, `selectededges`, `selectedSubnetworkNodes`,
  `activeNetworkViewTab` and `accesskey`. Ignores every other parameter.
- `/embed` and `/embed/` with no network show how to build an embed URL.
- **Open in Cytoscape Web** links to `/0/networks/:networkId` with the current
  selection and `accesskey`. The link is a dark pill in the frame's
  bottom-right corner reading "Open in [logo] Cytoscape Web". Frames 480px wide
  or less show the logo only.
- Its own error element keeps errors inside the frame instead of navigating
  to `/error`.
- The web server must serve `index.html` for `/embed` and `/embed/*`, and must
  let other sites frame those paths only (see the embed spec, Hosting).

## Import Behavior

### URL Import (`/:workspaceId/networks/:networkId`)

**Process**:

1. Check if networkId exists in workspace cache
2. If not in cache, attempt to load from NDEx
3. If found in NDEx, import to workspace
4. If not found, show error message and render current network

**Error Cases**:

- Network not found in NDEx → Error message, no import, render current network
- Network loading failure → Error message, no import, render current network
- Invalid network ID → Error message, no import, render current network

### Query Parameter Import (`?import=...`)

**Process**:

1. Parse import URL from query parameter
2. Fetch network data from URL
3. Import network to workspace
4. Remove import parameter from URL
5. Navigate to imported network

**Error Cases**:

- Invalid URL → Error message, no import, render current network
- Network fetch failure → Error message, no import, render current network
- Invalid CX format → Error message, no import, render current network

**Combined Import Logic**:

- If both URL networkId and import parameter exist:
  - Resolve `networkId` against NDEx first, if it is not already in the
    workspace (`src/boot/steps/resolveDeepLink.ts`)
  - Then process `?import=` URLs (`src/boot/steps/runUrlImports.ts`)
  - The **last import wins** `currentNetworkId`, and selection states are
    applied to it

  This section previously described the two steps in the opposite order while
  still stating that selections apply to the imported network. The sequencing
  was wrong, not the outcome: imports have always been processed second and
  have always won the current-network slot. Corrected to match the code rather
  than changing long-standing behavior that existing deep links depend on.

## Search Parameter Management

### Consumed Parameters (Removed After Processing)

**UI State**:

- `left`, `right`, `bottom`: Panel states
- `activeTableBrowserTab`: Table browser tab index
- `activeNetworkViewTab`: Network view tab index
- `activeNetworkView`: Active network view

**Network State**:

- `selectednodes`: Selected node IDs (for main network)
- `selectededges`: Selected edge IDs (for main network)
- `selectedSubnetworkNodes`: Selected node IDs (for subnetwork/interaction network, requires `activeNetworkView`)
- `selectedSubnetworkEdges`: Selected edge IDs (for subnetwork/interaction network, requires `activeNetworkView`)
- `filterFor`, `filterBy`, `filterRange`: Filter configuration

**Import**:

- `import`: Network import URL

**App install intents**:

- `installApp`: URL of an app to install. May be repeated to install several.
  Each URL is fetched and its payload decides which kind of app it is: an array
  (or single-entry object) with a `url` is a React app manifest; an object with
  `cyWebActions` / `cyWebMenuItem` / `serviceInputDefinition` is service-app
  metadata. An optional `type` field (`client` / `service`) overrides the
  structural check. Because the URL comes from an arbitrary link, the app names
  every resolved app in a confirmation dialog before installing any of them. A
  React app must additionally come from an `appInstallAllowedOrigins` origin;
  service apps may come from any origin.

**Behavior**:

- Search query params are consumed on initial load
- They set the initial state of the app
- Then are removed from the URL
- User actions that edit the initial state do not update any query parameters

## Navigation Behavior

### Browser Navigation

**Back/Forward Buttons**:

- Back/forward buttons sync to the networks being switched
- There is no syncing between the undo/redo stack
- Preserve UI panel states

**History Management**:

- User deletes network → Do not re-add the network when pressing back button (remove history entry)
- User switches between networks → Add history entry
- Panel state changes → Do not add history entries

### Programmatic Navigation

**Network Switching**:

```typescript
navigate(`/${workspaceId}/networks/${networkId}`)
```

**Workspace Switching**:

```typescript
navigate(`/${newWorkspaceId}/networks/${networkId}`)
```

**Error Navigation**:

```typescript
navigate('/error', { replace: true })
```

## Error Handling

### Network Loading Errors

**Behavior**:

- Show error message to user
- Stay on current network or render current network
- Do not redirect to error page
- Allow user to retry or navigate away

### Workspace Errors

**Behavior**:

- Create new workspace if current workspace is corrupted
- Redirect to new workspace
- Preserve user data where possible

### Critical Errors

**Behavior**:

- Redirect to `/error` page
- Reset workspace state
- Provide recovery options

## State Synchronization

### URL to Store Synchronization

**Initial Load**:

1. Parse route parameters
2. Load workspace and network data
3. Apply search parameters to UI state
4. Remove consumed search parameters
5. Update stores with loaded data

**Navigation**:

1. Update route parameters
2. Load new network data
3. Update stores
4. Preserve UI state where appropriate

### Store to URL Synchronization

**User Actions**:

- Network switching → Update route
- Workspace switching → Update route
- Panel state changes → Do not update search parameters (consumed only)
- Selection changes → Do not update search parameters (consumed only)

## Implementation Guidelines

### Component Responsibilities

**AppShell**:

- Handle root route initialization
- Process import parameters
- Manage workspace loading
- Handle authentication
- Check for updates in NDEx (check networkId in NDEx and check timestamps)
- Import networks from URLs/other sources

**WorkspaceEditor**:

- Handle workspace-specific routes
- Manage network loading
- Restore UI state from search parameters
- Handle network switching
- Swap current network based on route parameters

### Navigation Hooks

**useUrlNavigation**:

```typescript
const { navigateToNetwork, updateSearchParams } = useUrlNavigation()
```

**useNavigateToNetwork**:

```typescript
const navigateToNetwork = ({
  workspaceId,
  networkId,
  replace = false,
  search = ''
}) => void
```

### Search Parameter Restoration

**Selection States**:

```typescript
const restoreSelectionStates = (networkId: IdType): void => {
  const selectedNodeStr = search.get(SelectionStates.SelectedNodes) ?? ''
  const selectedEdgeStr = search.get(SelectionStates.SelectedEdges) ?? ''
  const selectedNodes: IdType[] = selectedNodeStr.split(' ')
  const selectedEdges: IdType[] = selectedEdgeStr.split(' ')
  exclusiveSelect(networkId, selectedNodes, selectedEdges)
}
```

**Filter States**:

```typescript
const restoreFilterStates = (): void => {
  const filterFor = search.get(FilterUrlParams.FILTER_FOR)
  const filterBy = search.get(FilterUrlParams.FILTER_BY)
  const filterRange = search.get(FilterUrlParams.FILTER_RANGE)
  // Apply filter configuration
}
```

**UI States**:

```typescript
const restoreTableBrowserTabState = (): void => {
  const tableBrowserTab = search.get('activeTableBrowserTab')
  if (tableBrowserTab != null) {
    setActiveTableBrowserIndex(Number(tableBrowserTab))
  }
}

const restoreNetworkViewTabState = (): void => {
  const networkViewTab = search.get('activeNetworkViewTab')
  if (networkViewTab != null) {
    const tabIndex = Number(networkViewTab)
    if (!isNaN(tabIndex) && tabIndex >= 0) {
      setNetworkViewTabIndex(tabIndex)
    }
  }
}
```

## Component Responsibility Status

The current responsibilities of each component and their purpose in fulfilling the routing requirements

- **AppShell.tsx**: Initialize workspace, UI state, process search params (including activeNetworkViewTab)
- **AppShell.tsx**: Check for updates in NDEx (check networkId in NDEx and check timestamps)
- **AppShell.tsx**: Import networks from URLs/other sources
- **UrlNavigation Hook**: Navigate to different networks/routes
- **NetworkTabs.tsx**: Display network view tabs (no longer manages URL parameters)
- **ShareNetworkButton.tsx**: Generate URLs to share networks (includes activeNetworkViewTab)
- **FilterPanel.tsx**: Set filters for interaction network
- **Error.tsx**: Clear the local cache, then a full page load at the root
- **UpdateNetworkDialog.tsx**: Navigate to network after deleting it, retrieving update from NDEx
- **LoadWorkspaceDialog.tsx**: Load workspace from NDEx, then a full page load at the root. Never a reload in place: the address names a network of the previous workspace, and startup would import it into the new one
- **ImportDatabaseSnapshotDialog.tsx**: Full page load at the root after importing a snapshot, for the same reason
- **HelpMenu (Clear Local Cache)**: Full page load at the root after clearing the local cache
- **CheckboxFilter.tsx**: Update search params

## Open Questions

### currentNetworkId vs Route Params

- Do we let the store model dictate what is rendered, vs do we let route params determine what is rendered?
- Leaning towards the route parameters

### Value of currentNetworkId

- Apps don't automatically redirect to the current document
- Going to figma.com/chatgpt.com/youtube.com doesn't automatically go to the "current document/chat/video"
- Consider removing currentNetworkId dependency

### Combined Import Scenarios

- What if a user has `/:workspaceId/networks/:networkId?import=...`?
- Assume import both where networkId is not in the workspace
- How will all the query params work for import? Do we import the network and apply the selection states to that imported network?

## Testing Requirements

### Route Testing

- Test all route combinations
- Verify redirect behavior
- Test error scenarios
- Validate parameter handling
- Test workspace ID ignoring behavior

### Navigation Testing

- Test browser back/forward
- Test programmatic navigation
- Verify history management
- Test import scenarios
- Test combined import scenarios

### State Testing

- Verify URL-to-store synchronization
- Test store-to-URL synchronization
- Validate search parameter consumption
- Test error recovery
- Test workspace creation/loading

### Import Testing

- Test URL import scenarios
- Test query parameter import scenarios
- Test combined import scenarios
- Test error handling for failed imports
- Test network loading from NDEx

## Performance Considerations

### Lazy Loading

- Implement route-based code splitting
- Lazy load network components
- Optimize bundle size for different routes

### Caching

- Cache workspace and network data
- Implement intelligent preloading
- Optimize network requests

### Memory Management

- Clean up unused network data
- Implement proper component unmounting
- Manage browser history size
