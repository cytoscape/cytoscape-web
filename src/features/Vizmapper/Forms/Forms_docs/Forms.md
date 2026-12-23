# Vizmapper Forms Feature

## Overview

The `Vizmapper/Forms` feature provides the editable UI for configuring visual properties and their mapping functions. It lets users:

- Set default values for visual properties
- Configure Discrete, Continuous, and Passthrough mappings
- Inspect and edit values via popovers (color pickers, number inputs, etc.)
- Apply node/edge-level bypasses (per-element overrides)

## Architecture

- **Top-level Forms**
  - `VisualPropertyValueForm`: Chooses and renders the correct editor for a visual property value (e.g., color, number, string) and wraps it with confirm/cancel mechanics.
  - `DefaultValueForm`: Edits the default (non-mapped) value for a visual property.
  - `BypassForm`: Manages per-element overrides; adds/removes bypass entries and provides editing controls.

- **Mapping Forms** (`Forms/MappingForm`)
  - `index.tsx` (MappingForm): Entry for selecting a column and a mapping type (Discrete, Continuous, Passthrough); renders sub-forms based on selection.
  - `DiscreteMappingForm`: Shows a table of unique attribute values and lets users assign a visual property value to each.
  - `ContinuousMappingForm`:
    - `ContinuousNumberMappingForm`: Numeric control points, min/max, and a line chart for number-based mappings.
    - `ContinuousColorMappingForm`: Control points and color gradient editor; supports swatches and color pickers.
    - `ContinuousDiscreteMappingForm`: Fallback when value types are neither numeric nor color. Each region is a step value. Shapes, line types, arrow shapes, custom graphics and custom graphic positions use it. A custom graphic region opens `CustomGraphicDialog`; a position region opens the Position editor (both through `VisualPropertyValueForm`).

- **Support Components**
  - `VisualPropertyViewBox`: Compact view to display current VP value/state.
  - `TableLoadingMessage`: Shown in a form's popover while the network's table is not loaded yet.

## Behavior

### Value Editing Lifecycle

1. User opens an editor (popover/dialog) from a VP row.
2. `VisualPropertyValueForm` renders the appropriate input (number, color, string, boolean, etc.)
3. Edits are confirmed or cancelled:
   - Confirm → store updates via `VisualStyleStore` and undo stack push if applicable
   - Cancel → local state reset; no store updates

### Before the Network's Table Loads

A network can be current before its node and edge tables are in `TableStore`: after a page reload a workspace network has none until its load lands. `MappingForm` and `BypassForm` read the table for the property's group in the wrapper and, while it is missing, show `TableLoadingMessage` in the popover instead of the form (the Close button stays). The form opens on its own once the table lands. `BypassForm` waits for the network's view as well, because it takes a snapshot of the selection when it mounts. They used to read `table.columns` regardless, and the throw sent the app to its error page.

### Column and Mapping Type

- A column or mapping type that `typesCanBeMapped` rejects for the other selection is disabled, with a tooltip naming the conflict.
- The current column and mapping type stay enabled even when rejected. A CX2 file can carry a mapping the form would not offer, such as a passthrough from an integer column onto a color, and the form shows it instead of opening blank (#831).
- Every option is a direct `MenuItem` child of its `Select`. MUI matches the `Select` value against those children's `value` props, so an option wrapped in a `Tooltip` leaves the current value unmatched.

### Discrete Mapping

- Builds the value list from the selected column and existing mapping keys.
- Allows multi-select operations (select all/none); batch delete of mapping entries.
- A search field above the table filters rows by case-insensitive substring of the value. While a filter is active the form shows "N of M values".
- Bulk actions apply to the filtered rows only. Select all selects the matching rows, and typing a filter drops selected rows it hides.
- Mapped values set while filtered persist after the filter clears. Clearing the field restores every row.
- The search text belongs to one column of one network. Changing the mapped column or the current network clears it, and switching back does not restore it. Two networks can share a column name, so the network id is part of the owner. The form stays mounted across both changes, so the reset happens during render.
- Updates propagate via `setDiscreteMappingValue` and are recorded for undo/redo.
- The value table is windowed (see [Windowed tables](#windowed-tables)). The value list and each missing key's warning tooltip text are memoized. Rows are keyed by value, not index: `rowKey` prefixes the value type, so `1` and `'1'` differ, and writes list values as JSON, so `['a,b']` and `['a', 'b']` differ. The value list holds one row per `rowKey`. `columnValueSet` keeps list values by reference, so two nodes with equal-content lists yield two values; the form merges them, and a mapping key with the same contents joins that row. The row keeps the mapping key, because `vpValueMap` looks lists up by reference. It is in the column when any value with its `rowKey` is.

### Continuous Mapping

- Validates attribute types (only numeric types are eligible).
- Supports min/max editing and control point manipulation (add/remove/drag).
- Dragging a handle moves its control point to the value under the pointer. In the number form a handle moves on both axes (attribute and visual property value) and stays inside the chart; its end handles move up and down only. In the color and discrete forms an inner handle moves along the gradient and stays on it; the end handles do not move.
- The handles use `PointerDraggable` (`src/components/PointerDraggable.tsx`), which measures every move from the press. react-draggable's `<Draggable>` added each move to its last committed position, and React 18 commits mouse-move updates in a later task, so moves were lost and a handle (and the value it set) fell behind the pointer (#901). `ContinuousMappingHandleDrag.spec.tsx` guards this.
- Numeric mappings display a line chart; color mappings display a gradient and color editors.

### Bypass

- Adds per-element overrides (by ID or selection) that take precedence over mapping/defaults.
- Provides remove-all and per-entry deletion.
- The details table names each element by a column the user picks: at first the column the label is mapped to, else `name`, else the first column. A label mapping can name a column the table does not have; it is skipped. When the table has no columns, a plain **ID** header replaces the column list and elements are named by their ID (#1112). An element with no table row is also named by its ID, even when the table has columns.
- With nothing selected, the form lists every element that has a bypass. An element without attributes may have no table row, so the form accepts an ID found in the table or in the network view. A bypass whose element is in neither is left out.
- The details table is windowed (see [Windowed tables](#windowed-tables)). Each element's label is computed once, and the sort reruns only when the element set, its order, or the label column changes. Setting or removing one bypass replaces the element map but keeps its keys, so `useElementIds` returns the same id array and the sort memo does not rerun. The divider between the two sections is one fixed-height row. Element rows are keyed `element:<id>`, so the divider's `divider` key cannot equal an element's key.

### Windowed tables

- `useWindowedRows` (`src/components/virtual/useWindowedRows.tsx`) mounts only the rows in view plus 8 rows of overscan. A high-cardinality column (for example `name`) maps to thousands of rows, each with a `Tooltip` and a value form.
- Spacer rows (`SpacerRow`) inside the `<TableBody>` stand in for the unmounted rows. The sticky header and table semantics stay intact, and the scroll height covers every row.
- Every row has one fixed height (`DISCRETE_ROW_HEIGHT`, `BYPASS_ROW_HEIGHT`). Long values truncate with an ellipsis; the full value is in the cell's `title`.
- Before the container is measured, the hook mounts the first 32 rows. A laid-out container that measures 0px (an empty list about to fill) also gets 32 rows, not every row. Only a container with no layout box (jsdom, `display: none`; `getClientRects()` is empty) renders every row. The hook measures again before paint whenever the row count changes.
- `DiscreteMappingForm.spec.tsx` and `BypassForm.spec.tsx` render 5,000 values and assert fewer than 100 mounted rows and a reachable last value.
## Integration Points

- **VisualStyleStore**: Reads/writes visual property defaults and mappings.
- **TableStore**: Supplies columns, types, and values for mapping selection.
- **ViewModelStore**: Provides selection context for bypass operations.
- **UndoStore**: Records changes (set/delete mapping entries, bypass edits) for undo/redo.

## Design Decisions

- **Single entry point per VP**: `VisualPropertyValueForm` centralizes type-to-editor dispatch for consistency.
- **Column-driven mapping**: Mapping forms are driven by actual table metadata/values to prevent invalid choices.
- **Explicit confirm/cancel**: Prevents accidental writes; enables clean undoable operations.

## Future Improvements

- Keyboard shortcuts for common actions (add point, delete mapping entry).
- Preview panel showing immediate visual impact on sample elements.
