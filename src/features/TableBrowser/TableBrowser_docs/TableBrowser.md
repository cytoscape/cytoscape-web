# TableBrowser Feature

## Overview

The TableBrowser feature provides an interactive data grid interface for viewing and editing network data. It displays node, edge, and network attribute tables in a spreadsheet-like format using the Glide Data Grid library. Users can edit cell values, sort columns, create/delete columns, and interact with the network visualization through table selections.

## Architecture

The TableBrowser is a complex component that manages three separate data grids:
- **Node Table**: Displays node attributes and allows editing node properties
- **Edge Table**: Displays edge attributes and allows editing edge properties  
- **Network Table**: Displays network-level metadata and properties

## Component Structure

### Main Component
- **TableBrowser.tsx**: The main component that orchestrates the three tabbed data grids
  - Manages tab state (Nodes/Edges/Network)
  - Handles cell editing, column operations, and selection synchronization
  - Integrates with undo/redo system
  - Syncs selections between table and network visualization

### Supporting Components
- **TableColumnForm.tsx**: Forms for creating, editing, and deleting table columns
- **components/ColumnMenuButton.tsx**: The menu button of the column headers
- **components/TableColumnMenu.tsx**: The menu it opens
- **components/TableColumnDialog.tsx**: The rename and delete dialogs, opened from the menu and the toolbar
- **utils/columnActions.ts**: Sort, copy values, duplicate, rename and delete columns
- **NetworkInfoPanel.tsx**: Displays network-level information in the Network tab
- **Icon.tsx**: Custom icons for table operations (sort, edit, duplicate, rename)
- **TableBrowserContextMenu.tsx**: Context menu for table operations

## Behavior

### Data Display
- Tables are displayed using Glide Data Grid, a high-performance data grid library
- Each table shows rows for nodes/edges and columns for attributes
- The grid gets the number of rows shown (`rows.length`), not the range of the
  element ids: ids have gaps, and the table narrows to the selected elements.
  The range used to be the row count, which left blank rows the user could select
  and open for editing (#1169). With no rows, only the header is shown
- Glide draws row lines down to the bottom of the pane, rows or not.
  `TableGrid` makes the ones below the last row transparent through
  `getRowThemeOverride`; the column lines stay, as Glide has no way to end them
- A cell can be selected with no row behind it: Glide's Select all selects one
  in an empty table, and a selection outlives its row. `TableGrid` does not
  show such a cell, `handleGetCellContent` makes it read-only, and the toolbar
  hides the Apply Value buttons
- Cell values are formatted based on their data type (string, number, boolean, list, etc.)
- Column widths can be resized and persisted in UI state
- Every column of the table is listed. The stored `tableDisplayConfiguration`
  holds display choices only (order, width, shown or hidden), and the browser
  resolves it against the table's columns on every read
  (`useTableDisplayConfiguration`, `resolveTableDisplayConfiguration` in
  `models/TableModel/impl/tableDisplayConfiguration.ts`). A column the
  configuration does not name comes last, shown; an entry whose column is
  gone is dropped. Code that adds a column (an import, a service app, the
  App API, an undo) therefore changes only the table. Any edit in the browser
  writes the resolved configuration back (#1039)

### Scrolling to a Column
- `useColumnScrollRequest` brings one column into view: it reads the
  non-persisted `TableScrollStore`, calls Glide's
  `DataEditorRef.scrollTo(col, -1, 'horizontal')` (row -1 is the header, so
  an empty table scrolls too; Glide scrolls only when the column is outside
  the viewport) and clears the request (#1042)
- Requests come from code that cannot reach the grid: Insert new column,
  Duplicate,
  Table from File (the first column the join added) and the App API's
  `table.scrollToColumn`
- `requestScrollToColumn` records a request only while the browser shows
  that table: the bottom panel open, on the matching Nodes or Edges tab, for
  that network (`getTableBrowserTable` in `models/UiModel/impl/uiImpl.ts`).
  Otherwise nothing happens: a request never opens the panel, switches the
  tab or the network, and is not kept for later. The browser drops any
  request it cannot carry out, including one for a hidden column
- A recorded request is dropped by the store itself as soon as the browser
  stops showing its table (panel collapsed, tab or network changed), since a
  collapsed browser is unmounted and could not drop it
- The hook waits until the grid shown has laid itself out at the pane's
  measured width (`useGridLaidOut`), so `panel.open` followed at once by a
  scroll request lands. Two waits in one: `useContainerWidth` reads 0 on the
  first render after the panel opens (the grids are then sized to the
  window), and Glide sizes itself with its own ResizeObserver a frame or
  more after it mounts, rendering no scroller until then, so `scrollTo` is a
  silent no-op. `TableGrid` reports Glide's `onVisibleRegionChanged`, which
  Glide fires as it records its size, with the width it was given; a grid
  mounts on every panel open and tab change, and reports `undefined` on
  unmount. Measuring the pane alone raced Glide and lost on WebKit
- Glide draws whole columns from the first one in view, so after a scroll to
  the last column the space past it can be blank

### Cell Editing
- Cells are editable inline based on their data type
- Changes are tracked in the undo/redo system
- Validation ensures data type consistency
- List-type values support comma-separated input

### Selection Synchronization
- Row selections in the table are synchronized with network visualization
- Selecting rows in the table highlights corresponding nodes/edges in the network view
- Selecting nodes/edges in the network view updates table row selections
- Multi-select is supported with checkboxes

### Column Menu
- Every header has a menu button (`MoreVert`) at its right, shown on hover or
  keyboard focus. Opening it selects that column only. The items: Sort A to Z,
  Sort Z to A, Copy Column Values, Rename Column..., Duplicate Column, Delete
  Column. For the virtual columns (ID, Source Node, Target Node), which are not
  in the table, only the two sorts and the copy are enabled
- Glide paints the headers on a canvas, so there is no element per header.
  `ColumnMenuButton` is ONE real button laid over the grid, moved to the
  hovered header (Glide's `onItemHovered`), or the one whose menu is open. While
  hidden it lets clicks through to the canvas. A real button rather than Glide's
  own `hasMenu` drawing: that one cannot take the keyboard focus. It is one Tab
  stop before the grid; the left and right arrows move it between columns
- The table can change while the menu or a column dialog is open (an app, or
  another tab of the workspace). `useColumnTarget` keeps their columns by name
  with the network and table, and closes them when another table is shown or
  one of the columns is gone
- `drawColumnHeader` replaces Glide's header drawing to crop a name with an
  ellipsis where the button's room starts (`HEADER_MENU_SPACE`). The room is
  kept whether the button shows or not, so a name does not change on hover
- A column with no saved width is sized by `useAutoColumnWidths`, not by Glide:
  Glide measures the name in the lighter cell font and knows nothing of the
  button. It measures the header and ten rows, once per column
- Copy Column Values writes one value per line in the order of the rows shown,
  quoting a value with a line break, tab or quote as Glide's own copy does

### Column Operations
- **Create Column**: Add new attribute columns to node or edge tables. The new column comes last, after the existing columns, which keep their order; it is selected and scrolled into view (#1042). Insert new column writes no configuration entry, so the column is listed last the same way a column added by any other path is. Names are compared ignoring case, as in Cytoscape Desktop: a name another column already has is rejected, and so is `id` in any letter case
- **Duplicate Column**: Adds a copy right after the original, with its width, and selects and scrolls to it. `TableStore.duplicateColumn` returns the copy's name, and `duplicateTableColumn` writes the copy's configuration entry after the original's entry (counting hidden columns); without that entry the copy would be listed last (#1042)
- **Edit Column**: Modify column name and data type. The same name rules apply, but changing only the case of the column's own name is allowed (except to a variant of `id`)
- **Delete Column**: Remove columns from tables. The menu deletes its column; the toolbar's button deletes every selected column that is not virtual, after one confirmation that lists them, as one undo entry (`DELETE_COLUMNS`; a single column stays `DELETE_COLUMN`)
- **Sort**: Sort table rows by column values (ascending/descending). Source Node and Target Node sort by the node names shown, ID by its number (`e2` before `e10`, `-1` before `1`, `elementIdSortKeys`). The sort is saved per table: a table without one is shown unsorted, whatever the table shown before was sorted by
- **Resize**: Adjust column widths by dragging a header border. The column
  widens or narrows as the pointer moves (`useLiveColumnWidths`): Glide draws
  each column at the width its `columns` prop gives, and the save
  (`handleColumnResizes`: store, display configuration, undo entry) runs only
  on release, so the grid lays the drag's widths over its columns until then.
  A drag step re-renders `TableGrid` alone, and Glide redraws only the cells in
  view, so it costs the same on any table. The live widths are dropped in the
  task that saves, so the saved ones replace them in one render, and on every
  release whether it saved or not: a plain click on the border of a selected
  column still gets the other selected columns reported at the minimum width
  as Glide ends the press, and those must not stay drawn. Virtual
  columns get no live width, as they get no saved one. Other selected columns
  follow during the drag when the dragged column is the first selected one
  (Glide reports them on each move only then), otherwise on release
- **Fit**: Double-click a header border to fit the column on its left to its
  name and the rows in view, between 80 and 320px (`useColumnAutoFit`,
  `utils/columnFit.ts`). Only the rows in view are read, so a fit costs a few
  dozen text measures on any table. Glide 5 ends every press on a border as a
  resize, and a press that never moved reports the minimum width, so a plain
  click used to shrink the column: the hook passes `onColumnResize` to tell a
  drag from a click, and a click keeps the width. Glide reports a release for
  each selected column after the pressed one, in one task; the hook treats
  them as one gesture, so a double-click fits every selected column. The
  widths of one gesture are saved together (`handleColumnResizes`): saved one
  call at a time, each call started from the configuration of the last render
  and only the last column's width stuck. Virtual columns (ID, Source Node,
  Target Node) have no configuration entry and keep their width, fitted or
  dragged

### Integration Points

- **NetworkStore**: Reads network data (nodes, edges)
- **TableStore**: Reads and writes table data (node/edge attributes)
- **ViewModelStore**: Synchronizes selections between table and visualization
- **UiStateStore**: Manages tab state, column widths, and panel visibility
- **TableScrollStore**: Short-lived requests to scroll a column into view
- **UndoStore**: Tracks edits for undo/redo functionality
- **VisualStyleStore**: Accesses visual style information for display

## Design Decisions

### Why Glide Data Grid?
- High performance for large datasets (thousands of rows)
- Built-in support for cell editing, selection, and virtualization
- Customizable cell renderers for different data types
- Efficient rendering with row/column virtualization

### Selection Model
- Uses a dual-selection model: table row selection and network element selection
- Selections are bidirectional - changes in either view update the other
- Selection state is stored in ViewModelStore for consistency

### Data Type Handling
- Values are stored as serialized strings in the table store
- Deserialization happens at display time based on column data type
- Validation ensures type safety when editing cells

### Undo/Redo Integration
- Each cell edit creates an undo command
- Batch operations (like column operations) create single undo entries
- Undo/redo operations restore both table data and network visualization state
- Undoing a column delete puts the column back where it was listed: same
  position, width and shown/hidden state (#1051). Both delete paths (the
  Table Browser's Delete Column, App API `table.deleteColumn`) drop the column's
  configuration entry, so they record it and its index in the DELETE_COLUMN
  undo params, built by `deleteColumnUndoParams` in
  `data/tableDisplay/columnConfiguration.ts`. Undo restores the table and
  re-inserts the entry at that index; redo deletes the column again and drops
  the entry. An undo entry recorded without one (no stored configuration, or
  recorded before #1051) restores the column listed last. Restoring replaces
  any entry already under the column's name: the column did not exist, so
  that entry is stale
- A column's entry follows its name on a rename and on undo and redo of one
  (`renameStoredColumnEntry`), keeping its place and settings. An undone
  rename used to leave the entry under the new name, so the column came back
  last at default settings, and a column later restored under that name took
  the stale entry's settings
- Undo of a column delete or rename also restores the style mappings it
  changed, and redo changes them again (#1053). The cascade lives in
  `data/tableDisplay/columnMappingUndo.ts`, shared by both paths. It acts on
  the active style's mappings whose visual property belongs to the column's
  table (node or edge) and that read the column AFTER the table write: the
  write notifies store listeners synchronously (the App API's
  `data:changed`), and one may set, replace or add a mapping during it.
  - The record of what to restore is taken at cascade time: each mapping the
    cascade changed, as it was just before, plus the action (`delete` or
    `rename`). The edit posts its undo entry before the write, so an entry a
    listener records lands after it, with a placeholder holding only the
    action (`pendingColumnMappings`); `finishColumnMappingCascade` runs the
    cascade and swaps the real record into that entry, found by the
    placeholder object. Redo returns the record of its own cascade, and the
    undo stack keeps it, so the next undo restores what that redo changed.
    Undo restores only what the cascade changed: a mapping a listener
    replaced with one on another column is left as the listener set it.
  - The record is a trailing param of the DELETE_COLUMN or RENAME_COLUMN
    entry, tagged `kind: 'columnMappings'` and found by
    `findColumnMappingUndo`, which validates it with zod since undo stacks
    are persisted; a malformed record is ignored. A continuous mapping in it
    must have `min`, `max` and `controlPoints`, each with a `value`.
  - A delete or rename keeps its action even when no mapping reads the
    column (the record then lists none), so redo still applies it. "Leave the
    mapping(s) as is" records nothing, and entries recorded before #1053 undo
    the column only.
  - The dialogs list only mappings of the column's own table: an edge
    mapping that reads an edge column of the same name as a node column is
    not affected (the toolbar used to delete or retarget it too)

## Future Improvements

- Add filtering/search capabilities to tables
- Support for exporting table data to Excel (CSV and TSV: **Data → Export → Table to File...**, see `DataMenu.md`)
- Column reordering with drag-and-drop
- Bulk edit operations for selected rows
- Custom cell renderers for specific data types (e.g., URLs, images)

