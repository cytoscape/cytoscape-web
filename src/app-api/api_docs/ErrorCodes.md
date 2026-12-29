# App API — Error Code Reference

Every app API failure is an `ApiFailure` with `error: { code, severity, message }`.
This is the canonical, code-keyed reference — [Api.md](./Api.md) documents behavior
per method; this document documents behavior per code, since a single code (e.g.
`APP1`) is returned by nearly every method across every domain.

**Severity** is `'error'` or `'warning'`. Three codes (`MI1`, `MI2`, `MI3`) are
recorded as `'warning'` because the underlying CX2 spec treats them as advisory —
but the app API always constructs a hard `ApiFailure` regardless of a code's
nominal severity, since `ApiResult` has no non-blocking channel today. Treat
`severity` as documentation of CX2 intent, not a signal that the call might still
have succeeded.

**Provenance:** codes that enforce a CX2 validation requirement reuse the CX2 code
string directly as `code` (`FK1`, `BV1`, `MI3`, …) — see the "CX2 spec" line on
each such entry, which cites the corresponding concept in the CX2 library's own
validation requirements (`research/cytoscape-beyond/cx2/wiki/analyses/` — a
separate, unrelated repo; not a hyperlink, since that repo isn't part of this
build). Codes with no CX2 equivalent use the `APP*` namespace instead.

Import the catalogs from `cyweb/ApiTypes`:

```typescript
import {
  AnnotationCodes,
  AppCodes,
  ElementCodes,
  StyleCodes,
  TableCodes,
} from 'cyweb/ApiTypes'

if (!result.success) {
  if (result.error.code === TableCodes.COLUMN_ALREADY_EXISTS.code) {
    // handle AC6
  }
}
```

---

## ElementCodes — node/edge existence and structural rules

### N3

**Severity:** error
**Returned by:** `createNode`, `createNodes`

The `attributes` payload passed to `createNode` (or a `NodeSpec` in
`createNodes`) contained an `"id"` key. The element ID lives outside the
attributes object; shadowing it is forbidden.

**CX2 spec:** `cx2-node-requirements#N3` — "Node id MUST NOT appear as a key in v".

### E6

**Severity:** error
**Returned by:** `createEdge`, `createEdges`

Same rule as N3, for edges.

**CX2 spec:** `cx2-edge-requirements#E6`.

### GL1

**Severity:** error
**Returned by:** `getNode`, `createEdge` (source/target lookup), `createEdges`
(source/target lookup), `moveEdge`, `deleteNodes`, `getConnectedEdges`,
`getConnectedNodes`, `getOutgoers`, `getIncomers`, `getSuccessors`,
`getPredecessors`, `getValue`, `getRow`, `setValue`, `setValues`, `editRows`,
`applyValueToElements`, `updateNodePositions`, `createNetworkFromNodeList`

A referenced node ID does not exist in the network. This is app-api's most
common failure — every method that takes a node ID (or a list of node IDs)
returns this when a lookup misses.

**CX2 spec:** `cx2-library-design-requirements#GL1` — a CX2-library-defined
"runtime and lifecycle" code (distinct from the document-validation codes),
which app-api reuses directly since it describes the identical concept.

### GL2

**Severity:** error
**Returned by:** `getEdge`, `moveEdge`, `deleteEdges`, `getValue`, `getRow`,
`setValue`, `setValues`, `editRows`, `applyValueToElements`,
`createNetworkFromNodeList`

Same as GL1, for edges.

**CX2 spec:** `cx2-library-design-requirements#GL2`.

---

## TableCodes — column/attribute rules

### FK1

**Severity:** error
**Returned by:** `createColumn`, `renameColumn`, `importTableFromTsv`

A column named `"id"`, in any letter case, was requested for a node table. `id`
is reserved for the element identity and forbidden as a column name, including
as a case-only rename of an imported `id` column. `importTableFromTsv` validates
all new column names up front, so a TSV that would create an `"id"` column fails
here before any column is created.

**CX2 spec:** `cx2-library-design-requirements#FK1`.

### FK2

**Severity:** error
**Returned by:** `createColumn`, `renameColumn`, `importTableFromTsv`

Same as FK1, for edge tables.

**CX2 spec:** `cx2-library-design-requirements#FK2`.

### A8

**Severity:** error
**Returned by:** `createColumn`, `renameColumn`, `importTableFromTsv`

A column named `"s"` or `"t"` was requested for an edge table — these keys are
reserved for the edge's structural source/target reference and cannot be
reused as an attribute column.

**CX2 spec:** `cx2-validation-requirements#A8`.

### A6

**Severity:** error
**Returned by:** `createColumn`

`defaultValue` was `null` or `undefined`. Falsy-but-valid defaults (`0`,
`false`, `''`) are accepted.

**CX2 spec:** `cx2-validation-requirements#A6`.

### A1

**Severity:** error
**Returned by:** `setValue`, `setValues`, `editRows`, `applyValueToElements`,
`createColumn`, `importTableFromTsv`

A cell value did not match its column's declared type. Checked strictly — no
coercion (e.g. `1.5` is rejected for an `integer` column). For `createColumn`,
the `defaultValue` is validated against the column's declared `dataType` under
the same rule. Writes to _undeclared_ columns pass through unchecked
(declaration policy is a separate, not-yet-implemented concern).

`importTableFromTsv` raises A1 in one case only: a parsed value in a TSV column
annotated with another type than the column it writes to (the existing column
of that name, ignoring case, or the first header of that name). Nothing is
changed then. Unparseable cells are not conflicts: they are skipped and
reported in its `skippedCells` result instead of failing the import.

**CX2 spec:** `cx2-validation-requirements#A1`.

### AC6

**Severity:** error
**Returned by:** `createColumn`, `renameColumn`

The requested column name is already declared on the table. Names are compared
ignoring case, as in Cytoscape Desktop, so `NAME` collides with `name`. Renaming
a column to its own current name is treated as a no-op, not a collision, and
changing only the case of its own name is allowed.

**CX2 spec:** `cx2-library-design-requirements#AC6`.

---

## StyleCodes — visual style, mapping, and bypass rules

### BV1

**Severity:** error
**Returned by:** `setBypass`

One or more `elementIds` passed to `setBypass` do not exist in the network.
The message names the missing IDs.

**CX2 spec:** `cx2-library-design-requirements#BV1` — "Element does not exist
for bypass," a context-specific existence check distinct from the generic
GL1/GL2 lookups.

### BV2

**Severity:** error
**Returned by:** `setBypass`

An element ID in `setBypass` exists but doesn't match the visual property's
scope — a node-scoped property was bypassed with an edge ID, or vice versa.

**CX2 spec:** `cx2-library-design-requirements#BV2`.

### BV5

**Severity:** error
**Returned by:** `setBypass`

`setBypass` was called for a network-scoped visual property. Network-scoped
properties apply globally and cannot be bypassed per-element.

**CX2 spec:** `cx2-library-design-requirements#BV5`.

### MC1

**Severity:** error
**Returned by:** `createDiscreteMapping`, `createContinuousMapping`,
`createPassthroughMapping`

A mapping was requested for a network-scoped visual property. Mappings only
apply to node- or edge-scoped properties.

**CX2 spec:** `cx2-library-design-requirements#MC1`.

### MI1

**Severity:** warning (see the note at the top of this document)
**Returned by:** `createDiscreteMapping`, `createContinuousMapping`,
`createPassthroughMapping`

The mapping's source `attribute` is not declared as a column in the matching
node/edge table.

**CX2 spec:** `cx2-library-design-requirements#MI1`.

### MI2

**Severity:** warning (see the note at the top of this document)
**Returned by:** `createDiscreteMapping`, `createContinuousMapping`,
`createPassthroughMapping`

The caller-supplied `attributeType` does not match the declared type of the
mapping's source column.

**CX2 spec:** `cx2-library-design-requirements#MI2`.

### MI3

**Severity:** warning (see the note at the top of this document)
**Returned by:** `createContinuousMapping`

A `CONTINUOUS` mapping was requested against a non-numeric source column.

**CX2 spec:** `cx2-library-design-requirements#MI3`.

### V7

**Severity:** error
**Returned by:** `createContinuousMapping`

`attributeValues` was empty, contained non-numeric/non-finite values, or a
supplied `controlPoints` entry had a non-numeric/non-finite `value`. `NaN` and
`Infinity` are rejected outright, not coerced to `null`.

**CX2 spec:** `cx2-validation-requirements#V7`.

### VP1

**Severity:** error
**Returned by:** `setDefault`, `setBypass`

The value for a `string`-typed visual property was not a string.

**CX2 spec:** `cx2-validation-requirements#VP1`.

### VP2

**Severity:** error
**Returned by:** `setDefault`, `setBypass`

The value for a `color`-typed visual property was not a hex color string
(`#rgb`, `#rrggbb`, or `#rrggbbaa`).

**CX2 spec:** `cx2-validation-requirements#VP2`.

### VP3

**Severity:** error
**Returned by:** `setDefault`, `setBypass`

The value for an opacity property was outside the `0`–`1` range.

**CX2 spec:** `cx2-validation-requirements#VP3`.

### VP4

**Severity:** error
**Returned by:** `setDefault`, `setBypass`

The value for a `number`-typed visual property was not a finite number.

**CX2 spec:** `cx2-validation-requirements#VP4`.

### VP5

**Severity:** error
**Returned by:** `setDefault`, `setBypass`

The value did not match the property's enum (node shape, edge line style,
edge arrow shape, border line style, visibility, horizontal/vertical align).
Also used for `boolean`-typed properties that received a non-boolean value —
CX2 has no dedicated boolean code, and a boolean is effectively a two-value
enum.

**CX2 spec:** `cx2-validation-requirements#VP5`.

### VP6

**Severity:** error
**Returned by:** `setDefault`, `setBypass`

The value for a font-face property was not a recognized font.

**CX2 spec:** `cx2-validation-requirements#VP6`.

### VP7

**Severity:** error
**Returned by:** `setDefault`, `setBypass`

A `LabelPosition` object was missing a required align/anchor key, had an
invalid enum value for one, or had a non-finite `MARGIN_X`/`MARGIN_Y`.

**CX2 spec:** `cx2-validation-requirements#VP7`.

### VP9

**Severity:** error
**Returned by:** `setDefault`, `setBypass`

A `CustomGraphics` object was malformed. The `message` names the failed rule:

- The value is not an object, `name` is not a non-empty string, or
  `properties` is not an object.
- `type` is not `chart`, `image` or `none`.
- `type` does not match a known `name`. Charts and gradients take `chart`,
  the two image classes take `image`, and `none` pairs only with `none`.
- An image has no string `properties.url`.
- A chart has a malformed `cy_dataColumns`, `cy_values`, `cy_colors`,
  `cy_range`, or bar chart `cy_type`.
- A gradient has a malformed `cy_gradientFractions`, `cy_gradientColors`, or
  radial `cy_center`.

See [Custom graphics values](./Api.md#custom-graphics-values) for the accepted
shapes.

**CX2 spec:** `cx2-validation-requirements#VP9`.

### VP10

**Severity:** error
**Returned by:** `setDefault`, `setBypass`

A `CustomGraphicsPosition` object had an invalid `JUSTIFICATION`, a non-finite
margin, or an invalid anchor. An anchor must be one of
`C`/`N`/`S`/`E`/`W`/`NE`/`NW`/`SE`/`SW`.

**CX2 spec:** `cx2-validation-requirements#VP10`.

---

## AppCodes — runtime/registry concepts with no CX2 equivalent

CX2 is a static document format with no session, workspace, or registry state —
these codes describe live application concerns that have no corresponding CX2
validation rule.

### APP1 — `NETWORK_NOT_FOUND`

**Severity:** error
**Returned by:** almost every method across every domain

The specified `networkId` does not exist in the relevant store (network,
table, visual style, or view model — `exportToCx2` collapses all four checks
to this one code, since externally there's nothing actionable in knowing
_which_ store was missing versus that the network isn't fully available).

### APP2 — `NO_CURRENT_NETWORK`

**Severity:** error
**Returned by:** `deleteCurrentNetwork`, `getCurrentNetworkId`

No network is currently selected in the workspace (no networks are open, or
none is marked current).

### APP3 — `OPERATION_FAILED`

**Severity:** error
**Returned by:** every method, as a `catch` fallback

An internal store operation threw an unexpected error. This is the generic
"something went wrong that isn't one of the specific validation failures"
bucket — details are in the message, not a further-typed code.

### APP4 — `LAYOUT_ENGINE_NOT_FOUND`

**Severity:** error
**Returned by:** `applyLayout`

No registered layout engine has an algorithm matching the requested (or
preferred) name.

### APP5 — `FUNCTION_NOT_AVAILABLE`

**Severity:** error
**Returned by:** `fit`

The renderer's `fit` function is not yet registered for this network view
(the renderer hasn't mounted, or hasn't registered its functions yet).

### APP6 — `CONTEXT_MENU_ITEM_NOT_FOUND`

**Severity:** error
**Returned by:** `removeContextMenuItem`

The specified `itemId` is not a currently-registered context menu item.

### APP7 — `RESOURCE_NOT_FOUND`

**Severity:** error
**Returned by:** `unregisterPanel`, `unregisterMenuItem`

The specified resource ID is not registered by this app in the given slot.

### APP8 — `INVALID_CX2`

**Severity:** error
**Returned by:** `createNetworkFromCx2`

The input document failed `validateCX2()`'s structural validation, or a value
would be written to a column merged by name of another declared type (the
message names both columns). The message
is the validator's own aggregated error text — `validateCX2()` currently
returns one combined message across all validation phases (structure,
metadata, referential integrity, attributes), not a per-rule diagnostic list,
so this code cannot yet be decomposed into the specific CX2 rule that failed.

### APP9 — `INVALID_INPUT`

**Severity:** error
**Returned by:** many methods, for malformed input with no specific CX2 rule

A residual bucket for caller errors that don't correspond to a CX2 validation
requirement: empty required strings (`name`, `label`, column names before the
FK1/A8 checks apply), empty required arrays (`edgeList`, `nodeIds`,
`elementIds`), an unrecognized visual property, style dependency or
mapping type name, a style dependency that is not a boolean, a
TSV import with too few lines or a missing key column, or an
`updateNodePositions` record that is not an object or has a value that is not
`[x, y]` / `[x, y, z]` of finite numbers. The message describes
the specific problem; the code itself is intentionally coarse — inventing a
bespoke code for each one-off "caller passed garbage" case would add ceremony
without adding information external callers can act on differently.

### APP10 — `COLUMN_NOT_FOUND`

**Severity:** error
**Returned by:** `deleteColumn`, `renameColumn`, `getValue`

The named column does not exist in the target table. `deleteColumn` and
`renameColumn` return this when the column to delete/rename is absent
(previously these no-oped to `ok()`); `getValue` returns it when the requested
column is neither declared on the table nor present on the element's row. The
message is `Column "<name>" does not exist in the <tableType> table`.

This is a runtime/registry concern with no CX2 equivalent — a static CX2
document has no notion of a live "does this column exist right now" query — so
it lives in the `APP*` namespace rather than reusing a CX2 column code.

### APP11 — `APP_DATA_NOT_FOUND`

**Severity:** error
**Returned by:** `appData.get`, `appData.getGlobal`

Nothing is stored under that key for the calling app, in either the local or
the exported tier. A distinct code rather than a successful `undefined` value:
`appData` stores arbitrary JSON, so a stored `null` is a legitimate value and
must be distinguishable from an absent key. Reads are scoped to the calling
`appId`, so another app's key of the same name also reads as absent.

### APP12 — `APP_DATA_NOT_SERIALIZABLE`

**Severity:** error
**Returned by:** `appData.set`, `appData.setGlobal`

The value cannot be JSON-encoded — a cycle, a `BigInt`, or a bare function or
symbol at the top level. Both tiers require it: the local tier is
structure-cloned into IndexedDB, and the exported tier becomes a CX2 aspect.
The message carries the underlying reason. Note that a function or symbol
_nested inside_ an object is dropped silently by `JSON.stringify` and does not
produce this code.

### APP13 — `APP_DATA_TOO_LARGE`

**Severity:** error
**Returned by:** `appData.set`, `appData.setGlobal`

The value's JSON encoding is over `MAX_APP_DATA_VALUE_BYTES` (5 MB). The cap is
per entry, measured on the encoded form. It exists because the local tier is
read in full at boot to keep `appData.get()` synchronous, and because the
failure it replaces — IndexedDB quota exhaustion on a fire-and-forget write —
is invisible to the calling app. The message reports the actual size and the
limit.

### APP14 — retired

`STYLE_SET_FULL` was returned when a network already owned the maximum number
of named styles. Styles are shared since #1060 and a network no longer owns a
set of them, so the code is gone; it is not reused.

### APP15 — `STYLE_NOT_FOUND`

**Severity:** error
**Returned by:** `visualStyle.assignStyle`, `getAssignedStyle`,
`renameStyle`, `duplicateStyle`, `deleteStyle`

No style of the workspace has that id (read the ids with `listStyles`). From
`getAssignedStyle`, the network's style has not arrived from another browser
tab yet; it does once that tab's change lands.

### APP16 — `LAYOUT_ALREADY_RUNNING`

**Severity:** error
**Returned by:** `applyLayout`

Another layout is running, or other layouts are waiting to start, so none was
started. A layout never starts on a
network that is already being laid out: the two runs would overwrite each
other's positions and both be recorded as undo steps. Currently a layout
running on any network blocks the call; a later version may let layouts on
different networks run at the same time, so do not rely on `APP16` to know
that no other network is being laid out. The running layout may have been
started by the user, by an automatic default layout, or by another
`applyLayout` call. Pass `waitIfBusy: true` to have `applyLayout` wait for it
and then run instead of failing; without that option, retry after it finishes
(a run started through `applyLayout` reports that with `layout:completed`).

### APP17 — `BUILTIN_STYLE_READONLY`

**Severity:** error
**Returned by:** `visualStyle.renameStyle`, `deleteStyle`

The style is a built-in preset (`kind: 'builtin'` in `listStyles`). Built-ins
keep their name and cannot be deleted. They can be edited like any style, and
`duplicateStyle` makes a workspace copy that can be renamed and deleted.

## AnnotationCodes

Annotation write rules, returned by the `annotation` domain. Each `code` is
the annotation model's write code (cx2 annotation requirements §9.1), so it
matches the `code` of the model's own diagnostic. The message is that
diagnostic's message; for a batch entry it starts `input <n>: `, where `n`
is the entry's index. All are severity `error`. A rejected write changes
nothing.

| Key                      | `code`                            | Cause                                                                                                                                                                                                            |
| ------------------------ | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UNKNOWN_TYPE`           | `UNKNOWN_ANNOTATION_TYPE`         | Add with a type outside the six known ones, or an update to an `Unknown` annotation beyond `name`, `x`, `y`, `rotation`, `z`, `parent`, canvas; a `listAnnotations` `type` filter that is not an annotation type |
| `IMMUTABLE_FIELD`        | `IMMUTABLE_FIELD`                 | `uuid`, `type` or `canvas` in `patch.fields`                                                                                                                                                                     |
| `UUID_COLLISION`         | `UUID_COLLISION`                  | Add with a uuid already in the list                                                                                                                                                                              |
| `MALFORMED_UUID`         | `MALFORMED_UUID`                  | Add with a uuid that is not a UUID                                                                                                                                                                               |
| `INVALID_CANVAS`         | `INVALID_CANVAS`                  | A canvas other than `foreground` or `background`, on a write, on `getPaintOrder` or as a `listAnnotations` filter                                                                                                |
| `MISSING_REQUIRED_FIELD` | `MISSING_REQUIRED_FIELD`          | A field the type requires is absent; a group has no members                                                                                                                                                      |
| `FIELD_TYPE_MISMATCH`    | `FIELD_TYPE_MISMATCH`             | A numeric field holds a non-number; `width` or `height` is negative; a field value is `null`, an object or an array                                                                                              |
| `MISSING_ARROW_TARGET`   | `MISSING_ARROW_TARGET`            | An arrow with no `targetPoint`, `targetAnnotation` or `targetNode`                                                                                                                                               |
| `AMBIGUOUS_ARROW_TARGET` | `AMBIGUOUS_ARROW_TARGET`          | An arrow with more than one target                                                                                                                                                                               |
| `UNRESOLVED_REFERENCE`   | `UNRESOLVED_ANNOTATION_REFERENCE` | An arrow source or target, or a group member, names no other annotation; an arrow reaches itself through other arrows; a group contains itself through its member groups                                         |
| `NOT_FOUND`              | `ANNOTATION_NOT_FOUND`            | No annotation has the uuid                                                                                                                                                                                       |
| `INVALID_INDEX`          | `INVALID_INDEX`                   | A `reorderAnnotation` index outside `0..n-1`; a `z` on add or update outside the canvas                                                                                                                          |
| `MALFORMED_DECLARATION`  | `MALFORMED_ATTRIBUTE_DECLARATION` | The network declares `__Annotations` with a type other than `list_of_string` or `string`; a write retypes `string` to `list_of_string`                                                                           |
| `PARSE_FAILURE`          | `PARSE_FAILURE`                   | A key or value holds `\|` or `=`, which the format cannot escape. An Image `URL` is exempt: it is stored encoded                                                                                                 |
| `READ_ONLY`              | `ANNOTATIONS_READ_ONLY`           | A write to a Sub Network Viewer network, whose list is reloaded on every fetch; reads succeed                                                                                                                    |

Not `APP*` codes: each enforces a rule of the annotation format, as `FK1` or
`BV1` enforce CX2 rules. A missing network is `APP1`, checked first. An
argument of the wrong shape is `APP9`: an input, patch or options that is not
an object, `fields` that is not an object, a uuid that is not a string, a
batch that is not an array. A thrown exception is `APP3`.
