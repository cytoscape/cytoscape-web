# Custom Graphics Implementation

## Overview

A node has nine custom graphics slots, `nodeImageChart1` through `nodeImageChart9`, as in Cytoscape Desktop. Each slot has a paired `nodeImageChartSize<n>` and `nodeImageChartPosition<n>`. A slot holds a chart, a gradient, an image or `None`.

| File                                                   | Role                                                                        |
| ------------------------------------------------------ | --------------------------------------------------------------------------- |
| `impl/computeViewUtil.ts`                              | Resolves each slot, Size and Position per node; applies the chart limit     |
| `impl/customGraphics/customGraphicsLayers.ts`          | `computeNodeCustomGraphics`: one node's nine slots to view model pairs      |
| `impl/customGraphics/customGraphicsData.ts`            | Classifies a graphic; builds chart series and labels                        |
| `impl/customGraphics/chartSvg.ts`                      | Draws charts and gradients as SVG `data:` URLs                              |
| `impl/customGraphicsImpl.ts`                           | Slot helpers and the native pie property names                              |
| `features/NetworkPanel/CyjsRenderer/cyjsRenderUtil.ts` | Binds the view model keys to Cytoscape.js `pie-*` and `background-*` styles |

## Rendering All Nine Slots

`computeView` (`computeViewUtil.ts`) resolves each slot's graphic, `nodeImageChartSize<n>` and `nodeImageChartPosition<n>` per node: bypass, then mapping, then default. A node whose passthrough cell is missing takes the slot default. `computeNodeCustomGraphics` (`impl/customGraphics/customGraphicsLayers.ts`, ported from cx2 `src/cytoscape3/customGraphics.ts`) turns the nine slots into view model pairs. It walks the slots in slot order:

- A slot holding `None` or an unknown graphic draws nothing.
- The first Pie or Ring centred on the node with at most 16 slices: the native `pie*` keys (see [Native Pie](#native-pie)). A later Pie or Ring, an off-centre one, or one with more than 16 slices draws as an SVG layer.
- A Pie or Ring with no values draws nothing.
- Every other chart, both gradients, and every image: one entry in each `background*` layer list, in slot order. Charts and gradients are `chartSvg.ts` `data:` URLs. A layer before the native pie's slot is `inside` (drawn under the pie); a layer after it is `over`.
- Size: `nodeCustomGraphicsSizeSync` (default true) makes each graphic the node's size. When false, each graphic is `SIZE` square, and a slot whose size is not above 0 draws nothing.
- Position: all nine anchors plus `MARGIN_X`/`MARGIN_Y`, placed by `customGraphicBox`. A graphic off the node's box draws at a px size and place, unclipped, and `boundsExpansion` covers its overhang. A Linear or Radial gradient ignores its Position (anchors and margins) and draws centred, sized by Size: `placedSlot` swaps in a centred Position, as Desktop 3.10.5 does (render-parity fixture `gradient-positions`).
- When more than `MAX_CHART_NODES` (1,000) nodes have a chart layer, chart layers are left out; images, gradients and the native pie still draw. Nodes without a chart layer, or whose only chart is the native pie, do not count. `computeViewUtil.ts` computes every node without chart layers first, counts the nodes that left one out, then adds their charts when the count is at most the limit. `NetworkViewSources.onChartsHidden` reports the count once per computation.
- `NetworkViewSources.dependencies` (the style's `StyleDependencies`) carries `nodeCustomGraphicsSizeSync` and `nodeSizeLocked`. Callers without it get Desktop's default, `true`.

### Native Pie

`nativePie` (`customGraphicsLayers.ts`) writes the Cytoscape.js pie keys:

- `pieSize`: the box size less 4px padding (`PIE_PADDING`). The box is `min(width, height)` when fitted, else the slot Size.
- `pieStartAngle`: `chartStartAngle` converted with `((90 - angle) % 360 + 360) % 360` deg. Desktop measures from 3 o'clock anticlockwise; Cytoscape.js measures from 12 o'clock clockwise. A missing or non-finite `cy_startAngle` is 0 (#842).
- `pieHole`, Ring only: `cy_holeSize` as a percentage. Absent means 0.4, Desktop's default.
- `pie<i>BackgroundColor` and `pie<i>BackgroundSize` for each slice, `i` from 1 to 16. A slice's size is its value's share of the sum. A value that is not a finite number above 0 counts as 0. When every value counts as 0, the slices share the pie equally.
- Slice colours come from `pieSliceColors` (`chartSvg.ts`), shared with the SVG pie. An unparsed colour is light grey `#c0c0c0`; an empty `cy_colors` makes every slice light grey.
- Cytoscape.js draws slices clockwise. Desktop draws anticlockwise unless `cy_rotation` is `CLOCKWISE`, so the slices are reversed unless `cy_rotation` is `CLOCKWISE`.

Cytoscape.js draws at most 16 pie slices (`MAX_NATIVE_PIE_SLICES`), so 16 is the native pie's limit. A pie with more slices draws as an SVG layer.

### Images

`imageUrl` (`customGraphicsLayers.ts`) turns an image slot's `url` into a `background-image` value:

- An empty `url` draws nothing.
- Raw `<svg>` markup becomes a `data:` URI (`normalizeImageSource`, `imageSourceImpl.ts`).
- A URL the input policy refuses, such as `file:`, is drawn as written: stored values are not re-gated.
- An SVG is wrapped to the layer's box (`wrapSvgDataUriForSize`) so it scales without drifting on zoom.
- `background-image-crossorigin` is `'null'`: images load from servers without CORS headers, and such images taint the canvas for PNG export.

## customGraphicsImpl.ts

| Export                                                                    | Callers                                      | Role                                           |
| ------------------------------------------------------------------------- | -------------------------------------------- | ---------------------------------------------- |
| `isCustomGraphicSlotVpName`                                               | Vizmapper                                    | `nodeImageChart1..9`, not Size or Position     |
| `getCustomGraphicNodeVps`                                                 | `getVisibleCustomGraphicSlots`               | The nine slots, in slot order                  |
| `isCustomGraphicSlotPopulated`                                            | `getVisibleCustomGraphicSlots`               | Default not `None`, a mapping, or a bypass     |
| `getVisibleCustomGraphicSlots`                                            | Vizmapper                                    | Slot numbers the Style panel lists             |
| `getNonCustomGraphicVps`                                                  | Vizmapper, renderer                          | Every property except slots, Size and Position |
| `getPieBackgroundColorViewModelProp`, `getPieBackgroundSizeViewModelProp` | `nativePie`, renderer                        | Slice index to `pie<i>Background*` key         |
| `getCustomGraphicsPropertyKeys`                                           | tests                                        | Every view model key a custom graphic writes   |
| `chartStartAngle`, `DEFAULT_CHART_START_ANGLE`                            | `nativePie`, Vizmapper pie and ring previews | A chart's start angle, defaulting to 0         |
| `VALID_PIE_CHART_SLICE_INDEX_RANGE`                                       | renderer, Vizmapper                          | `[1, 16]`                                      |

`getCustomGraphicNodeVps` matches `isCustomGraphicSlotVpName`, not the `nodeImageChart` prefix: the prefix also catches Size and Position, which hold numbers and position records rather than `CustomGraphicsType` values.

A slice index outside 1–16 logs through `logModel.info` and returns a fallback name such as `pie17BackgroundColor`. Cytoscape.js ignores that key.

## Model Types

`CustomGraphicsType.ts` names every Cytoscape Desktop class in `CustomGraphicsNameType`:

| Name                               | Kind                                                              |
| ---------------------------------- | ----------------------------------------------------------------- |
| `org.cytoscape.PieChart`           | `pie`                                                             |
| `org.cytoscape.RingChart`          | `ring`                                                            |
| `org.cytoscape.BarChart`           | `bar` (`cy_type`: `GROUPED`, `STACKED`, `HEAT_STRIPS`, `UP_DOWN`) |
| `org.cytoscape.BoxChart`           | `box`                                                             |
| `org.cytoscape.HeatMapChart`       | `heatMap`                                                         |
| `org.cytoscape.LineChart`          | `line`                                                            |
| `org.cytoscape.LinearGradient`     | `linearGradient`                                                  |
| `org.cytoscape.RadialGradient`     | `radialGradient`                                                  |
| `...bitmap.URLImageCustomGraphics` | `image`                                                           |
| `...image.SVGCustomGraphics`       | `image`                                                           |
| `none`                             | `none`                                                            |

- An unlisted `name` is kept as an `UnknownCustomGraphicsName` and re-exported unchanged.

### Passthrough Cells

`customGraphicPassthroughFn` (`impl/mapperFactory.ts`) turns a String cell into a `CustomGraphicsType`. It tries these forms in order:

| Cell                                                  | Result                                               |
| ----------------------------------------------------- | ---------------------------------------------------- |
| `org.cytoscape.<Class>:<json>`                        | That class, with the JSON object as `properties`     |
| `http(s)://` URL, `data:` URI, `<svg>`, base64 raster | An image (see `imageSourceImpl.ts`)                  |
| Bare JSON with `cy_dataColumns` and `cy_colors`       | `PieChart`, or `RingChart` when it has `cy_holeSize` |
| Anything else                                         | The slot default                                     |

- `<Class>:<json>` is Cytoscape Desktop's serialized form. It accepts the eight chart and gradient classes in the table above. Gradients take `type: 'chart'`, as Desktop writes them.
- A `<Class>:<json>` cell with an unknown class, an image class, bad JSON, or JSON that is not an object takes the slot default and logs through `logUi.warn`.
- Malformed bare JSON takes the slot default and logs through `logUi.warn`. Bare JSON without the pie fields takes the slot default silently.
- Bare JSON names no class, so a Bar, Box, HeatMap or Line chart, or a gradient, needs the `<Class>:<json>` form.
- `ChartPropertiesType.cy_globalRange`: `false` scales each node's chart to its own values; absent or `true` uses `cy_range`. `chartSvg.ts` and the Vizmapper auto range (`withAutoRange`, `useCustomGraphicState.ts`) read it.
- A Bar or Box chart axis of zero length widens to `[x, x + 1]`: a `cy_range` of `[x, x]`, or a `HEAT_STRIPS` first series of equal values under `cy_globalRange: false`. Only the axis widens; the `HEAT_STRIPS` colour scale reads the unwidened range, so a range of `[x, x]` colours its strips pure `up`, or pure `down` when `x` is negative.
- `AnchorType` has all nine Desktop anchors: `C`, `N`, `S`, `E`, `W`, `NE`, `NW`, `SE`, `SW`.
- `StyleDependencies.nodeCustomGraphicsSizeSync` is Desktop's "Lock Size to Node", an option of the shared style. In a file, absent means `true` (`readStyleDependencies`). CX2 import and export carry it in `visualEditorProperties`.

## Chart Data

`impl/customGraphics/customGraphicsData.ts` is ported from `cx2/src/style/customGraphics.ts`:

- `customGraphicsKind(value)` classifies a value by `name`. An unlisted name typed `image` is an image; any other is `unknown`.
- `chartSeries(properties, columns, row)` builds a chart's series as Desktop's `AbstractChart.getDataFromColumns` does:
  - A non-empty `cy_values` is the only series.
  - Each list column is one series of its numbers.
  - Scalar number columns form one series, placed where the first of them stands. An absent cell is `NaN`.
  - Missing columns and columns of other types are skipped.
- `chartLabels(properties, columns, row)` reads `cy_itemLabelsColumn` and `cy_domainLabelsColumn` as Desktop's `AbstractChart.getLabelsFromColumn` does: list columns only, each entry as text. `customGraphicsLayers.ts` passes the result to `customGraphicSvgUrl`.

## Chart Labels

`chartSvg.ts` draws chart labels as SVG `<text>`, escaped, in `sans-serif`. Font sizes are Desktop's (default 1) times one half, as strokes are.

| Label      | Charts         | Shown when                    | Text                                                                                                            | Place                                                                                                                                                             |
| ---------- | -------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Item       | Bar, Line      | `cy_showItemLabels` is `true` | `cy_itemLabelsColumn` list, else `cy_itemLabels`, else the value (up to 3 decimals)                             | Bar: centred in the bar, reading upward in a vertical chart. Line: above the point, kept inside the node.                                                         |
| Domain     | Bar, Line      | `cy_showDomainAxis` is `true` | `cy_domainLabelsColumn` list, else `cy_domainLabels`; a category without a label has none                       | Category centres along the domain axis. Along the bottom edge, `cy_domainLabelPosition` turns them: `STANDARD` (default), `UP_45`, `DOWN_45`, `UP_90`, `DOWN_90`. |
| Range tick | Bar, Box, Line | `cy_showRangeAxis` is `true`  | Ticks a standard unit apart (1, 2, 2.5 or 5 times a power of 10), the smallest unit whose labels do not overlap | Along the range axis.                                                                                                                                             |

A range tick shows the decimals its unit needs, up to 20. A unit that needs more switches the ticks to exponent notation (`2E-106`, `1.2E-105`), so a range of tiny values still labels its ticks.

Domain and range labels take `cy_axisLabelFontSize` and `cy_axisColor`; item labels take `cy_itemLabelFontSize` and black.

JFreeChart reserves space for axis labels outside the data area. The SVG document is the node box, so labels sit inside its edges, over the data. Labels add `<text>` elements after the shapes; they move no shape. The heat map draws no labels.

## CX2 Export of Size and Position

`buildVisualStyleAspects` (`styleAspectBuilder.ts`) exports each slot's Size and Position on their own terms:

- A mapping on `nodeImageChartSize<n>` or `nodeImageChartPosition<n>` is exported even when the slot graphic has no mapping.
- A Size or Position bypass is exported even when the slot graphic has no bypass on that node.
- Size and Position defaults are written when the slot graphic, Size or Position is in use (non-default value, mapping or bypass).
- The slot graphic's own default (`NODE_CUSTOMGRAPHICS_<n>`) is written when it differs from `DEFAULT_CUSTOM_GRAPHICS`, or when the slot graphic has a mapping or bypass. A None default is then written as Desktop's null graphic (next section).
- A slot with no graphic, mapping or bypass writes no `NODE_CUSTOMGRAPHICS_<n>`, so a network without custom graphics exports as before.

## CX2 Form of None

Cytoscape Desktop has no custom graphics factory named `none`. Its "no graphic" value is the null graphic, class `org.cytoscape.cg.model.NullCustomGraphics`. `vpToCX` (`cxVisualPropertyConverter.ts`) writes each None value as:

```json
{
  "type": "image",
  "name": "org.cytoscape.cg.model.NullCustomGraphics",
  "properties": { "id": 0, "url": "[ Remove Graphics ]", "tag": "" }
}
```

ndex-object-model's `CustomGraphics.toCX1String` turns this into Desktop's own serialization, `org.cytoscape.cg.model.NullCustomGraphics,0,[ Remove Graphics ],`. Untested: no exported file has been loaded in Desktop.

Export writes the null graphic in four places:

- Discrete mapping: `convertDiscreteMappingToCX` writes a None entry. That attribute value shows no graphic, whatever the slot default.
- Continuous mapping: `convertContinuousMappingToCX` writes None regions, `ltMinVpValue` and `gtMaxVpValue`.
- Bypass: a None bypass hides the slot default or mapping on that node.
- Default: the None default of a slot whose graphic has a mapping or bypass.

The null graphic carries `type: 'image'` but is not an image. `hasImageCustomGraphics` (`customGraphicsCompat.ts`) skips a value named with either null graphic class, so a None default or bypass raises no Desktop image warning on Download CX2, Save to NDEx, Save Copy or Open in Desktop.

Import: `VPCustomGraphicsConverter` returns `DEFAULT_CUSTOM_GRAPHICS` for each of these values, in a default, a bypass and both mapping types:

- A value named `org.cytoscape.cg.model.NullCustomGraphics` or `org.cytoscape.ding.customgraphics.NullCustomGraphics`, with any `type` and `properties`.
- A CX1 string that starts with either class name.
- A value with `type: 'none'`, which Cytoscape Web wrote before. Such a file re-exports with the null graphic.

An imported style holds only the internal None value (`{type:'none', name:'none', properties:{}}`), so the renderer, the Style panel and the App API read and write None as before. A style stored before this conversion may still hold a null graphic value. `customGraphicsKind` classifies it as `none`, and export writes it unchanged.

Import binds `VPCustomGraphicsSizeConverter` to `NODE_CUSTOMGRAPHICS_SIZE_1..9`. It parses Cytoscape Web's `"50.0"` strings and falls back to `DEFAULT_CUSTOM_GRAPHICS_SIZE` for a missing or unparseable size.

## Related Files

- **Type Definitions**: `src/models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType.ts`
- **Slot Helpers**: `src/models/VisualStyleModel/impl/customGraphicsImpl.ts`
- **Chart Data**: `src/models/VisualStyleModel/impl/customGraphics/customGraphicsData.ts`
- **Slot Layers and Placement**: `src/models/VisualStyleModel/impl/customGraphics/customGraphicsLayers.ts`
- **Chart and Gradient SVG**: `src/models/VisualStyleModel/impl/customGraphics/chartSvg.ts`
- **Image Sources**: `src/models/VisualStyleModel/impl/imageSourceImpl.ts`
- **CX2 Export**: `src/models/CxModel/impl/styleAspectBuilder.ts`
- **Cytoscape.js Conversion**: `src/models/VisualStyleModel/impl/cyJsVisualPropertyConverter.ts`
- **Rendering**: `src/features/NetworkPanel/CyjsRenderer/cyjsRenderUtil.ts`
- **UI Components**: `src/features/Vizmapper/VisualPropertyRender/CustomGraphics/`
- **Special Properties**: `src/models/VisualStyleModel/impl/CyjsProperties/CyjsStyleModels/directMappingSelector.ts`
