# Full app performance

How long the full app takes to open and draw a fixed set of NDEx networks.
`scripts/bench-full-app.mjs` measures it against a production build.
Changes to loading or drawing compare against the baseline below.

## How to reproduce

```bash
npx vite build --outDir /tmp/full-bench
node scripts/bench-full-app.mjs --dist /tmp/full-bench --runs 3 --headless
```

- Each row is the median of 3 runs.
- The baseline ran headless Chromium on the author's MacBook, 1400 × 900 viewport.
  Compare a change against a baseline measured the same way: headed and headless numbers differ.
- Each run uses a fresh browser context, so IndexedDB is empty and every network comes from NDEx.
- Networks are public on `dev1.ndexbio.org`. NDEx latency varies between runs; the `fetch` column shows it.
- The script serves the build on port 5504, so a dev server on 5500 can keep running.
- `--only das,root` runs a subset; `--json out.json` writes the medians to a file.

## Metrics

All times in ms, from navigation (or, for `zoom`, `root` and `cytoplasm`, from the scenario's first action).

| Metric    | Meaning                                                                 |
| --------- | ----------------------------------------------------------------------- |
| visible   | Every node is in the Cytoscape.js instance (or the Cell View has drawn) |
| done      | Every edge is in the instance, and a frame has been drawn               |
| settled   | The end of the last long task before 3 s without one                    |
| blocked   | Main-thread time in tasks over 50 ms, up to `settled`                   |
| p95 / max | Frame intervals up to `settled` (for `zoom`: while zooming)             |
| fetch     | First NDEx request start to last NDEx response end                      |

## Scenarios

| Scenario  | Network                                                      | Nodes | Edges  |
| --------- | ------------------------------------------------------------ | ----- | ------ |
| wp1742    | WP1742 TP53 network, with annotations                        | 57    | 34     |
| das       | DNA Damage Association Score                                 | 336   | 11,913 |
| sars2     | BioGRID SARS-CoV-2                                           | 5,781 | 19,488 |
| zoom      | `das`, 20 wheel steps in and 20 out once it has settled      | 336   | 11,913 |
| hierarchy | MuSIC v1 hierarchy, Cell View tab opened                     | 70    | 87     |
| root      | MuSIC v1, root circle clicked                                | 661   | 21,921 |
| cytoplasm | MuSIC v1, "Cytoplasm" clicked after the pointer rests 600 ms | —     | —      |

`sars2` is the largest network the default limits open (`maxEdgeCountThreshold` 20,000).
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
