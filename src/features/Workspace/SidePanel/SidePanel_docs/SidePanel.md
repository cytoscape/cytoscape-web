# SidePanel Component

## Overview

`SidePanel` is a collapsible side panel that displays additional UI components and the Sub Network Viewer. It provides tab navigation between different panels and handles network activation when switching to the Sub Network Viewer tab.

## Behavior

### Tab Navigation

- Displays one tab per entry from `usePanelEntries()` (`TabContents.tsx`): the built-in "Sub Network Viewer", the built-in, experimental "Explore" tab, then the registered `'right-panel'` app resources
- "Explore" (`src/features/Explore`) is listed only while the user has turned it on (Analysis → Explore (experimental), kept in `ExploreSettingsStore` and the profile database) and a network is current. `usePanelEntries()` reads the saved choice once per page (`hydrate()`), so the tab is back after a reload. With it off nothing in this panel changes
- The "Sub Network Viewer" is listed only while the current network is a hierarchy (`isHCX` on its summary). Other networks have nothing to show in it, so it is left out rather than taking the first slot (#877). The App API resolves the same tabs through `listRightPanelTabs` in `src/models/UiModel/impl/panelTabs.ts`
- Uses MUI `Tabs` component with scrollable variant for tab navigation
- The selection is a resource id in `SidePanelStore.selectedTabId`, not an index, because the panel is unmounted while the pane is closed and `panel.open` selects before opening. A selected tab that disappears is replaced by the first tab, except the Sub Network Viewer: it is only hidden, so its selection is kept and comes back with the next hierarchy, while the strip shows the first tab. A click on that first tab is recorded by its `onClick`, since MUI fires no `onChange` for the tab it already shows selected
- Tab contents are rendered by `renderPanelContents()`

### When the pane is shown

`WorkspaceEditor` renders the right pane, and its open button, only while `usePanelEntries()` has an entry. A non-hierarchy network with no app panels (and Explore off) therefore shows neither; the stored `ui.panels.right` state is not changed, so the pane comes back as it was once a tab exists.

`useHierarchyViewerManager` opens the pane on switching to a hierarchy. On switching away from one it closes the pane only while the Sub Network Viewer is the selected tab (or nothing was selected yet, which shows the viewer). When an app tab is selected, that tab is still there on the next network, so the pane stays open (#881). The selected tab does not decide whether a hierarchy gets its Tree View and Cell View tabs: the same hook registers the Cell View renderer, because the Sub Network Viewer is unmounted while an app tab is selected (#946).

### Network Activation

When the "Sub Network Viewer" tab is clicked, the component activates the appropriate network view. The tab is matched by its resource id: it is not at index 0 when it is absent, and clicking the first app tab must not activate anything.

**Activation Logic:**
1. **If `activeNetworkView` is already an interaction network**: Uses it directly
2. **Looks for interaction networks**: Searches the networks store for interaction networks (IDs containing `_`) that are related to the current network (start with `currentNetworkId_`)
3. **Falls back to `activeNetworkView`**: If it exists and is not empty
4. **Finally falls back to `currentNetworkId`**: The main network ID

**Why this logic?**
- The Sub Network Viewer displays subnetworks (interaction networks) that have IDs like `hierarchyId_subsystemId`
- When clicking the tab, we need to activate the subnetwork being displayed, not the main hierarchy network
- The logic prioritizes finding the actual subnetwork ID over using the main network ID

**Handlers:**
- **`onChange` handler**: Called when switching tabs. Activates network view if switching to "Sub Network Viewer" tab.
- **`onClick` handler on each Tab**: Handles the case where the "Sub Network Viewer" tab is already selected (since `onChange` doesn't fire). Ensures network activation happens even when clicking an already-selected tab.

## Component Structure

```
SidePanel
├── Tabs (MUI component)
│   └── Tab[] (one per panel)
│       └── onClick handler (activates network view for Sub Network Viewer tab)
└── Box (content area)
    └── TabPanel[] (one per panel, only selected one is visible)
        └── ViewerPanel (for Sub Network Viewer)
        └── ExplorePanel (for Explore, lazily loaded)
        └── AppPanel[] (for dynamically loaded app panels)
```

## Integration Points

- **WorkspaceStore**: Gets `currentNetworkId` to determine the main network
- **UiStateStore**: 
  - Reads `activeNetworkView` to check current active network
  - Updates `activeNetworkView` to activate network views
- **NetworkStore**: Searches for interaction networks (subnetworks) in the networks store
- **AppStore** / **AppResourceStore**: Active apps and their registered `'right-panel'` resources
- **NetworkSummaryStore**: The current network's summary, to decide whether it is a hierarchy
- **SidePanelStore**: The selected tab's resource id
- **ExploreSettingsStore**: Whether the Explore tab is on

## Helper Functions

### `isSubnetwork(networkId: IdType): boolean`

Checks if a network ID represents a subnetwork by checking if it contains an underscore. Subnetworks have the format `hierarchyId_subsystemId`. This function is imported from `HierarchyViewer/utils/hierarchyUtil`.

### `getNetworkIdToActivate(): IdType | null`

Determines which network ID should be activated when clicking the "Sub Network Viewer" tab. Uses a priority-based approach:
1. Active interaction network (if already set)
2. Related interaction networks from the store
3. Current active network view
4. Current network ID

## Design Decisions

**Network Activation on Tab Click**: When clicking the "Sub Network Viewer" tab, the component actively searches for and activates the appropriate subnetwork. This ensures that the network view is properly activated even if the user is switching from another tab or clicking an already-selected tab.

**Interaction Network Detection**: Uses the underscore pattern (`_`) to identify subnetworks. This is a convention used throughout the codebase for interaction networks.

**Fallback Logic**: The multi-level fallback ensures that a network is always activated when possible, even if the exact subnetwork isn't found in the store yet.

## Related Components

- **TabContents**: Generates the tab panel contents, including the "Sub Network Viewer" and app panels
- **TabPanel**: Renders individual tab panel content
- **ViewerPanel**: The HierarchyViewer component displayed in the "Sub Network Viewer" tab
- **NetworkPanel**: Receives activation updates and manages the active state of network views

