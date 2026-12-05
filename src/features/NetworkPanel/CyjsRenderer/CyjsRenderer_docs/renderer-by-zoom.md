# Renderer by zoom level

Networks of `webglMinElements` (10,000) elements or more draw with WebGL, whatever the zoom.
Zoomed in to 30 nodes, WebGL still shows its limits (Cytoscape.js 3.34):

- every arrowhead is a triangle, so `tee` reads as activation
- dashed edges draw solid
- `pie-*` slices are missing
- image and label textures are soft

This note compares two ways to draw the zoomed-in view with the canvas renderer, and records the measured cost of the first.

## Approach A: recreate the instance at a threshold

The prototype is the debug badge's menu › Renderer › "By zoom" (debug mode only, off by default).
Automatic is unchanged.

- `useZoomRendererSwitch.ts` waits until the viewport has been still for 300 ms with no button held.
- It counts visible elements from the view model: nodes inside `cy.extent()`, plus edges with an end among them.
  A framed load still adding elements does not change the count.
- `nextZoomedIn` (`zoomRenderer.ts`) switches to the canvas below 2,500 visible (¼ of `webglMinElements`).
  It switches back to WebGL from 5,000 (½). The gap keeps a view near one bound from switching back and forth.
- `usesWebgl(..., 'zoom', zoomedIn)` flips `webgl`.
  The instance effect destroys the instance and creates one with the other renderer.
  `renderNetwork` restores the saved camera and adds every element again.
- Each switch sets the User Timing mark `cyweb:renderer-by-zoom:switch`, detail `{ zoomedIn, visible }`.

Costs:

| Cost              | What happens                                                                                                                         |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Switch latency    | 300 ms wait, then a full load of the network. Above 20,000 elements that is the framed load.                                         |
| Visible flash     | The canvas is empty from the destroy to the first frame. A framed load then shows nodes before edges.                                |
| Memory            | One instance at a time. The new one allocates every element again; the old one waits for garbage collection.                         |
| Selection         | Kept: elements are created selected from the view model.                                                                             |
| Drag, box select  | No switch while a button is held. A press during the reload has no element to hit.                                                   |
| Hover             | Lost at the switch. Canvas instances set the `hover` class; WebGL instances do not.                                                  |
| Edge creation     | Its mode is React state, so it survives; the reload re-binds its listeners. Not checked by hand.                                     |
| Interaction speed | The canvas instance holds every element, not the visible ones. Each pointer move hit-tests, and each frame walks, the whole network. |

## Approach B: a canvas instance for the visible subgraph

Not built. A second Cytoscape.js instance, canvas renderer, over the WebGL one, holding only the visible elements.

| Cost           | What happens                                                                                                                                  |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Switch latency | Adding up to 5,000 elements and one draw. Not measured.                                                                                       |
| Visible flash  | None if the overlay shows only after its first frame. WebGL draws underneath until then, and must hide the same elements after, or both draw. |
| Memory         | Two instances: the WebGL one keeps every element, the overlay adds up to 5,000 more and its canvas layers.                                    |
| Selection      | Both instances follow the view model (`syncCySelection`). A selection made in the overlay must reach the store first.                         |
| Drag           | Drags happen in the overlay. Positions must reach the view model, then the WebGL instance.                                                    |
| Hover          | Overlay only. Its hit test covers up to 5,000 elements, not the network.                                                                      |
| Pan and zoom   | Both cameras must move in the same frame. Elements entering the view must join the overlay, so each pan adds and removes elements.            |
| Code           | Every listener, style update, annotation layer and topology update in `CyjsRenderer.tsx` assumes one instance per network.                    |

Approach B avoids approach A's main cost: a canvas hit test over the whole network.
It adds a second source of truth for every interaction.

## Measured

`node scripts/bench-full-app.mjs --headless --gpu --runs 3 --only das-zoom,root-zoom,mouse-zoom [--renderer zoom]`, 2026-12-04, Apple M4, ANGLE on Metal.
Medians of 3 runs; other loop tickets may have shared the machine.

Each scenario loads the network, then:

1. Pans 60 steps and hovers 60 nodes at the loaded zoom.
2. Zooms in 1.25 times per frame, about the node nearest the centre, until under 2,500 elements are visible.
3. Pans and hovers again.
4. Fits the nodes.

Pan and hover columns are the median, over the steps, of the longest task in each step.
0 means no task reached 50 ms.

### Switch, "By zoom"

| Network | Elements | Visible after zoom | Wait | To canvas | Dropped | Longest task | Back to WebGL | Dropped | Longest task |
| ------- | -------- | ------------------ | ---- | --------- | ------- | ------------ | ------------- | ------- | ------------ |
| das     | 12,249   | 2,323              | 285  | 970       | 56      | 747          | 1,114         | 64      | 785          |
| root    | 22,582   | 1,843              | 267  | 2,317     | 78      | 236          | 2,535         | 88      | 371          |
| mouse   | 117,095  | 1,615              | 76   | 16,371    | 690     | 1,158        | 20,804        | 893     | 2,112        |

- "To canvas" and "Back to WebGL" run from the switch mark to the first frame of the new instance with every element.
- Dropped counts frames missed at 60 Hz over that time.
- `mouse`'s wait is short because each zoom frame there takes about 180 ms; the 300 ms wait starts within the last one.
- `root` and `mouse` reload framed (over 20,000 elements): nodes first, edges in releases.

### Pan and hover either side of the threshold

| Network | Renderer when zoomed | Pan, loaded zoom | Hover, loaded zoom | Pan, zoomed | Hover, zoomed |
| ------- | -------------------- | ---------------- | ------------------ | ----------- | ------------- |
| das     | WebGL (Automatic)    | 0                | 0                  | 0           | 0             |
| das     | canvas (By zoom)     | 0                | 0                  | 0           | 80            |
| root    | WebGL (Automatic)    | 0                | 0                  | 0           | 0             |
| root    | canvas (By zoom)     | 0                | 0                  | 98          | 156           |
| mouse   | WebGL (Automatic)    | 182              | 183                | 182         | 182           |
| mouse   | canvas (By zoom)     | 186              | 188                | 506         | 890           |

- The loaded zoom is WebGL in both rows.
- Zoomed in on the canvas, every network is slower than WebGL at the same zoom.
  The canvas instance still holds every element: a hover hit-tests all 117,095 on `mouse`.
- `root`'s zoomed view hovered 6 nodes; the others hovered 55–60.
- WebGL's cost does not change with zoom: about 182 ms per step on `mouse`, about 0 on `das` and `root`.

## Recommendation: drop approach A

- Every switch costs a full load: 1 s on `das`, 2.3 s on `root`, 16–21 s on `mouse`, with the canvas empty or partial meanwhile.
- The canvas it switches to is slower than the WebGL it replaces, at the same zoom, on all three networks.
- The prototype stays in the debug menu for screenshots of styles WebGL cannot draw.
  Removing it is one menu entry, `zoomRenderer.ts` and `useZoomRendererSwitch.ts`.

The threshold rule, for any later attempt, is visible element count, not zoom level.
The same 2,500 count took 6 zoom steps on `das`, 10 on `root` and 9 on `mouse`: density sets it, not zoom.
Canvas below 2,500 visible, WebGL from 5,000.

Approach B is the only one of the two that can be faster than WebGL zoomed in: its hit test covers the overlay's elements.
It is not worth building for speed: WebGL zoomed in costs 0 on `das` and `root`.
It is worth building only if fidelity (arrows, dashes, pies) matters more than one more instance per network.
Fixing those styles in Cytoscape.js's WebGL renderer is the alternative that needs no second instance.
