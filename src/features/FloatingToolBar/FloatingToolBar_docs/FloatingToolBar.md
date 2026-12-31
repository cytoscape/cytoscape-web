# FloatingToolBar Feature

## Overview

The FloatingToolBar is a UI component that provides quick access to common network operations. It appears as a floating toolbar positioned at the bottom-right of the network viewport, containing buttons for layout application, viewport fitting, hidden elements, annotations, opening networks in Cytoscape Desktop, sharing networks, and generating embed code.

## Architecture

The FloatingToolBar follows a **component composition pattern** where:

- **FloatingToolBar** is the main container component that orchestrates all button components
- Each button is a **self-contained component** that handles its own state and interactions

## Component Structure

```
FloatingToolBar/
├── FloatingToolBar.tsx          # Main container component
├── AddAnnotationButton.tsx      # Menu that starts creating an annotation
├── ApplyLayoutButton.tsx        # Button to apply layout algorithms
├── FitButton.tsx                # Button to fit network to viewport
├── HiddenElementsButton.tsx     # Hidden nodes/edges indicator, with a hide/show menu
├── OpenInCytoscapeButton.tsx    # Button to open network in Cytoscape Desktop
├── ShareNetworkButton.tsx       # Button to share network via URL
├── EmbedNetworkButton.tsx       # Button to open the embed code generator dialog
└── index.tsx                    # Public exports
```

## Components

### FloatingToolBar

The main container component that renders all toolbar buttons.

**Behavior:**

- Automatically disables `ApplyLayoutButton` when `rendererId === 'circlePacking'` (circle packing renderer doesn't support layouts)
- Reads `ReadOnlyContext`: in read-only mode (embed), renders `FitButton` only and offsets upward (`bottom: 52px`, `right: 12px`) to sit above the embed link-out pill
- Renders `EmbedNetworkButton` only when `showEmbed` is explicitly enabled by the parent (`NetworkTab` opts in; subnetwork panels and manual live demos omit it), targeting `targetNetworkId ?? viewNetworkId`
- Passes props down to child button components
- Passes `viewNetworkId` (falling back to `targetNetworkId`) to `FitButton` and `HiddenElementsButton` only. `NetworkTab` sets `viewNetworkId` to its own network so these buttons act on its view, while the share and open-in-Cytoscape buttons keep their fallback to the active view
- Renders with absolute positioning at bottom-right of viewport

**Styling:**

- Positioned absolutely at bottom-right of viewport
- Semi-transparent background for visual separation
- Border and border-radius for visual separation

### AddAnnotationButton

Menu of the annotation types a user creates (`data-testid="add-annotation-button"`,
items `add-annotation-<Type>`): Text, Bounded Text, Shape, Image, Arrow, in Desktop's
toolbar order, each with its `TYPE_ICONS` icon (`AnnotationPanel/annotationTypeIcons.ts`),
as in the canvas context menu. Picking one sets `AnnotationStore.creating`; the next canvas click
places it (an arrow takes two; a Shape or Bounded Text can be dragged to size).
While a create is pending the button is pressed (`aria-pressed`) and a second press
cancels. Hidden in read-only views and for the circle packing renderer. The flow is
in `CyjsRenderer_docs/CyjsRenderer.md` ("Annotation creation").

The ANNOTATIONS tab renders the same component above its trees. Props: `testIdPrefix`
(default `add-annotation`; the tab passes `annotation-panel-add`), `menuPlacement`
(`above` by default, `below` in the tab) and `disabled`.

The toolbar has no Annotate toggle. A later change removed `AnnotateButton` and
`AnnotationStore.editing`: a click on an annotation selects it, and a click on a
node, an edge or empty canvas clears the annotation selection. The gestures are
listed in `CyjsRenderer_docs/CyjsRenderer.md` ("Annotation editing").

### ApplyLayoutButton

Button that applies the default layout algorithm to the network.

**Behavior:**

- Applies the default layout algorithm to network nodes and edges
- Automatically fits the network it laid out (`targetNetworkId`, else the current network) after layout is applied — that network's own `fit`, never the renderer-wide slot, which holds whichever canvas registered last (#964)
- Creates undo command for the layout operation
- Shows tooltip with layout name when enabled
- Shows disabled tooltip when disabled

### FitButton

Button that fits the network view to the viewport.

**Behavior:**

- Fits the network view to the viewport
- Prioritizes network-specific fit behavior over renderer-specific fit
- Fits `targetNetworkId` when given, otherwise the active network view, otherwise the current network. The Hierarchy Viewer's TREE VIEW and SUB NETWORK VIEWER both use the `cyjs` renderer and register one fit function each, so each toolbar must name its own network or it fits whichever view is active (#762)
- Shows tooltip when enabled or disabled

### HiddenElementsButton

Tells the user that the view's network has hidden nodes or edges, and opens a
menu (`data-testid="hidden-elements-menu"`) with the Select menu's **Hide
Selected Nodes and Edges** and **Show All**.

| State                         | Icon                            | Tooltip and accessible name  |
| ----------------------------- | ------------------------------- | ---------------------------- |
| Nothing hidden or selected    | Open eye, disabled              | No hidden nodes or edges     |
| Nothing hidden, some selected | Open eye                        | Hide nodes and edges         |
| Something hidden              | Crossed eye, orange, with a dot | 12 nodes and 30 edges hidden |

**Behavior:**

- A click always opens the menu. Hiding deselects what it hides, so a button that hid or showed at once would swap its action under the pointer, and a double click would undo it. For the same reason the icon reports the hidden state only, never the selection
- While something is hidden, the menu starts with the counts
- The rows run the Select menu's commands (`src/data/select/selectCommands.ts`), with the same undo entries, and share Hide Selected's enabled state (`src/data/hooks/useCanHideSelected.ts`)
- Acts on the network of its own view, while the Select menu acts on the active view
- Reports what visibility bypasses hide, whoever wrote them: Hide Selected, a FILTER tab filter in show mode, the Hierarchy Viewer's `filterWidgets` filter, or the STYLE tab. Elements a mapping or a default hides are not reported, since Show All cannot show them
- Counts the edges of hidden nodes even without a bypass of their own, since they are not drawn (`countHiddenElements` in `src/models/VisualStyleModel/impl/visibilityBypass.ts`)
- Not rendered for the circle packing renderer, which does not apply visibility bypasses, nor in read-only mode (embed)

### OpenInCytoscapeButton

Button that opens the network in Cytoscape Desktop application.

**Behavior:**

- Checks if Cytoscape Desktop is available
- Collects all network data (network, visual style, summary, table, view model, etc.)
- Exports network to CX2 format
- Opens in Cytoscape Desktop via NDEx client
- Disabled when Cytoscape Desktop is not available
- Tooltip text reflects feature availability status

### ShareNetworkButton

Button that copies a shareable URL to the clipboard.

**Behavior:**

- Generates shareable URL with current UI state and selection
- Encodes panel states, table browser tab, and network view as URL parameters
- Encodes selected nodes/edges for the main network (limited to 300 items to avoid URL length issues)
- **Target Network ID Resolution:**
  - Uses `targetNetworkId` prop if provided (typically from subnetwork viewer)
  - Otherwise, uses `activeNetworkView` from UI state if it differs from `currentNetworkId` (typically when viewing a subnetwork tab in main network panel)
  - This ensures the correct network view is encoded regardless of where the button is used
- When the effective target network ID represents a subnetwork (interaction network with ID containing `_`):
  - Encodes `activeNetworkView` parameter with the subnetwork ID
  - Encodes `selectedSubnetworkNodes` parameter with selected nodes in the subnetwork
  - Encodes `selectedSubnetworkEdges` parameter with selected edges in the subnetwork
  - Both main network and subnetwork selections can be encoded simultaneously
- Copies URL to clipboard
- Shows a success message only after the clipboard write succeeds; shows an error message when the clipboard is unavailable (insecure context, e.g. plain http) or the browser refuses the write (`src/utils/copyToClipboard.ts`)
- Disabled for local networks (must be saved to NDEx first)

**Subnetwork Detection:**

- Subnetworks are identified by network IDs containing an underscore (`_`)
- Format: `hierarchyId_subsystemId`
- Only subnetworks (not hierarchy networks) will have their selection encoded as `selectedSubnetworkNodes`/`selectedSubnetworkEdges`

**Usage Context:**

- **From Main Network Panel**: When viewing a subnetwork tab, automatically detects and includes the subnetwork view in the URL via `activeNetworkView` from UI state
- **From Subnetwork Viewer**: Uses `targetNetworkId` prop to explicitly specify the subnetwork being viewed
- Both contexts produce identical URLs with the same `activeNetworkView` parameter, ensuring consistent sharing behavior

### EmbedNetworkButton

Button that opens `EmbedNetworkDialog` (`src/features/Embed/EmbedNetworkDialog.tsx`) to generate a copyable `<iframe>` snippet or direct `/embed/<uuid>` URL with a live preview.

**Behavior:**

- Enabled only for networks saved to NDEx (`summary.isNdex === true`); disabled with a tooltip for local networks
- Rendered on the primary network view only (omitted in `SubNetworkPanel` and in read-only embed mode)

## Integration Points

The FloatingToolBar components integrate with the following stores and services:

- **LayoutStore** - Layout algorithms and engines
- **NetworkStore** - Network data
- **NetworkSummaryStore** - Network summaries and NDEx status
- **OpaqueAspectStore** - Opaque aspects for Cytoscape export
- **RendererFunctionStore** - Renderer functions (fit, etc.)
- **TableStore** - Table data
- **UiStateStore** - UI state (panels, active network view, visual style options)
- **ViewModelStore** - Network views and node positions
- **VisualStyleStore** - Visual styles
- **WorkspaceStore** - Current network ID and workspace data
- **MessageStore** - User notifications
- **UndoStore** - Undo/redo functionality

## Design Decisions

1. **Fit After Layout**: `ApplyLayoutButton` automatically fits the network after layout is applied to ensure the network is visible.

2. **Network-Specific Fit Priority**: `FitButton` prioritizes network-specific fit functions, allowing different viewports to have independent fit behavior.

3. **Selection Encoding Limit**: `ShareNetworkButton` limits selection encoding to 300 items per network (main network and subnetwork separately) to avoid URL length issues.

4. **Dual Network Selection Support**: `ShareNetworkButton` can encode selections for both the main network (`selectedNodes`/`selectedEdges`) and a subnetwork (`selectedSubnetworkNodes`/`selectedSubnetworkEdges`) simultaneously when the effective target network ID represents a subnetwork.

5. **Automatic Subnetwork Detection**: `ShareNetworkButton` automatically detects when viewing a subnetwork by checking `activeNetworkView` from UI state when `targetNetworkId` is not provided, ensuring consistent URL generation from both main network panel and subnetwork viewer contexts.

6. **Feature Availability Check**: `OpenInCytoscapeButton` checks feature availability before enabling, providing better UX.

7. **Disabled State for Local Networks**: `ShareNetworkButton` is disabled for local networks, guiding users to save to NDEx first.

## Future Improvements

1. **Error Handling**: Add better error handling for failed operations
2. **Accessibility**: Improve ARIA labels and keyboard navigation
3. **Internationalization**: Add i18n support for tooltips and messages
