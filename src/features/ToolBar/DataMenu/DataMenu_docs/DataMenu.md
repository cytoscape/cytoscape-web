# DataMenu Feature

## Overview

The `DataMenu` feature implements the **Data** toolbar menu. It centralizes all operations related to **loading, saving, importing, exporting, and cleaning up networks and workspaces**. It is the main entry point for interacting with NDEx, files, demo networks, and table joins.

## Architecture

- **UI Component**
  - `index.tsx` (`DataMenu`): Renders the **Data** trigger and its `DropdownMenu`, and owns every dialog the menu's rows open (see [Dialogs](#dialogs)).

- **Menu Item Components**
  - **Loading / Opening**
    - `LoadFromNdexMenuItem`: Search and load networks from NDEx.
    - `LoadWorkspaceMenuItem`: Load saved workspaces from NDEx.
    - `LoadDemoNetworksMenuItem`: Load sample/demo networks.
    - `OpenNetworkInCytoscapeMenuItem`: Open current network in Cytoscape Desktop.
  - **Import**
    - `ImportNetworkFromFileMenuItem` (`UploadNetworkMenuItem`): Import networks from local files (e.g. CX/CSV).
    - `JoinTableToNetworkMenuItem`: Join external tables to existing networks (TableDataLoader integration).
  - **New Network** (submenu)
    - `NewNetworkFromSelectionMenuItem` (`mode` = `SubnetworkEdgeMode.AllEdges` / `SelectedEdges`): **From Selected Nodes, All Edges** and **From Selected Nodes, Selected Edges** (#1056). Creates a local network from the selection in the current network's view through `useCreateNetworkFromSelection`; the model side is `models/CyNetworkModel/impl/subnetwork.ts`. As in Cytoscape Desktop, *All Edges* keeps every edge whose two ends are selected and ignores the edge selection, while *Selected Edges* keeps only the selected edges and adds their end nodes, so selected edges alone are enough. The new network keeps the table rows (all columns), node positions, every named visual style and the bypasses of the kept elements; it drops opaque aspects, which may name elements that were left out, and starts with nothing selected. It is named `<source>(n)` like Desktop's subnetworks (the counter is a `BigInt`, so any suffix counts on exactly). Its summary is marked `hasLayout: true` so the initial layout never replaces the copied positions, and the CX2 round-trip keeps `z`. Enablement runs the same `getSubnetworkElements` as the command, so selected ids no longer in the network do not enable it. The rows are disabled, with a tooltip, without a loaded network, without the selection the mode needs, or while a hierarchy's subsystem view is active.
    - `DuplicateNetworkMenuItem`: **Duplicate Network**, after a separator. Copies the whole current network (`useCloneNetwork`). Both commands share `useAddLocalNetworkCopy`, which round-trips the network through CX2, then hands it to `useAddLocalNetwork` to register it, add it to the workspace and open it.
    - `NewEmptyNetworkMenuItem`: **Empty**, right after Duplicate Network (#1075). Creates a local network with no nodes or edges (`useCreateEmptyNetwork`, through the same `useAddLocalNetwork`; the model side is `models/CyNetworkModel/impl/emptyNetwork.ts`). It is always enabled, since it needs no current network; clicked before startup ends, it waits for it (`onCrossTabSyncReady`), because startup replaces the workspace and then navigates. The network is named `Network`, or `Network <n>` with the first free number when the workspace has that name, and is bound to the Minimal style (`sourceHasStyle: false`). Its tables have the columns a SIF import creates, so nodes and edges added by hand get a name, and its summary is marked `hasLayout: true` so no later initial layout moves them.
  - **Saving / Exporting**
    - `SaveToNDExMenuItem`: Save current network to NDEx.
    - `CopyNetworkToNDExMenuItem`: Copy network to NDEx as a new entry.
    - `DownloadNetworkMenuItem`: Download network data.
    - `SaveWorkspaceToNDExMenuItem`: Save current workspace to NDEx.
    - `SaveWorkspaceToNDExOverwriteMenuItem`: Overwrite an existing NDEx workspace.
    - `ExportNetworkToImageMenuItem` (`ExportImageMenuItem`): Opens the `ExportImage` dialog (`PdfExportForm`/`PngExportForm`/`SvgExportForm`) to export the network view as an image or PDF. An outlined info box above the actions shows the Cytoscape Web citation, links its DOI, and copies the references as text or BibTeX (`HelpMenu/useCopyCitations`). Each form writes the citation into the saved file's metadata (`citationMetadata.ts`: PNG `tEXt` chunks, SVG `<metadata>`, PDF `/Info` via an incremental update).
    - `ExportTableToFileMenuItem`: Opens the `ExportTable` dialog (`ExportTableToFile/`), which saves the current network's node, edge or network table as a CSV or TSV file: every column of the table, and all rows or only the rows of the nodes or edges selected in the network view. The network table is the summary's `properties` in one row, keyed by the network id (`networkTable`); it has no selected-only option. The Table Browser's **Export table to file…** toolbar button opens the same dialog with `initialTableType` set to the tab shown. **Include element ID** (checked by default) writes each element's id in a first `id` column, as `tableApi.exportTableToTsv` does. `tableToDelimitedText` writes the text: one header row, list items joined with `|`, a missing value as an empty cell, and cells quoted where the format needs it (papaparse); it reads only a row's own cells, so a column named like an `Object.prototype` member (`toString`) with no value is an empty cell. The blob URL is revoked once the download is handed over. **Import › Table from File** reads the file back with the same values once each column is given its data type there (the import guesses a list column as String) with `|` as the list delimiter. Not kept: a list item that itself holds `|` reads back as two items, spaces around list items are trimmed (`parseValue`), and an empty String or empty list is an empty cell, which the join skips (no value). Its Key Column for Network offers **Element ID** (`ELEMENT_ID_KEY`), which joins the file's `id` column back on the element id, as `tableApi.importTableFromTsv` does by default. Cells are written as they are, with no spreadsheet-formula escaping (escaping would change the values that read back); the manual warns about cells starting with `=`, `+`, `-` or `@`. The Source Node and Target Node columns of the Table Browser are not table columns and are not written. A table with no columns and Include element ID unchecked cannot be exported: the dialog disables Export.
  - **Cleanup**
    - `RemoveNetworkMenuItem`: Remove the current network from the workspace.
    - `RemoveAllNetworksMenuItem`: Remove all networks.
    - `ClearWorkspaceMenuItem`: **Clear Workspace**, after a separator. Like Cytoscape Desktop's Close Session: removes every network, style and filter at once (`clearWorkspace`, through `useClearWorkspace`, which also moves the URL off the deleted network). Favorite styles, installed apps with their global data, and settings are kept; edited presets go back to the originals. The workspace keeps its id but becomes an untitled local one, so the next **Save Workspace** asks for a name instead of overwriting the NDEx workspace it came from. It works through the stores, without a reload, and other tabs follow through cross-tab sync. The row is enabled without networks too, since styles and filters can be left, but only once startup has ended (`isCrossTabSyncReady`), because startup navigates to the network it read.

Clear Local Cache, which used to close this menu as "Clear Local Database",
moved to **Help › Developer** (#989): it is a troubleshooting tool, and here it
was too easy to click by accident.

The main `DataMenu` component wires these items into a hierarchical menu model.

## Behavior

### Menu Layout

- The `DataMenu` builds a `menuItems` array passed to `DropdownMenu`, grouping related operations:
  - **Open from NDEx / Workspace / Sample Networks**
  - **Open in Cytoscape Desktop**
  - **Import** (file import + table join)
  - **New Network** (from the selection, a duplicate, or empty), between two separators
  - **Save / Copy / Download / Export**
  - **Remove**
  - **Clear Workspace**
- Separator items (`{ separator: true }`) visually segment logical groups.

### Interaction Flow

- **Opening the menu**
  - Clicking the **Data** button toggles the `DropdownMenu` anchored to it (inside the toolbar's `MenuBar`).
- **Executing actions**
  - Each item is rendered as a template row component (e.g. `LoadFromNdexMenuItem`). A row decides whether it is enabled and what its tooltip says, and calls its `onClick`.
  - An immediate action (Open Sample Networks, Download, a Save Workspace overwrite) closes the menu and continues in the background, reporting failures through the message snackbar.

### Dialogs

No row renders a dialog. A row is unmounted with the menu, and a dialog rendered inside it is a React child of the menu but lives in its own DOM portal, so every click, focus change or key in the dialog made the menu guess whether the dialog was still "inside" it. Every wrong guess closed the menu and unmounted the dialog (#784). `DataMenu` owns each dialog instead: the row's `onClick` closes the menu, then opens the dialog.

| Row                                        | Dialog (owned by `DataMenu`)                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Open Network(s) from NDEx                  | `LoadFromNdexDialog` (state in `loadFromNdexDialogStore`)                                  |
| Open Workspace from NDEx                   | `LoadWorkspaceDialog`                                                                      |
| Open Network in Cytoscape Desktop          | `CytoscapeDesktopPermissionDialog`, first use only (`useCytoscapeDesktopPermissionNotice`) |
| Import › Network from File                 | `FileUpload` (state in `fileUploadDialogStore`, lazy)                                      |
| Save Network to NDEx                       | HCX warning and "Networks out of sync", from `useSaveNetworkToNDExFlow`                    |
| Save Copy to NDEx                          | HCX warning, from `useSaveNetworkCopyToNDExFlow`                                           |
| Save Workspace / Save Workspace As         | `WorkspaceNamingDialog`, mounted only while open                                           |
| Export › Network to Image                  | `ExportImage` (lazy, re-keyed on every open)                                               |
| Export › Table to File                     | `ExportTable` (lazy, mounted only while open)                                              |
| Remove / Remove All / Clear Workspace      | `ConfirmationDialog`                                                                       |

- A flow whose dialog opens only after async work (the NDEx saves) lives in a hook the menu calls. It returns `{ start, dialogs }` and reads network data from the stores when the save runs, so the always-mounted menu subscribes to none of it.
- A dialog that stays mounted and only toggles `open` re-keys itself on every open, so its fields re-seed (`ExportImage`). A dialog that subscribes to the whole workspace mounts only while open (`WorkspaceNamingDialog`).
- `src/features/ToolBar/menuRowDialogs.test.ts` fails if a row, or anything it renders or lazy-loads, renders a dialog.

### NDEx folders and shortcuts in `LoadFromNdexDialog`

- Folder listings request `format=compact`. The default format omits each item's `attributes`, so a shortcut loses its target, target type and status (#817).
- A shortcut acts on its target: `getNetworkIdForFileItem` resolves the id that selecting, loading or opening a folder uses. Each row carries both ids: `data-testid` holds the row's own uuid, `data-target-id` the id it opens.
- Shortcuts to a folder are listed under **Folders**; shortcuts to a network under **Networks**.
- A shortcut whose target is `IN_TRASH` or `DELETED` is disabled, with a tooltip saying why (`getUnavailableShortcutReason`).
- Folder listings never carry a network's node count or file size. `enrichFileItemsWithSummaries` fills them in, and a shortcut's counts, from one batched summary request (#819).
- `test/playwright/load-from-ndex-folders.spec.ts` covers all of the above against a route-mocked NDEx.

- **State & Store Integration**
  - Individual menu items integrate with various stores:
    - `WorkspaceStore` for managing networks/workspaces
    - `NetworkStore`, `TableStore`, `NetworkSummaryStore` for network/table data
    - `UiStateStore` for view state
    - NDEx and file APIs for persistence

## Design Decisions

- **Single Entry Point for Data Operations**
  - Concentrates all data-related actions under one menu, making it easier for users to find operations.

- **Rows decide, the menu hosts**
  - Each menu item is a small component that computes its enabled state and tooltip.
  - `DataMenu` owns layout, closing, and every dialog and multi-step flow (see [Dialogs](#dialogs)).

- **`DropdownMenu`**
  - Enables nested grouping (e.g. Import → From File / Import Table) and template rows.

- **Close-on-Action Pattern**
  - Every row closes the menu when it acts, before any dialog shows, so no menu is left open under a dialog.

## Related Documentation

- `DataMenu_docs/WorkspaceMenuItems.md` - Detailed documentation for workspace menu items (Load, Save, Overwrite)

## Future Improvements

- Add recent networks/workspaces section for quick reopening.
- Surface NDEx connection status and active account in the menu header.
- Add keyboard shortcuts for high-frequency operations (e.g. Save, Download, Reset).
- Provide a "dry-run" or preview mode for destructive operations like Remove All Networks.
