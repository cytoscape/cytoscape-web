# AnnotationModel

Typed Cytoscape Desktop network annotations. Pure TypeScript: parse,
classify, validate, CRUD, z-order and serialization of the `__Annotations`
network attribute. `AnnotationStore` (`src/data/hooks/stores/`) wraps it; the App API's
`annotation` domain (`src/app-api/core/annotationApi.ts`) wraps the store.

## Format

- `__Annotations` is a `list_of_string` network attribute.
- Each element is one annotation: `key=value` pairs joined by `|`.
- No escaping exists. Desktop drops a token that is not one `key=value` pair.
- NDEx may return a single string instead of a list. `readAnnotations` reads it as a one-element list.
- An import with no declaration types `__Annotations` as `string`. `AnnotationStore` accepts it and writes it back as `list_of_string`. Any other declared type fails the write with `MALFORMED_ATTRIBUTE_DECLARATION`.

## Files

| File                      | Contents                                                                                                                                                               |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Annotation.ts`           | `Annotation`, `AnnotationInput`, `AnnotationPatch`, `AnnotationType`                                                                                                   |
| `AnnotationDiagnostic.ts` | Read codes (cx2 `AS4`, `AF*`, `AW3`, `AW15`), write codes, `AnnotationResult`                                                                                          |
| `impl/schema.ts`          | Class names, required fields, numeric fields, write order                                                                                                              |
| `impl/parse.ts`           | `readAnnotations`: typed list plus diagnostics. Ported from cx2 `checkAnnotations.ts`                                                                                  |
| `impl/serialize.ts`       | `buildAnnotation` (canonical order), `serializeAnnotations`                                                                                                            |
| `impl/listPatch.ts`       | `diffAnnotationStrings`, `applyAnnotationPatch`: the patch between two `__Annotations` lists that an undo entry stores                                                 |
| `impl/crud.ts`            | `get`, `list`, `add`, `update`, `delete` (one or a batch), reorder, canvas moves                                                                                       |
| `impl/clone.ts`           | `cloneAnnotations`: copies for a paste, fresh uuids, references remapped to the copies, offset, ordered for `addAnnotations`                                           |
| `impl/create.ts`          | New annotations: `newAnnotationInput` (defaults, inherited style, placement, `<Type> N` names, one arrow target key), `styleOf`, `DEFAULT_STYLES`, ARGB ↔ hex colours |

## Types

- Six known types: `Shape`, `Text`, `BoundedText`, `Image`, `Arrow`, `Group`.
- Any other class name is `Unknown`. It is kept, never validated beyond the baseline: `name`, `x`, `y`, `z` present, `x`, `y`, `rotation` numbers, `z` an integer.
- An add of `Unknown` is rejected. An update of `Unknown` may change `name`, `x`, `y`, `rotation`, `z`, `parent` and the canvas only. Clearing a field the annotation does not have is a no-op, not a rejection.

## Round-trip

- `Annotation.raw` is the string the annotation writes.
- A parsed annotation keeps its imported string until edited, so an unedited list writes back byte-identical. The one exception is a string with no `uuid` (see Read rules).
- An edited annotation is written in canonical order: `uuid`, `type`, `canvas`, `name`, `x`, `y`, `z`, `rotation`, the type's fields, then the rest in the order read.
- A number whose value did not change keeps its original text (`x=1.0` stays `1.0`). An original that is not a valid number (empty, `0x10`) or a `z` that is not an integer (`1.0`) is replaced by the value.
- Tokens Desktop drops (no `=`, two `=`) are lost once the annotation is edited.

## Read rules

- Missing `canvas`, or any value but `background`, reads as foreground (Desktop's reading).
- Missing `uuid` gets a generated one, prepended to `raw` as `uuid=<generated>|`. Undo, redo and rollback re-read the written list, so the uuid stays fixed. The other tokens stay byte-identical.
- Known numeric fields become numbers when their text is a number. `z` becomes a number only when its text is an integer. Other text stays text.
- Severities follow cx2 `validate` (requirements §13): an error marks a string that stops Desktop loading annotations.

## Write rules

- Every write error rejects the whole change. `AnnotationResult.annotations` is then the list passed in.
- A batch add is all or nothing. Each error carries its input index.
- A key or value holding `|` or `=` is rejected (`PARSE_FAILURE`). An Image `URL` holding either is stored through `imageUrlToken` instead (`=` as `%3D`, `|` as `%7C`, a literal `%3D`/`%7C` as `%253D`/`%257C`); `imageUrlFromToken` restores it. A `URL` holding neither is stored as given, so a stored token can be written back unchanged.
- A field value that is not a string, a number or a boolean is rejected (`FIELD_TYPE_MISMATCH`). So is a negative `width` or `height`.
- A group needs a member: `memberUUIDs` naming at least one annotation, or an annotation naming the group by `parent` (`MISSING_REQUIRED_FIELD`). Each uuid in `memberUUIDs` names another annotation in the list (`UNRESOLVED_ANNOTATION_REFERENCE`).
- A group that contains itself through its member groups is rejected, as is an arrow that reaches itself through other arrows (`UNRESOLVED_ANNOTATION_REFERENCE`). An arrow on another arrow is allowed.
- `z` on add is the annotation's place on its canvas: 0 (the default) is the front, the canvas count the back. `z` on update moves the annotation to that place. The canvas is renumbered either way. A `z` outside the canvas is rejected (`INVALID_INDEX`). An update that changes the canvas and gives `z` places the annotation at that `z` on the new canvas, even when `z` equals the old value; without `z` it goes to the front.
- An update is blocked only by errors it introduces. An annotation read with a problem can still be moved.
- Removing `z` is rejected (`MISSING_REQUIRED_FIELD`). A `z` that is not an integer, as number or text, is rejected (`FIELD_TYPE_MISMATCH`).
- A delete removes every arrow whose `sourceAnnotation` or `targetAnnotation` names a deleted annotation, transitively. `value.cascaded` lists them.
- A delete removes the uuid from group `memberUUIDs`. Deleting a group keeps its members (cx2 AW13 is deferred).
- A group left with no members is deleted in the same write, up through nested groups, along with arrows attached to it. `value.cascaded` lists these groups too. Members are the uuids in `memberUUIDs` plus every annotation whose `parent` names the group, as `groupParents` counts them.

## New annotations

`newAnnotationInput` builds what the toolbar and the canvas context menu create, Desktop's two create paths.

- Types: Text, BoundedText, Shape, Image, Arrow. Group has no create path; grouping makes one.
- Fields: the type's `DEFAULT_STYLES`, then the style passed (style keys only, `STYLE_KEYS`), then placement. Position, size, name, text, URL and arrow ends are never taken from a style.
- Shape, Text and Bounded Text sit with their top-left at the point; an Image is centred on it.
- Names: `<Type> N`, one past the highest N in use. Text types are named by their first line.
- Arrows: a new one has an open head at the target and none at the source, sizes 1, as Desktop. Exactly one of `targetAnnotation`, `targetNode` (`x,y` of the node centre), `targetPoint` is written. `retargetNodeArrows` (`impl/arrowNodes.ts`) rewrites `targetNode` to each bound node's current centre when nodes move while leaving unresolved arrows and all other fields untouched.
- `fontSize` is rounded to an int: Desktop saves it as one.
- Numbers are written as JavaScript prints them (`100`, not `100.0`); Desktop parses both.
- `create.test.ts` exports every created type to CX2, validates it, imports it, and checks the `__Annotations` strings are byte-identical.

## Z-order

- Desktop paints each canvas in descending `z`: `z=0` is the front-most.
- Desktop writes the list in no fixed order, so `z`, not list position, decides the order. This departs from cx2 AO1.
- A missing or non-integer `z` sorts to the back.
- `reorderAnnotation` indexes count from the back of the canvas: 0 is the back-most.
- Each ordering change rewrites `z` on the affected canvas to `0..n-1`, front to back. A delete renumbers only the canvases it removed annotations from.
- An add goes to the front of its canvas. A canvas move goes to the front of the target canvas.
- Group depth-first numbering (Desktop's `AnnotationTree`) is not reproduced.
