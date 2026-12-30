# WorkspaceEditor Feature

## Overview

The WorkspaceEditor component is the main workspace interface that provides a resizable panel layout for network visualization and management. It handles network loading, modification tracking, layout application, and coordinates multiple panels and stores.

## Architecture

The WorkspaceEditor follows a **container component pattern** where:

- **WorkspaceEditor** is the main container that orchestrates layout and network management
- It uses Allotment for resizable panel layouts
- It coordinates with multiple Zustand stores for state management
- It uses React Router's `<Outlet />` for nested routing
- It no longer tracks network modifications; `markNetworkModified` does (#680)

## Component Structure

```
WorkspaceEditor/
├── WorkspaceEditor.tsx          # Main container component
└── WorkspaceEditor_docs/        # Documentation
```

## Components

### WorkspaceEditor

The main workspace editor component that provides layout and network management.

**Behavior:**

- **Layout Management:**
  - Left Panel: Network browser and layout tools (collapsible, max 450px when open, 18px when closed)
  - Center Pane: Network renderer (via `<Outlet />` and `NetworkPanel`)
  - Bottom Panel: Table browser (resizable, 20% default, up to 90% of window height)
  - Right Panel: Side panel with additional tools (collapsible)

- **Network Loading:**
  - Loads network data, summaries, visual styles, tables, views, and opaque aspects through `useLoadNetworkIntoStores` (`useLoadNetworkIntoStores.ts`), which the embed (`src/features/Embed/`) uses too
  - Handles network switching when URL parameter changes
  - Uses loading ref to prevent concurrent loads
  - Shows error state if network fails to load

- **Modification Tracking:** none, as of #680.
  - This component used to carry two store subscriptions — one diffing the view model of `currentNetworkId` (selection omitted), one diffing its visual style — that set the `networkModified` flag.
  - They leaked (registered in the component body, one listener added per render) and they keyed on `currentNetworkId`, so an app API write naming any other resident network was never marked.
  - `markNetworkModified` (`src/app-api/core/undo.ts`) replaces both. It is called from `useUndoStack.postEdit` and from `corePostEdit`, so every recorded edit marks the network it actually mutated.
  - Paths that record no undo entry mark the network themselves: table column sort/move/resize/duplicate/insert, the Vizmapper lock checkboxes, style duplicate/rename/delete, the table-file join, and a service-app network update.

- **Layout Application:**
  - Automatically applies default layout to networks without layouts
  - Fits viewport after layout is applied
  - Updates network summary with `hasLayout: true` after layout
  - Sets network as unmodified after layout completes, unless the user edited the network while the layout was running
  - Completion logic lives in `layoutCompletion.ts` (`createLayoutCompletionHandler`), which snapshots `networkModified` before applying layout positions so the layout's own view model write is not mistaken for a user edit

- **HCX Validation:**
  - Validates HCX networks on load
  - Shows warning message if network is not valid HCX
  - Stores validation result in HCX validator store

- **Window Resize Handling:**
  - Updates table browser width on window resize
  - Ensures table browser adapts to window size changes

**Layout Structure:**

```
┌─────────────────────────────────────────────────────────┐
│ Toolbar (from AppShell)                                  │
├──────────┬───────────────────────────────┬──────────────┤
│          │                               │              │
│  Left    │      Center Pane              │   Right     │
│  Panel   │   (Network Renderer)          │   Panel     │
│          │                               │   (optional) │
│          │                               │              │
├──────────┴───────────────────────────────┴──────────────┤
│          Bottom Panel (Table Browser)                     │
└───────────────────────────────────────────────────────────┘
```

**Design Decisions:**

1. **One Load at a Time:** `useUrlNetworkLoad` runs one network load at a time. A load whose network was removed meanwhile leaves the stores alone, a load whose URL moved on does not change the current network, and the network the URL names when a load settles is loaded next. `useUrlFollowsNetworkRemoval` moves the URL off a network that leaves the workspace, because the URL is the only network-load trigger. For the same reason `useUrlFollowsNetworkLoadRequest` answers `requestNetworkLoad` (`src/data/hooks/navigation/networkLoadRequests.ts`), which code without a router calls to have a network loaded: the App API's `switchCurrentNetwork` does when it makes current a network whose tables and view are not in the stores yet. The hook navigates to it the way a row click does (`userInitiated`, so only the real URL can veto it). Switching to a loaded network leaves the URL alone, so the hook also reports when an app has moved on: a load that settles after that fills the stores but does not make its network current. Only app switches count, because Back, Forward and the first upload to NDEx rely on the load to change the current network. A load failure is shown only while the network that failed is current

2. **Modification Detection:** Excludes selection state (selectedNodes, selectedEdges) from modification detection because selection changes are temporary UI state, not network modifications

3. **Layout Application:** Automatically applies default layout to networks without layouts to ensure networks are always viewable

4. **Viewport Fitting:** Fits viewport after layout application to ensure network is visible and centered

5. **HCX Validation:** Validates HCX networks on load to provide early feedback about network compatibility

6. **Panel State Management:** Uses UI state store for panel visibility, allowing panels to be controlled from other components

7. **Lazy Loading:** Uses React.lazy for heavy components (NetworkPanel, TableBrowser, forms) to improve initial load time

8. **Store Subscriptions:** Uses Zustand store subscriptions to reactively detect changes rather than polling

## Integration Points

The WorkspaceEditor integrates with the following stores and services:

- **WorkspaceStore** - Workspace data, current network ID, network modification flags
- **NetworkStore** - Network data
- **NetworkSummaryStore** - Network summaries
- **UiStateStore** - UI state (panels, active network view, visual style options)
- **ViewModelStore** - Network views and node positions
- **VisualStyleStore** - Visual styles
- **TableStore** - Node and edge tables
- **LayoutStore** - Layout engines and running state
- **MessageStore** - User notifications
- **UndoStore** - Undo/redo stacks
- **OpaqueAspectStore** - Opaque aspects
- **RendererFunctionStore** - Renderer functions (fit, etc.)
- **HcxValidatorStore** - HCX validation results
- **CredentialStore** - Authentication tokens
- **useLoadCyNetwork** - Network loading hook
- **useLoadNetworkSummaries** - Summary loading hook
- **useWorkspaceManager** - Workspace management
- **useNetworkViewManager** - Network view management
- **useTableManager** - Table management
- **useNetworkSummaryManager** - Summary management
- **useHierarchyViewerManager** - Hierarchy viewer management
- **useAppManager** - External app management

## Network Loading Flow

1. **URL Parameter Change:** React Router detects network ID change in URL
2. **Loading Check:** Check if already loading (prevent concurrent loads)
3. **Load Summary and Network Data:** Fetch the network summary and the full network data (network, tables, styles, views) at once, each from cache or NDEx. The network loader does not need the summary first, so on a cache miss both downloads run together.
4. **Populate Stores:** Update all stores with loaded data. The summary is added only if the store has none, which happens when startup could not load it; an existing one can have a local rename
5. **Validate HCX:** If HCX network, validate and store result
6. **Apply Layout:** If no layout, apply default layout
7. **Update Current Network:** Set current network ID in workspace
8. **Error Handling:** Set error state if loading fails

## Modification Detection Flow

Moved out of this component in #680 — see **Modification Tracking** above.
The flag is written by `markNetworkModified(networkId)`, called from
`postEdit`/`corePostEdit`, plus a short list of explicit call sites for
operations that are not undoable.

## Layout Application Flow

1. Schedule an initial layout if the loaded summary has no saved positions.
2. When its turn arrives, check the current network and summary. Skip a removed network or a replacement that already has positions.
3. Count the current nodes and edges. Skip the layout above the configured maximum. Within the maximum, use Grid for 1,000 or more elements, Dagre for a smaller hierarchy, and gForce for other smaller networks.
4. Run the selected algorithm on the same network used for the count.
5. **Snapshot Modified:** Read the live `networkModified` flag before touching the view model
6. **Update Positions:** Update node positions in view model
7. **Fit Viewport:** Call fit function to center network
8. **Update Summary:** Update summary with `hasLayout: true`
9. **Reset Modified:** Set network as unmodified only if the snapshot showed no user modification (layout is not a user modification)

## Design Decisions

1. **Exclude Selection from Modifications:** Selection state changes (selectedNodes, selectedEdges) don't count as network modifications because they're temporary UI state

2. **Automatic Layout:** A network without saved positions gets a default layout when its turn arrives if its size is within the configured limit.

3. **Loading Prevention:** Prevents concurrent loads using ref to avoid race conditions and duplicate API calls

4. **Error State:** Sets `failedToLoad` state to allow UI to show error messages

5. **Store Subscriptions:** Uses Zustand subscriptions for reactive change detection rather than polling or manual checks

6. **Lazy Loading:** Heavy components are lazy-loaded to improve initial render time

7. **Panel Dimensions:** Tracks allotment dimensions for child components that need layout information

## Testing Considerations

- WorkspaceEditor has `data-testid="workspace-editor"` for Playwright testing
- Left panel states have `data-testid="workspace-editor-left-panel-closed"` and `data-testid="workspace-editor-left-panel-open"`
- Open left panel button has `data-testid="workspace-editor-open-left-panel-button"`
- Center pane has `data-testid="workspace-editor-center-pane"`
- Bottom pane has `data-testid="workspace-editor-bottom-pane"`
- Right pane has `data-testid="workspace-editor-right-pane"`
- Table browser loading has `data-testid="workspace-editor-table-browser-loading"`
- Network loading can be tested by changing URL parameters
- Panel state can be tested by checking panel visibility
- Modification detection is covered by `src/app-api/core/undo.test.ts` and the app API core specs, not here

## Future Improvements

1. **Loading Indicators:** Add loading indicators during network load operations

2. **Error Recovery:** Add retry mechanisms for failed network loads

3. **Layout Progress:** Show progress indicators during layout application

4. **Modification Undo:** Allow undoing modifications that were auto-detected

5. **Panel Persistence:** Persist panel sizes and states across sessions

6. **Concurrent Load Handling:** Better handling of rapid network switches (debouncing, cancellation)

7. **Network Preloading:** Preload adjacent networks for faster switching

