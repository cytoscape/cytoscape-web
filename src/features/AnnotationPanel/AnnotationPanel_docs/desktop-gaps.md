# Annotations: gaps against Cytoscape Desktop

Compares cw5 network annotations with Cytoscape Desktop 3.10+ (Ding renderer) and the
[Annotations page of the Desktop manual](https://manual.cytoscape.org/en/latest/Annotations.html).

- Desktop citations name files in `cytoscape/cytoscape-impl` at commit `ca46400`,
  under `ding-impl/ding-presentation-impl/src/main/java/org/cytoscape/ding/`.
  `cyannotator/` is shortened to `CA/`.
- Desktop behaviour comes from reading its source. Nothing was run in Desktop.
- cw5 citations are `file:line` from `src/` or a test name. Claims not confirmed by a test or a
  run are marked unverified.

Status values:

| Status  | Meaning                                                             |
| ------- | ------------------------------------------------------------------- |
| done    | Same user-visible behaviour as Desktop, or a superset.              |
| partial | The feature exists; a named part of Desktop's behaviour is missing. |
| missing | No cw5 code path.                                                   |

## Gap table

### Create

| Feature                     | Desktop behaviour                                                                                                     | cw5     | Evidence                                                                                                                                           |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Create from a toolbar       | Per-type toggle in the Annotation panel; crosshair; one click places (`CA/ui/AnnotationMediator.java:384-404`)        | done    | `features/FloatingToolBar/AddAnnotationButton.tsx:20-71`; crosshair `annotationEditor.ts:652-655`                                                  |
| Create from the canvas menu | Add → "<Type> Annotation..." at the right-click point (`CyActivator.java:270-322`)                                    | done    | `NetworkContextMenu.tsx:284-310`                                                                                                                   |
| Cancel a create             | Esc, toggle again, right-click, tab or view switch                                                                    | partial | Esc `annotationEditor.ts:645-650`; right-click `:569-573`; toggle `AddAnnotationButton.tsx:38-40`. A network switch is not handled (unverified).   |
| Placement                   | Click point becomes top-left; image centred at natural size                                                           | done    | Shape and Bounded Text also take a drag-to-size box: test "a click-drag draws a Shape at the dragged size" (`annotationEditorUx.test.ts`)          |
| Text entry                  | Text typed in the Appearance tab after placing                                                                        | done    | Inline text box on the canvas, `annotationEditor.ts:335-434`; test "a placed Text takes typing at once and Enter creates it as one undo entry"     |
| Arrow create                | Two clicks; source must be an annotation; target snaps to annotation, node, point; no message on a missed first click | done    | `annotationEditor.ts:592-621`; candidate highlight `:516-556`; test "a first click off every annotation is reported, and the create stays pending" |
| Style inheritance           | New annotation takes the editor's last values                                                                         | partial | `annotationEdits.ts:272`, `AnnotationStore.ts:324`. Held in memory only; a page reload resets to model defaults.                                   |
| After create                | Selected, Appearance tab opens                                                                                        | done    | `annotationEdits.ts:295-296`                                                                                                                       |
| Commands / CyREST           | `annotation add shape/text/bounded text/image`; no `add arrow`                                                        | done    | App API `addAnnotation` `app-api/core/annotationApi.ts:234`; adds arrows too                                                                       |

### Select

| Feature               | Desktop behaviour                                                              | cw5     | Evidence                                                                                                                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Canvas selection gate | Off by default; a toggle or a create turns it on (`DVisualLexicon.java:94-96`) | done    | No gate: a click on a foreground annotation selects it. Test "a click on a foreground annotation selects it with no mode to turn on"                                                                         |
| Click, additive click | Click selects; Shift or Ctrl/⌘ toggles                                         | done    | `annotationEditor.ts:946-959`                                                                                                                                                                                |
| Hit priority          | Foreground annotations above nodes; background below nodes and edges           | done    | `annotationEditing.ts:98-139`; test "a foreground annotation over a node still takes the click"                                                                                                              |
| Hit shape             | Unrotated bounding box for every type, arrows included                         | partial | Same box rule, `annotationEditing.ts:124-127`. An arrow's box is the rectangle its line spans (`annotationPainter.ts:1083-1094`), so a click far from a diagonal line selects it. Desktop has the same flaw. |
| Group member click    | Selects the group                                                              | done    | `annotationEditing.ts:128` (`topLevelOf`)                                                                                                                                                                    |
| Rubber band           | Shift or Ctrl/⌘ drag; top-level annotations fully inside                       | done    | `annotationEditor.ts:966-971`, `:796-820`; `insideRect` `annotationEditing.ts:253`                                                                                                                           |
| Select All / None     | Panel buttons; "N of M selected" label                                         | partial | Buttons `AnnotationPanel.tsx:519-535`. No count label.                                                                                                                                                       |

### Move, resize, rotate

| Feature             | Desktop behaviour                                                   | cw5     | Evidence                                                                                                                      |
| ------------------- | ------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Move by drag        | Moves selected annotations and selected nodes together              | partial | `annotationEditor.ts:960-962` moves annotations only. Selected nodes stay put.                                                |
| Nudge               | Arrow keys 2 px, Shift 15 px; one merged undo step                  | done    | `useAnnotationShortcuts.ts` (2 / zoom, 15 / zoom model units); burst merged by `nudgeAnnotations` `annotationEdits.ts`        |
| Resize              | 8 handles on the selection's union box; all selected scale together | done    | `annotationEditor.ts:934-943`; `resizeUpdates` `annotationEditing.ts:390`                                                     |
| Resize, keep aspect | Shift + corner handle                                               | done    | `resizedBox(..., event.shiftKey)` `annotationEditor.ts:760`                                                                   |
| Text resize         | Scales font size                                                    | done    | Manual "Editing Annotations"; `resizeUpdates`                                                                                 |
| Rotate              | Ctrl/⌘ + drag a handle                                              | done    | `annotationEditor.ts:937-939`; also a rotate knob, `:683-700`. Test "shows above a single selection and rotates it by a drag" |
| Rotate, exact       | Rotation slider in Appearance                                       | done    | `AnnotationPropertiesPanel.tsx:941-953` (numeric field)                                                                       |

### Properties

| Feature              | Desktop behaviour                                                         | cw5     | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------- | ------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open the editor      | Double-click, "Modify Annotation...", or panel selection                  | done    | `annotationEditor.ts:983-1010`; `AnnotationContextMenu.tsx:152-163`. Panel selection does not open it.                                                                                                                                                                                                                                                                                                                          |
| Text                 | Text, font (all system fonts), style, size combo, colour                  | partial | `AnnotationPropertiesPanel.tsx:692-738`. Font list is nine fixed names (`FONTS`, `:78-88`). No text opacity control.                                                                                                                                                                                                                                                                                                            |
| Shape fill           | None / colour / gradient editor; fill opacity                             | done    | `FillEditor` in `AnnotationPropertiesPanel.tsx`: mode None / Colour / Linear / Radial, a direction for linear, stop colour, position, add, remove; text from `models/AnnotationModel/impl/gradient.ts`. A gradient shows no single colour well. Any edit rewrites pre-3.8 `fillType=LinearGradient` as `lingrad(...)`. Radial centre and radius are kept, not editable. Desktop parsing of cw5-written gradients is unverified. |
| Shape border         | Colour, opacity, width 0-13                                               | done    | `AnnotationPropertiesPanel.tsx:803-832`                                                                                                                                                                                                                                                                                                                                                                                         |
| Shape type           | 12 shapes plus CUSTOM (kept, not offered)                                 | done    | `SHAPES` `AnnotationPropertiesPanel.tsx:43-56`; drawn `annotationPainter.ts:357-430`                                                                                                                                                                                                                                                                                                                                            |
| Image                | Border, opacity, brightness, contrast                                     | done    | Opacity, brightness and contrast (-100 to 100) `AnnotationPropertiesPanel.tsx:768-802`; border `:803-832`. Drawn `annotationPainter.ts:978-985`.                                                                                                                                                                                                                                                                                |
| Arrow                | Line colour, opacity, width; per end: head, colour, opacity, size, anchor | partial | `AnnotationPropertiesPanel.tsx:851-940`. Opacities are the alpha byte of `lineColor`, `sourceColor`, `targetColor`. An unset head colour shows the line colour. No anchor control.                                                                                                                                                                                                                                              |
| Size fields          | Not in Desktop's editor                                                   | done    | Width and height fields, `AnnotationPropertiesPanel.tsx:833-850`                                                                                                                                                                                                                                                                                                                                                                |
| Multi-select editing | One annotation only                                                       | done    | Beats Desktop. Fields every selected type shares; no name, text, width, height; groups skipped; differing values show "mixed". One commit is one "Modify Annotation" entry, `modifyAnnotations` in `annotationEdits.ts`; "Modify Annotation..." enabled for several.                                                                                                                                                            |
| Rename               | Tree double-click, Space, menu                                            | done    | `AnnotationPanel.tsx:114-129`; also F2                                                                                                                                                                                                                                                                                                                                                                                          |
| Copy / paste style   | "Copy Annotation Style" / "Paste Annotation Style", undoable              | done    | Context menu `AnnotationContextMenu.tsx:179-198`; `annotationEdits.ts:640-713`. Paste writes the held keys in the target's `STYLE_KEYS`, one "Modify Annotation" entry.                                                                                                                                                                                                                                                         |

### Z-order and layers

| Feature                                 | Desktop behaviour                                      | cw5  | Evidence                                                                                                                                                     |
| --------------------------------------- | ------------------------------------------------------ | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Front / Forward / Backward / Back       | Menu items with Cmd+] / Cmd+[ / Shift variants         | done | Menu `AnnotationContextMenu.tsx:121-137`, which shows the accelerators; panel ▲/▼ `AnnotationPanel.tsx:253-278`; keys `useAnnotationShortcuts.ts`, Ctrl too. |
| Push to background / Pull to foreground | Menu and panel buttons                                 | done | `AnnotationContextMenu.tsx:139-150`; `AnnotationPanel.tsx:554-565`                                                                                           |
| Paint order                             | Background, edges, nodes, foreground; `z=0` front-most | done | `annotationPainter.ts:1109-1145`                                                                                                                             |

### Group

| Feature              | Desktop behaviour                                    | cw5     | Evidence                                                                                                           |
| -------------------- | ---------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------ |
| Group / Ungroup      | Panel buttons and context menu; ≥ 2 sharing a parent | partial | Panel `AnnotationPanel.tsx:536-547`; rule `canGroup` `annotationEdits.ts:848-858`. Not in the canvas context menu. |
| Group on both layers | Listed under both trees                              | done    | `AnnotationPanel_docs/AnnotationPanel.md` "Trees"                                                                  |
| Delete a group       | Deletes members                                      | done    | `withGroupMembers` `annotationEdits.ts:412`                                                                        |
| Auto-dissolve        | A group left with < 2 members dissolves              | missing | `deleteAnnotations` trims `memberUUIDs` and keeps the group, `models/AnnotationModel/impl/crud.ts:548-568`         |

### Copy, paste, duplicate, delete

| Feature            | Desktop behaviour                                              | cw5     | Evidence                                                                                                        |
| ------------------ | -------------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------- |
| Duplicate          | Cmd+D; +15 offset; brought to front                            | done    | `duplicateSelectedAnnotations` `annotationEdits.ts` via `cloneAnnotations`; Ctrl too                            |
| Copy / cut / paste | Cmd+C/X/V with nodes and edges; arrows re-target pasted copies | partial | Annotations only: `useAnnotationClipboardShortcuts.ts`, `cloneAnnotations`. Node/edge copy-paste missing        |
| Delete key         | Deletes selected annotations and nodes/edges in one task       | partial | `ToolBar/EditMenu/useDeleteSelectionShortcut.ts:71-72` deletes annotations first as their own undo step         |
| Delete from menus  | Context menu, Edit → Remove Selected Annotations               | partial | Annotation context menu `AnnotationContextMenu.tsx:200-208`; empty canvas menu; panel Delete. No Edit menu row. |
| Arrow cascade      | Source arrows deleted; target arrows left drawing nothing      | done    | Both cascade, `crud.ts:512-519`                                                                                 |

### Undo

| Feature              | Desktop behaviour                         | cw5     | Evidence                                                                                 |
| -------------------- | ----------------------------------------- | ------- | ---------------------------------------------------------------------------------------- |
| Structural undo      | Snapshot before and after; Desktop labels | done    | `editAnnotations` `annotationEdits.ts:116`, labels `:48-69`                              |
| Property undo        | Appearance edits post no undo step        | done    | One "Modify Annotation" per committed field, `modifyAnnotation` `annotationEdits.ts:337` |
| Selection after undo | Lost                                      | partial | Unverified in cw5                                                                        |

### Keyboard

| Key                              | Desktop       | cw5     | Evidence                              |
| -------------------------------- | ------------- | ------- | ------------------------------------- |
| Arrow / Shift+Arrow              | Nudge         | done    | `useAnnotationShortcuts.ts`           |
| Delete, Backspace                | Delete        | done    | `useDeleteSelectionShortcut.ts:71-72` |
| Esc                              | Cancel create | done    | `annotationEditor.ts:645-650`         |
| Cmd+D                            | Duplicate     | done    | `useAnnotationShortcuts.ts`; Ctrl too |
| Cmd+] / [ and Shift variants     | Z-order       | done    | `useAnnotationShortcuts.ts`; Ctrl too |
| Cmd+C / X / V                    | Clipboard     | partial | Annotations only; Ctrl too            |
| Space, F2, double-click on a row | Rename        | done    | `AnnotationPanel.tsx:114-129`         |

### Annotation panel

| Feature                           | Desktop behaviour                        | cw5     | Evidence                                                                                        |
| --------------------------------- | ---------------------------------------- | ------- | ----------------------------------------------------------------------------------------------- |
| Two layer trees, front-most first | Yes                                      | done    | `AnnotationPanel.tsx:621-630`                                                                   |
| Type icon + name rows             | Yes                                      | done    | `annotationTypeIcons.ts`, `AnnotationPanel.tsx:166-202`                                         |
| Tree context menu                 | Modify, Rename, Front, Back, layer moves | partial | Edit…, Rename, Duplicate, Delete; no Front, Back or layer moves, `AnnotationPanel.tsx:392-619`  |
| Create buttons in the panel       | One per type                             | done    | One Add annotation menu with all five types, also in the empty state, `AnnotationPanel.tsx:434` |
| Drag rows to reorder              | Not in Desktop                           | missing | —                                                                                               |
| Hide or lock                      | Not in Desktop                           | missing | —                                                                                               |

### Drawing: shapes, arrow heads, images, fonts

| Feature                     | Desktop behaviour                                              | cw5     | Evidence                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------- | -------------------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shapes                      | 12 types + CUSTOM path                                         | done    | `annotationPainter.ts:357-430`                                                                                                                                                                                                                                                                                                                                                                                   |
| Arrow heads                 | 9 head types by ordinal                                        | done    | `annotationPainter.ts:737-830`; offered `HEADS` `AnnotationPropertiesPanel.tsx:59-69`                                                                                                                                                                                                                                                                                                                            |
| Arrow to a node             | Saves the node centre; re-finds the node by position on load   | done    | Draws to the node bound in `AnnotationStore.arrowNodes`, else the last node whose box holds the point (`annotationLayers.ts:110-142`), and rewrites `targetNode` to the node's new centre on `ViewModelStore.updateNodePositions` / `setNodePosition` (`AnnotationStore.ts`, `models/AnnotationModel/impl/arrowNodes.ts`). Preserved across save, export and reload (e2e `annotation-canvas-lifecycle.spec.ts`). |
| Image sources               | Image Manager library, local file, any URL                     | partial | `http(s)` and `data:` URL only, `AnnotationImageDialog.tsx`. No local file. `file:` URLs draw a placeholder, `annotationPainter.ts:945-968`.                                                                                                                                                                                                                                                                     |
| Fonts                       | Any system font; Java logical names                            | done    | Mapping `JavaLogicalFonts.ts`, `CommonFonts.ts`; editor list limited (see Properties)                                                                                                                                                                                                                                                                                                                            |
| Font style, multi-line text | Bitmask; `\n` lines                                            | done    | `annotationPainter.ts:540-625`                                                                                                                                                                                                                                                                                                                                                                                   |
| Bounded text layout         | Centred block of left-aligned lines; no wrap                   | done    | `annotationPainter.ts:1031-1046`                                                                                                                                                                                                                                                                                                                                                                                 |
| Rotation                    | About the box centre                                           | done    | `annotationPainter.ts:1010-1016`                                                                                                                                                                                                                                                                                                                                                                                 |
| Fit to content              | Fit includes annotation bounds (`CA/CyAnnotator.java:147-171`) | done    | Every fit frames the nodes and `layers.bounds()`: `networkFit.ts` (`fitNetwork`, `fitToPositions`); scan test `networkFit.test.ts`. See CyjsRenderer.md, "Viewport handling".                                                                                                                                                                                                                                    |
| Image export                | Annotations in PNG/SVG/PDF                                     | done    | `annotationExport.ts`; e2e `annotation-image-export.spec.ts`                                                                                                                                                                                                                                                                                                                                                     |

## UI/UX improvements

Each item: the user problem, the change, the files it touches. "Beats Desktop" marks items with
no Desktop equivalent.

### 1. Arrows to nodes keep their node

- Done. `AnnotationStore` keeps a non-persisted `arrow uuid -> node id` map per network (set directly on create via `ArrowEnd.nodeId` and lazily resolved against `NetworkView` positions on first read).
- The painter draws a bound arrow to its bound node (`createAnnotationLayers`' `boundNode`, `annotationLayers.ts`). Where nodes overlap at `targetNode`, the position scan can find a different node than the one the user picked. The scan runs only for an arrow with no binding, or a bound node that no longer exists.
- Node boxes for that resolution use `nodeWidth`/`nodeHeight` from `NodeView.values`. A view read back from IndexedDB has empty values until the network renders (`serializeNetworkView`). A missing size then comes from the visual style and node table (`nodeSizeResolver`, `computeViewUtil.ts`). A node moved before its network is drawn still carries an off-centre arrow.
- `ViewModelStore.updateNodePositions` and `setNodePosition` call `AnnotationStore.retargetNodeArrows`, which rewrites each moved node arrow's `targetNode` via `retargetNodeArrows` (`models/AnnotationModel/impl/arrowNodes.ts`) and writes `__Annotations` back without posting an undo entry. `SET_ANNOTATIONS` undo/redo also retargets restored arrows to current node centres.
- Each side of a `SET_ANNOTATIONS` entry holds the arrow-to-node map taken with its list. Undo and redo put that map back (`AnnotationStore.restore`), so undo of an App API change to `targetNode` returns the arrow to its first node after any node move. The list is written once per undo, so `annotation:changed` fires once.
- Undo and redo of a network summary edit (`SET_NETWORK_SUMMARY`) keep the current `__Annotations` property (`summaryKeepingAnnotations`, `annotationEdits.ts`). The entry holds the whole summary, and its copy of the list is older than any later arrow move.
- Deleting the node turns the arrow into a point arrow at the node's last centre (`findNodeArrows` and `detachNodeArrows`, `data/edit/nodeArrowTargets.ts`). The arrows change only after the node delete succeeds. The change is part of the delete's undo entry; undo restores `targetNode`. Desktop's behaviour is unverified.
- Beats Desktop: `targetNode` stays in Desktop's `x,y` wire format, so exported CX2 files still open in Desktop and keep the arrow after moves and layouts.
- Files: `models/AnnotationModel/impl/arrowNodes.ts`, `models/AnnotationModel/impl/create.ts`, `data/hooks/stores/AnnotationStore.ts`, `data/hooks/stores/ViewModelStore.ts`, `data/edit/annotationEdits.ts`, `NetworkPanel/CyjsRenderer/annotations/annotationEditor.ts`.

### 2. Fit to view includes annotations

- Done. Every fit frames the union of the node extent and `layers.bounds()`, in model
  coordinates: the load fit, the framed-load refit, the refit after new positions, and the
  registered `fit` (Fit button, `CyWebApi.viewport.fit`, layouts, undo/redo, network load).
- A view that shows only annotations counts as visible, so new positions do not refit away
  from it.
- Out of scope: the style preview (`Vizmapper/StyleManager/preview/renderStylePreview.ts`,
  no annotations) and the Cell View's circle packing (`fitCircleToViewport`, not Cytoscape.js).
- Files: `NetworkPanel/CyjsRenderer/networkFit.ts`, `viewportRecovery.ts` (`fitTarget`,
  `isGraphVisible`), `CyjsRenderer.tsx`.

### 3. Keyboard: nudge, duplicate, z-order

- Done. All keys live in `ToolBar/EditMenu/useAnnotationShortcuts.ts`; Ctrl works as Cmd.
- Nudge: arrow keys move the selection 2 screen px (Shift: 15), merged into one undo
  entry per burst. A burst ends at any other edit, undo or redo on the network: the merge
  checks that the network's `undoStack` array is the one the last nudge left
  (`nudgeAnnotations`, `coreAmendLastEdit` in `app-api/core/undo.ts`). A burst also ends
  when the nudge moves other annotations than the last one, or comes more than 1 second
  (`NUDGE_MERGE_MS`) after it. An `annotation:changed` listener that writes during a
  nudge ends the burst too: its entry goes above the move, and the next nudge posts a new
  move. The zoom comes from
  the renderer's registered `zoom` function.
- Cmd+D duplicates with a +15 offset (`duplicateSelectedAnnotations`).
- Cmd+] / Cmd+[ and their Shift variants reorder. The keys match on `event.code`, so Shift
  and non-US layouts still work. The context menu shows each accelerator beside its row.
- Files: `ToolBar/EditMenu/useAnnotationShortcuts.ts`, `data/edit/annotationEdits.ts`,
  `annotations/AnnotationContextMenu.tsx`.

### 4. Copy, paste and paste style

- Problem: repeating a labelled box means re-creating and re-styling it by hand. No way to
  move annotations between networks.
- Done for annotations: Cmd/Ctrl+C, X and V copy, cut and paste through an in-memory
  clipboard in `AnnotationStore`. Arrows re-target pasted copies; each repeated paste moves
  +15,+15. Arrows to a node keep pointing at that node. Paste across networks keeps
  arrows between pasted annotations (beats Desktop).
  Files: `models/AnnotationModel/impl/clone.ts`, `data/edit/annotationEdits.ts`,
  `ToolBar/EditMenu/useAnnotationClipboardShortcuts.ts`.
- Still missing: node and edge copy-paste (cw5 copies neither), annotations pasted together
  with nodes, and the Edit menu rows.
- Paste style done: "Copy Annotation Style" / "Paste Annotation Style" in the context menu.
  Paste writes the held keys in the target type's `STYLE_KEYS` as one "Modify Annotation"
  entry. Files: `data/edit/annotationEdits.ts` (`copySelectedAnnotationStyle`,
  `pasteAnnotationStyle`), `annotations/AnnotationContextMenu.tsx`.

### 5. Complete the properties panel; edit several at once

- Done: gradient fill editor; image brightness and contrast; arrow line opacity, head
  colours and head opacity; several selected annotations edit together.
- Open: arrow anchors from Desktop files draw but cannot be changed. Text has no opacity
  control. The font list is nine fixed names, not the system fonts.
- Change: add the anchor and text opacity controls; offer the fonts the browser can draw.
- Files: `annotations/AnnotationPropertiesPanel.tsx`, `data/edit/annotationEdits.ts`.

### 6. Hit testing follows the drawn shape

- Problem: a click near a diagonal arrow, or in the corner of a rotated box or ellipse, selects
  an annotation the pointer is not over. Background annotations under it cannot be clicked.
- Change: test arrows by distance to the line, rotated annotations in their own frame, and
  ellipses by their outline. Beats Desktop, which uses the axis-aligned box.
- Files: `annotations/annotationEditing.ts`, `annotations/annotationPainter.ts`.

### 7. Hover feedback on annotations

- Problem: nothing shows that an annotation is clickable until it is selected. A background
  annotation under a node gives no hint that a click without a drag selects it.
- Change: a thin outline and a move cursor on the annotation under the pointer.
- Files: `annotations/annotationEditor.ts`.

### 8. Alignment guides and align/distribute

- Problem: lining up a row of labels by eye is slow and imprecise.
- Change: snap guides to other annotation edges and centres during a drag. Align and
  distribute commands for a multi-selection. Beats Desktop.
- Files: `annotations/annotationEditor.ts`, `annotations/annotationEditing.ts`,
  `annotations/AnnotationContextMenu.tsx`.

### 9. Panel: drag to reorder, count, canvas-menu grouping

- Done: a row context menu (Edit…, Rename, Duplicate, Delete) and an Add annotation menu
  in the panel bar, shown in the empty state too.
- Open: the row menu has no Front, Back or layer moves. Reordering a long list takes many
  ▲ presses.
- Change: drag rows to reorder or to move between layers. An "N of M selected" label.
  Group and Ungroup in the canvas context menu too.
- Files: `AnnotationPanel/AnnotationPanel.tsx`, `annotations/AnnotationContextMenu.tsx`.

### 10. Hide and lock per annotation

- Problem: a large background box gets selected or moved while working on nodes above it.
- Change: eye and lock toggles on panel rows. Locked annotations ignore canvas presses.
  Store the flags outside `__Annotations` (Desktop drops unknown keys on its next save,
  unverified). Beats Desktop.
- Files: `AnnotationPanel/AnnotationPanel.tsx`, `annotations/annotationEditing.ts`,
  `data/hooks/stores/AnnotationStore.ts`.

### 11. Fit the box to the text

- Problem: after editing Bounded Text the box no longer fits; the user resizes by hand.
- Change: a "Fit Box to Text" command using Desktop's `fitShapeToText` padding. The result is
  an ordinary box, so Desktop draws it the same.
- Files: `annotations/AnnotationContextMenu.tsx`, `data/edit/annotationEdits.ts`,
  `annotations/annotationPainter.ts` (measuring).

### 12. Images from a local file

- Problem: only a web address can be inserted. Most users have the image on disk.
- Change: a file picker that embeds the image as a `data:` URL, with a size cap. Desktop
  support for `data:` URLs is unverified; test before shipping.
- Files: `annotations/AnnotationImageDialog.tsx`.

### 13. Remember the last style across reloads

- Problem: style inheritance resets on reload.
- Change: persist `lastStyles`.
- Files: `data/hooks/stores/AnnotationStore.ts`.

## Ranking

Value: how many users hit it and what it costs them. Size: S is one file and a few tests,
M is several files, L is new interaction design.

Done, no longer ranked: arrows keep their node (1), fit includes annotations (2), keyboard
nudge, duplicate and z-order (3), copy, paste and paste style for annotations (4).

| Rank | Item                                                         | Value                                    | Size |
| ---- | ------------------------------------------------------------ | ---------------------------------------- | ---- |
| 1    | Properties: arrow anchors, text opacity, fonts (5)           | Medium                                   | S    |
| 2    | Hit testing follows the shape (6)                            | Medium                                   | M    |
| 3    | Panel menu, drag reorder, create buttons (9)                 | Medium                                   | M    |
| 4    | Hover feedback (7)                                           | Medium                                   | S    |
| 5    | Group auto-dissolve, move nodes with annotations (gap table) | Low-medium                               | S    |
| 6    | Hide and lock (10)                                           | Medium                                   | M    |
| 7    | Alignment guides (8)                                         | Medium                                   | L    |
| 8    | Fit box to text (11)                                         | Low                                      | S    |
| 9    | Local image files (12)                                       | Medium; Desktop compatibility unverified | M    |
| 10   | Persist last style (13)                                      | Low                                      | S    |
| 11   | Node and edge copy-paste, Edit menu rows (4)                 | Medium; needs node clipboard first       | L    |

Recommended top 5: ranks 1 to 5.
