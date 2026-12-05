# Custom Graphics Implementation

## Overview

The custom graphics implementation enables rendering pie charts, ring charts (donut charts), and images on network nodes in Cytoscape.js. This module transforms user-configured custom graphics properties into Cytoscape.js style properties that control chart appearance, slice colors, sizes, and positioning.

**File Location**: `src/models/VisualStyleModel/impl/customGraphicsImpl.ts`

## Architecture

The implementation is organized around three main concerns:

1. **Property Name Management**: Maps slice indices to view model property names for colors and sizes
2. **Visual Property Selection**: Identifies and filters custom graphics visual properties from the full set
3. **Property Computation**: Converts custom graphics configurations into Cytoscape.js style tuples

The module supports up to 16 slices per chart, with each slice having independent color and size properties.

## Behavior

### Custom Graphics Selection

The system has 9 custom graphic slots (`nodeImageChart1` through `nodeImageChart9`). When selecting which slot to use, the system follows this priority:

1. **Fully Valid Graphics**: A custom graphic is considered valid if:
   - Its default value is a supported type (PieChart, RingChart, or Image)
   - All bypass values are also supported types
   - The first such graphic slot is selected

2. **Empty Graphics Fallback**: If no fully valid graphics exist, the system selects the first slot with `None` type (an empty/unconfigured slot that can be safely used)

3. **Data Preservation**: If all 9 slots are filled with unsupported graphics (not None, not PieChart/RingChart/Image), the system returns `undefined`

**Data Preservation Rationale**: When all slots contain unsupported custom graphics (e.g., from a different system version, legacy format, or future graphic types not yet implemented), returning `undefined` prevents overwriting any existing data. The system takes no action rather than replacing unsupported graphics with None or other defaults. This ensures backward compatibility and data integrity when working with networks that have custom graphics from other sources or older versions.

**Example Scenarios**:

- **Scenario 1**: Slots 1-3 have PieChart, slot 4 has None → Returns slot 1 (valid graphic)
- **Scenario 2**: All slots have None → Returns slot 1 (empty slot, safe to use)
- **Scenario 3**: All 9 slots have unsupported graphics → Returns `undefined` (preserve all data, take no action)

This behavior ensures that only properly configured custom graphics are used for rendering, while gracefully handling empty slots, and protecting existing unsupported graphics from accidental overwrites.

### Pie Chart Computation

When computing pie chart properties for a node:

1. **Data Aggregation**: The system sums all data column values from the node's row data
2. **Size Calculation**: Chart size is computed as the minimum of node width and height, minus 4px padding (to match Cytoscape Desktop behavior)
3. **Slice Percentage Calculation**: Each slice's percentage is calculated as its value divided by the total value
4. **Division by Zero Handling**: If all data values sum to zero:
   - Slices are distributed equally (e.g., 3 slices = 33.33% each)
   - This prevents `NaN` or `Infinity` values that would break CSS rendering
5. **Reversed Order**: Colors and data columns are reversed to match Cytoscape.js rendering order (slices render from bottom, counter-clockwise)
6. **Property Generation**: For each slice, the system generates:
   - A background color property (e.g., `pie1BackgroundColor`)
   - A background size property (e.g., `pie1BackgroundSize`) with percentage value

### Ring Chart Computation

Ring charts behave identically to pie charts, with one additional property:

- **Hole Size**: The inner hole size is specified as a ratio (0-1) and converted to a percentage string (e.g., 0.4 → "40%")

The hole size property (`pieHole`) is added to the computed properties alongside the standard pie chart properties.

### Angle Conversion

The system converts angles from the view model format to Cytoscape.js format:

- **View Model Format**: 0° = top, clockwise rotation
- **Cytoscape.js Format**: 0° = right, counter-clockwise rotation
- **Conversion Formula**: `((90 - angle) % 360 + 360) % 360`

This ensures that angles specified in the UI match user expectations when rendered in Cytoscape.js.

### Missing Data Handling

When node row data is missing attributes referenced by the custom graphics configuration:

- Missing attributes are treated as `0`
- This allows charts to render even when some data columns are absent
- The total value calculation includes these zeros, affecting slice percentages

### Invalid Slice Indices

When slice indices fall outside the valid range (1-16):

- The system logs a debug warning
- Fallback property names are generated (e.g., `pie17BackgroundColor`)
- No errors are thrown, allowing graceful degradation

### Image Graphics

Image graphics draw as `background-image` layers. See [Rendering All Nine Slots](#rendering-all-nine-slots).

## Design Decisions

### Slice Limit of 16

**Decision**: Pie charts support a maximum of 16 slices.

**Rationale**:

- Balances visual clarity with flexibility
- Matches Cytoscape Desktop limitations
- Keeps property name generation manageable

**Impact**: Users must aggregate data if they need more than 16 categories.

### Equal Distribution for Zero Totals

**Decision**: When all data values sum to zero, slices are distributed equally rather than showing empty or error states.

**Rationale**:

- Prevents invalid CSS values (`NaN%`, `Infinity%`) that break rendering
- Provides a predictable visual state when data is missing
- Allows charts to render even with incomplete data

**Alternative Considered**: Showing all slices as 0% or hiding the chart entirely, but equal distribution provides better visual feedback.

### Reversed Color/Column Order

**Decision**: Colors and data columns are reversed before generating slice properties.

**Rationale**:

- Cytoscape.js renders pie slices from the bottom, counter-clockwise
- The view model stores data in a different order
- Reversing ensures visual consistency between configuration and rendering

**Impact**: Users must be aware that the first color in the palette corresponds to the last data column in the slice order.

### 4px Padding

**Decision**: Chart size is reduced by 4px from the minimum of width/height.

**Rationale**:

- Matches Cytoscape Desktop behavior for visual consistency
- Prevents charts from touching node borders
- Improves visual clarity

### Property Name Generation

**Decision**: Property names are generated using helper functions that map slice indices to `SpecialPropertyName` constants.

**Rationale**:

- Centralizes property name logic
- Ensures consistency across the codebase
- Allows graceful fallback for invalid indices
- Makes it easier to extend or modify property naming

### Visual Property Filtering

**Decision**: `getCustomGraphicNodeVps` returns only the nine slots (`nodeImageChart1..9`, matched by `isCustomGraphicSlotVpName`), in slot order. `getNonCustomGraphicVps` leaves out the slots and their paired `nodeImageChartSize<n>` and `nodeImageChartPosition<n>`.

**Rationale**:

- A prefix match on `nodeImageChart` also caught Size and Position, so `getFirstValidCustomGraphicVp` could pick `nodeImageChartSize1` when it had a passthrough mapping.
- Size and Position are numbers and position records, not `CustomGraphicsType` values.

### Bypass and Mapping Priority

**Decision**: Size properties respect bypass values first, then mappings, then defaults.

**Rationale**:

- Bypasses are the most specific (element-level overrides)
- Mappings provide data-driven values
- Defaults are the fallback
- This priority matches standard visual property behavior

The slot value follows the same order in `computeView` (`computeViewUtil.ts`). A node whose passthrough cell is missing takes the slot default value.

### Angle Format Conversion

**Decision**: Angles are converted from view model format to Cytoscape.js format rather than storing both.

**Rationale**:

- Single source of truth for angle values
- Conversion is straightforward and reliable
- Keeps the view model format intuitive (0° = top)

## Edge Cases

### All Zero Values

**Behavior**: When all data column values are zero, slices are distributed equally.

**Example**: 3 slices with all zeros → each slice gets 33.33%

**Rationale**: Prevents division by zero errors and provides predictable rendering.

### Missing Attributes

**Behavior**: Missing attributes in row data are treated as zero.

**Example**: Chart configured for columns `[col1, col2, col3]` but row only has `col1` → `col2` and `col3` are treated as 0

**Impact**: Charts can render with incomplete data, but slice percentages may not reflect user intent.

### Invalid Slice Indices

**Behavior**: Indices outside 1-16 range generate fallback property names and log warnings.

**Example**: Index 17 → generates `pie17BackgroundColor` (not a valid Cytoscape.js property)

**Impact**: Invalid properties are ignored by Cytoscape.js, but no errors are thrown.

### Empty Custom Graphics

**Behavior**: Custom graphics with `None` type are selected as fallback when no valid graphics exist.

**Rationale**: Allows the system to have a valid custom graphic slot even when not configured.

## Integration Points

### Cytoscape.js Rendering

The computed property tuples are consumed by `cyjsRenderUtil.ts`, which applies them to Cytoscape.js element styles. Property names must match `SpecialPropertyName` constants for proper mapping.

### Vizmapper UI

The `CustomGraphicPicker` and `CustomGraphicDialog` components use these functions to:

- Validate custom graphics configurations
- Compute preview properties for the wizard
- Apply changes to visual styles

### Visual Property System

Custom graphics integrate with the standard visual property system:

- Default values are stored in visual properties
- Bypass values override defaults per element
- Size properties are managed separately but follow the same patterns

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
- `AnchorType` has all nine Desktop anchors: `C`, `N`, `S`, `E`, `W`, `NE`, `NW`, `SE`, `SW`.
- `VisualEditorProperties.nodeCustomGraphicsSizeSync` is Desktop's "Lock Size to Node". Absent means `true`; read it through `customGraphicsSizeSync()`. CX2 import and export carry it in `visualEditorProperties`.

## Rendering All Nine Slots

`computeView` (`computeViewUtil.ts`) resolves each slot's graphic, `nodeImageChartSize<n>` and `nodeImageChartPosition<n>` per node (bypass, then mapping, then default). `computeNodeCustomGraphics` (`impl/customGraphics/customGraphicsLayers.ts`, ported from cx2 `src/cytoscape3/customGraphics.ts`) turns them into view model pairs:

- The first Pie or Ring centred on the node with at most 16 slices: the native `pie*` keys. Slices are each value's share of the sum; a value not above 0 counts as 0. Slice colours come from `pieSliceColors` (`chartSvg.ts`), shared with the SVG pie: an unparsed colour is light grey `#c0c0c0`, and an empty `cy_colors` makes every slice light grey.
- Every other chart, both gradients, and every image: one entry in each `background*` layer list, in slot order. Charts and gradients are `chartSvg.ts` `data:` URLs.
- Size: `nodeCustomGraphicsSizeSync` (default true) makes each graphic the node's size. When false, each graphic is `SIZE` square, and a slot whose size is not above 0 draws nothing.
- Position: all nine anchors plus `MARGIN_X`/`MARGIN_Y`, placed by `customGraphicBox`. A graphic off the node's box draws at a px size and place, unclipped, and `boundsExpansion` covers its overhang. A Linear or Radial gradient ignores its Position (anchors and margins) and draws centred, sized by Size: `placedSlot` swaps in a centred Position, as Desktop 3.10.5 does (render-parity fixture `gradient-positions`).
- When more than `MAX_CHART_NODES` (1,000) nodes have a chart layer, chart layers are left out; images, gradients and the native pie still draw. Nodes without a chart layer, or whose only chart is the native pie, do not count. `computeViewUtil.ts` computes every node without chart layers first, counts the nodes that left one out, then adds their charts when the count is at most the limit. `NetworkViewSources.onChartsHidden` reports the count once per computation.
- `NetworkViewSources.visualEditorProperties` carries `nodeCustomGraphicsSizeSync` and `nodeSizeLocked`. Callers without it get Desktop's default, `true`.

`getFirstValidCustomGraphicVp` and `computeCustomGraphicsProperties` no longer drive rendering. The Vizmapper still uses `getFirstValidCustomGraphicVp`.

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
- The slot graphic's own default (`NODE_CUSTOMGRAPHICS_<n>`) is written only when it differs from `DEFAULT_CUSTOM_GRAPHICS`. Desktop CX2 has no None value, so a slot with a mapping or bypass and the None default exports the mapping or bypass and no default.

Import binds `VPCustomGraphicsSizeConverter` to `NODE_CUSTOMGRAPHICS_SIZE_1..9`. It parses Cytoscape Web's `"50.0"` strings and falls back to `DEFAULT_CUSTOM_GRAPHICS_SIZE` for a missing or unparseable size.

## Future Enhancements

1. **Authoring**: the Vizmapper 9-slot editor and App API validation are in place.

2. **Dynamic Slice Limits**: The 16-slice limit could be made configurable or removed with dynamic property generation.

## Related Files

- **Type Definitions**: `src/models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType.ts`
- **Chart Data**: `src/models/VisualStyleModel/impl/customGraphics/customGraphicsData.ts`
- **Slot Layers and Placement**: `src/models/VisualStyleModel/impl/customGraphics/customGraphicsLayers.ts`
- **Chart and Gradient SVG**: `src/models/VisualStyleModel/impl/customGraphics/chartSvg.ts`
- **CX2 Export**: `src/models/CxModel/impl/styleAspectBuilder.ts`
- **Cytoscape.js Conversion**: `src/models/VisualStyleModel/impl/cyJsVisualPropertyConverter.ts`
- **Rendering**: `src/features/NetworkPanel/CyjsRenderer/cyjsRenderUtil.ts`
- **UI Components**: `src/features/Vizmapper/VisualPropertyRender/CustomGraphics/`
- **Special Properties**: `src/models/VisualStyleModel/impl/CyjsProperties/CyjsStyleModels/directMappingSelector.ts`
