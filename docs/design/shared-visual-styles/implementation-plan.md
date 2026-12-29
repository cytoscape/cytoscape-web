# Shared Visual Styles — Implementation Plan

> Status: **implemented, revision 3** (2026-12-10): phases 1–8 are in
> `development` (#1069). §8 item 9 is open; the follow-ups in §11 have their own
> issues. Proposal to replace per-network, copy-on-assign named styles with a
> Cytoscape Desktop–like model: a style is a stand-alone entity that any number
> of networks reference; editing it restyles all of them.
>
> Revision 2 records the decisions in §10: no built-in "Default" (the built-in
> **Minimal** is the fallback style), "Save Style as Preset…" postponed, CX2
> output unchanged, dedup only for styles arriving from CX2.
>
> Superseded most of `MULTIPLE_VISUAL_STYLES.md` (§1, §2, §3 and §5), which
> phase 8 retired; its CX2 aspect rules (§4) moved to
> `docs/specifications/SHARED_VISUAL_STYLES.md` §4.1.

## 1. Goal

| Today (copy-on-assign)                                                              | Target (shared, Desktop-like)                                                                                      |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Each network owns a _style set_ (1–50 named styles + `activeStyleId`).              | Styles live in one workspace-level registry. Each network references exactly **one** style (n networks : 1 style). |
| Applying a style from another network, the library or a preset **copies** it in.    | Applying a style **assigns** it. No copy.                                                                          |
| Editing network A's style never touches B.                                          | Editing the style restyles every network assigned to it.                                                           |
| Picker sections: This Network / Other Networks / Workspace Styles / General Styles. | One flat list of styles plus a **Presets** section (today's General Styles, renamed).                              |
| Menu: Save Style to Workspace… / Apply Style from Workspace….                       | Both removed. No replacement in this work ("Save Style as Preset…" is postponed, §11).                             |
| Deleting the last style of a network is forbidden.                                  | Deleting a style reassigns its networks to the built-in **Minimal** preset.                                        |
| A network imported without a style (SIF, …) gets a fresh copy of CW's default look. | It is assigned the built-in **Minimal** preset.                                                                    |

**Unchanged:** the CX2 a network is saved as (NDEx save, `.cx2` download, Open in
Cytoscape Desktop) carries the network's style exactly as today — the standard
aspects (`visualProperties`, `nodeBypasses`, `edgeBypasses`,
`visualEditorProperties`) and, under today's rules, `cyWebVisualStyles`. Other
applications, and CW itself outside an NDEx workspace, import those files; the
registry is an in-browser concept that never leaks into the CX2 format (§4.9).

**Not in this work:** `cyweb-profile-db`, styles in the NDEx workspace
document, user presets (§11).

## 2. Current state (findings)

### 2.1 Where style data lives

- **Model**: `VisualStyle` (`src/models/VisualStyleModel/VisualStyle.ts`) is a
  total record over `VisualPropertyName`. **Every `VisualProperty` carries its
  own `bypassMap`**, keyed by element ids of one network
  (`VisualProperty.ts`, `Bypass.ts`). Bypasses are therefore _inside_ the style
  today. `NamedVisualStyle`, `VisualStyleSet`, `StyleTemplate`,
  `MAX_STYLES_PER_NETWORK`, `DEFAULT_STYLE_NAME` are in `VisualStyleSet.ts`.
- **Store**: `useVisualStyleStore` (`src/data/hooks/stores/VisualStyleStore.ts`)
  keeps `visualStyles[networkId]` (the active style = "working copy", mutated by
  all Vizmapper / App API edits) and `styleSets[networkId]` (inactive entries
  inline). `add()` registers a network's style; `switchStyle`, `createStyle`,
  `duplicateStyle`, `renameStyle`, `deleteStyle`, `importStyle` manage the set.
  `importStyle` deep-clones and **strips bypasses**, which is the copy.
- **Library**: `useStyleLibraryStore` (`StyleLibraryStore.ts`) — templates,
  write-through to `cyStyleLibrary`.
- **Presets**: `PRESET_VISUAL_STYLES` (`impl/presetVisualStyles.ts`) — 8
  code-defined styles (Minimal, Directed, High Contrast, Dark, Big Labels,
  Outline, Box, Blueprint), built from `createVisualStyle()` + overrides, with
  stable ids (`preset-minimal`, …).
- **Per-network options**: `VisualStyleOptions.visualEditorProperties` =
  `{ nodeSizeLocked, arrowColorMatchesEdge, tableDisplayConfiguration }`, kept in
  `UiStateStore` per network and written to the CX2 `visualEditorProperties`
  aspect. 57 non-test files touch it.
- **IndexedDB** (`cyweb-db`, `currentVersion = 15`, `src/data/db/index.ts`):
  `cyVisualStyles` = one row per network (whole style set, Maps serialized by
  `serializeVisualStyle`); `cyStyleLibrary` = one row per template.
  `cyweb-db` is deleted by **Load Workspace** (`useLoadWorkspace.ts` →
  `deleteDb()`).

### 2.2 Who reads and writes it

- **~43 non-test files read `visualStyles[networkId]`** (renderer, Vizmapper,
  Table Browser, Hierarchy Viewer, edit commands, save / export / download,
  App API core, event bus). Keeping that read shape working is the single
  biggest lever for keeping this change tractable (§4.2).
- **~15 call sites register a style per network with `add()`**:
  `useRegisterNetwork`, `useLoadNetworkIntoStores`, `useCreateNetworkFromCx2`,
  `useCreateNetwork`, `FileUpload`, `TableColumnAssignmentForm`,
  `MergeDialog`, ServiceApps `addNetworks` / `updateNetwork`, `networkApi`
  (`createNetworkFromEdgeList`, subnetwork creation), HierarchyViewer
  `SubNetworkPanel` / `SharedStyleManager`, `crossTabHydration`, and
  **`CyjsRenderer` after every render pass** (`CyjsRenderer.tsx:972`). Each one
  must become "assign a style", or the renderer will silently fork the shared
  style.
- **Style-set readers**: `getVisualStyleSetSnapshot` / `assembleStyleSet` are
  used by CX2 export (`exporter.ts`), NDEx save (`useSaveCyNetworkToNDEx`,
  `useSaveCyNetworkCopyToNDEx`), download (`useDownloadNetworkFile`),
  `useAddLocalNetworkCopy`, `useOpenInCytoscapeDesktop`, `subnetwork.ts`,
  `exportApi`, `networkApi`, `visualStyleApi`, `initEventBus`.
- **Undo**: edits record `networkId` + VP, never a style; `SWITCH_STYLE`
  records `[networkId, styleId]`. `deleteStyle` clears that network's undo
  history. `markNetworkModified` (`src/app-api/core/undo.ts`) marks **one**
  network per edit.
- **Hierarchy Viewer** already emulates sharing by copying the root network's
  style onto subnetworks (`SharedStyleManager.tsx`, `SubNetworkPanel.tsx`).
- **Network removal** confirmations: `SummaryPanel/NetworkPropertyPanel.tsx`
  ("Remove Network From Workspace") and `ToolBar/DataMenu/index.tsx`.

### 2.3 NDEx workspace and CX2

- **The NDEx workspace document holds no styles.** `useSaveWorkspaceToNDEx.ts`
  writes only `{ name, options: { currentNetwork }, networkIDs }`; "Workspace
  Styles" never leave the browser. Every style lives in a network's CX2: the
  active style in the standard aspects, and, when a network has more than one
  style or one not named "Default", the whole set in the custom
  **`cyWebVisualStyles`** aspect (`visualStyleSetConverter.ts`).
- Opening a workspace from NDEx loads summaries only; a network's CX2 (and so
  its style) is read when the network is first opened. **Lazy
  deserialization is already the behavior, and the plan keeps it** (§4.5).
- Because applying copies, a workspace can hold the same style many times,
  once per CX2 (and up to 50 times within one CX2's `cyWebVisualStyles`).
  `styleFingerprint.ts` detects byte-identical copies only to _hide_ them in the
  picker, and its key-order-sensitive serialization misses copies that made a
  round trip through NDEx.

### 2.4 App API surface and published apps

`src/app-api/core/visualStyleApi.ts`: `getVisualStyle`, `getStyles`
(`NamedStyleInfo { id, name, active }`), `switchStyle`, `applyVisualStyle`
(= `importStyle` + `switchStyle`), plus the per-network property and bypass
setters. Events (`packages/api-types/src/events.ts`): `style:changed
{ networkId, property }`, `style:switched { networkId, styleId,
previousStyleId }`. The Module Federation export `cyweb/VisualStyleStore` is
already deprecated.

Published apps:

| App                                                                         | Style API use                                                                                                                                                                | Impact                                                                                                                                                                                                                |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Multiscale Pathway Viewer (`CecileBeust/mspv-cw-app`, checked at `a7deb06`) | `apis.visualStyle.setBypass(networkId, 'nodeVisibility', ids, 'none' \| 'element')` only (`src/contextMenus.ts`, 3 calls). Also `useNetworkApi().createNetworkFromEdgeList`. | **No code change.** Bypasses stay per network, so its collapse / expand behaves as today. **Visible change:** networks it creates from an edge list would get **Minimal** instead of today's CW default look (§4.10). |
| MCODE (team-owned)                                                          | `getStyles` (per the team).                                                                                                                                                  | Must move to `listStyles` / `getAssignedStyle` (§7).                                                                                                                                                                  |
| NetworkAnalyzer (team-owned)                                                | None: `network-analyzer-cw/src` makes no style calls (checked in phase 7).                                                                                                   | **No change.**                                                                                                                                                                                                        |

## 3. Target model

```ts
// src/models/VisualStyleModel/SharedStyle.ts  (names are proposals)
type StyleKind = 'builtin' | 'workspace'

interface SharedStyle {
  readonly id: IdType // uuid; built-ins keep their preset ids ('preset-minimal', …)
  readonly name: string // unique in the registry, case-insensitive
  readonly kind: StyleKind
  readonly visualStyle: VisualStyle // NO bypasses (every bypassMap is empty)
}

// Per network ("view" in Desktop terms)
interface NetworkStyleBinding {
  readonly networkId: IdType
  readonly styleId: IdType
  readonly bypasses: Partial<
    Record<VisualPropertyName, Bypass<VisualPropertyValueType>>
  >
}

/** The style a network gets when it has none: imported without one, or its
 * style was deleted. */
export const FALLBACK_STYLE_ID = 'preset-minimal'
```

- **builtin** — the eight presets. Name immutable, cannot be deleted, **can** be
  edited (property values), with **Reset to Original**. Shown under **Presets**.
- **workspace** — everything else.

The effective style of a network = `styles[binding.styleId].visualStyle`
overlaid with `binding.bypasses`. That is what the renderer, CX2 export and
`getVisualStyle` see.

## 4. Key design decisions

### 4.1 Bypasses move out of the style

A shared style cannot carry bypasses: they name element ids of one network, so
sharing them applies arbitrary overrides wherever ids collide (exactly why
`importStyle` strips them today). Desktop keeps bypasses on the view, too.
Keep the `VisualStyle` type unchanged (the `bypassMap` field stays, always empty
in a `SharedStyle`) and store bypasses in the per-network binding. Bypass
actions (`setBypass`, `setBypassMap`, `deleteBypass`) write the binding;
everything else writes the shared style. Changing the `VisualStyle` type itself
would ripple through converters, renderer and App API types for no
user-visible gain. Export reassembles the effective style, so the CX2 bypass
aspects are written exactly as today.

### 4.2 Store shape: registry + a materialized compatibility view

```ts
styles: Record<IdType, SharedStyle> // the registry
bindings: Record<IdType, NetworkStyleBinding> // networkId → style + bypasses
visualStyles: Record<IdType, VisualStyle> // DERIVED: effective style per loaded network
```

`visualStyles` stays as a **materialized, read-only projection** so the ~43
readers and MF apps keep working unchanged. Every mutation that changes a style
re-projects the networks bound to it; a bypass change re-projects one network.
Projection is cheap with structural sharing: a VP with no bypass for that
network is the shared style's VP object itself.

- `UpdateVisualStyleAction` signatures stay `networkId`-keyed (resolve
  `bindings[networkId].styleId`), so the Vizmapper, App API setters and undo
  replays compile unchanged. Add `styleId`-keyed variants internally.
- `styleSets` and `StyleSetAction` are removed. New actions:
  `assignStyle(networkId, styleId)`, `createStyle(name, visualStyle)`,
  `duplicateStyle(styleId)`, `renameStyle(styleId, name)` (refused for
  built-ins), `deleteStyle(styleId)` (refused for built-ins; rebinds to
  `FALLBACK_STYLE_ID`), `resetBuiltinStyle(styleId)`, `deleteUnusedStyles(ids)`,
  and `bindNetworkStyle(networkId, incoming)` — the single entry point for load
  / import / create paths (§4.3, §4.10).
- `add()` is removed. `CyjsRenderer`'s post-render `add(id, vs)` must be
  deleted, not converted (it re-registers what the store already holds).
- Later, optional: migrate readers to a `useEffectiveVisualStyle` selector and
  drop the materialized map.

### 4.3 Merging identical styles (CX2 only)

Only a style **arriving from CX2** (opening a network from NDEx, importing a
`.cx2` file, an App API `createNetworkFromCx2`, a service app result) triggers a
merge: it is compared with the registry, and a match binds the network to the
existing style instead of creating one. In-app actions (New Style, Duplicate,
App API `createStyle` / `applyVisualStyle`) never merge, so Duplicate can still
make an identical copy to edit separately.

- **Equality ignores bypasses and names.** Two identical styles with different
  names merge; the existing style keeps its name.
- **Candidates:** every style in the registry, built-ins and styles created in
  the app included. A SIF network gets Minimal, is saved to NDEx, and comes back
  bound to Minimal; a network saved with an app-made "Big Nodes" comes back
  bound to "Big Nodes", not to a new "Big Nodes 2".
- **Tie-break:** when several candidates match, prefer the one whose id the
  CX2's `cyWebVisualStyles` entry carries, then the oldest.
- **Every entry of a legacy multi-style `cyWebVisualStyles` aspect** is
  imported through the same merge; the active entry becomes the binding, and
  its bypasses the binding's bypasses. Bypasses of inactive entries have no
  binding to live in; they are dropped (logged).
- **Fingerprint the CX form, not the in-memory form**: canonical JSON (sorted
  keys, sorted discrete-mapping entries) of what `buildVisualStyleAspects` emits
  for `visualProperties`, without bypasses. Both sides of a CW → NDEx → CW
  round trip produce that form, so the fingerprint survives the converter's
  normalizations (defaults filled in, enum casing, Map vs. array). Required
  test: for every fixture with a style,
  `fingerprint(import(export(import(cx))))` equals `fingerprint(import(cx))`.
- **What the aspect omits or rounds is added**, so equality covers what the
  style renders and stores (implemented in `styleFingerprint.ts`, specified in
  `SHARED_VISUAL_STYLES.md` §2.3): each mapping's own fallback value, each
  continuous mapping's anchors (`min`, control points, `max`; interior
  `inclusive` flags, which no mapper reads, are ignored), and the exact size
  and position defaults of every populated chart slot. A mapping's declared
  attribute type is left out (it does not survive a round trip).
- **The comparison depends on the incoming network.** Chart slots the network
  fills only through bypasses bring their size and position defaults into the
  comparison when the network is bound; a style only registered (an inactive
  legacy entry, whose bypasses are dropped) is compared without them. So there
  is no single precomputed fingerprint per style: the store fingerprints
  candidates per comparison, cached per style object and chart-slot set.
- An edited style changes its fingerprint, so it stops matching its old CX2
  copies. That is correct (the CX2 copy is older) and must be tested.

### 4.4 Naming

- Names are unique in the registry, case-insensitive (`uniqueStyleName` already
  produces "X 2"). Built-in names are therefore taken: a CX2 style named
  "Minimal" with different content arrives as "Minimal 2".
- Duplicate names are never allowed. No name is reserved beyond the built-ins:
  a CX2 "Default" stays "Default", and the second, non-identical one becomes
  "Default 2". The renamed style's name is what the next save writes into the
  network's `cyWebVisualStyles` aspect (format unchanged; for a single style the
  aspect is written whenever the name is not "Default", as today).

### 4.5 Loading stays lazy

Opening an NDEx workspace keeps loading summaries only. A network's style
enters the registry when the network is first opened (`useLoadCyNetwork` →
`bindNetworkStyle`). Bindings and styles persist in IndexedDB, so a network
opened once stays bound across reloads without re-reading its CX2. The picker
keeps its "N networks not opened yet" note.

### 4.6 Fan-out of an edit

Editing a shared style must:

1. Re-project `visualStyles` for every **loaded** network bound to it.
2. **Mark every bound network modified**, loaded or not, so Save Workspace
   writes their CX2s. Add `markStyleModified(styleId)` next to
   `markNetworkModified`, fanning out over `bindings` (bindings for all locally
   stored networks are in memory, §5).
3. Emit `style:changed { networkId, property }` per bound loaded network, plus
   `style:updated { styleId, property }` once (§7).
4. `useSaveWorkspaceToNDEx` falls back to `loadCyNetwork` (DB / NDEx) for
   networks not in memory and uses the style that comes back. It must resolve
   the **current** effective style instead, or a saved workspace writes stale
   styles. Centralize in `resolveEffectiveStyle(networkId)` and use it in every
   save / export / download path.

### 4.7 Undo / redo

- Keep edit commands `networkId`-keyed (they resolve the binding at replay
  time). Undo in network A reverts the shared style, and B follows, which is how
  Desktop's global undo looks.
- Rename `SWITCH_STYLE` → `ASSIGN_STYLE` (`[networkId, prevStyleId]` /
  `[networkId, nextStyleId]`). Done in phase 5, with no legacy read (decided
  then): the v17 upgrade and the snapshot import clear undo history holding a
  `SWITCH_STYLE` entry, since undo would skip the unknown entry and replay the
  older edits on another style.
- **Known limitation:** interleaved edits of the same VP from two networks undo
  non-linearly (A's undo restores A's old value over B's later change). Document
  it; a style-scoped undo history is proposed in #1073.
- `deleteStyle` clears the undo history of every network that was bound to the
  style **and** of any network whose persisted stack (`undoStacks` table) has an
  `ASSIGN_STYLE` entry naming it, for the reason the current spec gives (§2
  "Switching is an undoable edit").
- Delete, rename, duplicate and reset stay non-undoable, as today.

### 4.8 Style options belong to the style

> **Done in #1155**, with "Lock Size to Node" (`nodeCustomGraphicsSizeSync`),
> added since. See `StyleDependencies` in
> `docs/specifications/SHARED_VISUAL_STYLES.md`.

`nodeSizeLocked` and `arrowColorMatchesEdge` describe how a style draws, so
they belong in `SharedStyle` (Desktop keeps them as style dependencies).
`tableDisplayConfiguration`, which shares the `visualEditorProperties`
object today, is the network's column layout and stays per network.

**Recommendation: a follow-up PR right after phase 4, not part of the core
change.** It touches 57 files, including the renderer guards
(`renderGuard.ts`, `cyjsRenderUtil.ts`) and the CX2 converters, and it changes
the fingerprint (the two flags join it). The CX2 stays identical: export writes
`visualEditorProperties` from the style's two flags plus the network's table
configuration. Until then, two networks on one style can draw node sizes
differently if only one has the lock; say so in the spec.

### 4.9 CX2 export / import: format and content unchanged

- **Export:** the exporter code does not change. It receives, per network, a
  one-entry `VisualStyleSet` `{ activeStyleId: styleId, styles: { [styleId]:
{ id, name, effective style } } }`. Under today's rules this omits
  `cyWebVisualStyles` when the name is "Default" and writes a one-entry aspect
  otherwise. Standard aspects and bypasses are written as now.
- **Import:** `createVisualStyleFromCx` and the `cyWebVisualStyles` converter do
  not change; their output goes through `bindNetworkStyle` (§4.3).
- Accepted consequence: a network saved by today's CW with several named
  styles, opened and saved again, is written with only its applied style; the
  others now live in the registry.

### 4.10 Networks without a style get Minimal

`bindNetworkStyle` assigns `FALLBACK_STYLE_ID` when the source provides no style:
SIF and table imports, a new empty network, a CX2 without a
`visualProperties` aspect, App API `createNetworkFromEdgeList`. A network
copy and "new network from selection" (#1056) and App API subnetwork creation
**share** the source's style instead (bypasses copied with the elements they
name). A merge shares the first source network's style, without bypasses
(changed in phase 3 from Minimal: it keeps the look merges have today). Because Minimal is shared, editing one such network's style edits Minimal
for all of them, as in Desktop; the "Used by N networks" notice (§6.2) is the
warning.

## 5. Persistence (IndexedDB, `cyweb-db`)

| Table                   | Row                                                       | Notes                                                                                                                                                                              |
| ----------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cyStyles` (new)        | `{ id, name, kind, createdAt, visualStyle }` (serialized) | Workspace styles, plus a built-in **only once its property values are edited**. Reset deletes the row. `createdAt` keeps the merge tie-break ("the oldest") stable across reloads. |
| `cyStyleBindings` (new) | `{ id: networkId, styleId, bypasses }`                    | One binding per network.                                                                                                                                                           |
| `cyVisualStyles`        | dropped in v17                                            | Migrated to bindings and styles by the v17 upgrade (phase 3), then dropped.                                                                                                        |
| `cyStyleLibrary`        | dropped in v17                                            | Migrated to `cyStyles` (`kind: 'workspace'`) by the v17 upgrade, then dropped.                                                                                                     |

- **Phase 2 adds tables; it does not rewrite old ones.** The old store still
  runs the app in phase 2, reads `cyVisualStyles` rows as style sets, and would
  treat binding-shaped rows as corrupt (or overwrite them with set rows). So
  phase 2 adds `cyStyles` and `cyStyleBindings` (a new Dexie version, since
  v10–v15 are on disk) and leaves `cyVisualStyles` and `cyStyleLibrary` alone.
  The migration ships as a tested function in phase 2 and runs in the Dexie
  version that lands with the switch-over (phase 3), which also drops the two
  old tables.
- **Migration** (from `cyVisualStyles` set rows and legacy `{ id, visualStyle }`
  rows): strip bypasses from every entry; write the binding (active entry + its
  bypasses). Merging follows origin, which old rows do not record:
  - **Across networks, identical entries merge.** Copies between networks came
    from copy-in or from CX2 imports, which is the duplication #1060 removes.
    **Accepted trade-off** (decided 2026-12-09): old rows do not record a
    style's origin, so two networks that each built an identical style in the
    app (New Style, then the same edits) also merge, and a later edit then
    changes both. That case is rare; leaving every stored copy apart would keep
    all existing duplicates.
  - **Within one network's set, entries never merge with each other.** Two
    identical entries in one set exist because someone made them (Duplicate,
    New Style), and the user decided in-app styles never merge.
  - Library templates (`cyStyleLibrary`) are in-app styles: they are added
    as they are, never merged.

  Names are made unique as rows are added; `createdAt` follows row order.
  Unit-test with `fake-indexeddb` against fixture rows of each shape,
  including a set holding two identical entries (kept apart) and two networks
  holding identical entries (merged, both bound to one style).

- **Boot**: load all `cyStyles` rows and all bindings in `loadWorkspaceState`,
  so usage counts and fan-out (§4.6) cover every locally stored network.
- Persistence middleware: replace `persistNetworkSlices` on `visualStyles` with
  per-style writes and per-binding writes. Snapshot with `current()` before any
  async DB call (Immer rule).
- Add the new tables to the `BrowserStorageView.tsx` labels (type-checked
  over every store), the snapshot import key map (`src/data/db/snapshot/`),
  `crossTabHydration.ts` and the workspace-wide list in `SyncTabs.tsx` (a peer
  tab's style edit must re-project this tab's bound networks, including ones
  it is not showing; see `docs/specifications/MULTI_TAB_AWARENESS.md`).
  `browserStorageInventory.ts` lists databases, not tables, so it needs
  nothing.
- Load Workspace deletes `cyweb-db`, so edited built-ins reset when another
  workspace is opened. Moving edited built-ins to `cyweb-profile-db` is the
  later feature (#1071); the manual says so until then. (Solved differently in
  #1070: edited built-ins stayed in `cyStyles` and were carried across the
  delete. Since #1072 they reset again, and their changes are saved with the
  workspace. See SHARED_VISUAL_STYLES.md §4.2.)

## 6. UI

### 6.1 Styles dialog (`StylePickerDialog`)

- (Since #1094 there is one grid, with the presets last; see `Vizmapper.md`.)
  Two groups: the workspace styles (no header), then **Presets**. Remove "This
  Network", "Other Networks", "Workspace Styles".
- Each tile: thumbnail (then drawn on a sample of the current network; now a
  fixed triangle graph built from the style, see `Vizmapper.md`), name,
  and usage ("3 networks" / "Not used"). The current network's style keeps the
  ring + check badge.
- A click **assigns** (undoable `ASSIGN_STYLE`) and closes the dialog.
- Tile menu: workspace style — Rename, Duplicate, Delete. Built-in — Duplicate,
  Reset to Original (enabled only when edited).
- Delete confirmation says what happens: "3 networks use this style. They will
  use **Minimal** instead."
- Search keeps filtering by name.
- Remove `styleFingerprint.ts` (duplicate hiding), the Other Networks naming
  in `styleNaming.ts`, `StyleLibraryDialog.tsx`, `WorkspaceStyleDialogs.tsx`,
  and `StyleLibraryStore.ts` (+ model + tests).

### 6.2 Style row and menu (`StyleManager`)

- Row unchanged (thumbnail + name of the assigned style).
- A one-line notice under the row when the style is shared: "Used by 3
  networks — changes apply to all."
- Menu: New Style (copy of current)… (creates a workspace style and assigns it),
  Duplicate, Rename… (disabled for built-ins), Delete… (disabled for
  built-ins), Reset to Original (built-ins only). Remove Save Style to
  Workspace… and Apply Style from Workspace….

### 6.3 "Also remove unused styles" on network removal

Add a checkbox to the removal confirmations (`NetworkPropertyPanel.tsx`,
`DataMenu/index.tsx`): **Also remove styles no other network uses** (with
the count, e.g. "2 styles"). Scope: workspace styles whose only bindings are the
networks being removed; never built-ins, never styles that were already unused
before. Unchecked by default. The App API `deleteNetwork` keeps styles.

### 6.4 Hierarchy Viewer

Subnetwork views bind to the root network's style id instead of receiving a
copy; `SharedStyleManager`'s switch becomes "use root style" vs. "own copy"
(duplicate + assign). Ephemeral subnetwork ids (`<networkId>_<nodeId>`) should
not count in the usage numbers.

## 7. App API (alpha: break freely, but document)

| Today                                             | Proposal                                                                                                                                                       |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getStyles(networkId)` → `{ id, name, active }[]` | **Remove.** Add `listStyles()` → `StyleInfo { id, name, kind, networkIds }[]` and `getAssignedStyle(networkId)` → `{ styleId, name }`. **MCODE must migrate.** |
| `switchStyle(networkId, styleId)`                 | **Rename** `assignStyle(networkId, styleId)`; delete `switchStyle`.                                                                                            |
| `applyVisualStyle(networkId, vs, opts)`           | Keep the name; new semantics: validate (`visualStyleProblem`), strip bypasses, **create** a workspace style (no merge: not CX2), assign. Return `{ styleId }`. |
| —                                                 | `createStyle(name, visualStyle)`, `renameStyle`, `duplicateStyle`, `deleteStyle` (reassigns to Minimal; refused for built-ins).                                |
| `getVisualStyle(networkId)`                       | Unchanged: effective style (shared + bypasses).                                                                                                                |
| Property setters (`setDefault`, mappings)         | Signature unchanged; **semantics change**: they edit the shared style and so every bound network. Document loudly.                                             |
| Bypass setters (`setBypass`, …)                   | Unchanged (per network). MSPV relies on this.                                                                                                                  |
| `network.createNetworkFromEdgeList`               | Network is assigned Minimal (§4.10). Note in the changelog: MSPV networks change look.                                                                         |
| Event `style:switched`                            | Rename `style:assigned { networkId, styleId, previousStyleId }`.                                                                                               |
| Event `style:changed { networkId, property }`     | Kept, emitted per bound loaded network.                                                                                                                        |
| —                                                 | New: `style:updated { styleId, property }`, `style:created { styleId }`, `style:deleted { styleId, reassignedNetworkIds }`.                                    |
| MF `cyweb/VisualStyleStore` (deprecated)          | `visualStyles` keeps its shape (materialized); `styleSets` and set actions disappear.                                                                          |

Update `packages/api-types` (types + `CHANGELOG.md` under
`## <next version> (unpublished)`), `src/app-api/api_docs/Api.md` (the "copy
semantics diverge from Desktop" note is reversed), `ErrorCodes.md` (`APP14`
`STYLE_SET_FULL` goes away; `APP15` `STYLE_NOT_FOUND` stays; add one for a
refused built-in rename / delete), `window.CyWebApi`, and the event-bus spec.

## 8. Phased delivery (one PR each)

Tracked in issue #1060.

1. **Spec + model + registry store** (#1061, merged). Write
   `docs/specifications/SHARED_VISUAL_STYLES.md`, marked as the target of the
   migration, and point `MULTIPLE_VISUAL_STYLES.md` at it (fix AGENTS.md §6 and
   `docs/README.md` once the old spec is retired in phase 8). Model:
   `SharedStyle`, `NetworkStyleBinding`, `FALLBACK_STYLE_ID`, built-in styles
   from the presets, fingerprint, projection, naming. Store:
   `useSharedStyleStore`, a new store implementing the whole future contract
   (registry, bindings, materialized `visualStyles`, the `networkId`-keyed
   property and bypass setters, assign / create / duplicate / rename / delete /
   reset / `bindNetworkStyle`). **Additive:** nothing is wired to it yet and the
   old `VisualStyleStore` keeps running the app, so this PR can merge to
   `development`. Store specs (`renderHook` + `act`): assign, edit fan-out,
   bypass isolation between two networks on one style, delete → Minimal,
   built-in rename / delete refused, built-in reset, CX2 merge vs. in-app
   no-merge, unique names.
2. **New tables + persistence + migration function + boot hydration +
   cross-tab.** Adds `cyStyles` and `cyStyleBindings` (DB v16) and persists the
   new store to them; the old tables stay untouched (§5). The migration is
   written and tested here but not run. Both tables are workspace-wide in
   `SyncTabs.tsx` (otherwise their changes never reach hydration) and get
   labels in the manual's browser-storage page. Still not wired to the UI.
3. **Load / create paths — the switch-over.** `useVisualStyleStore` becomes the
   shared store; `styleSets`, `add()` and the library store go. The Dexie
   version that runs the migration and drops `cyVisualStyles` /
   `cyStyleLibrary` lands here. Replace all `add()` callers with
   `bindNetworkStyle` / `assignStyle`; delete the renderer's re-registration;
   CX2 import merge incl. legacy `cyWebVisualStyles`; style-less sources →
   Minimal; copies share the source's style. **Docs in the same change:** a
   duplicated network or a new network from a selection now shares its
   source's style, so the pages that say otherwise change here (run
   `scripts/check-manual-drift.mjs`).
4. **Save / export paths.** `resolveEffectiveStyle`, one-entry set into the
   unchanged exporter, modified-flag fan-out, `useSaveWorkspaceToNDEx` fix.
   CX2 regression test: for each fixture, export before and after this change
   is identical for a single-style network.
5. **Undo.** `ASSIGN_STYLE` (no legacy `SWITCH_STYLE` read: the v17 upgrade
   clears history holding one), delete-time history clearing, the known
   limitation documented.
6. **UI.** Picker, StyleManager menu and shared-style notice, library UI
   removal, "Also remove unused styles", Hierarchy Viewer binding. Done: the
   picker's two groups (workspace styles, then Presets) with a usage badge on
   each tile (decided then; preset tiles keep their description), and Reset to
   Original with a confirmation.
7. **App API + api-types + events**, then MCODE (and NetworkAnalyzer if
   needed) updated against it. Done (CW side): `getAssignedStyle`,
   `listStyles`, `assignStyle` (was `switchStyle`), `createStyle`,
   `renameStyle`, `duplicateStyle`, `deleteStyle`; `style:assigned` (was
   `style:switched`), `style:updated`, `style:created`, `style:deleted`; `APP14`
   retired, `APP17 BUILTIN_STYLE_READONLY` added. Registry methods stay on
   `visualStyle`, left out of `forNetwork()` (decided then); no `resetStyle`
   in the API (decided then). NetworkAnalyzer needs no change. MCODE: drop its
   style copy onto the cluster network (`createNetworkFromNodeList` shares the
   source's style since phase 3), in its own repo.
8. **Docs wrap-up.** Retire `MULTIPLE_VISUAL_STYLES.md` (AGENTS.md §6,
   `docs/README.md`), drop the spec's "in progress" markers, and sweep for
   anything the earlier phases missed. Done: the old spec is deleted and its
   `cyWebVisualStyles` rules live in the new spec's §4.1. The sweep found
   `MAX_STYLES_PER_NETWORK` still exported from the App API as the cap
   `applyVisualStyle` enforced; it is removed (it now bounds only the aspect
   on import).

**Every behavior-changing phase updates its own docs** (AGENTS.md: "a change
that alters behavior updates, in the same change, the docs that describe it"):
the co-located `<Feature>_docs/`, `SHARED_VISUAL_STYLES.md`, and the manual
pages `scripts/check-manual-drift.mjs` lists. The pages most affected:
`src/features/Manual/content/styles.mdx` (phases 3 and 6: sections, sharing,
the "reuse a style on another network" recipe becomes one click),
`creating-networks.mdx` and `advanced.mdx` (phases 3 and 4), screenshot recipes
in `screenshots/recipes.ts` (phase 6), `Vizmapper_docs/Vizmapper.md` (phase 6),
`db_docs/Database.md` (phases 2 and 3), `CyjsRenderer_docs` (phase 3), and the
App API docs (phase 7).

9. **Follow-up:** style options into `SharedStyle` (§4.8).

Phases 1 and 2 are additive. Phases 3–5 change what the app runs on and leave
no usable intermediate state between them: land them on one branch and merge
together, or keep the old UI until 3–6 are in.

## 9. Tests

- Unit (Vitest): model (fingerprint stability incl. CX round trip, projection,
  naming), store (above), DB migration (each legacy row shape), converters
  (unchanged output; legacy multi-entry import + merge; raw-aspect passthrough
  kept), undo (assign, cross-network edit, delete clears history), App API core
  (every new / renamed function, `ApiResult` errors, malformed style input
  rejected), event bus (fan-out events).
- Picker / StyleManager specs rewritten (17 existing unit files reference the
  removed APIs).
- E2E (targeted specs only): apply one style to two networks, edit node colour
  in one, the other changes; delete a shared style → both show Minimal; open the
  same CX2 twice → one style in the list; reload keeps bindings; remove a
  network with "Also remove unused styles" checked.
- Security boundary: CX2 and App API style input are untrusted — keep
  `validateCX2()` and `visualStyleProblem`; names from CX2 are display text only
  (rendered as text, never HTML); the registry is keyed by generated uuids or
  preset ids, never by names from files (a style named `__proto__` must not
  become a key).

## 10. Decisions and remaining questions

Decided (2026-12-09):

- **Section name:** Presets.
- **No built-in "Default".** Minimal is the fallback for style-less imports and
  after a delete. CX2 "Default" styles are ordinary styles.
- **Built-ins** are always available; their names never change; they are
  persisted only when their property values are edited.
- **Unused styles are kept**, as in Desktop; network removal offers "Also remove
  unused styles".
- **Legacy multi-style CX2:** every entry is imported, merged.
- **Merge** identical styles (bypasses and names ignored) only when they arrive
  from CX2.
- **CX2 output does not change**, bypasses included.
- **"Save Style as Preset…" / "Remove from Presets"** postponed (§11).
- **Style options** (`nodeSizeLocked`, `arrowColorMatchesEdge`) belong to the
  style; follow-up PR (§4.8), done in #1155.
- **Merge candidates (Q-A):** only a CX2 import triggers a merge, and it can
  match **any** registry style, including built-ins and styles created in the
  app (§4.3).
- **Names (Q-B):** never duplicated; a clashing name is renamed ("Default 2"),
  and the new name reaches the CX2 on the next save (§4.4).
- **Inactive styles on re-save (Q-C):** a re-saved network carries only its
  applied style (§4.9).
- **Style-less API networks (Q-D):** `createNetworkFromEdgeList` networks,
  including MSPV's, get Minimal (§4.10).

- **Migration of stored styles:** identical entries merge across networks even
  though old rows do not record their origin; entries of one network's set stay
  apart (§5).

### Decided after every phase had merged

**Styles of networks opened after an edit (origin fingerprint).** Styles enter
the registry lazily, when a network is first opened (§4.5), and a CX2 import
merges only into a registry style with the same content _now_. So when two
networks of a workspace arrive with identical styles, they share one only if
both are opened before that style is edited. If network A is opened and its
style edited first, network B opens with its CX2 style unchanged, matches
nothing, and gets a separate style ("Default 2"); A's edit does not reach B.

This is not a regression: B's CX2 records the old look, and the result is
what the file says. But it depends on the order the user happens to open
networks in, which is hard to predict.

**Decided (2026-12-10): keep it this way, no origin fingerprint.** The rejected
fix: a style created or merged from CX2 keeps the fingerprint(s) of the content
it arrived with (a `SharedStyle` field, persisted in its `cyStyles` row). An
incoming style then matches on its current content _or_ that origin content, so
B binds to A's edited style whatever the order. Rejected because the current
behavior is not a regression and loses no data, and the fix adds complexity to
an already complex design. Any network saved with the old content would also
join the edited style.

No CX2-based rule can guarantee the intended sharing anyway. CX2 carries one
network's look, not which style it shares with which network. That is
guaranteed only once the shared styles, and each network's binding, are saved
with the NDEx workspace (#1072, since done).

### Decided for the NDEx workspace document (2026-12-28, #1072)

- **The star never changes what is saved.** A workspace saves all its own styles.
  Only a favorite carried over from another workspace has to be used to be saved.
  Rejected: saving favorites only when used, which made marking a style a
  favorite remove it from the workspace.
- **Opening a workspace resets every preset**, then applies the changes saved in
  the workspace, as opening a session does in Desktop. Rejected: adding a changed
  preset as "Minimal 2", and keeping local changes to presets the workspace does
  not use, which let one workspace's changes leak into the next.
- **An edited preset is saved even when no network uses it**, since opening a
  workspace would otherwise lose the changes. Desktop's session files do the same.
- **Later, maybe:** a command like Desktop's **Make Current Styles Default**, which
  keeps the changes to presets for every workspace.
- **Presets are recognized by id, favorites by id and content.**
- **A network modified on NDEx since the workspace last had it keeps the style of
  its CX2**; otherwise the style of the workspace wins.

Rules and format: SHARED_VISUAL_STYLES.md §4.2.

## 11. Out of scope

- **Save Style as Preset…** and **Remove from Presets** (user presets, saved to
  the profile): #1070. (Done in #1070 as **Favorites**, a flag on a workspace
  style: see SHARED_VISUAL_STYLES.md §1.)
- Moving edited built-ins and user presets to `cyweb-profile-db` (only those;
  other styles stay with the workspace): #1071. (Replaced in #1070: they stay
  in `cyweb-db`. Since #1072 Open Workspace keeps favorites only.)
- Writing styles into the NDEx workspace document: #1072. (Done, see
  SHARED_VISUAL_STYLES.md §4.2.)
- Style-scoped undo: #1073, low priority.
