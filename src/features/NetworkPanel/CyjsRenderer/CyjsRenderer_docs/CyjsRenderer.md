# CyjsRenderer Feature

## Overview

The `CyjsRenderer` feature is the core network visualization engine for Cytoscape Web. It wraps **Cytoscape.js** in a React component, rendering node-link diagrams from the application’s network, view model, and visual style stores. It is responsible for:

- Creating and managing the Cytoscape.js instance
- Mapping application visual styles to Cytoscape.js styles
- Applying view models (node positions, selections, visibility)
- Handling user interactions (selection, dragging, hover)
- Synchronizing viewport and selections back to global state
- Rendering network annotations on a canvas overlay

`CyjsRenderer` is used by the `NetworkPanel` as the default renderer for network views.

## Architecture

The feature is split into three main parts:

- **`CyjsRenderer.tsx`**: React component that owns the Cytoscape.js lifecycle and connects to Zustand stores
- **`cyjsFactoryUtil.ts`**: Builds the Cytoscape.js elements, with their final data, and the stylesheet that reads it
- **`cyjsRenderUtil.ts`**: Maps visual styles to Cytoscape.js styles and applies view models
- **`renderGuard.ts`**: Decides when a full render is needed (by topology version) and which style inputs are already applied (#861)
- **`syncCyElements.ts`**: Adds and removes only the changed elements on a topology change of the network on screen
- **`annotations/`**: Canvas-based annotation renderer layered on top of the Cytoscape viewport
- **`useCenterAnchoredResize.ts`**: Keeps the graph's center fixed when the canvas is resized (zoom unchanged), and redoes a `fit()` or a position fit (`recordFit`) that was made while the canvas was not laid out yet (below 50 px, e.g. a tab reloaded in the background) once it gets its real size. A `cy.resize()` that finds the size unchanged (Cytoscape.js's own debounced resize after the hook's) refreshes the container's page position and draws nothing
- **`viewportTrace.ts`**: Always-on recorder of zoom changes and their causes, plus page lifecycle events, read with `debug.viewportTrace()` (see `docs/specifications/DEBUG_GUIDE.md` §6)
- **`registerCyExtensions.ts`**: Registers custom Cytoscape.js extensions (e.g., export, layouts)

This separation keeps the React component focused on orchestration while delegating data and style transformation to utilities.

## Component Behavior (`CyjsRenderer.tsx`)

### Inputs

- **`network?: Network`**: The network to render
- **`displayMode?: DisplayMode`**: How to visualize selection
  - `SELECT`: Standard selection highlighting (currently the only supported mode)
  - `SHOW_HIDE`: **Not currently implemented** - This mode was removed due to architectural issues. See "Show/Hide Mode Removal" section below.

### Local State & Refs

- **Cytoscape instance and container**
  - `cy`: Cytoscape Core instance
  - `cyContainer`: DOM ref for the Cytoscape container
  - `isInitialized`: prevents duplicate initialization
  - `renderedRef`: the instance, network id and topology version the last full render drew; until
    it names the current network there is nothing on screen to update in place
  - `appliedStyleInputsRef`: the visual style, tables and visual editor properties the elements on
    screen were last styled from, so `onStyleModelUpdate` skips inputs a render just applied

- **Interaction state**
  - `subSelectedEdges`: reserved for future show/hide mode implementation
  - `clickSelection`: distinguishes click-based selection from filter-based selection

- **View and style state**
  - `draggedNodeViewsRef`: the `nodeViews` object a node drag wrote. `onNodePositionAndNodeDeletion`
    skips its sync and auto-fit for that object only, compared by identity. A state flag set beside
    the store write landed one render late and swallowed the next position change.
  - `viewportChangeHandlerRef`: keeps a handle to the viewport listener so it can be temporarily removed during undo/redo
  - `bgColor`: network background color, derived from `VisualStyle` on each render and painted
    behind the annotations

### Store Integration

`CyjsRenderer` reads from and writes to several global stores:

- **NetworkStore**
  - `topologyVersions[id]`: bumped by every topology action. Networks are mutated in place, so it
    is the only value that says their nodes or edges changed; the renderer uses it both to trigger
    a redraw and to tell whether one is needed

- **ViewModelStore**
  - `getViewModel`, `setViewModel`: network view model (node positions, selections, viewport)
  - `exclusiveSelect`, `toggleSelected`, `setNodePosition`: selection and layout updates

- **VisualStyleStore / UiStateStore**
  - `visualStyles[id]`: visual style for the current network
  - `visualEditorProperties`: visual editor options (e.g., lock node size)

- **TableStore / NetworkSummaryStore**
  - `tables[id]`: node/edge tables for attributes
  - `summaries[id]`: network summary metadata

- **RendererFunctionStore / RendererStore**
  - `setRendererFunction`: registers the renderer’s `renderNetwork` function for external use
  - `setViewport`, `getViewport`: syncs Cytoscape viewport with global renderer state

- **LayoutStore**
  - `isRunning` and `runningNetworkId`: the "Applying layout..." indicator shows on this view when `isLayoutRunningOn(state, id, activeNetworkId)` holds: on the network the running layout names, whichever view is active, or on the active view when the run names none. With two canvases open (the Hierarchy Viewer's tree view and subnetwork viewer), the tree view's floating toolbar lays out the tree without activating it (#979)
  - The indicator is a transparent overlay (`layout-running-overlay`) that covers the whole canvas, including the floating toolbar, and catches clicks, drags and wheel events meant for the canvas while the layout runs (#981). The spinner and message sit centered in a translucent, blurred, bordered card (`layout-running-message`) tinted from the theme's paper color, so they read on any network background; the edge creation hint uses the same card style. Its `zIndex` is 2: above the canvas (0) and the floating toolbar, Layout Tools panel and edge-creation hint (1), but below MUI's portalled menus and dialogs (1300+). The 2000 it had before came with the first floating toolbar in 2023 and had no recorded reason.

- **UiStateStore**
  - `ui.enablePopup`: set when the current network is a hierarchy; decides, with `activeNetworkView`, whether this view's focus border is drawn

- **UndoStore**
  - `postEdit`: pushes undo/redo commands when node positions change

- **AppConfigContext**
  - `debug`: enables debug logging for verbose instrumentation

### Rendering Flow

The core **`renderNetwork(forceFit = true)`** function is responsible for:

1. **Guard conditions**
   - Skip if `cy` is not ready
   - Skip if the network is already on screen (`isNetworkOnScreen` in `renderGuard.ts`): the
     instance was last rendered with this network, at its current topology version. The check is
     constant-time. Element counts are not used: they miss a replacement of as many elements as
     were removed.
   - Skip while the network's tables or visual style are missing, or while a new network waits
     for its first save (see "A new network is saved before it is drawn").
     `onNetworkDataCompleted` renders it once nothing is missing.

2. **Reset Cytoscape instance**
   - Clear event listeners
   - Remove all elements within a batch

3. **Prepare data**
   - Build `NetworkViewSources` combining:
     - `network`, `networkView`
     - `nodeTable`, `edgeTable`
     - `visualStyle`

4. **Apply visual style**
   - Call `VisualStyleFn.applyVisualStyle` to produce an updated `NetworkView`

5. **Build elements and stylesheet**
   - `createCyElements` (`cyjsFactoryUtil.ts`) builds every node and edge with its final data,
     selected as the view says, and the stylesheet that reads it
   - A value every element of a group shares moves into the stylesheet's base `node` / `edge`
     rule instead of each element's data (see `cyjsFactoryUtil.ts`)

6. **Add elements**
   - Install the stylesheet, then add the nodes and edges with one `cy.add` each, inside the batch
   - `endBatch` styles each element once, from the new stylesheet
   - A network with more than `FRAMED_LOAD_MIN_ELEMENTS` (20,000) nodes and edges adds none
     here. It loads in frames after step 10; see "Framed load" below

7. **Viewport handling**
   - Restore saved viewport from `RendererStore` when available
   - Otherwise, perform a fit on first render (`forceFit`), but avoid subsequent fits when the user has moved nodes
   - A network opened empty has nothing to fit: the camera resets to the origin at zoom 1. The first nodes created on it keep the camera,
     which is then saved, unless one lies out of frame (#1102)
   - Every fit goes through `networkFit.ts` and frames the fit target: the union of the node
     extent and the annotation bounds (`layers.bounds()`), in model coordinates (`fitTarget`
     in `viewportRecovery.ts`). Cytoscape Desktop's fit includes annotations too. A network
     without annotations fits exactly as before.
   - `fitNetwork` measures the nodes, not the edges: without annotations it is
     `cy.fit(cy.nodes(), FIT_PADDING)`. Node sizes and labels stay in frame; edges and their
     curves are not measured. The load fit, the refit after new positions and the registered
     `fit` use it.
   - Every fit pads by `FIT_PADDING` (30 px). Edges are not measured, so the padding keeps
     self-loops and edge labels at the outermost nodes inside the canvas.
   - Callers of the registered `fit`: the Fit button, `CyWebApi.viewport.fit`, the layout API,
     the Layout menu, `ApplyLayoutButton`, layout completion, undo/redo, and network load.
   - `networkFit.test.ts` fails on a raw `cy.fit(` or `cy.viewport({ zoom` under
     `src/features/NetworkPanel` outside `networkFit.ts`.
   - Not covered: the style preview (`renderStylePreview.ts`, no annotations) and the Cell
     View's circle packing (`fitCircleToViewport`, not Cytoscape.js).
   - A framed load fits the node coordinates instead (`fitToNodePositions`): no element is drawn yet
   - A position fit (`fitToPositions`, `fitToNodePositions`) on a canvas below `MIN_FIT_SIZE`
     (a tab loaded in the background, 24 px wide or 0 x 0) records a redo with `recordFit`.
     `useCenterAnchoredResize` runs it on the first resize to a laid-out size, from the same
     positions and annotations, unless the camera changed since. `cancelPendingFit` drops it.
     This is the rule the `cy.fit()` wrapper follows; `fitNetwork` with annotations records
     its own redo. `viewportTrace` records position fits as cause `fit`.
   - A saved camera is refitted only after node positions change (a layout, undo/redo, a
     deletion), and only when nothing of the graph shows (`isGraphVisible`). The check pads
     the node-centre extent by `nodeMargin`: the largest node width or height plus two
     label lines. A view of part of a node body or label, or of only the annotation box,
     is kept. A label wider than the margin is not measured. A style or table edit writes
     new node views but moves no node, so it never refits a saved camera.
   - Listen for zoom/pan events and update global viewport state

8. **Interaction event handlers**
   - Box selection and tap selection. Box selection emits one `boxend` per selected element;
     the handler writes the selection to the store once, 100 ms after the last one
   - Node drag/dragfree for position updates and undo/redo commands
   - Mouseover/mouseout for hover highlighting. The listeners add and remove the `hover` class on
     the element themselves; no React state changes, so a hover costs one redraw and no
     re-render. A WebGL instance gets no `hover` class: its redraw cost 340 ms per hover on
     `mouse` (`performance.md`). In edge creation mode, mouseover also adds
     `edge-creation-target` to a valid target node, on either renderer; mouseout removes both
     classes

9. **Annotations**
   - `paintAnnotations` reads the typed list from `AnnotationStore.get(id)` and hands it to the
     layers from `createAnnotationLayers` (`annotations/annotationLayers.ts`). The store parses
     `__Annotations` once per summary value; the renderer never parses strings. A network with
     no summary (the HierarchyViewer subnetwork) has its list loaded into the store directly,
     so it is drawn the same way.
   - The three canvases are created once per Cytoscape instance and held in `annotationLayersRef`.
     `cyCanvas()` appends a new canvas on every call, so creating them per render left a frozen
     copy behind each time (issue #675).
   - `paintAnnotations` calls `setAnnotations`, `setBackgroundColor`, `attach` and `redraw`. Each
     full render runs it, and so does `onAnnotationSourcesChange` when the store's list, the
     summary or the background color changes while the network is on screen. `attach` is
     idempotent and re-registers the redraw handlers that `cy.removeAllListeners()` dropped.
   - `annotationPainter.ts` draws what Desktop draws; see "Annotation drawing" below.
   - Image exports include annotations, as Desktop's do. The `exportPng`, `exportSvg` and
     `exportPdf` renderer functions run `cy.png()`, `cy.svg()` and `cy.pdf()` inside
     `exportWithAnnotations` (`annotations/annotationExport.ts`). All three call
     `renderer.drawElements(ctx, eles)` once, on a context already in network units. The
     wrapper paints the background annotations before that call and the foreground ones after
     it. It also widens the box of `cy.mutableElements()` to the annotations, so a full export
     frames annotations outside the nodes. Both patches are undone when the call returns.
     `cy.pdf()` records its drawing before its promise settles, so the patch covers it.
   - An opaque PNG export (`transparentBg` false) paints `bgColor`, the style's
     `networkBackgroundColor`, behind the network, so the file matches the canvas. A transparent export passes no `bg`. The SVG export passes `bgColor` as `bg` too; cytoscape-svg ignores a `background` option.
   - Export contexts lack canvas methods. `canvas2svg` (SVG) has no `ellipse()`, so the
     painter traces four Bézier curves. The PDF recorder has no `measureText()`, so a
     detached canvas measures text.
   - The display copy of a cross-origin image loads without `crossOrigin`, so it taints any
     canvas that draws it, and the export's `toDataURL()` would throw. This includes SVG:
     `canvas2svg` copies an image onto a temporary canvas and embeds that canvas's
     `toDataURL()`. `annotationImages.ts` loads a second copy with
     `crossOrigin = 'anonymous'` when the display copy taints a canvas; PNG, PDF and SVG
     exports draw that copy (`exportableImage`). A server without
     `Access-Control-Allow-Origin` fails the copy, and the export draws the placeholder box
     and warns. A copy still loading at export time also draws the placeholder.

10. **Record what is on screen**
    - Set `renderedRef` and `appliedStyleInputsRef`. From here on, style, table and visual editor
      changes are applied in place by `onStyleModelUpdate`.
    - A framed load sets them when its last edge is in.

#### A new network is saved before it is drawn

Drawing a large network keeps the main thread busy for seconds, and IndexedDB writes nothing
meanwhile. A network created in this tab exists nowhere else, so a tab reloaded or closed while
it was drawing lost the network (#1141).

- `NetworkStore.add` lists a network in `awaitingFirstSave`, unless the caller read it from
  IndexedDB or NDEx (`{ isStored: true }`) or another tab saved it.
- `useFirstSave(networkId)` writes a listed network at once instead of after the 300 ms write
  delay. It takes the network off the list when every write has ended, a failed one included, or
  after `MAX_FIRST_SAVE_WAIT_MS` (5 s). Saving takes 50 to 80 ms up to 1,000 edges and 120 to 170 ms
  for 22,500 elements; 100,500 elements took 3 s on a CPU slowed down 6 times.
- Until then `renderNetwork` returns early, the renderer type stays as it is (see "Renderer
  choice"), and the canvas keeps the previous network. It takes no clicks or drags meanwhile:
  the annotation editor already works on the new network, so a drag of an annotation on screen
  changed the wrong one.
- The container sets `position: relative` itself. Cytoscape.js does so through a class of its
  own, which React drops when a value in `sx` changes (the pointer, the edge creation cursor).
  The canvas then covered the side panel's open button.
- The new network's `fit` leaves the previous network's camera alone. It answers at the first
  render (`firstRenderRef`), which fits the network: apps take a network for drawn once
  `viewport.fit` succeeds. A framed load is still adding elements then.
- The image exports wait for the first render too: they paint what is on the canvas. They
  choose the instance only then, and after their code has loaded (`instanceToExport`). A new
  network that starts WebGL is drawn on another instance than the one there before. They fail
  when the view shows another network by then.
- `fit` of a network that the view no longer shows answers false, and `viewport.fit` fails with
  `APP5`. It used to fit the network on screen instead. A network that has just become the
  current one again is fitted: the view takes it up before the fit comes.
- A network without elements does not wait. Nothing about it takes long, and it must be on
  screen before its first nodes are created, or they would be fitted (#1102).
- The Cell View of a hierarchy waits in the same way (`CirclePackingPanel`).

#### Framed load

One `cy.add` of every element of a large network, then `cy.fit()`, blocks the main thread until
Cytoscape.js has styled, measured and drawn all of them. On the mouse network (18,630 nodes,
98,465 edges) c2w measured 9.2 s for the first `cy.fit` alone. Above `FRAMED_LOAD_MIN_ELEMENTS`,
`renderNetwork` hands the elements to `startFramedRender`, which runs `startFramedLoad`
(`framedLoad.ts`):

- A step is one `cy.add` of at most `LOAD_STEP` (250) elements in its own `cy.batch`. Steps add
  every node, then every edge.
- A frame runs steps until it has spent `FRAME_BUDGET_MS` (12).
- The first `STREAMED_EDGES` edges (2,000 on the canvas, 5,000 on WebGL) are added like the
  nodes, notified, so they appear as they come. `config.json`'s `framedLoadStreamedEdges`
  replaces both values.
- The remaining edge steps run with Cytoscape.js renderer notifications off, and style their
  edges (`cleanStyle`). Held edges are released at the points of a schedule, then after the
  last edge: each release is one `notify('add')`, which makes the renderer re-sort and draw
  every element added so far. Between releases it draws and hit-tests the elements of the last
  release only; nodes stay pannable, zoomable and selectable. A notified add re-sorts and
  redraws every element in the next frame, so each release costs more than the last.
- The schedule is `EDGE_RELEASES` (`[0.25, 0.5]`: at 25% and 50% of the edges), or
  `config.json`'s `framedLoadEdgeReleases`: a list of edge counts or shares, or
  `{ "everyMs": n }` for a release every `n` ms. `[]` releases only after the last edge.
  `performance.md` ("Held edges released in steps") has the measurements.
- The first frame that draws edges sets the User Timing mark `cyweb:framed-load:edges-shown`.
  Each release sets `cyweb:framed-load:release`, with the edges drawn and the streamed edges.
- The first frame runs inside `renderNetwork`. Node and streamed-edge frames run in
  `requestAnimationFrame`, which does not run in a hidden tab. Held edge frames draw nothing
  but a release, so each runs in a new task (`MessageChannel`).
- A lower-left card (`cyjs-load-progress`) names the phase and count above a 4 px `LinearProgress` bar.
  The text comes from `loadProgressLabel` (`framedLoad.ts`):
  - "Drawing nodes n/N" while nodes are added.
  - "Drawing edges n/N" while every added edge is drawn: streamed edges, and the frame of a release.
  - "Preparing edges n/N · d drawn" while held edges wait for a release.
    `LoadProgress.drawn` counts the elements the renderer was told of, so `d` matches the picture.
- After the last node: node graphics are applied, and when `renderNetwork` fitted the node
  coordinates and the camera has not moved since, `fitNetwork` refits the nodes with
  their sizes and labels, and the annotations. No edge is measured for a fit. The refit is skipped while a position
  fit made on a canvas not laid out waits to be redone (`hasPendingFit`).
- A new `renderNetwork` for another network or instance, or unmount, cancels the load. This
  includes a `renderNetwork` that returns early because the next network's table or visual
  style is not loaded yet, or the next network is not saved yet. A `renderNetwork` for the
  network being loaded returns early instead of restarting it.

Until the last edge is in, `renderedRef` does not name the network, so `onStyleModelUpdate`,
`onTopologyChange` and `onAnnotationSourcesChange` skip it, and `onNodePositionAndNodeDeletion`
returns early. `catchUpAfterLoad` then runs `updateTopology`, `applyStyleInputs` and
`paintAnnotations`, and syncs the store's node positions and selection; each is a no-op when
nothing changed. It runs only when `renderedRef` names the network it was built for.
`onNodePositionAndNodeDeletion` and `onEdgeDeletion` act only on the network `renderedRef`
names; `onElementSelection` also acts on the network being loaded. None of them touches
another network's elements left on the canvas while the next one waits for its table, style or
first save. A node drag during the load does not hold back the next layout, undo or app
position change after it (`draggedNodeViewsRef`).

#### When a full render runs

| Trigger                | Effect                   | Redraws when                                          |
| ---------------------- | ------------------------ | ----------------------------------------------------- |
| New Cytoscape instance | `onCyJsRendererChange`   | always (the instance is empty)                        |
| `network` prop changes | `onLoadNewNetwork`       | another network is handed in                          |
| Table or style changes | `onNetworkDataCompleted` | the network is not on screen yet (late-arriving rows) |
| First save ends        | `onNetworkDataCompleted` | the network is not on screen yet                      |

#### Topology changes

A topology version bump on the network on screen runs `onTopologyChange`, which calls
`updateTopology`, not `renderNetwork`:

1. Build the elements and stylesheet as `renderNetwork` does (`applyVisualStyle`,
   `createCyElements`). One added or removed element can change the stylesheet's base rules,
   the data of the elements that stay, and which edges are bundled.
2. Inside one batch: set the stylesheet only if its JSON changed, then `syncCyElements`
   removes the elements the network no longer has (and an edge whose id now joins other
   nodes), gives the elements that stay their new data and bundled class
   (`applyCyElementData` writes only changed keys), and adds the new elements, selected and
   placed as the view says.
3. Re-apply node graphics (added nodes get their images), store computed values if added
   elements lack them, and record the new topology version in `renderedRef`.

Listeners, the viewport, annotations, and the selection and positions of the elements that
stay are untouched. `cy.add` styles only the added elements and their connected nodes, so a
node added to or deleted from a large network costs that node, not the whole graph.
`onNodePositionAndNodeDeletion` and `onEdgeDeletion` still drop any element whose view is gone.
Because the Cytoscape.js listeners now live until the next full render, they read the view model
and `createEdge` at event time instead of closing over the values of the render that
registered them.

### Selection & Display Modes

`displayMode` influences how selection is visualized:

- **SELECT** (currently the only supported mode):
  - Selected nodes/edges are highlighted using style mappings
  - Non-selected elements remain visible but visually distinct

- **SHOW_HIDE** (not currently implemented):
  - This mode was removed due to architectural issues. See "Show/Hide Mode Removal" section below.
  - Note: The `DisplayMode.SHOW_HIDE` enum value still exists in the model for specification compatibility, but it is not used in the UI and is not implemented in the renderer.

### Show/Hide Mode Removal

The `SHOW_HIDE` display mode was removed from the UI and renderer implementation for the following reasons:

1. **Architectural Issues**: The show/hide mode hijacked the application's selection state to map to visibility, creating a fundamental conflict between selection semantics and visibility control.

2. **Selection Bugs**: This approach caused numerous selection-related bugs throughout the application, as selection state was being used for two different purposes (selection and visibility).

3. **Search Functionality**: Search did not work properly with show/hide mode, as the visibility mapping interfered with search result highlighting and selection.

4. **Limited Functionality**: Selection for show/hide mode was barely functional, making it difficult to use effectively.

5. **Limited Use Case**: Show/hide mode was only used for visibility filters for HCX (hierarchical) elements, which have since been replaced with visibility bypass maps that work independently of selection state.

**Current Implementation**: Filters now use visibility bypass maps (`setBypassMap`) to control element visibility through the visual style store, which operates independently of selection state. This provides more consistent filtering behavior and better integration with visual styles.

**Future Work**: Show/hide mode needs to be reworked in the future to properly account for all these cases. A proper implementation would need to:

- Separate visibility control from selection state
- Ensure search functionality works correctly
- Provide robust selection behavior
- Support all use cases beyond just HCX filter visibility

### Selection Behavior

- Selection state is synchronized with the view model store for the network being rendered
- Only selections in the active network view (determined by `activeNetworkView` from UI state) are interactive
- When `activeNetworkView` is set to a different network than the one being rendered, a tap on this canvas makes the view active and selects nothing. Selection must not stay blocked after that tap, so a selection made right after it (by a search, for example) still appears on the canvas (#921)

### Undo/Redo for Node Movement

A drag is one undo entry, however many nodes it moves (#870).
`listenForNodeDrags` (`nodeDragUndo.ts`) does the grouping:

1. `grab` records each grabbed node's start position. Dragging a selection
   grabs every selected node, one `grab` event each.
2. Cytoscape.js then emits `dragfree` on each dragged node in turn,
   synchronously. The listener collects them and reports the drag once, in a
   microtask that runs after the last one. `dragfreeon` fires once per drag,
   but before the per-node `dragfree` events, so it cannot end the batch.
3. Nodes that end where they started are left out; a drag that moved none
   records nothing. A node whose `grab` the listener missed (a re-render
   re-registered the listeners mid-drag) takes its start from the view model,
   which a drag does not touch until it ends.
4. The renderer writes all end positions with one `updateNodePositions` call
   and posts one `MOVE_NODES` edit, `[networkId, Map<nodeId, [x, y]>]` for
   undo and for redo. It keeps the written `nodeViews` in
   `draggedNodeViewsRef`, so the position effect skips that write only.

`MOVE_NODES` edits persisted before #870 hold one node each,
`[networkId, nodeId, [x, y]]`; `useUndoStack` still replays them.

### Style Re-application (`onStyleModelUpdate`)

When the visual style, the tables or the visual editor properties change, the
renderer re-applies the style to `getViewModel(id)` (the network's first view)
and writes the result back with `ViewModelStore.setComputedView`. It replaces a
view only when its `viewId` matches and appends one otherwise, so
`updateNetworkView` (`src/models/VisualStyleModel/impl/computeViewUtil.ts`)
carries the input view's `viewId` and `type` through. That keeps a network at
one node-link view, and gives that view the current computed `values` that
readers of `getViewModel` (e.g. `useNodeGraphicsSync`) rely on. `renderNetwork`
stores its computed view the same way, but only when the stored view lacks
values for an element (`ViewModelFn.lacksComputedValues`): a view loaded from
IndexedDB, or an element added since the last render. A delete leaves every
remaining element with its values, so its full render writes nothing back.
Replacing the view there re-rendered every view subscriber and cost the mouse
benchmark's node delete about 6 s.

Per-element `values` are not persisted. `serializeNetworkView` writes
them as empty lists, so replacing a stored view through `setComputedView`
skips the `cyNetworkViews` write. A view read back from IndexedDB arrives with
empty values; `ViewModelStore.add` keeps the values the stored view already
holds (`carryComputedValues`). The store freezes each element view and its
`values` Map one level deep before Immer sees them, so Immer's deep freeze
skips the about 20 entries per element.

Before #859 the identity was dropped, and every style or table change appended
a full copy of the view, persisted to `cyNetworkViews` with the rest. Databases
written then may still hold those copies; removing them is tracked in #860.

The effect is the only path for these changes once the network is on screen.
It runs as soon as `renderedRef` names the current network, and skips inputs
identical to `appliedStyleInputsRef` — the ones the render that put the network
on screen already applied in the same commit. It rebuilds the elements and
stylesheet with `createCyElements`, installs the stylesheet, and gives the
elements on screen their new data with `applyCyElementData`, which also removes
keys the new data lacks: a custom graphic the view no longer has, or a value that
moved into a base rule.

Both steps skip what did not change. `cy.style()` restyles every element,
so the effect installs the stylesheet only when its JSON differs from
`appliedStylesheetRef`. `applyCyElementData` writes only the keys whose value
changed, so a one-cell edit restyles the one element it touched.

Each run writes a new view model, which re-runs `onNodePositionAndNodeDeletion`.
That effect moves nodes inside one batch and skips every node already at its
view position, so a style change moves no node.

Before #861 the effect waited on `isViewCreated`, which every full render cleared
and a 1000 ms timer set again, and every style or table change also caused a
full render: `renderNetwork`'s guard read `.length` off the `nodeViews` Record,
which is undefined, so it never matched. Every element was removed and re-added
on each change, and a change made within a second of the previous one was drawn
but never written back.

## Utility Behavior

### `cyjsFactoryUtil.ts`

- **`createCyElements`**
  - Builds the Cytoscape.js nodes, edges and stylesheet that draw a styled `NetworkView`
  - Takes optional `positions` (replace the view's) and `selection` (elements created selected)
  - Moves each value every element of a group shares into a base `node` / `edge` rule, unless
    another rule (such as `node:selected`) reads the same data key. Primitives and arrays of
    primitives (custom graphics layer lists) qualify
  - Draws only bundled edges (`BUNDLED_EDGE_CLASS`: edges sharing their two nodes with another
    edge, in either direction, and self-loops) as `bezier`, every other edge as `straight`. A lone
    `bezier` edge draws the same as a `straight` one, but Cytoscape.js 3.34 looks up its parallel
    edges by scanning every edge of its source node, which around a hub node with thousands of
    edges is quadratic
  - The full app (including the `/embed` route) and the style previews (`renderStylePreview.ts`)
    draw through it
- **`viewToCyData`**
  - One element's data: each view value through its Cytoscape.js transform (node shape names,
    label rotation in radians, `Arrow` → `Triangle` with its fill), then the visual editor
    overrides (node size lock, arrow colour matches edge)

### `cyjsRenderUtil.ts`

- **`createCyjsDataMapper`**
  - One `node[vp]` / `edge[vp]` data rule per visual property, plus the selection, hover and
    custom graphics rules. The custom graphics rules are always present
- **`applyCyElementData`**
  - Gives the elements on screen the data of new element definitions, removing keys the new
    data lacks
  - Writes only changed keys, compared by content (custom graphics are rebuilt as new objects
    on every call), and skips an element with no change

### Custom graphics

`computeView` draws all nine slots (`nodeImageChart1..9`) through
`computeNodeCustomGraphics`
(`src/models/VisualStyleModel/impl/customGraphics/customGraphicsLayers.ts`).

| Slot content                                             | Drawn as                                   |
| -------------------------------------------------------- | ------------------------------------------ |
| First Pie or Ring centred on the node, at most 16 slices | Native `pie-*` properties                  |
| Any other Pie or Ring, Bar, Box, HeatMap, Line chart     | `chartSvg.ts` SVG `background-image` layer |
| Linear and Radial gradient                               | `chartSvg.ts` SVG `background-image` layer |
| Image and SVG image                                      | `background-image` layer                   |

- Layers stack in slot order; a later slot is on top. Layers after the native
  pie's slot are `background-image-containment: over`.
- Each layer property is a JS array in the element data, one entry per layer:
  `background-image`, `-fit`, `-crossorigin`, `-containment`, `-opacity`,
  `background-width`, `-height`, `background-position-x`, `-y`,
  `background-clip`. Arrays are never split at white space.
- `nodeCustomGraphicsSizeSync` (default true) sizes each graphic to the node.
  When false, each graphic is `nodeImageChartSize<n>` square.
  `nodeImageChartPosition<n>` places it by its nine anchors and margins, as
  Desktop's `CustomGraphicsPositionCalculator` does.
- A layer off the node's box draws at a px size and place, unclipped. Its
  overhang becomes `bounds-expansion`, so the viewport and `full` PNG/SVG/PDF
  exports include it.
- When more than `MAX_CHART_NODES` (1,000) nodes have a chart layer, chart
  layers are left out. Nodes without one do not count. Images, gradients and
  the native pie still draw. `onChartsHidden` shows one warning
  per network (`chartLimitWarning.ts`).
- A render hook image (`nodeGraphicsApply.ts`) bypasses the layer lists with
  one layer: `auto` size, `50%` position, zero offset, `node` clip.

### Renderer choice: canvas or WebGL (`cyjsWebgl.ts`)

A network with at least `webglMinElements` nodes and edges draws with Cytoscape.js's WebGL
renderer; a smaller one keeps the canvas renderer.

- `config.json` sets `webglMinElements` to 10,000. Unset or 0 keeps every network on the canvas.
- `usesWebgl(elementCount, minElements, override, wasLarge)` says whether a network should. The
  element count re-reads on every topology version. `useWebglAvailable` then asks the browser,
  once a network needs WebGL. False puts every network on the canvas, whatever the size or debug
  override.
- A new network that waits for its first save does not change the renderer. The probe, the
  context and the shaders make the main thread wait for the GPU: 1.5 to 4 s were measured on a
  busy one, before the network was saved (#1141).
- The choice has hysteresis (`isLargeNetwork`). A network switches to WebGL at
  `webglMinElements` and back to the canvas only below 90% of it (`WEBGL_EXIT_RATIO`). At
  10,000, a WebGL network stays on WebGL down to 9,000 elements. One add and its undo at the
  threshold therefore recreate the instance at most once.
- The band applies to the network shown at the last commit (`lastLargeRef`). A newly shown
  network starts from the plain threshold.
- The renderer is fixed when the instance is created. Crossing the threshold, by switching
  network or by adding or deleting elements, destroys the instance and creates a new one. The
  new instance restores the saved camera and the selection. Effects that run between the
  destroy and `setCy` skip the destroyed instance; the new instance renders the network itself.
- `releaseWebglContext` loses the WebGL context before every destroy, and right after creating
  a canvas instance: Cytoscape.js 3.34 gives every instance created after a WebGL one a WebGL
  canvas it never draws on. A browser keeps about 16 contexts.
- Both renderers turn off `hideEdgesOnViewport` and `textureOnViewport`: edges stay visible and
  each pan or zoom frame redraws the graph instead of moving a blurred cached image.
- WebGL instances skip the `hover` class (see Rendering Flow, step 8).

#### Without WebGL 2

Cytoscape.js 3.34 requests only a `webgl2` context. It throws when the browser returns none or a
shader fails to compile, and nothing in Cytoscape.js handles a lost context. Three paths turn WebGL
off until the page reloads (`disableWebgl`); every open renderer then recreates its instance on the
canvas:

| Path                | Detection                                                                                           | Notice                 |
| ------------------- | --------------------------------------------------------------------------------------------------- | ---------------------- |
| No WebGL 2          | `isWebgl2Supported` probes one detached canvas, once per page, when a network needs WebGL           | none; `logUi.warn`     |
| Construction throws | `createCytoscape` catches it, removes the failed canvases and `_cyreg`, retries with `webgl: false` | none; `logUi.warn`     |
| Context lost        | `watchWebglContextLoss` listens for `webglcontextlost` on the WebGL canvas                          | snackbar warning, once |

- Losses caused by `releaseWebglContext` are ignored: it marks the canvases it releases.
- Cytoscape.js sets the shared `CanvasRenderer.prototype.CANVAS_LAYERS` to 4 before a WebGL
  construction can throw. Every later instance, style thumbnails included, then asks for a
  `webgl2` context on its fourth layer and throws too. The prototype is not exported, so
  `disableWebgl` sets the fourth entry of the shared `CANVAS_TYPES` array to `2d` instead,
  reached through `cytoscape('renderer', 'canvas').prototype`.
- A lost context is not retried: the browser may drop it again, and the canvas renderer draws
  every style.

Why: on the canvas renderer every mouse move and press runs a hit test over every element, about
370 ms at 100,000 elements; WebGL picks in about 10 ms. WebGL draws some styles differently
(Cytoscape.js 3.34): node borders thicker, labels blurred, dashed edges solid, `tee` arrows as
triangles. `performance.md` lists what the screenshots show.

The debug badge's menu › Renderer (`rendererOverride.ts`, `DebugIndicator.tsx`) forces WebGL or
the canvas for every network. The choice applies only while debug mode is on; with debug mode
off every network follows `webglMinElements`, and the stored choice returns when debug mode
does.

Tests:

- `test/playwright/webgl-renderer.spec.ts` (Chromium) lowers `webglMinElements` to 1 through
  `window.__cywebBenchLimits` (`src/boot/benchLimits.ts`) and checks load, hover, select and PNG
  export. It also covers a lost context, a browser with no WebGL 2 (a stubbed `getContext`
  opening a 10,001-element network, then a small one), and a WebGL instance that fails to start.
- `cyjsWebgl.test.ts` covers the renderer choice, the WebGL 2 probe, its cache and when it runs,
  `disableWebgl` and the `CANVAS_TYPES` reset, the `createCytoscape` fallback, and
  `watchWebglContextLoss`.
- `CyjsRenderer.spec.tsx` covers the canvas renderer for a large network without WebGL 2, the
  fallback when the WebGL instance throws, WebGL staying off for later networks, WebGL starting
  only after the first save, and the rebuild and notice after a lost context. jsdom has no WebGL,
  so these tests stub the context.

### Performance

`performance.md` records what each change to the draw path measured
(`scripts/bench-full-app.mjs`).

## Annotation drawing

`annotations/annotationPainter.ts` paints the typed list. Geometry and defaults follow
Cytoscape Desktop (`ding-impl`, package `cyannotator`).

| Type        | Drawn as                                                                                                                                                                                                                                                                                                         |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shape       | All 13 `shapeType` values, including `V`, `DIAMOND`, `CUSTOM`. Name or display name, any case; unknown → rectangle. Fill, `lingrad`/`radgrad`/legacy gradient, border.                                                                                                                                           |
| Text        | Lines split on the two characters `\n` (`\\n` is a literal); left-aligned from `x`,`y`.                                                                                                                                                                                                                          |
| BoundedText | The shape, then a centred block of left-aligned lines.                                                                                                                                                                                                                                                           |
| Image       | The painter loads `imageUrlFromToken(URL)`, so a query's `%3D` reaches the server as `=`. `http(s)` and `data:` URLs load once per URL (`annotationImages.ts`) and repaint when loaded. `file:` URLs and failed loads draw a dashed placeholder with the file name. `opacity`, `brightness`, `contrast`, border. |
| Arrow       | Line from the source's face midpoint to a `targetPoint`, or to the face of a `targetAnnotation` or `targetNode`. Heads 0–8 by ordinal; sizes ×10 (DIAMOND ×5).                                                                                                                                                   |
| Group       | Nothing of its own: members are annotations in the same list. Arrows to a group use the union of its members.                                                                                                                                                                                                    |

- `rotation`: clockwise about the centre of the unrotated box.
- `fontStyle`: bitmask, 1 bold, 2 italic.
- Colors: signed ARGB ints; the alpha byte is the opacity (text opacity included), multiplied by
  `fillOpacity`/`edgeOpacity`. `#RRGGBB` is opaque.
- Legacy `zoom`: divides `width`, `height`, `edgeThickness`, `lineThickness` and `fontSize`.
- Paint order: per canvas, the model's `paintOrder` — descending `z`, ties in
  list order, a missing or non-integer `z` at the back. The hit test and the
  ANNOTATIONS panel use the same order. Unknown types are skipped.
- `targetNode` holds a node centre, not an id. `annotationLayers.ts` draws to the node bound in
  `AnnotationStore.arrowNodes` (the `boundNode` argument of `createAnnotationLayers`), so an arrow
  ending on overlapping nodes reaches the node it was drawn to. An arrow with no binding, or whose
  bound node no longer exists, falls back to the last node whose box holds that point. When a node
  moves, `retargetNodeArrows` rewrites the saved `targetNode` to its new centre.
- An image from a server without CORS headers still draws, and taints the annotation canvas.
  Exports draw a CORS copy where the server allows one (see the export step above).

## Annotation editing

The editor is always on outside a read-only view. There is no Annotate mode: the toolbar toggle and
`AnnotationStore.editing` were removed on 2026-12-03, so a click on an annotation needs no mode first.
A click on an annotation selects it. A click on a node, an edge or empty canvas clears the
annotation selection (`AnnotationStore.selected`, per network, not persisted) and reaches
Cytoscape.

| File                                    | Role                                                                                                                |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `annotations/annotationEditor.ts`       | Mouse handling, the inline text box and the SVG overlay (`data-testid="annotation-edit-overlay"`, `data-selected`). |
| `annotations/annotationEditing.ts`      | Pure geometry: hit test, rubber band, handles, move/resize/rotate field updates.                                    |
| `annotations/useAnnotationEditor.ts`    | Attaches the editor once per Cytoscape instance; holds the context menu anchor and the image dialog point.          |
| `annotations/AnnotationContextMenu.tsx` | Right-click menu: z-order, layer, modify, add arrow, delete.                                                        |
| `src/data/edit/annotationEdits.ts`      | The commands; each records one `SET_ANNOTATIONS` undo entry.                                                        |

Gestures, following Desktop:

| Gesture                                      | Effect                                                                                                                                                                                                                                                                        | Undo label           |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| Click                                        | Selects the front-most annotation under the pointer, raised to its top-level group (by `parent` or the group's `memberUUIDs`). Foreground annotations, then nodes and edges, then background annotations. A click without a drag on one of several selected selects it alone. | —                    |
| Click a node, an edge or empty canvas        | Clears the annotation selection; Cytoscape takes the press.                                                                                                                                                                                                                   | —                    |
| Shift/Ctrl/⌘ + click                         | Toggles it in the selection.                                                                                                                                                                                                                                                  | —                    |
| Shift/Ctrl/⌘ + drag on empty canvas          | Rubber band: adds top-level annotations whose box lies fully inside. Cytoscape's box selection runs on the same drag and selects the nodes and edges inside.                                                                                                                  | —                    |
| Drag a selected annotation                   | Moves the selection; a group's members move once. Arrows are recomputed, not moved.                                                                                                                                                                                           | Move Annotation(s)   |
| Drag a handle                                | Scales the selection from its union box. Shift on a corner keeps the aspect. Text scales `fontSize` by the width factor (int).                                                                                                                                                | Resize Annotation    |
| Drag the rotate handle                       | Rotates the selection about the union centre. The handle (`data-rotate-handle`) is a circle 24 px above the top edge; it shows for one selected annotation or group, not for an arrow.                                                                                        | Rotate Annotation    |
| Ctrl/⌘ + drag a handle                       | Rotates the selection about the union centre, for any number selected.                                                                                                                                                                                                        | Rotate Annotation    |
| Double-click a Text or Bounded Text          | Opens the inline text box on it (see "Inline text box").                                                                                                                                                                                                                      | Modify Annotation    |
| Double-click a shape, image or arrow         | Opens the properties editor.                                                                                                                                                                                                                                                  | —                    |
| Delete / Backspace                           | Removes the selection, a group with its members, and arrows from or to them. A rejected write keeps the selection, and the key deletes no nodes.                                                                                                                              | Remove Annotation(s) |
| Context menu: front, forward, backward, back | Reorders within the canvas; a selected group reorders its members. The selection keeps its relative order; one step stops at the canvas edge.                                                                                                                                 | Reorder Annotations  |
| Context menu: foreground / background layer  | Moves the selection to the front of the other canvas, in the order it painted.                                                                                                                                                                                                | Reorder Annotations  |

- The editor listens on the Cytoscape container in the capture phase. A press on a foreground
  annotation, a selected annotation or a handle stops there, so Cytoscape starts no node drag,
  pan or box select. Other presses pass through: a drag on empty canvas pans, a click on a node
  selects it. A node, edge or label over a background annotation takes the press
  (`findNearestElement` on the Cytoscape renderer).
- A foreground annotation takes the press even over a node: it is drawn over the node.
- An unselected background annotation does not stop the press, so a drag that starts on a large
  background box pans the view. A release within 4 px of the press is a click and selects it;
  Shift/Ctrl/⌘ + click toggles it. Once selected (by that click, the rubber band or the
  ANNOTATIONS tab) it takes presses like a foreground annotation: `hitTest` gets the selection
  as `backgroundAmong`. The right-click menu follows the same rule, so the network context
  menu opens over an unselected background annotation.
- A handle is hit within its drawn 8 px square, so a press inside a small Text box off the
  handles moves it. The rotate handle is hit within 6 px of its centre.
- While annotations are selected, `AnnotationCreateHint` shows the move, rotate and
  Shift/Ctrl/⌘ rubber-band gestures (`data-testid="annotation-selection-hint"`).
- A drag previews on the canvas layers (`setAnnotations` on a copy) and commits once on mouse-up.
- Hit testing and handles use the unrotated box, as Desktop does. `annotationBoxes` in the painter
  measures every annotation the way it is drawn.
- An arrow's box spans its two ends, so a horizontal or vertical arrow has height or width 0.
  `hitTest` grows an arrow's box by half its stroke plus `ARROW_HIT_REACH` (4 screen pixels).
- Undo restores the whole list and clears the selection, as Desktop does.
- The ANNOTATIONS tab of the left pane lists the same annotations by layer and shares the
  selection. Group, ungroup and rename live there. See
  `src/features/AnnotationPanel/AnnotationPanel_docs/AnnotationPanel.md`.

## Annotation creation

New annotations come from the same two places as in Desktop:

- Toolbar: `AddAnnotationButton` (`data-testid="add-annotation-button"`) lists Text, Bounded
  Text, Shape, Image and Arrow. Picking one sets `AnnotationStore.creating`. A second press on
  the button cancels.
- Network context menu on empty canvas: "Add <Type> Annotation" items
  (`data-testid="context-add-annotation-<Type>"`) create at the right-clicked point. The
  annotation context menu adds "Add Arrow Annotation..." from the one selected annotation and
  "Modify Annotation...".

While a create is pending the cursor is a crosshair and `AnnotationCreateHint` shows the prompt
(`data-testid="annotation-create-hint"`). The editor takes every press.

| Type                | Placement                                                                                                                                                                                                                                                                                                                              |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Text                | One click; the click is the top-left corner. The inline text box opens there and the annotation is created when it commits.                                                                                                                                                                                                            |
| Shape, Bounded Text | Placed on release. A drag of 4 px or more on both axes draws the box at the dragged size (the overlay previews it, `data-create-box`); a shorter one is a click and keeps `DEFAULT_SIZE` with the press as the top-left corner. A Shape is created at once; a Bounded Text opens the inline text box in the box.                       |
| Image               | One click, then `AnnotationImageDialog` asks for an `http(s)` or `data:` URL; `imageUrlProblem` names the reason for a refusal. `imageUrlToken` stores `=` and `\|` as `%3D` and `%7C`, which `__Annotations` can hold. The image is centred on the click at its natural pixel size; a failed load gets 100 × 100 and the placeholder. |
| Arrow               | First click on a text, shape or image annotation (not an arrow or group). The overlay draws a line to the pointer. Second click ends on an annotation, else a node centre (`targetNode`), else a point (`targetPoint`).                                                                                                                |

Arrow feedback:

- The prompt reads "Click a text, shape or image to start the arrow".
- The annotation under the pointer that the arrow can start or end on is outlined
  (`data-arrow-candidate` on the overlay).
- A first click on anything else sets `creating.missed`. The hint then adds why nothing
  happened (`data-testid="annotation-create-miss"`, `role="alert"`); the create stays pending.

### Inline text box

`annotationEditor.ts` opens a `<textarea>` over the canvas
(`data-testid="annotation-text-editor"`) for a new Text or Bounded Text and on double-click of an
existing one. It follows pan and zoom and shows the annotation's font family and size.

| Input                 | Effect                                                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Enter                 | Commits.                                                                                                                       |
| Shift+Enter           | Adds a line (stored as the two characters `\n`, as Desktop does).                                                              |
| Esc                   | Cancels. A new annotation is not created; an existing one keeps its text.                                                      |
| Press outside, blur   | Commits.                                                                                                                       |
| Blank text            | Cancels.                                                                                                                       |
| Text with `\|` or `=` | Not stored: `__Annotations` splits on them and Desktop has no escape. The box stays open with `aria-invalid` and a red border. |

- A new annotation is created with its text in one "Create <Type> Annotation" undo entry. The
  box starts with `DEFAULT_TEXT` selected, so typing replaces it.
- An edit of an existing one is one "Modify Annotation" entry (`setAnnotationText`); a name that
  followed the text keeps following it.
- The box stops its key events, so Delete, Ctrl/⌘+A and Ctrl/⌘+Z stay text edits.
  `isCanvasFocused` also reports false while a text field inside the renderer has focus.

### Create rules and the properties editor

- Esc or a right click cancels, and a half-built arrow or a box being dragged is dropped.
  Switching networks cancels.
- A create is one undo entry, "Create <Type> Annotation" (`createAnnotation` in
  `src/data/edit/annotationEdits.ts`). Then the new annotation is selected and the properties
  editor opens.
- A new annotation takes its type's last-used style (`AnnotationStore.lastStyles`), else
  Desktop's editor defaults (`DEFAULT_STYLES` in `src/models/AnnotationModel/impl/create.ts`).
- `AnnotationPropertiesPanel` (`data-testid="annotation-properties"`) edits the one selected
  annotation: name, text, font, style, size, colours, fill, opacities, border, size, arrow heads
  and rotation. A text box writes on blur or Enter, a colour when its picker closes. Each write
  is one "Modify Annotation" undo entry and becomes the type's last-used style. Desktop's
  Appearance tab records no undo step; cw5 records each so undo never skips one.
- With several selected, the panel (`data-annotations` lists the uuids) edits them together.
  Groups are skipped and do not count: one annotation plus a group opens the single form. It shows only the fields every selected type has; name, text, width and
  height are left out, and an arrow with a non-arrow shares nothing
  (`data-testid="annotation-properties-none-shared"`). A field the annotations disagree on
  shows blank or "mixed" and writes nothing until changed. Mixed fills show only the mode; the
  opacity of a mixed arrow colour is hidden, since it is that colour's alpha byte. A commit is
  `modifyAnnotations` (`src/data/edit/annotationEdits.ts`): one "Modify Annotation" entry over
  every target, the style kept once per type. A batch the store rejects writes nothing and
  posts an error message naming the cause.
- The editor opens after a create, a double-click on a shape, image or arrow, and
  "Modify Annotation...", which is enabled for one annotation or several. The editor has no
  form for a group: the menu item is disabled when the one selected is a group, and a
  double-click on a group member selects the group without opening it. While open it follows
  a single click to another annotation. Its × button closes it, and so does any selection
  change to other than one annotation (`AnnotationStore.setSelected`): a click on a node, an
  edge or empty canvas, or a rubber band over several. A later single click then only selects.
- The panel has `role="dialog"`: `NetworkTab` swallows clicks inside an inactive renderer
  except in menus and dialogs.

| File                                                   | Role                                             |
| ------------------------------------------------------ | ------------------------------------------------ |
| `annotations/AnnotationCreateHint.tsx`                 | Create prompt, arrow miss note, selection hint.  |
| `annotations/AnnotationImageDialog.tsx`                | Image URL dialog, URL checks, natural-size load. |
| `annotations/AnnotationPropertiesPanel.tsx`            | Properties editor of the selected annotations.   |
| `NetworkContextMenu.tsx`                               | Empty canvas: add by type, delete the selection. |
| `src/features/FloatingToolBar/AddAnnotationButton.tsx` | Toolbar menu of the five types.                  |

## Design Decisions

### Single Source of Truth for State

- Network topology, view model, and visual style live in global stores
- CyjsRenderer reads from these stores and pushes changes back (positions, selection, viewport)
- Keeps Cytoscape.js in sync with the rest of the application and supports undo/redo

### Separation of Concerns

- React component focuses on orchestration and lifecycle
- Utilities in `cyjsFactoryUtil.ts` and `cyjsRenderUtil.ts` handle data and style transformation
- Annotations are isolated in the `annotations/` subfolder

### Performance Considerations

- Uses **batch operations** (`cy.startBatch` / `cy.endBatch`) when rebuilding graphs
- Style, table and visual editor changes update the elements on screen in place; a topology
  change adds and removes only the changed elements. A full render (remove and re-add every
  element) runs only for a new instance, another network, or the first render after
  late-arriving rows (see "When a full render runs")
- Whether a full render is needed is a constant-time check on `NetworkStore.topologyVersions`,
  never a walk over the elements
- Avoids repeated `fit` calls after the user interacts with the network
- Debouncing is used in several places to limit update frequency (e.g., layout/viewport updates)

### Compatibility Decisions

- Maps unsupported visual properties (e.g., `Arrow` arrow shape) to supported values (`Triangle`)
- Converts degrees to radians for label rotation
- Uses custom data fields for complex properties like label positioning

## Future Improvements

- Refactor the early return before hooks in `CyjsRenderer` (currently a known lint rule violation) by splitting the component into smaller pieces or using conditional rendering wrappers
- Extract complex event-handler logic (selection, dragging) into dedicated hooks to improve testability
- Improve annotation layering and lifecycle management
- Add richer debugging tools for style/view mapping (e.g., dev overlay)
- Consider virtualized rendering or level-of-detail strategies for extremely large networks
