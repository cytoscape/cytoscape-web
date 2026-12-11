# Render parity

Tools that measure how far two renders of the same network differ: Cytoscape
Desktop against Cytoscape Web, or Web against Web.

## `diff-png.mjs`

Compares two PNGs and prints a JSON summary. Zero dependencies: the PNG codec
uses `node:zlib`. It decodes every non-interlaced color type and bit depth.

```bash
node scripts/render-parity/diff-png.mjs desktop.png web.png \
  --bg '#f5f5f5' --rois rois.json --out out/
```

### Pipeline

1. Composite each image onto its background (`--bg`, or `--bg-a` / `--bg-b`).
   A transparent export and an opaque one then compare equal.
2. Trim each image to its ink box. Ink is any pixel more than
   `--ink-threshold` (24) from the background in some channel.
3. Scale both ink boxes to the same longest side (bilinear), capped by
   `--max-size` (1024). Center them on one canvas with `--pad` (8) px of
   background on every side.
4. Shift B by every (dx, dy) within `--max-shift` (4) px. Keep the shift with
   the lowest mean absolute luminance error; ties go to the smaller shift.
5. Score the aligned pair.
6. With `--out`, write `summary.json`, `side-by-side.png` (A, gap, B) and
   `diff.png` (red: diff, amber: anti-aliasing, gray: A faded).

### Summary fields

| Field                  | Meaning                                                                       |
| ---------------------- | ----------------------------------------------------------------------------- |
| `width`, `height`      | Normalized canvas size                                                        |
| `inkBox.a`, `inkBox.b` | Ink box in each input, `null` when the image is blank                         |
| `scale.a`, `scale.b`   | Resample factor applied to each input                                         |
| `shift`                | (dx, dy) applied to B                                                         |
| `ssim`                 | Mean SSIM over 8x8 luminance windows, stride 4. 1 is identical                |
| `pixelDiffRatio`       | Diff pixels / all canvas pixels                                               |
| `inkDiffRatio`         | Diff pixels / pixels that are ink in A or B                                   |
| `inkIoU`               | Ink in both / ink in either. 1 when neither has ink                           |
| `inkAspectRatio`       | Ink box width / height of each input, and `delta = abs(a - b) / max(a, b)`    |
| `rois`                 | Per-region `ssim`, `pixelDiffRatio`, `inkDiffRatio`, `inkIoU` and pixel `box` |
| `worstRoi`             | Name of the region with the lowest SSIM                                       |

A pixel is a diff when some channel differs by more than `--threshold` (32)
and the difference is not anti-aliasing. It is anti-aliasing when each side's
color lies, per channel, within the range of the other side's 3x3 block
(widened by the threshold). That accepts a 1 px move of an edge and the blends
drawn across it. It rejects a missing 1 px line and a fill color change.

### Regions of interest

`--rois` takes a JSON array, or an object with a `rois` array. Coordinates are
fractions (0–1) of the normalized canvas:

```json
[{ "name": "legend", "x": 0.5, "y": 0, "width": 0.5, "height": 0.25 }]
```

### Exit codes

| Code | Meaning                         |
| ---- | ------------------------------- |
| 0    | Summary printed                 |
| 1    | Unreadable input or bad options |
| 2    | Wrong number of files           |

## Fixtures

`test/fixtures/render-parity/manifest.json` lists 18 starter fixtures. Each
entry has `id`, `group`, repo-relative `file`, `source` and `background` (the
fixture's default `NETWORK_BACKGROUND_COLOR`).

| Group        | Count | Files                                                                                        |
| ------------ | ----- | -------------------------------------------------------------------------------------------- |
| `style`      | 6     | Copies of `cx2/tools/viewer/demos/*.cx2`                                                     |
| `synthetic`  | 4     | `node-shapes-borders`, `edge-arrows-curves-bends`, `zorder-background`, `gradient-positions` |
| `annotation` | 8     | `test/fixtures/annotations/*.valid.cx2`                                                      |

`build-fixtures.mjs` writes the synthetic grids and the manifest:

```bash
node scripts/render-parity/build-fixtures.mjs                    # grids + manifest
node scripts/render-parity/build-fixtures.mjs --demos ../cx2/tools/viewer/demos
```

`--demos` also refreshes the 6 style copies. It adds the `metaData` aspect
`validateCX2()` requires and inlines `demos/square.png` as a data URI, so no
renderer fetches a file. Unverified: Desktop's support for `data:` image URLs.

The synthetic grids use explicit defaults and bypasses only. Fixed coordinates
on a 50 or 100 px pitch, no labels, so fonts do not enter the diff.

## `capture-desktop.mjs`

Captures Cytoscape Desktop reference PNGs. Needs Desktop 3.10.x with CyREST
on `localhost:1234` (`CYREST_URL` overrides).

```bash
node scripts/render-parity/capture-desktop.mjs [--only id,id] [--height 600] \
  [--pad-scale 0.72] [--settle-ms 250] \
  [--out test/fixtures/render-parity/baselines/desktop] [--keep]
```

Per fixture:

1. Snapshot `GET /v1/styles` so newly imported styles can be cleaned up
2. `POST /v1/commands/network/load%20file` (synchronous CyREST command; applies style, mappings, bypasses and annotations reliably)
3. `POST /v1/commands/view/set%20current`, `POST /v1/commands/view/update`, wait `--settle-ms`, then `POST /v1/commands/view/fit%20content` (frames both nodes and annotations; retries `view/fit content` once if Desktop still reports center `(0, 0)`)
4. Scale `NETWORK_SCALE_FACTOR` by `--pad-scale` (default `0.72`) via `PUT /v1/networks/{suid}/views/{viewSuid}/network`, then `POST /v1/commands/view/update`, so overhanging custom graphics and annotations have margin
5. Poll `GET /v1/networks/{suid}/views/{viewSuid}.png?h=<height>` every `--settle-ms` until two consecutive PNGs are byte-identical
6. `DELETE /v1/networks/{suid}` and delete any styles created during import, unless `--keep`

Writes `<id>.png` and `baselines.json`: CyREST version, OS, export height, and
per fixture the PNG size and the fixture's SHA-256. An `--only` run replaces
those fixtures' records and keeps the rest. Exit 1 when any fixture fails.

## `capture-web.mjs`

Captures Cytoscape Web PNGs in headless Chromium.

```bash
node scripts/render-parity/capture-web.mjs [--only id,id] \
  [--out test-results/render-parity/web] [--url http://localhost:5502] [--no-build]
```

Without `--url` it runs `npm run build` (skip with `--no-build`) and serves
`dist/` with `vite preview` on port 5502. Port 5500 is never used. Per
fixture, a fresh browser context (manifest `viewport`, `deviceScaleFactor: 1`):

1. Loads the CX2 with `CyWebApi.network.createNetworkFromCx2`. A fixture
   with no style aspect is loaded with an empty one (`withDefaultStyle` in
   `fixtures.mjs`): Web draws a style-less file with Minimal (#1060),
   Desktop with its default, and the empty aspect gives the converter
   default, which matches Desktop's.
2. Fits with `CyWebApi.viewport.fit`
3. Exports through Data > Export > Network to Image, PNG, with "Transparent
   background" cleared, so the image carries the fixture background

Writes `<id>.png` and `web-captures.json` (Chromium version, OS, viewport).
`test/playwright/render-parity-capture.spec.ts` runs the same steps.

A fresh context is a first run, so the capture seeds `cyweb.onboarding` in
`localStorage`. Without it the welcome dialog covers the menu bar.

### Remote fixture images

A Web capture fetches no fixture image from the network. `LOCAL_IMAGES` in
`fixtures.mjs` maps each remote image URL a fixture names to a committed copy.
`loadFixture` answers those URLs from the copies with `page.route`, for the
script and both Playwright specs.

| URL                                                                                                    | Committed copy                                 | Fixture                                    |
| ------------------------------------------------------------------------------------------------------ | ---------------------------------------------- | ------------------------------------------ |
| `https://raw.githubusercontent.com/cytoscape/cytoscape.js/master/documentation/img/cytoscape-logo.png` | `test/fixtures/annotations/cytoscape-logo.png` | `annotations-desktop-rotation-image-group` |

The fixture keeps the URL. Inlining a `data:` URI would change the fixture
hash and stale its Desktop baseline, and Desktop's `data:` support is
unverified. `capture-desktop.mjs` still fetches the URL from GitHub.

`fixtures.test.ts` fails when a manifest fixture names a remote URL that
`LOCAL_IMAGES` does not map. Add the image file and the map entry together.

## Desktop baselines

`test/fixtures/render-parity/baselines/desktop/` holds 18 PNGs from Cytoscape
Desktop 3.10.5 (919x600) and `baselines.json`. Each record carries the
fixture's SHA-256 at capture time. A fixture edit makes its baseline stale and
fails `check-parity.test.ts`.

Refresh after a new Desktop capture into another directory:

```bash
node scripts/render-parity/check-parity.mjs --import-baselines <dir>
```

The import fails when a record names a missing PNG, a stale fixture hash, a
wrong PNG size, or a private path.

All 18 baselines are like-for-like Desktop `3.10.5` captures (`capture-desktop.mjs` uses `network/load file`, `view/fit content`, `pad-scale 0.72`, and stable-PNG polling). If a future fixture has a known Desktop capture defect, `thresholds.json` supports an optional `baselineDefect` note on that entry.

## `check-parity.mjs`

Checks Web renders against the committed Desktop baselines. Needs no Cytoscape
Desktop.

```bash
node scripts/render-parity/check-parity.mjs [--only id,id] [--web <dir>] \
  [--url http://localhost:5502] [--no-build] \
  [--out test-results/render-parity/diff] [--update]
```

1. Validates `baselines.json` against the manifest.
2. Runs `capture-web.mjs` (`--url`, `--no-build` and `--only` pass through).
   `--web <dir>` skips the capture and reads `<id>.png` from that directory.
3. Diffs each Web PNG against `<id>.png` with `diffImages`. Desktop is image A.
   Both sides use the manifest `background`.
4. Computes `webInkRatio`: the share of the Web PNG's pixels more than 24
   from the background in some channel. It does not use the baseline.
5. Compares `ssim`, `pixelDiffRatio`, `inkIoU` and `webInkRatio` with the
   fixture's limits.
6. Writes `summary.json`, `side-by-side.png` and `diff.png` per fixture to
   `--out`.

Exit 1 when a fixture is outside a limit or has no Web PNG.

### `thresholds.json`

`test/fixtures/render-parity/thresholds.json` records, per fixture:

| Field            | Meaning                                                                |
| ---------------- | ---------------------------------------------------------------------- |
| `measured`       | `ssim`, `pixelDiffRatio`, `inkIoU`, `webInkRatio` from the last update |
| `limits`         | `minSsim`, `maxPixelDiffRatio`, `minInkIoU`, `minWebInkRatio`          |
| `baselineDefect` | Optional. Why the baseline is not a like-for-like view                 |

`limits` is `measured` loosened by the file's `margins`, clamped to 0–1:

| Margin           | Value | Applied as                              |
| ---------------- | ----- | --------------------------------------- |
| `ssim`           | 0.04  | `measured - margin`                     |
| `pixelDiffRatio` | 0.02  | `measured + margin`                     |
| `inkIoU`         | 0.06  | `measured - margin`                     |
| `webInkRatio`    | 0.2   | `measured * (1 - margin)`: 20% less ink |

`--update` rewrites `measured` and
`limits` from the current run and keeps `margins` and `baselineDefect`. With
`--only` it updates those fixtures and keeps the rest.

The measurements come from headless Chromium on macOS. Two consecutive
captures there score identically. Untested: the same limits on Linux CI, where
label fonts differ. If CI fails on a fresh checkout, widen `margins` or
re-measure there with `--update`.

`test/playwright/render-parity.spec.ts` runs the same check per fixture in
Chromium at the manifest viewport. On failure it attaches the Web PNG, the
side-by-side, the heatmap and the summary. Firefox and WebKit skip it.

Tests: `npx vitest run scripts/render-parity`.
