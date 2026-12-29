# Vizmapper Feature

## Overview

The Vizmapper feature provides a visual style editor for customizing the appearance of network elements (nodes, edges, and network-level properties). It allows users to set default values, create data-driven mappings, and define bypass rules for visual properties. The interface is organized into three tabs: Nodes, Edges, and Network.

## Architecture

The Vizmapper is organized around visual properties, which are grouped into three categories:

- **Node Visual Properties**: Control node appearance (size, color, shape, border, etc.)
- **Edge Visual Properties**: Control edge appearance (width, color, style, arrows, etc.)
- **Network Visual Properties**: Control network-level appearance (background color, etc.)

## Component Structure

### Main Component

- **index.tsx**: The main Vizmapper component
  - Manages tab state (Nodes/Edges/Network)
  - Renders visual property views for each category
  - Handles custom graphics support

### Visual Property View

- **VisualPropertyView**: Individual visual property editor
  - Displays three forms: Default Value, Mapping, and Bypass
  - Handles disabled states (e.g., when node size is locked)
  - Shows tooltips for disabled properties

### Form Components

- **DefaultValueForm**: Sets the default value for a visual property
  - Supports different input types based on property value type
  - Color pickers for color properties
  - Number inputs for size properties
  - Dropdowns for discrete properties (e.g., node shape)

- **MappingForm**: Creates data-driven mappings
  - **Passthrough**: Direct mapping from table column to visual property
  - **Discrete**: Maps discrete values (e.g., node types) to visual values
  - **Continuous**: Maps continuous values (e.g., expression levels) to visual scales
  - Supports attribute selection and mapping configuration

- **BypassForm**: Defines exception rules
  - Allows overriding default/mapped values for specific elements
  - Supports selection-based bypasses
  - Can target specific node/edge IDs

### Style Manager (shared styles)

Every network uses one style from the workspace registry (`useSharedStyleStore`,
#1060); several networks can share one, and editing it restyles all of them.

- **StyleManager/StyleManager.tsx**: Selector row rendered above the tabs
  - Shows the network's style by name, with a filled star before a favorite's
    (#1070) and a lock at the right for a built-in; clicking it opens the
    Styles dialog
  - When other workspace networks use the same style, a notice under the row:
    "Used by N networks — changes apply to all"
  - Menu: New Style (copy of current) and Duplicate Style, then Rename Style,
    Favorite and Delete Style, or for a built-in only Reset to Original
    (enabled once it is edited). Deleting a favorite says it also leaves
    Favorites
  - New Style creates a workspace style and assigns it; Duplicate only adds a
    style. Assigning a style posts an undoable `ASSIGN_STYLE` edit
    (`Use style "…"`), which marks the network modified
  - Rename marks every network using the style modified. Delete
    (`deleteSharedStyle`) asks first, says how many networks use the style,
    moves them to Minimal and clears their undo history. Reset asks first;
    neither can be undone
  - Usage counts are of workspace networks only (`getStyleUsage`)
- **StyleManager/StyleNameDialog.tsx**: Name prompt shared by create/rename
- **StyleManager/StylePickerDialog.tsx**: The Styles dialog, one grid of style
  tiles (#1094): every workspace style by name, favorites included, then the
  built-in presets by name. The search and the "Click to use" hint stay above
  the grid while it scrolls; the note about networks not opened yet is at the
  bottom, beside Close.
  - The network's style has a ring and a check badge (top-left)
  - Clicking any tile assigns that style; nothing is copied
  - Workspace style tiles have a ⋮ menu with Rename, Duplicate, Favorite
    (a filled star on a favorite, an outlined one otherwise; the label never
    changes) and Delete; built-in tiles offer Duplicate and
    Reset to Original (enabled once edited)
  - The Styles dialog stays open under the Rename / Delete / Reset dialogs and
    shows the result. Close, Esc, a backdrop click or assigning a style closes
    it (an exception to `docs/specifications/DIALOG_DISMISS_POLICY.md`)
- **StyleManager/StyleTile.tsx**: one tile: the thumbnail with the selected
  badge and the ⋮ menu over it, then a description box: a star, filled
  on a favorite, that toggles it on a click (or a lock for a built-in), the name, a preset's one-line description, and how many
  workspace networks use the style ("Used by N networks" on hover)
- **StyleManager/preview/**: the tiles' thumbnails. `previewSample.ts` builds
  the graph from the style alone, never from the network: a triangle of three
  nodes and three edges. `previewPositions` places node 1 at the middle of the top
  and 2 and 3 in the bottom corners, from the node sizes and `PREVIEW_LAYOUT`
  in `renderStylePreview.ts`: the image's `width`, `height` and `padding`, and
  `zoom`, how much larger than their own size nodes and labels are drawn. To
  try another look, change those four; a higher `zoom` means larger nodes and
  shorter edges. Nodes too large for the zoom are kept apart and drawn smaller.
  Each Discrete or Continuous mapping gets a column of the same name and type.
  Discrete: nodes, and edges, 1 to 3 get the first, middle (lower middle for
  an even count) and last key; with fewer than three keys, the rest get no
  cell and draw the default. Continuous: min, midpoint (rounded for an integer
  column) and max. The first mapping in visual-property order to name a column
  fills it. `toPreviewStyle` drops the bypasses and every passthrough mapping.
  A Node Label passthrough becomes a bypass on every node reading
  `Node A`/`Node B`/`Node C`, `1`/`2`/`3`, `0.1`/`0.2`/`0.3` or
  `true`/`false`/`true` by its column type (none for a list column), never the
  column's values: those can be long enough to zoom the thumbnail out. Edge
  labels are not shown. `renderStylePreview.ts` fits the node sizes and labels
  into the image. It draws with the style's dependencies (#1154), as
  the network does, and caches one PNG per style object and set of dependencies
- See `docs/specifications/SHARED_VISUAL_STYLES.md` for the model,
  persistence and CX2 rules

### Supporting Components

- **VisualStyleIcons.tsx**: Icons for different mapping function types
- **VisualPropertyRender/**: Components for rendering visual property controls
- **Forms/VisualPropertyViewBox.tsx**: Container components for form sections

## Behavior

### Visual Property Editing

- Each visual property has three editing modes:
  1. **Default Value**: The base value applied to all elements
  2. **Mapping**: Data-driven mapping from table columns to visual values
  3. **Bypass**: Exception rules that override defaults/mappings

### Mapping Functions

- **Passthrough**: Directly uses table column values as visual property values
  - Color properties accept a string column only. Each cell is parsed as a CSS color (`#rgb`, `#rrggbb`, named colors, `rgb()`, `hsl()`) and rendered as `#rrggbb`; alpha is dropped. A cell that is not a color renders the property's default value (`createPassthroughMapper`, #812).
- **Discrete Mapping**: Maps specific table values to specific visual values (e.g., "Type A" → red, "Type B" → blue)
  - Search: `DiscreteMappingForm` filters its rows by case-insensitive substring of the value and shows "N of M values" while the field holds text. The search text is keyed to the current network and the mapped column, so a network or column change starts empty.
  - Selection: a new search drops selected rows it hides, and select-all selects the visible rows only. **Remove selected** and **Apply to selected** therefore act on filtered rows only.
- **Continuous Mapping**: Maps numeric ranges to visual scales (e.g., expression 0-100 → color gradient)

### Custom Graphics

`CustomGraphicsSection.tsx` closes the NODES tab.

- Slots: one row per populated slot (`isCustomGraphicSlotPopulated`: a default that is not `none`, a mapping, or a bypass), and always slot 1. **Add Custom Graphic Slot** lists the lowest hidden slot, up to 9. Added slots are component state: an added slot left empty is hidden again on remount. `getVisibleCustomGraphicSlots` (`customGraphicsImpl.ts`) computes the list.
- Size and Position: each slot's `nodeImageChartSize<n>` and `nodeImageChartPosition<n>` rows open under it from the slot's arrow button.
- **Lock Size to Node**: `LockCustomGraphicsSizeCheckbox` sets `nodeCustomGraphicsSizeSync` of the style (see [Style Options](#style-options)). While it is on, `VisualPropertyView` disables the Size rows: the renderer ignores Size.
- `VisualPropertyValueForm` tells the three properties apart by value type: `customGraphic` (dialog), `number` (size), `customGraphicPosition` (`CustomGraphicPositionPicker`: two 9-anchor grids, X and Y offsets, justification; nothing is written until Confirm). When the paired `nodeImageChart<n>` holds a Linear or Radial gradient in its default, a bypass, a discrete mapping value or a continuous mapping step value (`slotHoldsGradient`), the picker notes that Position does not move a gradient.

The Custom Graphics dialog (`CustomGraphicDialog.tsx`):

- Kinds: `utils/kinds.ts` lists the nine kinds and their category. `chart` (pie, donut, bar, box, heat map, line) has Attributes, Colors and Properties sections. `gradient` (linear, radial) has one Gradient section. `image` has one Image URL section. A new graphic steps through the sections as a wizard; an existing one shows them as accordions.
- State: `useCustomGraphicState` keeps one properties object per kind. The initial value's properties are spread over the kind's defaults, and every edit is a patch, so a property without a control is confirmed unchanged. A kind that did not change keeps its class name, so a Desktop SVG image stays `SVGCustomGraphics`.
- Data columns: `AttributesForm` and `CustomColorsForm` list the node table's numeric columns (`getNumericColumnNames`, `utils/numericColumnUtils.ts`). For bar, box, heat map and line charts (`takesListColumns`, `utils/kinds.ts`) they also list `list_of_integer`, `list_of_double` and `list_of_long` columns. `chartSeries` draws each list column as its own series, so a box chart draws one box per list column. Pie and donut take scalar columns only. Switching a chart to pie or donut drops its list columns and their colours (`sharedProperties`, `useCustomGraphicState.ts`); with no column left, Confirm is disabled. This holds in edit mode too. `hasNumericColumns` counts both; without either, the chart kinds are disabled for a new graphic. With `includeLists=false` it counts scalar columns only: when the table's numeric columns are all lists, pie and donut are disabled for a new graphic and an info notice says why (`kindHasData`, `useCustomGraphicState.ts`).
- Switching kind (`selectKind`) carries the data columns, colors and palette between charts, the data range and start angle between pie and donut, and the color stops between gradients, as Cytoscape Desktop does.
- Chart range: the dialog has no range control. Without `cy_range`, a heat map draws every block light grey, as Desktop does, and Bar, Line and Box charts scale each node to its own values. `withAutoRange` (`useCustomGraphicState.ts`) derives a range shared by all nodes for Bar, Box, Heat Map and Line charts:
  - `cy_range` is the minimum and maximum of the data columns over all nodes, and `cy_autoRange` is `true`.
  - Bar and Line ranges include 0, so bar lengths stay proportional to the values.
  - A stacked bar chart ranges over each series' positive and negative sums.
  - It recomputes while `cy_autoRange` is `true`.
  - It leaves alone a `cy_range` not marked automatic and a per-node range (`cy_globalRange: false`).
  - Pie and donut charts keep their `cy_range` of `[0, 1]`.
- Colors: heat maps, and bar charts of type `HEAT_STRIPS` or `UP_DOWN`, read `cy_colors` as up / zero / down (`usesColorScale`). They get `ScaleColorsForm`; the others get one color per column (`ColorsForm`). Crossing between the two layouts resets the colors. A new heat map, and a switch into a color scale that has no colors, write `DEFAULT_SCALE_COLORS` to `cy_colors`. An existing heat map without `cy_colors` is confirmed without `cy_colors` or `cy_colorScheme`. `DEFAULT_SCALE_COLORS` is the first three of the renderer's `HEAT_MAP_DEFAULTS` (Desktop's blue up, white zero, red down), and `ScaleColorsForm` shows it for any color `cy_colors` lacks, so a heat map with empty or absent `cy_colors` draws what its form shows. Bar charts fall back to other colors (light grey up, black zero, grey down), which is why the colors are written out.
- Labels: for bar, box and line charts, `PropertiesForm` writes `cy_showItemLabels` (Show values), `cy_itemLabelsColumn`, `cy_itemLabelFontSize`, `cy_domainLabelsColumn` and `cy_domainLabelPosition` (`STANDARD`, `UP_45`, `DOWN_45`, `UP_90`, `DOWN_90`). The column selects list the node table's `list_of_string` columns (`labelColumns`); None removes the key. A column the table lacks stays listed while the graphic names it.
- Unknown classes: a class `kindOfName` does not map, such as a Desktop app's chart, is `unknownClass`. Desktop's null graphic (`NullCustomGraphics`) is not one in an imported file: CX2 import turns it into None, and export writes None as the null graphic (`customGraphicsImpl.md`, "CX2 Form of None"). The Style panel box (`CustomGraphicRender`) shows the last segment of its class name, with the full name as a tooltip. The dialog shows an info alert that it is kept unchanged, highlights no kind and hides the sections. `isComplete` stays `false`, so Confirm is off, until `selectKind` sets `kindPicked`.
- Inline values: a chart with a non-empty `cy_values` has data (`hasChartData`) without `cy_dataColumns`. It is complete, shows its Properties section, and previews through `customGraphicSvgUrl`, pie and donut included. Its Colors section explains that colors per attribute need columns.
- Preview: pie and donut use the React renderers. The others draw `customGraphicSvgUrl` (`chartSvg.ts`), the SVG the network renderer draws, with the first node row's values, or sample values when that row has none, and the first node row's label lists (`previewLabels`, from `chartLabels`). The Style panel row uses sample values.
- `AUTHORABLE_CUSTOM_GRAPHIC_KINDS` (`utils/constants.ts`) is the list of kinds the dialog offers. Image is on it; the Image URL section shows `DESKTOP_IMAGE_ADVISORY` because Desktop does not draw CX2-carried images.

### Style Options

**Lock node width and height**, **Edge color to arrows** and **Lock Size to Node** are dependencies of the shared style (`StyleDependencies`, #1155), not of the network. All three are one component, `StyleDependencyCheckbox` (`VisualPropertyRender/Checkbox.tsx`): it reads `getStyleDependencies`, posts one `SET_STYLE_DEPENDENCY` undo entry, then writes with `setStyleDependencies`, so every network on the style changes. **New Style** starts with those of the current style.

### Disabled States

- Some properties can be disabled based on other settings:
  - Node width disabled when node size is locked
  - Arrow colors disabled when "Edge color to arrows" is enabled
  - Image/Chart Size 1–9 disabled while "Lock Size to Node" is checked
- Disabled properties show tooltips explaining why they're disabled

### Integration Points

- **VisualStyleStore**: Reads and writes visual style data
- **TableStore**: Accesses table columns for mapping
- **UndoStore**: Tracks style changes for undo/redo

## Design Decisions

### Three-Form Layout

- The Default/Mapping/Bypass layout provides clear separation of concerns
- Users can combine all three approaches for complex styling
- The horizontal layout with rotated labels saves vertical space

### Mapping Function Types

- Passthrough, Discrete, and Continuous cover most use cases
- Each type has specific UI optimized for its use case
- Type selection is based on data type compatibility

### Custom Graphics Support

- Custom graphics have their own section instead of 27 rows (9 slots × graphic, size, position) in the property list.
- Empty slots are hidden and Size and Position are collapsed, so a style with one chart shows one row.
- An Image/Chart row shows the Desktop image info icon only when `slotHoldsImage` (`customGraphicsData.ts`) finds an image in its default, a bypass, or a mapping value, or the slot has a passthrough mapping. Desktop draws charts and gradients, so those rows carry no icon.
- The Position editor shows Justification disabled, with a tooltip and note that it has no effect: the renderer never reads it. Confirm writes the stored value back unchanged, so Desktop round-trips keep it.
- A Position row marks both anchors: the node anchor cell is filled, the graphic anchor cell is outlined, and a cell holding both is filled and outlined.

### Disabled Property Handling

- Disabled properties show empty boxes instead of hiding completely
- Tooltips explain why properties are disabled
- This prevents confusion about missing functionality

## Future Improvements

- Add preset visual styles (themes)
- Support for gradient mappings with multiple stops
- Visual preview of mapping functions
- Export/import visual style configurations
- Support for animation properties
- Custom property definitions
