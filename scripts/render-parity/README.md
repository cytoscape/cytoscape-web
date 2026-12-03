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

Tests: `npx vitest run scripts/render-parity`.
