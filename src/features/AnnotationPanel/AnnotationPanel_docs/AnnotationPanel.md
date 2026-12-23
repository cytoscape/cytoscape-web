# AnnotationPanel

The ANNOTATIONS tab of the left pane (`NetworkBrowserPanel`, index `ANNOTATIONS_TAB_INDEX` = 4,
App API tab id `'annotations'`). It lists the current network's annotations and runs the
structural commands on them. Behaviour follows Desktop's annotation panel.

## Files

| File                                        | Role                                                                            |
| ------------------------------------------- | ------------------------------------------------------------------------------- |
| `AnnotationPanel.tsx`                       | Add/Edit bar, the two layer trees, row menu, rename input, action buttons.      |
| `annotationTypeIcons.ts`                    | `TYPE_ICONS`: the icon of each type, shared with the canvas context menus.      |
| `annotationTree.ts`                         | Pure: builds one layer's tree from the annotation list.                         |
| `src/data/edit/annotationEdits.ts`          | The commands; each records one `SET_ANNOTATIONS` undo entry.                    |
| `src/models/AnnotationModel/impl/groups.ts` | `groupParents`, `memberUuidsOf`: group membership by `parent` or `memberUUIDs`. |

## Trees

- Two trees: Foreground Layer, Background Layer.
- Rows are front-most first. A row is a type icon and the `name` field (the type when unnamed).
- A group nests its members. It sits among its siblings at its front-most member's position.
- A group whose members span both layers appears under both, each listing that layer's members.
- A group with no painted member is not listed. A `parent` link that closes a cycle is ignored.

## Selection

- The panel and the canvas share `AnnotationStore.selected`.
- Click selects one row. Shift/Ctrl/⌘ + click toggles a row.
- The canvas draws the selection at once; there is no Annotate mode to turn on.
- A row is the way to select a background annotation that a node covers.
- A row scrolls into view (`scrollIntoView({ block: 'nearest' })`) when it becomes selected,
  so a canvas selection shows its row.

## Read-only networks

The panel edits only the current network. It is read-only when `networkId` differs from
`workspace.currentNetworkId` (the Sub Network Viewer's network is the active view) or
`useAnnotationsReadOnly()` is true. The rule matches `getDeleteTargetNetworkId`. Read-only
disables Add, Edit, the layer arrows and every bottom button except Select All / Select None.
Rows still select. They open no context menu and do not rename.

## Actions

Bar above the trees:

| Control                    | Effect                                                                                                                                                                                             | Undo label                 |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| Add annotation             | `FloatingToolBar/AddAnnotationButton` with `testIdPrefix="annotation-panel-add"`. Picking a type sets `AnnotationStore.creating`; the next canvas click runs `createAnnotation`, which selects it. | Create `<Type>` Annotation |
| Edit annotation properties | `setPropertiesOpen(true)`: the canvas `AnnotationPropertiesPanel` opens on the selection. Disabled unless a non-group annotation is selected.                                                      | —                          |

Row context menu. Right-click on an unselected row selects it alone; on a selected row the
menu acts on the whole selection.

Rename starts once the menu's exit transition ends (`TransitionProps.onExited`). The
menu restores focus to the row as it closes. A rename box mounted earlier loses focus
then, and its blur commits the unchanged name. A menu opened before that exit ends
cancels the exit and drops the pending rename. Choosing another item drops it too.

| Item      | Effect                                       | Undo label              |
| --------- | -------------------------------------------- | ----------------------- |
| Edit…     | As the Edit button.                          | —                       |
| Rename    | Starts the in-place rename on that row.      | Rename Annotation       |
| Duplicate | `duplicateSelectedAnnotations`, as Ctrl/⌘+D. | Duplicate Annotation(s) |
| Delete    | `deleteSelectedAnnotations`, as the button.  | Remove Annotation(s)    |

Buttons below the trees:

| Control                                 | Effect                                                                                                                                                                                                                 | Undo label           |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| ▲ / ▼ on a layer                        | Brings the selection on that layer forward / sends it backward one step. Disabled with nothing selected on that layer.                                                                                                 | Reorder Annotations  |
| Select All / Select None                | Selects every top-level row / clears the selection.                                                                                                                                                                    | —                    |
| Group                                   | Enabled for two or more selected sharing one parent. Adds a `Group <n>` holding them; it takes their parent and becomes the selection.                                                                                 | Group Annotations    |
| Ungroup                                 | Each selected group's members move to the group's parent and become the selection; the group is removed.                                                                                                               | Ungroup Annotations  |
| Delete                                  | As Delete on the canvas: a group goes with its members.                                                                                                                                                                | Remove Annotation(s) |
| Push to Background / Pull to Foreground | Moves the selection to the front of the other layer.                                                                                                                                                                   | Reorder Annotations  |
| Double-click, Space or F2 on a row      | Renames that row in place. Enter or leaving the field commits; Esc cancels; a blank or unchanged name writes nothing. Enter on a name with `\|` or `=` keeps the box open with an error; leaving the box then cancels. | Rename Annotation    |

Keyboard actions on the canvas selection (`ToolBar/EditMenu/useAnnotationClipboardShortcuts.ts`):

| Key      | Effect                                                                                                                                                                      | Undo label              |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Ctrl/⌘+C | Copies the selection, groups with their members, to `AnnotationStore.clipboard`. In memory only; never `navigator.clipboard`.                                               | —                       |
| Ctrl/⌘+X | Copies, then removes as Delete does.                                                                                                                                        | Cut Annotation(s)       |
| Ctrl/⌘+V | Adds `cloneAnnotations` copies to the current network and selects them. Each repeated paste into one network moves +15,+15; a copy's first paste does too.                  | Paste Annotation(s)     |
| Ctrl/⌘+D | Adds `cloneAnnotations` copies of the selection, groups with their members, at +15,+15 in front, and selects them. Leaves the clipboard alone. `useAnnotationShortcuts.ts`. | Duplicate Annotation(s) |

- The keys act only while the canvas has the keyboard, no modal is open and no Hierarchy
  subnetwork is shown. Copy and cut need a selected annotation, paste a filled clipboard;
  otherwise the browser keeps the key. The nudge, reorder and duplicate keys use the same
  target (`getDeleteTargetNetworkId`).
- The Sub Network Viewer's annotations are view-only. `SubNetworkPanel` wraps its renderer and
  toolbar in `AnnotationsReadOnlyContext` (`src/ReadOnlyContext.ts`). `useAnnotationsReadOnly`
  is true there and in the embed. It hides Add annotation, the right-click Add items, the create
  hint and properties panel, and makes the canvas editor inactive. The subnetwork is refetched
  on every visit, so edits there would not persist.
- `cloneAnnotations` (`models/AnnotationModel/impl/clone.ts`) remaps `sourceAnnotation`,
  `targetAnnotation`, `memberUUIDs` and `parent` to the copies. It drops an arrow whose source
  was not copied, and one whose uncopied target is not in the destination network. It copies
  a group when at least one member is copied: one listed in `memberUUIDs`, or one that names
  the group by `parent` only.
- A copied arrow to a node keeps its `targetNode` unmoved, so it ends on the same node.
  Duplicate, and a paste into the copied network, bind the copy to the original's node
  with `setArrowNode`; copy snapshots the bindings, so a cut arrow pastes back bound. A
  paste into another network finds the node by the `targetNode` point.
- Deleting a node turns each arrow that ends on it into a point arrow: `targetNode` is
  removed and `targetPoint` is set to the node's last centre, so the arrow stays drawn.
  `useDeleteNodes`, `deleteSelectedElements` and `elementApi.deleteNodes` call
  `findNodeArrows` (`src/data/edit/nodeArrowTargets.ts`) before the deletion, because an
  arrow's node is found by position, and `detachNodeArrows` after it succeeds. A delete
  that throws leaves the arrows, the modified flag and the undo stack unchanged. The record
  is the ninth undo param of `DELETE_NODES` and `DELETE_ELEMENTS`; undo calls
  `reattachArrowsToNodes`, which restores `targetNode` and the node binding. Redo detaches
  again. An arrow deleted or retargeted since the deletion is left alone. Desktop's
  behaviour here is unverified.
- Desktop records no undo entry for a rename (unverified). cw5 records one so every panel
  action is undoable.
- A `SET_ANNOTATIONS` entry stores two patches, not two lists: `diffAnnotationStrings`
  (`models/AnnotationModel/impl/listPatch.ts`) from the list after the edit to the one
  before, and the reverse. An unchanged annotation is an index; a changed one lists its
  changed `key=value` fields and keeps the rest, so an image's `data:` URL is stored only
  by the entry that adds or removes the image. Replay applies the patch to the current
  list. A field a node move rewrote since (`targetNode`) keeps its current value. A list
  of another length throws, and the undo stack discards the entry. An entry persisted as
  two whole lists still replays.
- Group writes `memberUUIDs` on the group and `parent` on each member, as Desktop does.
- An edit the store rejects writes nothing and posts one error message, "Could not
  <undo label>: <reasons>" (`editAnnotations`). Callers can pass their own `onRejected`;
  `modifyAnnotations` does, to count the targets. App API writes return the failure and
  post no message.

## Gaps against Desktop

`desktop-gaps.md` lists each Desktop annotation feature with cw5's status, and ranks the
proposed UI/UX improvements.
