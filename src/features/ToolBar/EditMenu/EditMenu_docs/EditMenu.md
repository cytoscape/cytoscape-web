# EditMenu Feature

## Overview

The `EditMenu` feature implements the **Edit** toolbar menu. It provides editing operations that operate on the current network view and selection:

- Deleting selected nodes or edges
- Undoing and redoing network edits

These operations are context-aware and integrate closely with the network, view model, and undo/redo stacks.

## Architecture

- **UI Component**
  - `EditMenu.tsx`: Renders the **Edit** button and a Material-UI `Menu` with menu items.

- **Menu Item Components**
  - `DeleteSelectedNodesMenuItem`: Deletes currently selected nodes.
  - `DeleteSelectedEdgesMenuItem`: Deletes currently selected edges.
  - `UndoMenuItem`: Reverts the last edit command.
  - `RedoMenuItem`: Reapplies a previously undone command.

- **Keyboard Shortcuts**
  - `useUndoRedoShortcuts.ts`: the Undo and Redo shortcuts, installed by `EditMenu`, and the labels the two rows show.
  - `useDeleteSelectionShortcut.ts`: Delete and Backspace, installed by `EditMenu`. The command is `src/data/edit/deleteSelection.ts`.
  - `useAnnotationClipboardShortcuts.ts`: Ctrl/⌘+C, X and V copy, cut and paste annotations, installed by `EditMenu`.
  - `useAnnotationShortcuts.ts`: keys on the selected annotations, installed by `EditMenu`. Ctrl/⌘+] and [ reorder them (`reorderSelectedAnnotations`), the arrow keys nudge them (`nudgeAnnotations`), and Ctrl/⌘+D duplicates them (`duplicateSelectedAnnotations`), all in `src/data/edit/annotationEdits.ts`. It also supplies the key text the annotation context menu shows.

Each menu item is a thin wrapper that invokes the appropriate store actions and records undo/redo commands.

## Behavior

### Opening and Closing

- Clicking the **Edit** button opens a `Menu` anchored to the button.
- The menu remains open while the user chooses operations and closes on selection or click outside.

### Editing Operations

- **Delete Selected Nodes**
  - Reads the current selection from the view model.
  - Removes selected nodes and incident edges from the network.
  - Records an undo command so the deletion can be reversed.
  - Turns each arrow annotation that ends on a deleted node into a point arrow at the node's last position (`src/data/edit/nodeArrowTargets.ts`). The arrows change only after the node delete succeeds. The same undo command puts the arrow back on its node. The Delete key and `elementApi.deleteNodes` do the same.

- **Delete Selected Edges**
  - Similar to node deletion but limited to edges.

- **Undo / Redo**
  - Integrates with the global `UndoStore`.
  - `UndoMenuItem` triggers `undo()`; `RedoMenuItem` triggers `redo()`.
  - Redoing node or edge deletion asks for confirmation from the menu or keyboard shortcut. Cancel keeps the network and redo history unchanged; other redo commands run immediately.
  - These operations affect both network structure and view model (node positions, selection state) depending on the original command.

### Delete and Backspace

- Delete or Backspace (the Mac keyboard's "delete" key), with no modifier, deletes the selected nodes and edges of the current network; the edges of a deleted node go with it. When Annotate mode has annotations selected, it deletes those instead, as one "Remove Annotation(s)" undo step (`src/data/edit/annotationEdits.ts`). It has no menu row: the rows above delete only nodes or only edges.
- It records ONE undo entry, `DELETE_ELEMENTS` (e.g. "Delete 1 Node and 1 Edge"), so one Undo brings back everything it deleted. Its undo params have the shape of `DELETE_NODES`'s, holding every deleted edge, so both share one restore in `useUndoStack`; its redo deletes the selected edges, then the nodes. The selection is cleared.
- It acts only while the network canvas has the keyboard (as Ctrl/⌘+A: nothing focused, or the focus inside a network renderer) and no modal is open, so a text field, the table browser (where Delete clears cells), a menu, a dialog and the canvas context menu keep the key.
- While the canvas has the key, the shortcut always prevents its default action, even when it deletes nothing: an engine that still maps Backspace to Back (Playwright's WebKit does) would otherwise leave the page.
- It deletes nothing with nothing selected, for a held key's repeats (one press, one deletion), while a Hierarchy Viewer subnetwork view is active (like Delete Selected Nodes), or while an edge is being drawn ("Create Edge from this Node"), whose source node it would otherwise delete. The renderer marks its container with `data-edge-creation="true"` during that mode (`EDGE_CREATION_ATTR` and `isEdgeCreationActive` in `NetworkPanel/CyjsRenderer/edgeCreationMode.ts`).

### Annotation Shortcuts

- Ctrl/⌘+] brings the selected annotations forward one step, Ctrl/⌘+[ sends them backward; with Shift they go to the front or back. Each press is one "Reorder Annotations" undo entry. A held key's repeats reorder nothing.
- ArrowUp, Down, Left and Right, with no Ctrl, ⌘ or Alt, move the selected annotations (group members included) 2 screen pixels, 15 with Shift: `2 / zoom` model units, the zoom read from the renderer's registered `cyjs` `zoom` function (1 with no renderer). Key repeats keep moving. The command is `nudgeAnnotations` in `src/data/edit/annotationEdits.ts`: a burst of nudges with no other edit, undo or redo on that network in between is one "Move Annotation(s)" entry, so one undo returns to where the burst started. It detects the burst by finding the same `undoStack` array the last nudge left, and folds later nudges in with `coreAmendLastEdit` (`src/app-api/core/undo.ts`).
- The bracket keys match `event.code` (`BracketRight`, `BracketLeft`): Shift changes `event.key` (']' becomes '}' on a US layout). Ctrl and ⌘ both work on every platform; the annotation context menu shows the platform's form (`⌘]`, `Ctrl+]`).
- They act only while the network canvas has the keyboard, no modal is open, and the current network has a selected annotation; then they prevent the default action. With no annotation selected every key keeps its browser default (⌘[ is Back, ⌘D is Bookmark).
- Some browsers keep Ctrl/⌘+Shift+[ and ] for switching tabs, so the page never receives them; the context menu rows remain. Playwright's Chromium delivers all four.

### Annotation Clipboard Shortcuts

- `useAnnotationClipboardShortcuts.ts`: Ctrl/⌘+C copies the selected annotations (groups with their members) to `AnnotationStore.clipboard`; Ctrl/⌘+X copies, then removes them as one "Cut Annotation(s)" entry; Ctrl/⌘+V adds copies (`cloneAnnotations`) as one "Paste Annotation(s)" entry and selects them. Commands: `copySelectedAnnotations`, `cutSelectedAnnotations`, `pasteAnnotations` in `src/data/edit/annotationEdits.ts`.
- The clipboard is in memory: never persisted, never `navigator.clipboard`. Nodes and edges have no copy-paste.
- Each repeated paste into one network moves +15,+15. A copy counts its own network once, so its first paste there does not cover the originals; a cut does not.
- Gated like Delete: the canvas has the keyboard, no modal is open, no Hierarchy Viewer subnetwork is shown, not composing. Copy and cut act only with an annotation selected, paste only with a filled clipboard; otherwise the key keeps its browser default. A held key's repeats do nothing.

### Undo and Redo Shortcuts

- Ctrl+Z or ⌘Z runs Undo. Ctrl+Shift+Z, ⌘⇧Z or Ctrl+Y runs Redo. Every form works on every platform (platform detection is unreliable, see `isApplePlatform`); the rows show the platform's usual form: `⌘Z` and `⇧⌘Z` on macOS, `Ctrl+Z` and `Ctrl+Y` elsewhere. Ctrl+Y is Cytoscape Desktop's Redo on every OS. ⌘Y is not a shortcut: on macOS it is the browser's History.
- They act on the same network as the rows: the active network view, else the current network.
- They act unless a text field has the focus (it keeps its own undo), a dialog, popover or other MUI modal is open, or the focus is inside an open menu. Unlike Ctrl/⌘+A, a focused button or the table browser does not block them: choosing a row hands the focus back to the Edit button, and Delete Selected Nodes followed by Ctrl/⌘+Z must still undo.
- With nothing to undo or redo they do nothing and leave the key to the browser; otherwise they prevent its default action.
- While an edge is being drawn ("Create Edge from this Node"; see `isEdgeCreationActive` below) they still prevent the default action but change nothing: an undo or redo could remove the source node, for example by undoing its creation.
- The focus is followed into open shadow roots, so a text field inside an app's web component keeps its own undo. An app widget that handles one of these keys itself calls `preventDefault()`, and the shortcut skips any event whose default was prevented (see "Host Keyboard Shortcuts" in `src/app-api/api_docs/Api.md`).
- Each row names its shortcuts for assistive technology with `aria-keyshortcuts` (`keyShortcuts` on the menu item model): all the forms that work, not only the one shown.

## Design Decisions

- **Material-UI Menu**
  - MUI `Menu` is sufficient for a shallow, non-nested menu.
  - Keeps Edit menu visually consistent with common application menus.

- **Separation into Menu Items**
  - Each operation lives in its own component, simplifying testing and allowing reuse in other contexts if needed (e.g. context menus).

- **Undo/Redo Integration**
  - All destructive operations are expected to push undo commands to maintain a reversible editing workflow.

## Testing

- `useUndoRedoShortcuts.test.ts` — the key matching, the labels, where the shortcuts act, the target stack.
- `useDeleteSelectionShortcut.test.ts`, `src/data/edit/deleteSelection.test.tsx` — the Delete key: where it acts, and the command with its one-step undo and redo.
- `useAnnotationShortcuts.test.ts` — the reorder, nudge and duplicate keys: matching, labels, where they act. `annotationEdits.test.tsx` covers the nudge burst's undo merge. `test/playwright/annotation-canvas-lifecycle.spec.ts` covers them end to end.
- `useAnnotationClipboardShortcuts.test.ts` — the clipboard keys: matching and where they act. `annotationEdits.test.tsx` covers the commands and their undo; `annotation-canvas-lifecycle.spec.ts` covers copy, paste, undo and export end to end.
- `test/playwright/undo-redo.spec.ts`, `test/playwright/delete-selection-shortcut.spec.ts` — the menu rows and the shortcuts, end to end.

## Future Improvements

- Add additional edit operations (duplicate, etc.). Selection and visibility
  operations live in the Select menu (`SelectMenu_docs/SelectMenu.md`).
- Shortcuts for the other Edit menu rows.
- Disabled states that reflect when undo/redo stacks are empty.
