# Full app performance

How long the full app takes to open and draw a fixed set of NDEx networks.
`scripts/bench-full-app.mjs` measures it against a production build.
Changes to loading or drawing compare against the baseline below.

## How to reproduce

```bash
npx vite build --outDir /tmp/full-bench
node scripts/bench-full-app.mjs --dist /tmp/full-bench --runs 3 --headless
node scripts/bench-full-app.mjs --help   # scenarios and options
```

- Each row is the median of 3 runs.
- The baseline ran headless Chromium on the author's MacBook, 1400 × 900 viewport.
  Compare a change against a baseline measured the same way: headed and headless numbers differ.
- Each run uses a fresh browser context, so IndexedDB is empty and every network comes from NDEx.
- Networks are public on `dev1.ndexbio.org`. NDEx latency varies between runs; the `fetch` column shows it.
- `mouse` does not reach NDEx. The script answers the app's two requests for it (`/v3/networks/<id>` and `/v2/batch/network/summary`) from a fixture.
- The script serves the build on port 5504, so a dev server on 5500 can keep running.
- `--only das,root` runs a subset; `--json out.json` writes the medians to a file.

### The mouse fixture

- File: `test/fixtures/large/52d57bf9-23dc-11e8-b939-0ac135e8bacf.biogrid-mouse.valid.cx2.gz`, 1.8 MB gzipped, 35 MB raw.
- Git ignores `test/fixtures/large/`. The first run that includes `mouse` downloads the network from `www.ndexbio.org` and gzips it there.
- The script fails when the file does not hold 18,630 nodes and 98,465 edges.
  The same id on `dev1.ndexbio.org` is another version: 17,260 nodes, 86,296 edges.
- The network is above `config.json`'s limits, which would skip its layout.
  The script sets `window.__cywebBenchLimits` before the app loads; `src/boot/benchLimits.ts` raises `maxNetworkElementsThreshold` and `maxEdgeCountThreshold` to 200,000 for that page only.
  Nothing in the app sets the property, so users keep the configured limits.

### CPU profile

`--profile` adds one run per scenario after the timed runs, so the profiler does not slow the medians.

- It samples every 1 ms from the scenario's start to its last edit.
- It writes `<scenario>.cpuprofile` to `--profile-dir` (default `$TMPDIR/full-bench-profiles`). Open it in the DevTools Performance panel.
- It prints the 15 functions with the most self time, idle left out.
- A default build is minified, so names are short. Build with `npx vite build --minify false --outDir /tmp/full-bench` and pass `--dist /tmp/full-bench` for readable names; time that build apart from the baseline.

## Metrics

All times in ms, from navigation (or, for `zoom`, `root` and `cytoplasm`, from the scenario's first action).

| Metric    | Meaning                                                                 |
| --------- | ----------------------------------------------------------------------- |
| visible   | Every node is in the Cytoscape.js instance (or the Cell View has drawn) |
| done      | Every edge is in the instance, and a frame has been drawn               |
| settled   | The end of the last long task before 3 s without one                    |
| blocked   | Main-thread time in tasks over 50 ms, up to `settled`                   |
| p95 / max | Frame intervals up to `settled` (for `zoom`: while zooming)             |
| longest   | The longest task up to `settled`                                        |
| fetch     | First NDEx request start to last NDEx response end                      |

### Edits

After the load settles, `sars2` and `mouse` make five edits through `window.CyWebApi`, the first four on the network's first node.
Each time runs from the call to the first Cytoscape.js `render` event after it, or to the end of the last long task, whichever is later.
For `delete` and `add` the first point is the frame after the node leaves or joins the instance.
Before incremental topology updates, a topology change ran `renderNetwork`, whose `cy.removeAllListeners()` dropped a `render` listener.
The script waits 3 s without a long task between edits.

| Edit   | Call                                                                                |
| ------ | ----------------------------------------------------------------------------------- |
| style  | `visualStyle.createDiscreteMapping`: node fill colour on `name`, one value mapped   |
| cell   | `table.setValue`: the node's `name` gains " (edited)", so it leaves the mapping too |
| move   | `viewport.updateNodePositions`: 100 px right and down                               |
| delete | `element.deleteNodes`: the node and its edges                                       |
| add    | `element.createNode`: a new node at (0, 0), not selected                            |

## Scenarios

| Scenario  | Network                                                      | Nodes  | Edges  |
| --------- | ------------------------------------------------------------ | ------ | ------ |
| wp1742    | WP1742 TP53 network, with annotations                        | 57     | 34     |
| das       | DNA Damage Association Score                                 | 336    | 11,913 |
| sars2     | BioGRID SARS-CoV-2                                           | 5,781  | 19,488 |
| mouse     | BioGRID mouse, from the fixture                              | 18,630 | 98,465 |
| zoom      | `das`, 20 wheel steps in and 20 out once it has settled      | 336    | 11,913 |
| drag      | `mouse`, side panel divider dragged 20 steps once settled    | 18,630 | 98,465 |
| pan       | `mouse`, network dragged 60 steps of 8 px once settled       | 18,630 | 98,465 |
| hover     | `mouse`, pointer moved over 60 nodes once settled            | 18,630 | 98,465 |
| hierarchy | MuSIC v1 hierarchy, Cell View tab opened                     | 70     | 87     |
| root      | MuSIC v1, root circle clicked                                | 661    | 21,921 |
| cytoplasm | MuSIC v1, "Cytoplasm" clicked after the pointer rests 600 ms | —      | —      |

`sars2` is the largest network the default limits open (`maxEdgeCountThreshold` 20,000).
`mouse` has 117,095 elements, 4.6 times `sars2`'s 25,269.
For `zoom`, `visible`, `done` and `settled` are the length of the wheel sequence, so the table leaves them out.

## Baseline (`382af6c5`, headless)

| Scenario  | visible | done  | settled | blocked | p95 | max   | fetch |
| --------- | ------- | ----- | ------- | ------- | --- | ----- | ----- |
| wp1742    | 1,284   | 1,322 | 1,322   | 156     | 25  | 92    | 675   |
| das       | 3,526   | 3,968 | 4,076   | 2,674   | 17  | 2,366 | 978   |
| sars2     | 7,832   | 9,697 | 10,350  | 8,703   | 25  | 7,558 | 1,133 |
| zoom      | —       | —     | —       | 149     | 9   | 100   | 0     |
| hierarchy | 1,669   | 1,669 | 1,669   | 315     | 25  | 108   | 1,153 |
| root      | 8,287   | 9,193 | 9,416   | 8,571   | 58  | 5,083 | 564   |
| cytoplasm | 3,140   | 3,145 | 3,145   | 2,280   | 42  | 1,192 | 428   |

## Hierarchy prefetch and Cell View restyle (headless)

Three changes:

- The summary and the network download together.
- A subsystem the pointer rests on for 150 ms downloads before the click.
- A zoom frame restyles the Cell View only when the shown depth changes.

Medians of 3 runs. `root` was rerun with 5 runs: visible 8,639, done 9,571, fetch 635.

| Scenario  | visible | done  | settled | blocked | p95 | max   | fetch |
| --------- | ------- | ----- | ------- | ------- | --- | ----- | ----- |
| hierarchy | 1,325   | 1,325 | 1,325   | 236     | 33  | 100   | 807   |
| root      | 8,548   | 9,439 | 9,745   | 8,609   | 50  | 5,088 | 502   |
| cytoplasm | 2,704   | 2,705 | 2,705   | 2,308   | 75  | 1,157 | 0     |

- `cytoplasm` is 436 ms faster. `fetch` 0 shows the click reused the hover's download.
- `root` is 3–4% slower than the baseline in both runs. Suspected cause: machine load; the baseline commit was not re-measured in the same session.
  The root is not prefetched, and its time is main-thread work (`blocked`) that these changes do not touch.

## Element data built once, shared styles, lone edges straight (headless)

- `createCyElements` (`cyjsFactoryUtil.ts`) builds each element's final data in one pass, and `renderNetwork` adds it with one `cy.add`.
  Before, it added raw data, then `applyViewModel` rewrote every visual property of every element.
- A value every node (or edge) shares moves into the stylesheet's base `node` / `edge` rule.
- The stylesheet goes in before the elements, inside the batch.
  Before, `cy.style()` after `endBatch()` styled every element a second time.
- Only edges sharing their two nodes with another edge, and self-loops, are `bezier`; every other edge is `straight`.
  A `bezier` edge makes Cytoscape.js 3.34 scan every edge of its source node, which is quadratic around a hub node.
- Elements are created selected; the position sync runs in one batch and skips nodes that did not move.

| Scenario  | visible | done  | settled | blocked | p95 | max   | fetch |
| --------- | ------- | ----- | ------- | ------- | --- | ----- | ----- |
| wp1742    | 1,238   | 1,267 | 1,267   | 106     | 17  | 75    | 608   |
| das       | 2,594   | 2,896 | 2,992   | 1,501   | 17  | 1,208 | 895   |
| sars2     | 4,213   | 5,003 | 5,536   | 3,921   | 25  | 2,925 | 1,020 |
| zoom      | —       | —     | —       | 92      | 9   | 92    | 0     |
| hierarchy | 1,538   | 1,538 | 1,538   | 251     | 17  | 83    | 1,058 |
| root      | 5,938   | 6,511 | 6,718   | 5,683   | 50  | 3,050 | 648   |
| cytoplasm | 2,504   | 2,506 | 2,506   | 1,670   | 26  | 1,000 | 395   |

Against the baseline: `done` falls 48% on `sars2` (9.7 s → 5.0 s), 29% on `root` and 27% on `das`; `blocked` falls 55% on `sars2`, 44% on `das` and 34% on `root`.
`das` `done` varied between runs: 2,751 ms (3 runs), 2,896 ms (this table) and 3,165 ms (5 runs, fetch 1,003 ms), that is 31%, 27% and 20% below the baseline.
Its `blocked` stayed between 1,437 and 1,501 ms in all three, so the spread is outside the main thread (NDEx and machine load).

## Baseline with `mouse` and edits (`next` at `391d6edf`, headless)

Medians of 3 runs, `node scripts/bench-full-app.mjs --runs 3 --headless`, 2026-12-03.
Other loop tickets may have shared the machine.

| Scenario  | visible | done   | settled | blocked | p95 | max    | longest | fetch |
| --------- | ------- | ------ | ------- | ------- | --- | ------ | ------- | ----- |
| wp1742    | 959     | 983    | 983     | 51      | 18  | 100    | 51      | 368   |
| das       | 1,994   | 2,299  | 2,392   | 1,351   | 25  | 1,126  | 831     | 581   |
| sars2     | 3,936   | 4,700  | 5,251   | 3,978   | 42  | 3,017  | 2,273   | 739   |
| mouse     | 12,531  | 16,223 | 18,950  | 17,665  | 124 | 12,592 | 8,905   | 571   |
| zoom      | —       | —      | —       | 149     | 9   | 100    | 96      | 0     |
| hierarchy | 1,458   | 1,458  | 1,458   | 262     | 26  | 100    | 75      | 963   |
| root      | 5,940   | 6,517  | 6,724   | 5,712   | 50  | 3,042  | 3,050   | 588   |
| cytoplasm | 2,101   | 2,104  | 2,104   | 1,751   | 67  | 1,017  | 1,023   | 0     |

`mouse` `fetch` is the fixture answered by Playwright, not NDEx.

| Scenario | style  | cell   | move  | delete |
| -------- | ------ | ------ | ----- | ------ |
| sars2    | 3,502  | 4,373  | 1,827 | 5,664  |
| mouse    | 15,230 | 17,630 | 3,528 | 17,738 |

- `mouse` takes 3.5 times `sars2`'s `done` for 4.6 times its elements.
- The longest `mouse` task is 8.9 s; the page does not respond for that long.
- On `mouse`, a one-cell edit (17.6 s) and a node delete (17.7 s) cost about a whole load (`done` 16.2 s).
  The delete runs `renderNetwork`, which removes and re-adds every element.
  Suspected cause for the cell edit: it restyles every element. Not profiled apart from the load.
- A move is the cheapest edit: 3.5 s on `mouse`, 1.8 s on `sars2`.

### Profile of `mouse`

One `--profile` run of `sars2` and `mouse` (minified build), from the start to the last edit: 96.5 s sampled outside idle on `mouse`.
Top self time:

| Self, ms | %    | Function (minified)                     |
| -------- | ---- | --------------------------------------- |
| 18,068   | 18.7 | `(anonymous) types-*.js:7`              |
| 9,865    | 10.2 | `(garbage collector)`                   |
| 5,102    | 5.3  | `_u cytoscape.esm-*.js:4`               |
| 5,101    | 5.3  | `(anonymous) cytoscape.esm-*.js:4`      |
| 4,589    | 4.8  | `(anonymous) cyjsFactoryUtil-*.js:1`    |
| 3,142    | 3.3  | `e.onsuccess types-*.js:7` (IndexedDB)  |
| 2,617    | 2.7  | `Vu.apply cytoscape.esm-*.js:4` (style) |
| 2,432    | 2.5  | `(anonymous) db-*.js:2`                 |

- The `types-*.js` chunk holds the most self time, 18.7%. The function behind it is not identified; a `--minify false` profile names it.
- Garbage collection is 10.2%. Cytoscape.js functions together pass 20%.
- `sars2`: 19.9 s sampled; the same `types-*.js` function leads with 16.2%.

## Changed data keys only, stylesheet only when changed (headless)

- `applyCyElementData` writes only the data keys whose value changed, and skips an unchanged element. An element that only loses keys is restyled explicitly, because Cytoscape.js's `removeData` does not restyle (#1167).
  Before, it wrote every key of every element, and Cytoscape.js restyled them all.
- `onStyleModelUpdate` calls `cy.style()` only when the stylesheet's JSON changed.
  `cy.style()` runs `Style.update()`, which restyles every element; a cell edit rarely changes the stylesheet.

Medians of 3 runs, `node scripts/bench-full-app.mjs --runs 3 --headless --only sars2,mouse`, 2026-12-03.
Percentages compare with "Baseline with `mouse` and edits".

| Scenario | style         | cell          | move  | delete |
| -------- | ------------- | ------------- | ----- | ------ |
| sars2    | 3,268 (−7%)   | 4,279 (−2%)   | 1,716 | 5,251  |
| mouse    | 11,924 (−22%) | 15,331 (−13%) | 4,101 | 18,440 |

With the data change alone (stylesheet still set on every edit), `mouse` measured style 14,470 and cell 17,345.

- The drop is far from c2w's 1.3–1.5 s for a one-key write at 117k elements.
  The effect still runs `applyVisualStyle` and `createCyElements` over every element and persists the whole view model.
  Suspected: that work holds most of the remaining 15 s. Not profiled per edit.
- `move` and `delete` do not run this path; their change is run-to-run spread.

## Framed load, fit from node coordinates (headless)

- Above 20,000 nodes and edges, `renderNetwork` adds no element itself (`framedLoad.ts`).
  It fits the node coordinates, then adds every node, then the edges, in `cy.add` steps of 250.
  A frame spends at least 12 ms and adds at least half the elements already drawn.
  12 ms is a floor, not a ceiling: late frames run for seconds on `mouse`.
  c2w measured 12 ms frames with no growth share at 146.2 s for the whole load, against 20.7 s with it (`docs/spec/renderer.md`, "Load, measured").
- The first `cy.fit()` runs once the last node is in, before any edge. Before, it ran on every element.
- Both scenarios load framed: `sars2` has 25,269 elements.

Medians of 3 runs, `node scripts/bench-full-app.mjs --runs 3 --headless --only sars2,mouse`, 2026-12-03.
Percentages compare with "Baseline with `mouse` and edits".

| Scenario | visible      | done          | settled | blocked | p95   | max   | longest      |
| -------- | ------------ | ------------- | ------- | ------- | ----- | ----- | ------------ |
| sars2    | 2,872 (−27%) | 4,981 (+6%)   | 5,369   | 4,096   | 184   | 750   | 747 (−67%)   |
| mouse    | 7,275 (−42%) | 19,792 (+22%) | 21,288  | 20,069  | 1,141 | 4,025 | 4,017 (−55%) |

| Scenario | style  | cell   | move  | delete | add   |
| -------- | ------ | ------ | ----- | ------ | ----- |
| sars2    | 2,513  | 3,167  | 511   | 3,462  | 1,563 |
| mouse    | 13,350 | 16,346 | 2,821 | 17,529 | 8,994 |

- Every node is on screen 1.1 s sooner on `sars2` and 5.3 s sooner on `mouse`.
- The longest `mouse` task falls from 8.9 s to 4.0 s; `sars2`'s from 2.3 s to 0.75 s.
- `done` rises 3.6 s on `mouse`: Cytoscape.js redraws every element after each frame that adds some.
  c2w measured the same trade (`docs/spec/renderer.md`, "Load, measured").
- `p95` rises because the load now spans many long frames instead of one task. A frame still runs past 50 ms.
- The edits are not compared: the baseline predates incremental topology updates, which changed `delete` and `add`.

## Edges added without redraws (headless)

Framed-load frames grew because each notified `cy.add` made Cytoscape.js re-sort (`getCachedZSortedEles`) and redraw every element in the next frame.
The framed load now holds those redraws until the last edge is in. `LOAD_GROWTH` is gone.

Medians of 3 runs, `node scripts/bench-full-app.mjs --runs 3 --headless --only sars2,mouse`, 2026-12-03.
Each row is one option tried, in order.

| Option                                                    | Scenario | visible | done   | settled | blocked | p95 | max   | longest |
| --------------------------------------------------------- | -------- | ------- | ------ | ------- | ------- | --- | ----- | ------- |
| (a) edges hidden by a `display: none` class, shown at end | sars2    | 2,812   | 8,131  | 8,493   | 6,909   | 174 | 1,492 | 1,493   |
|                                                           | mouse    | 7,235   | 55,061 | 57,388  | 55,980  | 533 | 8,267 | 8,263   |
| (c) renderer not notified; per step style and endpoints   | sars2    | 2,541   | 5,209  | 5,428   | 2,433   | 41  | 817   | 526     |
|                                                           | mouse    | 7,295   | 22,129 | 23,583  | 11,667  | 50  | 2,033 | 2,040   |
| (c), edge frames as tasks                                 | sars2    | 2,922   | 5,266  | 5,444   | 2,250   | 25  | 767   | 488     |
|                                                           | mouse    | 7,220   | 21,715 | 23,144  | 11,254  | 43  | 2,042 | 2,013   |
| (c), tasks, per step style only (kept)                    | sars2    | 2,514   | 4,928  | 5,105   | 2,248   | 50  | 792   | 497     |
|                                                           | mouse    | 7,193   | 19,830 | 21,154  | 11,113  | 58  | 2,108 | 2,036   |

| Scenario | style  | cell   | move  | delete | add   |
| -------- | ------ | ------ | ----- | ------ | ----- |
| sars2    | 2,367  | 2,957  | 463   | 3,177  | 1,388 |
| mouse    | 12,528 | 15,039 | 2,625 | 16,581 | 8,304 |

Against the framed-load row, the kept option on `mouse`: longest 4,017 → 2,036 (−49%), p95 1,141 → 58, `done` 19,792 → 19,830 (+0.2%, within run spread).

- (a) A hidden edge is still in the sorted list, so every frame re-sorts and walks all elements. Removing the class restyles every edge in one 8.3 s task.
- (b) `cy.startBatch()` across frames was not built. A batch also holds `viewport` and `select` notifications, so pan, zoom and selection would not redraw during the load. Not measured.
- (c) `cy.notifications(false)` around each edge `cy.add`, then one `cy.notify('add')`. The renderer keeps its sorted list of nodes, so it draws and hit-tests the nodes only.
- Endpoints computed per step (`recalculateRenderedStyle`) were wasted: an added edge marks its nodes changed, so the first draw recomputes every edge of those nodes.
- Edge frames run as `MessageChannel` tasks: they draw nothing, so they need not wait for an animation frame.
- `blocked` stays near 11 s on `mouse`: edge tasks still run past 50 ms. Suspected: the step itself or the progress bar's React render per frame. Not profiled.
- The last task (about 2 s on `mouse`) is the first draw of every edge: endpoints, sort and paint.

## Edges drawn during the load (headless GPU)

Holding every edge until the last one is in showed no edge until the end of the load.
The framed load now draws the first `STREAMED_EDGES` edges as it adds them (notified steps in animation frames), then holds the rest for one draw at the end (`framedLoad.ts`).
`edges` is the new bench metric: the User Timing mark `cyweb:framed-load:edges-shown`, set by the first frame that draws edges.

Medians of 3 runs, 2026-12-04, Apple M4, other runs possibly sharing the machine.
Scenarios `sars2` and `mouse` in headless Chromium with the GPU, streamed-edge threshold `<n>`.
Canvas rows set `webglMinElements` to 0; WebGL rows set it to 10,000.
Row 0 holds every edge (the edges-without-redraws behaviour), measured in the same session.
Percentages compare `done` with row 0 of the same renderer.

| Renderer | Streamed | Scenario | edges  | done          | longest | p95 | blocked |
| -------- | -------- | -------- | ------ | ------------- | ------- | --- | ------- |
| canvas   | 0        | sars2    | 4,560  | 4,916         | 500     | 59  | 2,243   |
|          |          | mouse    | 18,349 | 20,141        | 2,051   | 59  | 10,950  |
| canvas   | 2,000    | sars2    | 2,685  | 5,055 (+3%)   | 480     | 75  | 2,489   |
|          | (kept)   | mouse    | 7,245  | 19,831 (−2%)  | 1,996   | 59  | 10,877  |
| canvas   | 5,000    | sars2    | 2,747  | 5,469 (+11%)  | 456     | 133 | 2,985   |
|          |          | mouse    | 7,157  | 20,353 (+1%)  | 2,054   | 67  | 11,617  |
| canvas   | 20,000   | sars2    | 2,636  | 7,871 (+60%)  | 474     | 225 | 6,595   |
|          |          | mouse    | 7,107  | 23,628 (+17%) | 1,988   | 350 | 15,316  |
| WebGL    | 0        | sars2    | 4,390  | 4,493         | 471     | 42  | 1,673   |
|          |          | mouse    | 17,912 | 18,462        | 1,994   | 58  | 7,851   |
| WebGL    | 5,000    | sars2    | 2,347  | 4,532 (+1%)   | 457     | 84  | 2,139   |
|          | (kept)   | mouse    | 6,932  | 19,010 (+3%)  | 2,012   | 60  | 8,660   |
| WebGL    | 20,000   | sars2    | 2,591  | 5,460 (+22%)  | 469     | 117 | 4,108   |
|          |          | mouse    | 7,187  | 19,701 (+7%)  | 2,015   | 216 | 10,779  |

- Any threshold above 0 draws the first edges with the last nodes: about 2.0 s sooner on `sars2` and 11 s sooner on `mouse`.
  The threshold sets how many edges appear before the hold, not when the first appear.
- The rule kept the largest threshold whose `done` and `longest` stay within 10% of row 0 on both networks: 2,000 on the canvas, 5,000 on WebGL.
- Each streamed frame redraws every element already drawn, so `done` and `p95` grow with the threshold. `sars2` pays first: it holds 19,488 edges, so 20,000 streams all of them.
- `longest` does not change: it is the final draw of the held edges (about 2 s on `mouse`), or a node frame.
- Canvas at 5,000 missed the rule by 1 point on `sars2` (+11%); the difference from 2,000 may be run-to-run spread. Not re-measured.

## Held edges released in steps (headless GPU)

The framed load released every held edge in one draw after the last edge, so large networks showed a jump from `STREAMED_EDGES` edges to all of them.
It now releases held edges at the points of a schedule: `framedLoadEdgeReleases` in config.json, default `EDGE_RELEASES` (`framedLoad.ts`).
The default is `[0.25, 0.5]`: releases at 25% and 50% of the edges, then the rest at the last edge.

Bench metrics added: `releases` (count), `relMax` (longest frame of a release), `jump` (largest share of the edges one release shows), `gap` (longest time between two edge steps), `dropped` (frames dropped before `done`).
`jump` counts from the streamed edges; the "one release" canvas row was measured before that change, so its `jump` reads 100 (about 90 on `sars2` and 98 on `mouse` when counted from the streamed edges).

Medians of 3 runs, 2026-12-04, Apple M4. Scenarios `sars2` and `mouse` in headless Chromium with the GPU.
Canvas rows set `webglMinElements` to 0. Percentages compare `done` with the "one release" row.

| Renderer | Schedule        | Scenario | done           | releases | relMax | jump | gap    | dropped |
| -------- | --------------- | -------- | -------------- | -------- | ------ | ---- | ------ | ------- |
| canvas   | one release     | sars2    | 5,291          | 1        | 350    | 100  | 2,427  | 161     |
|          |                 | mouse    | 20,320         | 1        | 1,742  | 100  | 11,407 | 886     |
| canvas   | ⅓, ⅔            | sars2    | 5,529 (+4.5%)  | 3        | 266    | 33   | 1,235  | 183     |
|          |                 | mouse    | 22,279 (+9.6%) | 3        | 1,300  | 33   | 5,150  | 986     |
| canvas   | 25%, 50% (kept) | sars2    | 5,374 (+1.6%)  | 3        | 283    | 50   | 1,068  | 176     |
|          |                 | mouse    | 21,589 (+6.2%) | 3        | 1,434  | 50   | 6,412  | 957     |
| canvas   | every 2,000 ms  | sars2    | 5,144 (−2.8%)  | 1        | 350    | 90   | 2,136  | 162     |
|          |                 | mouse    | 26,204 (+29%)  | 9        | 1,126  | 19   | 2,488  | 1,231   |
| WebGL    | one release     | sars2    | 4,791          | 1        | 108    | 74   | 2,172  | 148     |
|          |                 | mouse    | 18,265         | 1        | 542    | 95   | 11,031 | 760     |

- Kept: 25%, 50%. It has the smallest `done` cost of the schedules that release in steps (+1.6% `sars2`, +6.2% `mouse`), within the 10% limit.
  Even thirds give a smaller `jump` (33 vs 50) but cost +9.6% on `mouse`, at the limit.
- Every 2,000 ms gives the most even progression on `mouse` but costs +29%; on `sars2` the load ends before the first interval, so it releases once.
- Each release redraws every element drawn, so later releases cost more: `relMax` is the last release on every row.
- WebGL was measured for the one-release schedule only. The stepped WebGL schedules are not measured; the default applies to both renderers.

## Interconnect subsystems open on Cell View positions (headless)

- `applyCpLayout` matches a protein ring to a node by member id when no name matches.
  MuSIC's members are numeric ids, so before this every root node got (0, 0).
- `SubNetworkPanel` skips the preferred layout (G6 gForce) when the Cell View positions cover every node.
  The full-canvas "Applying layout..." overlay no longer shows; the framed-load card shows edge progress.

Medians of 3 runs, `node scripts/bench-full-app.mjs --runs 3 --headless`, 2026-12-03.
"Before" is the same build with the preferred layout forced on (`--only root`); "after" ran `--only root,mouse`.

| Scenario      | visible      | done         | settled | blocked      | p95 | max   | longest    | fetch |
| ------------- | ------------ | ------------ | ------- | ------------ | --- | ----- | ---------- | ----- |
| root (before) | 4,511        | 6,652        | 6,900   | 4,252        | 50  | 3,050 | 3,057      | 592   |
| root (after)  | 1,348 (−70%) | 3,524 (−47%) | 3,763   | 1,158 (−73%) | 50  | 433   | 403 (−87%) | 517   |
| mouse (after) | 7,574        | 20,770       | 22,038  | 11,515       | 58  | 2,126 | 2,093      | 575   |

| Scenario | style  | cell   | move  | delete | add   |
| -------- | ------ | ------ | ----- | ------ | ----- |
| mouse    | 12,277 | 15,365 | 2,511 | 16,802 | 8,789 |

- `root` draws its nodes 3.2 s sooner; the 3 s gForce task is gone.
- `mouse` loads no hierarchy, so this change does not run on it.
  Against the edges-without-redraws kept row, `done` is 19,830 → 20,770 (+4.7%) and `longest` 2,036 → 2,093. Suspected cause: run-to-run spread; not re-measured.

## Sub Network Viewer loading stages (headless)

`SubNetworkPanel` records each stage of opening a subnetwork as a User Timing measure, `subnetwork:<stage>` (`measureSubnetworkStage.ts`).
The bench adds them to the `root` and `cytoplasm` rows. They show in the DevTools Performance panel's Timings track.

| Stage     | Measures                                                                       |
| --------- | ------------------------------------------------------------------------------ |
| query     | `queryFn`: token, download and CX2 conversion                                  |
| download  | NDEx response, or the wait on the hover's download                             |
| convert   | `getCyNetworkFromCx2`: validation and conversion                               |
| prepare   | Pipeline start to the Cell View positions request: filter aspect, store writes |
| worker    | Cell View positions request to its answer, worker start and messages included  |
| compute   | `applyCpLayout` inside the worker                                              |
| positions | Before only: positions copied in batches, view model and style added           |
| layout    | The preferred layout, when Cell View positions miss a node                     |
| pipeline  | Fetched data to `setQueryNetworkId`                                            |
| ready     | Scenario start (the click) to the end of `pipeline`                            |

Medians of 3 runs, `node scripts/bench-full-app.mjs --runs 3 --headless --only root,cytoplasm`, 2026-12-03.
"Before" is the Cell View positions code with the measures added.

| Scenario         | visible | done  | settled | blocked | p95 | max | longest | fetch |
| ---------------- | ------- | ----- | ------- | ------- | --- | --- | ------- | ----- |
| root (before)    | 1,459   | 3,685 | 3,952   | 1,196   | 42  | 459 | 429     | 638   |
| root (after)     | 1,267   | 3,502 | 3,751   | 1,229   | 58  | 450 | 409     | 566   |
| cytoplasm (bef.) | 1,188   | 1,196 | 1,196   | 763     | 50  | 667 | 519     | 0     |
| cytoplasm (aft.) | 1,127   | 1,129 | 1,129   | 840     | 83  | 692 | 543     | 0     |

| Stage (root)    | Before | After |
| --------------- | ------ | ----- |
| query           | 725    | 663   |
| download        | 650    | 580   |
| convert         | 68     | 64    |
| prepare         | 78     | 13    |
| worker          | 173    | 21    |
| compute         | 155    | 3     |
| positions       | 54     | —     |
| pipeline        | 317    | 80    |
| ready           | 1,059  | 791   |
| ready → visible | 400    | 476   |

Where root's click-to-visible time went before:

- Download, 650 ms: NDEx. Not changed here; the root is not prefetched on hover (`HierarchyViewer.md`).
- `applyCpLayout`, 155 ms in the worker: it scanned every leaf of the root for each of 661 nodes, splitting each leaf id every time.
  It now indexes the leaves by name once: 3 ms.
- Yields and progress, about 130 ms: `prepare` (78) and `positions` (54) were nearly all `setTimeout(0)` yields and renders of the progress message, about 8 yields plus one per 100 positions.
  They are gone; the pipeline's main-thread work between awaits is a few ms.
- Worker start and messages, 18 ms (`worker` − `compute`). One worker per panel now starts on mount, so it loads during the first download.
- The 200 ms progress interval only re-rendered the message. It is gone with the message.
- From `ready` to `visible`, 400–476 ms: the renderer mounts Cytoscape.js and adds the nodes (the framed load). Not changed here.

Against the kept rows: root `visible` 1,348 (Cell View positions) → 1,267 (−6%), `longest` 403 → 409.
Cytoplasm `visible` 2,101 (`next` at `391d6edf`) → 1,127 (−46%), `longest` 1,023 → 543.

- Cytoplasm ran G6 gForce, about 1 s, before this change. `getCpViewModel` read the Cell View model's id from state an effect set after mount. The hover's download let the data arrive first, so `applyCpLayout` got no model, placed none of the 379 nodes, and the preferred layout ran.
  The panel now reads the model from the store when it registers the subnetwork.
- In the "before" row that gForce ran after `pipeline` ended and outside `blocked`: suspected to finish after `done`, moving nodes already drawn. Not confirmed.
- What remains of cytoplasm's ~980 ms after `ready` is Cytoscape.js element creation, style and first draw (CPU profile, one run).
- `p95` and cytoplasm's `blocked` rose (42 → 58, 763 → 840). Not investigated.

## Visibility check from node positions (headless)

After each nodeViews change, `onNodePositionAndNodeDeletion` checks that the graph is still in the viewport.
It called `cy.elements().boundingBox()`; a profile of `mouse` put 6.0–6.4 s of each style, cell and delete edit there.
`isGraphVisible` now takes the extent of the view model's node positions (`positionExtent`).
The check runs only when a node moved or was removed, so a style or cell edit skips it.
Its `nodeMargin` pad reads each node's size and font size once, with no label measurement.
The fit is `fitAfterPositionSync` (`networkFit.ts`).
With no saved viewport, a network of `FRAMED_LOAD_MIN_ELEMENTS` elements or fewer fits with `fitNetwork`, counting node sizes and labels.
A network opened empty keeps its camera instead, and saves it, while every node is in frame: a fit would zoom the first created node to fill the canvas (#1102).
A larger network with no saved viewport fits with `fitToPositions`, measuring no element.
With a saved viewport, `fitToPositions` runs only when moved nodes left the frame.
`fitToPositions` falls back to `fitNetwork` for one node or a canvas below the padding.

Medians of 3 runs, `node scripts/bench-full-app.mjs --runs 3 --headless --only mouse`, 2026-12-03.
"Before" is the Cell View positions `mouse (after)` row.

| Scenario       | visible | done   | settled | blocked | p95 | max   | longest | fetch |
| -------------- | ------- | ------ | ------- | ------- | --- | ----- | ------- | ----- |
| mouse (before) | 7,574   | 20,770 | 22,038  | 11,515  | 58  | 2,126 | 2,093   | 575   |
| mouse (after)  | 7,195   | 21,015 | 22,433  | 11,717  | 58  | 2,292 | 2,229   | 608   |

| Scenario       | style  | cell   | move  | delete | add   |
| -------------- | ------ | ------ | ----- | ------ | ----- |
| mouse (before) | 12,277 | 15,365 | 2,511 | 16,802 | 8,789 |
| mouse (after)  | 13,363 | 17,167 | 2,579 | 19,157 | 8,786 |

- The edits did not get faster: style +1.1 s, cell +1.8 s, delete +2.4 s. The ticket's target was −4 s each.
- Suspected cause: the 6 s was Cytoscape.js's deferred restyle, not the measurement.
  `boundingBox()` calls `recalculateRenderedStyle` on every dirty element.
  Without it, the next draw does the same work in `updateEleCalcs` (`cleanStyle`, then `recalculateRenderedStyle`, in `cytoscape.esm.mjs`).
  The bench times an edit to the end of its last long task, so the cost moves and still counts. Not confirmed by a profile.
- The rise may be run-to-run spread; "before" and "after" ran in different sessions. Not re-measured.
- Restyling fewer elements per edit is the lever, not skipping the measurement.

## Fits measure the nodes only (headless)

The load fit, the layout fit, the edit fallback and the framed-load refit call `cy.fit(cy.nodes())`.
Before, `cy.fit()` measured every element. DAS has 11,913 edges between 336 nodes, mostly parallel beziers, so the fit computed every curve.
Node sizes and labels still count; edges and their curves do not.

Medians of 3 runs, `node scripts/bench-full-app.mjs --runs 3 --headless --only wp1742,das --shots dir`, 2026-12-03.
`fit` is a temporary `performance.measure` around the load fit in `renderNetwork`, removed after the runs.

| Scenario        | visible | done  | settled | blocked | longest | fit |
| --------------- | ------- | ----- | ------- | ------- | ------- | --- |
| wp1742 (before) | 922     | 946   | 946     | 53      | 53      | 25  |
| wp1742 (after)  | 918     | 947   | 947     | 0       | 0       | 17  |
| das (before)    | 1,941   | 2,230 | 2,326   | 1,351   | 859     | 612 |
| das (after)     | 1,352   | 2,094 | 2,319   | 1,402   | 737     | 75  |

- The das fit fell from 612 to 75 ms, not the 50 ms the ticket asked for.
  A second run timed `cy.nodes().boundingBox()` alone at 74 ms, and the fit after it at 4 ms.
  The 74 ms is the first measure of the 336 nodes and their labels. The first draw needs the same values, so skipping it would move the cost, not remove it.
- `visible` fell 589 ms and `longest` 122 ms. `done` fell 136 ms: the edge curves the fit no longer computes are computed by the first draw.
- Screenshots of das and wp1742 after load are identical before and after. No self-loop or outer curve is clipped in either.

### Position fits on a canvas not laid out

`fitToPositions` (used by `fitToNodePositions`) sets the viewport itself, so the `cy.fit()` wrapper in `useCenterAnchoredResize` never saw it.
On a canvas below `MIN_FIT_SIZE` it now records a redo through `recordFit`, the same rule as `cy.fit()`.
The first resize to a laid-out size redoes it from the same positions, unless the camera moved since.
The framed-load refit after the last node skips while that redo is pending, so the redo measures no element.
`viewportTrace` records position fits as cause `fit` (`traceAsFit`).

## Divider drag

`node scripts/bench-full-app.mjs --only drag --runs 2`, headed, 2026-12-03. The `drag` scenario loads the mouse fixture (117k elements), then drags the divider between the side panel and the main pane 20 steps of 8 px.
`stepMax` and `stepMedian` are the longest task per step; `total` is the whole drag.

| Build             | stepMedian | stepMax | total  | blocked |
| ----------------- | ---------- | ------- | ------ | ------- |
| before (headed)   | 1,032      | 1,326   | 41,413 | 41,021  |
| before (headless) | 1,396      | 1,605   | 55,894 | 55,495  |
| after (headed)    | 1,147      | 1,288   | 24,600 | 23,006  |

- Each step drew the graph twice. The hook's `ResizeObserver` resized and drew synchronously.
  100 ms later Cytoscape.js's own debounced resize (`ResizeObserver`, window `resize`, container `MutationObserver`) ran `cy.resize()` again at the same size.
  Its `resize` notification marks every element for redraw, about 1 s at 117k elements.
- `centerAnchoredResize` now re-reads the size (`invalidateSize`) and returns early when it is unchanged and no fit waits to be redone.
  It still refreshes the container's page position (`invalidateContainerClientCoordsCache`) for pointer events.
- `total` fell 41 % (41.4 → 24.6 s). One draw per step remains, about 1.1 s.
  A CPU profile of the drag puts 34 % of the time in `boundingBox` self time, called per element while drawing.
  A coalescing of resize work per animation frame cannot cut a single 1 s draw. Drawing a texture of the viewport during the drag is the remaining lever. Not tried.
- Clearing the render loop's `requestedFrame` after the synchronous draw was tried and measured no gain: the loop's second pass finds no dirty layer. Reverted.

## WebGL from 10,000 elements, hover without React state (headless GPU)

`config.json` sets `webglMinElements` to 10,000, so `das` (12,249 elements), `root` (22,582) and `mouse` (117,095) draw with WebGL.
Hover listeners set the `hover` class themselves; the `hoveredElement` state and its effect are gone.

Medians of 3 runs, 2026-12-03, Apple M4, headless Chromium with the GPU.
Canvas rows set `webglMinElements` to 0.
The GPU run uses full Chromium with ANGLE on Metal. Plain headless Chromium draws WebGL in SwiftShader: a first try measured 3,902 ms per pan step and 5,123 ms per hover step, numbers no user sees.

| Scenario | Renderer              | stepMedian | stepMax | total  | blocked |
| -------- | --------------------- | ---------- | ------- | ------ | ------- |
| pan      | canvas                | 0          | 859     | 2,361  | 4,548   |
| pan      | WebGL                 | 187        | 224     | 12,537 | 11,716  |
| hover    | canvas                | 1,423      | 1,795   | 87,725 | 86,519  |
| hover    | WebGL, hover class    | 340        | 422     | 21,406 | 20,605  |
| hover    | WebGL, no hover class | 189        | 265     | 12,167 | 11,333  |

| Scenario | Renderer | visible | done  | settled | blocked | longest |
| -------- | -------- | ------- | ----- | ------- | ------- | ------- |
| das      | canvas   | 1,586   | 2,330 | 2,457   | 1,319   | 730     |
| das      | WebGL    | 1,692   | 2,327 | 2,327   | 1,175   | 624     |
| root     | canvas   | 1,212   | 3,317 | 3,535   | 1,038   | 375     |
| root     | WebGL    | 1,318   | 3,148 | 3,148   | 565     | 364     |

- Hover improves 7.5 times: 1,423 ms per change on the canvas, 189 ms on WebGL.
  On the canvas each pointer move runs the hit test over every element and the class redraws every element.
- With the hover class, a WebGL hover still cost 340 ms per change, over the 50 ms budget.
  WebGL instances therefore get no hover class. Edge creation mode still marks a valid target with `edge-creation-target`.
- 189 ms remains per pointer move on WebGL without any class change: every move draws a WebGL frame of the 117k elements (edge lines and arrows).
- Pan regresses in this benchmark: the canvas pans a cached texture (`textureOnViewport`), median step 0 ms, 2.4 s for 60 steps; WebGL draws a frame per step, 187 ms, 12.5 s.
  The canvas pays its hit test once, at the press (`stepMax` 859 ms). Suspected: the stutter seen on the canvas comes from pointer moves without a button (hover hit tests), not from the drag itself. Not reproduced in this scenario.
- `das` load is no worse: `done` 2,330 → 2,327 ms, `visible` +106 ms. `root` `done` falls 169 ms and `blocked` halves.
- `mouse` (1 run each, for screenshots): `done` 20,683 ms canvas, 19,363 ms WebGL.

### Screenshots

Screenshots after load, canvas and WebGL: `das.png`, `root.png` (whole page: MuSIC v1 Cell View and Sub Network Viewer), `mouse.png`.

- `das`: WebGL draws node borders black and thicker; label text is smaller and blurred. Edges are thinner and look dotted where the canvas draws solid grey lines.
- `root`: edges in the Sub Network Viewer turn from smooth translucent purple into speckled dots; node labels at this zoom are near invisible on both.
- `mouse`: the canvas shows a smooth grey cloud with visible hubs; WebGL shows a grainy noise texture, hubs hard to see.
- Dashed edges and `tee` arrows do not occur in these three networks at this zoom; Cytoscape.js 3.34 WebGL draws dashed edges solid and `tee` arrows as triangles.

### Annotations

`CyjsRenderer.spec.tsx` paints a shape annotation on a WebGL instance. The annotation layers are separate canvases created by `createAnnotationLayers`, so drawing and editing do not depend on the renderer. Editing on WebGL was not checked by hand.

### Pan with edges shown and no cached image

`hideEdgesOnViewport` and `textureOnViewport` are off on both renderers. Pan drag of 60 steps on das (12,249 elements, the canvas case just over the WebGL threshold), dev build, headless with GPU, DPR 2, one run:

| Renderer | drag took (1.5 s of input) | frames over 50 ms | longest frame | long tasks |
| -------- | -------------------------- | ----------------- | ------------- | ---------- |
| canvas   | 2,504 ms                   | 7                 | 284 ms        | 641 ms     |
| WebGL    | 2,467 ms                   | 1                 | 66 ms         | 0 ms       |

A canvas network just under 10,000 elements pans with a few dropped frames. Networks of 10,000+ take WebGL.
