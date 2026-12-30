# Shared Visual Styles Specification

> How styles live in one workspace registry, how each network is bound to one
> of them, and how styles arrive from and leave in CX2.
>
> **Status: implemented (#1060).** `useVisualStyleStore` is an alias of
> `useSharedStyleStore` (DB v17). It replaced per-network sets of named styles,
> whose tables v17 dropped. The App API's style methods and `style:*` events
> are in `src/app-api/api_docs/Api.md`. Design notes and open questions:
> `docs/design/shared-visual-styles/implementation-plan.md`.

## 1. Concepts

- **Style** (`SharedStyle`, `src/models/VisualStyleModel/SharedStyle.ts`) —
  `{ id, name, kind, visualStyle, dependencies, createdAt }`, a stand-alone
  entity in the workspace **registry**. Any number of networks use it, as in
  Cytoscape Desktop. A style's `visualStyle` never carries bypasses.
- **Dependencies** (`StyleDependencies`, #1155) — the options of a style that
  are not visual properties, Cytoscape Desktop's `VisualPropertyDependency`:
  `nodeSizeLocked` ("Lock node width and height"), `arrowColorMatchesEdge`
  ("Edge color to arrows") and `nodeCustomGraphicsSizeSync` ("Lock Size to
  Node"). The defaults are off, off and on. They follow the style wherever it
  goes: every network using it draws with them, and assigning a style brings its
  own. The table column configuration, which shares the CX2
  `visualEditorProperties` aspect with them, is the network's
  (`UiStateStore`).
- **Binding** (`NetworkStyleBinding`) — `{ networkId, styleId, bypasses }`.
  Every network is bound to exactly one style and keeps its own bypass values,
  per visual property. Bypasses name elements of one network, so they never
  belong to a shared style (Desktop keeps them on the view for the same
  reason).
- **Effective style** — the network's style with its bypasses laid over it
  (`projectEffectiveStyle`). This is what the renderer draws and what CX2
  export writes.
- **Kinds.** `builtin`: the presets shipped with the app (Minimal, Directed,
  High Contrast, Dark, Big Labels, Outline, Box, Blueprint), shown last in the
  picker, with a lock. Their names never change and they cannot be deleted; their
  property values can be edited, and reset to the original. `workspace`: every
  other style.
- **Favorites** (#1070). A workspace style the user marks with **Favorite** in
  its tile's menu or the style bar's, or by clicking the tile's star,
  carries `favorite: true` (`isFavoriteStyle`); it is not a third
  kind, so the App API's `StyleInfo.kind` is unchanged (the App API does not
  expose favorites yet). `setFavorite` toggles the flag: nothing is copied or
  moved, no name is asked for, and its networks keep it. Doing it
  again makes it a plain workspace style. A favorite is renamed,
  edited and deleted like any workspace style. Built-ins are never favorites.
  The picker lists favorites by name among the workspace styles, with a filled
  star (#1094); the style bar shows one before a favorite's name.
- **Kept styles.** Favorites belong to the user, not to the workspace, so
  Open Workspace from NDEx keeps them (§3.1). Changes to built-ins belong to the
  workspace: they are saved with it, and opening another one starts from the
  originals (§4.2), like a session of Cytoscape Desktop. A replace snapshot import
  keeps both (`isKeptStyle`).
- **Carried-over favorites** (#1072). A favorite kept when the workspace was
  replaced carries `carriedOver: true`: it came from another workspace, so this
  one saves it to NDEx only when a network here uses it (§4.2). Removing the
  favorite clears the marker: the style is then an ordinary one of this
  workspace.
- **Pending binding** (#1072). `pending: true` on a binding means the style is
  known but the network has not been opened here, so its bypasses are only in
  its CX2. It counts as a use, follows edits, and moves to Minimal with a deleted
  style like any binding. Opening the network takes the bypasses from the CX2
  and clears the flag (`resolvePendingStyle`). Reading it only to save or merge
  it does not: it is not kept here, and can change on NDEx before it is opened.
  A save uses the bypasses of the copy it read (`resolveEffectiveStyle`'s
  `read`). The App API reports such a network as not opened (`APP1`).
  Until then `getVisualStyleSetSnapshot` and `resolveEffectiveStyle` return
  nothing for it, so no export can write the network without its bypasses.
- **Fallback style** — `FALLBACK_STYLE_ID` = the built-in **Minimal**. A network
  imported from a source with no style (SIF, a table, an edge list, a CX2
  without `visualProperties`) is bound to it, and so is every network whose
  style is deleted. There is no built-in "Default": styles imported by earlier
  versions already have that name.

## 2. Rules

### 2.1 Editing

- Editing a style's properties (defaults, mappings) changes the style, and so
  every network bound to it. Setters keep their `networkId`-keyed signatures:
  they edit the style the network is bound to.
- Turning a dependency on or off edits the style too (`setStyleDependencies`).
  The checkboxes post the undo command `SET_STYLE_DEPENDENCY`.
- Bypass setters change only that network's binding.
- Assigning a style to a network keeps the network's bypasses.

### 2.2 Names

- Names are unique in the registry, compared case-insensitively. A clash gets a
  number: "Yeast Style", "Yeast Style 2". Duplicates are never allowed.
- A style whose CX2 document does not name it is named after its network
  (`importedStyleName`): the network name, cut to 35 characters, and "Style"
  ("WP1984 - Integrated breast cancer… Style"). The cut is at a word, or inside
  one when no word ends in the second half of the limit. With no network name it
  is "Imported Style". The name is set once: renaming the network, or sharing
  the style with others, leaves it.
- Earlier versions named such styles "Default", which read as the style new
  networks get. In a CX2 document that name means "no name": export omits it,
  and import replaces it when it is the document's only style. Workspace
  styles that have it keep it.
- Names are untrusted text when they come from files or apps: control
  characters are removed, blanks collapsed, length capped at 200
  (`normalizeStyleName`). They are displayed as text only.

### 2.3 Styles arriving from CX2 merge; styles made in the app never do

- A style arriving from CX2 (a network opened from NDEx, a `.cx2` import, an
  App API CX2 import, a service-app result) is compared with **every** registry
  style, built-ins and styles created in the app included. If one is identical,
  the network is bound to it instead of a new style being created. Equality
  ignores bypasses and names, but not dependencies: styles that differ in one
  draw differently and never merge.
- When several match: the style whose id the CX2's `cyWebVisualStyles` entry
  names, then a built-in, then the oldest.
- Otherwise the style is added under its CX2 name (made unique), reusing the
  CX2 style id when it is a plain identifier not already taken (never
  `__proto__`, `constructor`, `prototype`).
- Styles created in the app (New Style, Duplicate, App API) are always added
  as new styles, even when identical to an existing one.
- **Equality** is the content fingerprint `styleFingerprint`
  (`src/models/CxModel/impl/styleFingerprint.ts`): canonical JSON (sorted keys,
  discrete-mapping entries sorted) of the `visualProperties` aspect
  `buildVisualStyleAspects` writes for the style. Comparing the CX form, not the
  in-memory one, lets a style that made a CW → NDEx → CW round trip still match
  its original; `styleFingerprint.test.ts` checks this for every CX2 fixture
  with a style. A mapping's declared attribute type is left out: it is written
  only when the column is missing from the table, so it does not survive a
  round trip.
- Equality also covers what the aspect omits or rounds:
  - the style's dependencies;
  - each mapping's own fallback value (`mapping.defaultValue`, drawn for
    unmatched values). It is copied from the property default when the mapping
    is created, and later default edits leave it behind, so two styles with the
    same aspect can still render differently;
  - each continuous mapping's anchors as both mappers read them: `min`, every
    control point (a lone one included, which the aspect cannot express) and
    `max`. The `inclusive` flags of interior control points are ignored: no
    mapper reads them, an edit writes false and an import drops them;
  - the exact size and position defaults of every populated chart slot (a
    chart default or mapping in the style). The aspect writes sizes rounded to
    one decimal for Cytoscape Desktop. With "Lock Size to Node" off, the renderer draws charts at the Size, so
    the exact value also decides pixels.
- **The comparison depends on how the style arrives.** When a network is
  bound, chart slots it fills only through bypasses bring their size and
  position defaults into the comparison too (`bypassedChartSlots`), since its
  CX2 export writes them with those charts. A style only registered (an
  inactive legacy entry, whose bypasses are dropped) is compared without them.
- Lookups of style and network ids check own properties only, so ids such as
  `constructor` or `toString` are unknown rather than inherited members, and a
  network id that cannot key a record (`__proto__`, `constructor`,
  `prototype`, empty) is refused.

### 2.4 Deleting

- Deleting a workspace style binds its networks to Minimal, keeping their
  bypasses. Built-ins cannot be deleted.
- Styles no network uses are kept, as in Desktop. The confirmation for
  removing networks (Data → Remove Current Network / Remove All Networks, and
  the WORKSPACE row's Remove) offers **Also remove … no other network uses**,
  unchecked: workspace styles whose only workspace networks are the ones being
  removed (`getStylesOnlyUsedBy`), never a built-in, a favorite or a style
  that was already unused (`useRemoveUnusedStylesOption`); `deleteUnusedStyles`
  skips favorites too. The App API's
  `deleteNetwork` keeps every style.
- **Data → Clear Workspace** (`clearWorkspace`) removes every binding and every
  style except favorites, and resets the edited built-ins
  (`deleteAllButFavorites`). What follows is another workspace, so the
  favorites are marked `carriedOver`, as when a workspace is opened from NDEx.
- **Usage counts** (the picker's badges, the "Used by N networks — changes
  apply to all" notice, the delete and reset confirmations) count workspace
  networks only (`getStyleUsage`): Hierarchy Viewer subnetworks bound to their
  root's style are not networks the user sees.
- An edited built-in can be reset to the original (**Reset to Original**,
  `resetBuiltinStyle`, after a confirmation; not undoable). `isBuiltinEdited`
  enables it.

## 3. Store

`useSharedStyleStore` (`src/data/hooks/stores/SharedStyleStore.ts`), contract
in `src/models/StoreModel/SharedStyleStoreModel.ts`:

- State: `styles` (registry, built-ins included), `bindings`, and
  `visualStyles` — a **derived** projection of each bound network's effective
  style, in the shape of `VisualStyleStore.visualStyles`, so its ~40 readers
  keep working at the switch-over. Never written directly.
- Every action computes its result from the current frozen state outside the
  Immer producer and writes plain objects. The setters in `visualStyleImpl` are
  pure and share unchanged properties, so a style and every network projected
  from it share their unchanged objects; a network with no bypasses gets the
  style object itself.
- Actions: `bindNetworkStyle`, `registerStyle`, `bindNetworkLike`,
  `unbindNetwork`, `assignStyle`, `createStyle`, `duplicateStyle`,
  `renameStyle`, `deleteStyle`, `deleteUnusedStyles`, `resetBuiltinStyle`,
  `setFavorite`, `setStyleDependencies`, `deleteAll`, `deleteAllButFavorites`, plus the `UpdateVisualStyleAction` setters; `hydrate`,
  `applyStoredStyle` and `applyStoredBinding` for persistence and sync.
- **Undo.** Assigning a style posts the `ASSIGN_STYLE` undo command
  (`Use style "…"`, params `[networkId, styleId]`, ids only), replayed
  through `assignStyle`: an undo restores the earlier style before older edits
  replay, so they land on the style they were recorded under. Replaying an
  assignment to a style that no longer exists discards it. Edit commands stay
  `networkId`-keyed and resolve the binding at replay time, so undoing an edit
  made through A changes the shared style, and B follows. Delete, rename,
  duplicate and reset are not undoable. `SWITCH_STYLE`, the name earlier
  builds recorded, is gone: the v17 upgrade and the snapshot import clear
  history holding it (§3.1).
  `SET_STYLE_DEPENDENCY` (`Turn on "Lock node width and height"`, params
  `[networkId, name, value]`) replays the same way; stored params with an
  unknown name or a value that is not a boolean are discarded, and so is an
  edit replayed while the network's style has not arrived from another tab
  (`isStyleLoaded`). The checkbox records the edit before it writes, so an edit
  a store listener makes in answer is undone first.
- `getStyleDependencies(state, networkId)` reads the dependencies a network
  draws with. They are not in the `visualStyles` projection, so changing one
  leaves that object as it is.
- **Known limitation: undo is per network, styles are shared.** Interleaved
  edits of one property through two networks undo out of order: undoing A's
  edit restores the value A saw, over a later change made through B. A
  style-scoped undo history is proposed in #1073 (low priority).
- **Modified flags.** A change to a style changes the CX2 of every network
  using it, so the store marks the workspace networks bound to it modified
  (`markStyleUsersModified`): after an edit (`editStyleOf`: defaults,
  mappings, column cascades; from the editor, undo/redo or the App API) the
  other networks on the style, since the one the edit came through is marked
  by its caller (`postEdit`, `markNetworkModified`); after a rename, or a
  reset of an edited built-in, every one. An edit that changes nothing marks
  nothing. Boot reads and another tab's rows never mark: that tab marked its
  own networks, and the workspace row carries the flags. Hierarchy Viewer
  subnetworks, which are not workspace networks, get no flag.

### 3.1 Persistence (DB v16, old tables dropped in v17)

- **Tables:** `cyStyles` (one row per style: `{ id, name, kind, createdAt,
visualStyle, dependencies }`) and `cyStyleBindings` (one row per network: `{ id: networkId,
styleId, bypasses }`), from v16. v17 migrates and drops the old
  `cyVisualStyles` and `cyStyleLibrary` (below).
- **Reading a network.** `getCyNetworkFromDb` reads no style table of its own:
  `getNetworkStyleFromDb` projects the network's binding onto its stored style
  (or the built-in, or Minimal when the network has no binding) and returns it
  with a one-entry style set.
- **Write-through.** Every action writes the rows it changed after updating the
  store: an edit writes one style row however many networks use the style; a
  bypass edit writes one binding row. A **built-in** has a row only while its
  content (dependencies included) differs from the original
  (`isBuiltinUnchanged`); editing it back, or
  Reset, deletes the row.
  A row without `dependencies`, or with a value in them that is not a boolean,
  gets the default: only `development` builds before #1155 wrote v17 rows
  without them.
  Two optional fields need no new version: `carriedOver` on a style row and
  `pending` on a binding row (§1), each read only as a literal `true`. A binding
  row can also have `networkModified` (§4.2), a finite number or `null`.
- **Open Workspace from NDEx keeps favorites** (#705, #1070). It deletes `cyweb-db` whole, so `deleteDbKeepingStyles()`
  (`src/data/db/keptStyles.ts`) carries them across:
  1. copy them to the profile database's `styles` store, marked `carriedOver`,
     as is any favorite that is only there because an earlier step 3 failed;
  2. delete `cyweb-db`;
  3. write them back, then remove the copy.

  The other tabs have closed their connections by then
  (`announceDatabaseReset`), and reload only after step 3, so no tab writes or
  reads a style meanwhile. A tab that starts in between has not heard the
  announcement: if it finds the copy, it waits for step 3 (a Web Lock, which
  the browser releases if the first tab dies) before it uses or removes it.
  Without Web Locks (a page not served over HTTPS) it does not wait. If step 1
  fails, which includes a copy that cannot be read, nothing is deleted and the
  workspace is not opened. If this tab stops between 2 and 3, or step 3 fails,
  the copy is still there and the next start's `hydrate()` finishes the job
  (`restoreKeptStyles`); a style already stored wins over its copy. If the
  delete fails outright, the copy is removed: left behind, it would bring back
  a style the user deletes later. A blocked delete keeps it, since the
  database may still go. The copy exists only during this; it is never synced,
  edited or shown. The styles of the opened workspace join the kept ones after
  step 3 (§4.2).

  Edited built-ins are not carried across (#1072), so they go back to the
  originals. The ones a session held at v14 keeps in the copy's store (below) are
  removed from it before the database is deleted, and returned if it is not. If
  they cannot be removed, nothing is deleted and the workspace is not opened: the
  next start would put them into it.

  Presets edited with a `development` build between #1071 and #1070 are in that
  same store, so the next start moves them to `cyStyles` too.

- **A replace snapshot import keeps favorites and edited built-ins**
  (`clearReplaceableStylesFromDb`):
  the snapshot adds and updates styles, and removes only plain workspace ones.
  A style that is a favorite here stays one, even when the snapshot is older
  than the choice. As with a merge import, a favorite kept from before can have
  the same name as an imported style; both stay, told apart by id. The favorites
  it keeps are marked `carriedOver`; one that the snapshot also has takes the
  snapshot's marker.
- **A session held at v14** has no `cyStyles` table and refuses `setFavorite`.
  It writes an edited built-in to the copy's store as well as to the networks'
  legacy rows, which go when the networks do. `hydrate()` reads it from there
  while starts are held, and the first one that is not moves it to `cyStyles`.
- **The favorite flag is written on its own** (`setStyleFavoriteInDb`), and
  every other write of a style keeps the stored flag (`putSharedStyleToDb`). A
  tab that has not heard of another tab's change yet neither undoes that
  tab's edit by adding a favorite, nor removes a favorite by editing.
- **Reading is checked.** A database snapshot import can put anything in these
  tables, so `serialization/sharedStyleRows.ts` checks every field (safe ids,
  known kind, a built-in kind only on a built-in id, a complete visual style,
  known visual property names in bypasses). `visualStyleProblem` also checks
  that each mapping has what its type needs (a discrete `vpValueMap` Map; a
  continuous `min` and `max` with a numeric value, which may lack a `vpValue`
  as the CX2 importer produces, and `controlPoints` of numeric points with
  values), or the fingerprint and CX2 export throw on it later. An unreadable row is logged and
  skipped, never repaired: a stored discrete mapping without its entry list is
  rejected before deserialization would turn it into an empty Map. Rejection
  messages never call a value's own
  `toString` (`describeValue`), so one hostile row cannot abort the rest. A
  shared style read with bypasses has them dropped.
- **Boot.** `loadWorkspaceState` calls `hydrate()` with the other workspace
  reads, so every stored network's binding is in memory before any network
  loads. `hydrate()` reads both tables in one transaction (two reads could
  straddle another tab's write of a style and its binding), runs once, and
  never rejects (a failed read is logged and can be retried). It merges rather
  than replaces: an entry changed in memory during the read (edited, reset,
  deleted, unbound; detected by object identity, since store state is
  immutable, plus a record of ids deleted during the read, which identity
  alone misses for a network bound and unbound again) keeps its in-memory
  state, and rows read before a `deleteAll()` are dropped. A stored edited
  built-in replaces an unchanged in-memory one and keeps the built-in's name,
  and every bound network is re-projected. A binding whose style has no
  readable row moves to Minimal; the repair is written back only if, in one
  transaction, the database still has that binding and still lacks a readable
  row for that style (`repairStyleBindingInDb`). A row that exists but fails
  `rowToSharedStyle` counts as missing.
- **Cross-tab** ([MULTI_TAB_AWARENESS.md](MULTI_TAB_AWARENESS.md)). Both tables
  are workspace-wide in `SyncTabs.tsx`: a style can restyle networks a tab is
  not showing, and every binding is in memory. `cyStyles` is applied before
  `cyStyleBindings` in a batch. A binding that arrives before its style (in an
  earlier batch) keeps the peer's style id and is drawn with Minimal until the
  style lands, which re-projects it; meanwhile it follows Minimal's changes,
  and style edits on it are ignored. A peer's built-in row never renames the
  built-in.
  A peer's style row is read again when this tab changed the style during the
  read, and a deletion is applied only if the row is still gone: an older row
  must not replace a newer edit made here.
  `applyStoredStyle` / `applyStoredBinding` never write; a deleted built-in row
  means the built-in was reset, and a deleted workspace style moves its
  networks to Minimal, as the peer's binding rows will.
- **Migration** (DB v17). The upgrade reads the workspace's `networkIds`, the
  old `cyVisualStyles` rows, the networks' options in the `uiState` row and the
  `cyStyleLibrary` templates
  (`legacyStyleRows.ts`, which checks every row), runs `migrateLegacyStyles`,
  and writes styles and bindings; Dexie then drops the old tables. Per-network
  style sets and library templates become styles and bindings: identical
  entries merge across networks (bypasses and names ignored; the accepted
  trade-off in the plan's §5), never within one network's set; an entry
  identical to a built-in binds to it; templates are added as they are; the
  active entry becomes the binding with its bypasses, inactive entries'
  bypasses are dropped. Before v17 the dependencies were options of each
  network: every style of its set gets them, before styles are compared, so
  identical styles of networks with different options stay apart and each
  network looks as before. They are then removed from the `uiState` row, which
  keeps the table column configuration. Templates had none and get the
  defaults. Only workspace networks are migrated: rows for
  HierarchyViewer subnetworks are dropped and rebound from their root when
  viewed. A style written before a visual property existed (the node charts,
  for example) gets that property's default rather than being rejected. A
  row whose active id is not an own entry is skipped; the others still
  migrate. Shared-style rows already on disk (written by a build that had
  the tables) are kept: a legacy entry merges into a stored style only when
  the content matches, a clashing id gets a new id, and a network with a
  stored binding keeps it while its inactive entries still migrate. A legacy
  table the database never had (the library before v10)
  reads as empty. Stored undo history holding a style switch
  (`SWITCH_STYLE`) is cleared (`clearHistoryWithStyleSwitches`): it names a
  legacy style id, and no build replays the command, so undo would skip it and
  replay the older edits on another style. History without one is kept. A
  failed migration is logged, and the networks then use Minimal.
- **Snapshot import.** A snapshot made before v17 gets the same conversion,
  with the options in its own `uiState` row,
  before anything is cleared: a legacy table that is present but not an array
  rejects the import and leaves the current data alone. Every migrated style
  gets a new id, and its bindings follow, so it never replaces a style the
  destination has. The snapshot's undo history
  holding a style switch is cleared, as in the upgrade, whatever the
  snapshot's version.
- **A tab that cannot upgrade** (an older app holding the database at v16)
  keeps reading: `hydrate()` survives missing tables, and the networks use
  Minimal for that session. **A session held at v14** (boot could not copy
  the installed apps, `keepAppTablesThisSession`) has no binding table:
  `getNetworkStyleFromDb` reads the network's legacy `cyVisualStyles` row
  instead, `hydrate()` reads the missing tables as empty (nothing stored yet,
  not a failed read), and the next start migrates it. A style's dependencies are
  written in its legacy entry, which then wins over the network's options in the
  `uiState` row, left as they are. Unbinding a network
  deletes its legacy row; deleting every style empties `cyVisualStyles` and
  `cyStyleLibrary`. A snapshot exported there carries both legacy tables, and
  import migrates them.

### 3.2 Where a network's style comes from

`registerNetworkStyle.ts` holds the helpers every path uses:

| Path                                                                                                         | Binding                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NDEx, CX2 file, URL import, Service App result, App API `createNetworkFromCx2`, HierarchyViewer root network | `bindStylesOfCyNetwork(…, { fromCx2: true })`: inactive entries of a multi-style set are registered, the active one is bound; all merge with identical registry styles                        |
| Network read back from IndexedDB                                                                             | `bindLoadedNetworkStyle`: keeps the stored binding (after `waitForStoredStyles()`, since a deep link can load before boot's `hydrate()` finishes), else binds the network's style as from CX2 |
| SIF, edge list, table import, empty network, App API `createNetworkFromEdgeList`                             | `bindFallbackStyle`: Minimal                                                                                                                                                                  |
| Duplicate, New Network From Selection, App API `createNetworkFromNodeList`                                   | `bindStyleLike`: the source's style, with the bypasses of the kept elements                                                                                                                   |
| HierarchyViewer subnetworks                                                                                  | `bindToStyleOf`: the root network's style by identity (content stops matching once it is edited), with the subnetwork's own bypasses                                                          |
| CX2 with no `visualProperties` or usable `cyWebVisualStyles` aspect (`sourceHasStyle: false`)                | Minimal, with the file's bypasses                                                                                                                                                             |
| Merge                                                                                                        | `bindMergedNetworkStyle`: the first source network's style, without bypasses; a first source never opened is bound first, as opening it would                                                 |

If the boot read failed, `waitForStoredStyles()` resolves false and the loader
fails rather than bind over a binding it never read; a retry reads again.

Removing a network unbinds it (`unbindNetwork`, `unbindAll`, `unbindNetworks`
for a hierarchy's subnetworks); its style stays. The stored rows are deleted
even when memory holds no binding (a failed boot read), so a later read cannot
restore them. Deleting a style (`deleteSharedStyle`) moves its networks to
Minimal and marks them modified. It clears the undo history, in memory and in
IndexedDB, of those networks and of every network whose history assigns the
style: edits recorded under it would otherwise land on another style. The
history is cleared before the deletion notifies listeners, so an assignment a
listener makes in response stays undoable. For the same reason an assignment
records its undo entry before it takes effect, and a binding is written to
IndexedDB only while it is still the network's binding (a listener may have
replaced it). A network rebound without an undo entry (a service app's
`updateNetwork` result that carries another style) has its history cleared the
same way, before the rebinding (`registerNetworkStyle.ts`); it is kept when the
result carries the style the network already uses. The CX2 create paths return the `CyNetwork` with the style it
was bound to (`withBoundStyle`), not the one read from the file. App API
`createNetworkFromEdgeList` and `createNetworkFromNodeList` return theirs the
same way. `withBoundStyle` hands back a copy, so the caller can edit it: the
registry's style is frozen.

## 4. CX2

The CX2 a network is saved as does not change. Every save, export and
download path reads a network's style with `resolveEffectiveStyle(networkId)`
(`VisualStyleStore.ts`): the effective style in memory and the one-entry set
naming it. Memory is authoritative for a bound network, loaded or not, so a
save that reads the network's data from IndexedDB or NDEx (Save Workspace, for
a network not in memory) still writes the current style; a network with no
binding (never opened here) is written as its NDEx copy has it.
`sharedStyleExport.test.ts` checks every valid CX2 fixture exports through the
registry exactly as the converter's own output does. Export writes the effective
style into the standard aspects (`visualProperties`, `nodeBypasses`,
`edgeBypasses`, `visualEditorProperties`) and a one-entry `cyWebVisualStyles`
aspect carrying the style's id and name (§4.1; omitted when the style has no
name of its own). Import binds the
network through `bindNetworkStyle`; every entry of a legacy multi-style
`cyWebVisualStyles` aspect goes through the same merge, the active one becomes
the binding, and bypasses of inactive entries are dropped. A network saved with
several named styles by an earlier version is written back with only its
applied style.

The NDEx workspace document carries the shared styles and which network uses
which (§4.2). The style of a network the document does not cover enters the
registry when the network is first opened.

### 4.1 The `cyWebVisualStyles` aspect

An opaque aspect NDEx preserves. Earlier versions wrote a network's whole set
of named styles in it; this one writes one entry, the network's style, and
reads any number. Per-style content uses the encoding of the standard aspects,
so it reuses their converters (`buildVisualStyleAspects` for export,
`createVisualStyleFromCx` for import). Converter:
`src/models/CxModel/impl/converters/visualStyleSetConverter.ts`. In memory a
document's styles travel as a `VisualStyleSet` (`VisualStyleSet.ts`) between
the converters, the registry and service apps; the registry stores none.

```json
{ "cyWebVisualStyles": [{
    "version": "1.0",
    "activeStyleId": "<style id>",
    "styles": [{
      "id": "<style id>",
      "name": "<display name>",
      "visualProperties": { "default": {…}, "nodeMapping": {…}, "edgeMapping": {…} },
      "nodeBypasses": [{ "id": 1, "v": {…} }],
      "edgeBypasses": [{ "id": 2, "v": {…} }]
    }]
}]}
```

- **Omitted** when the style is named "Default", or has the name import would
  generate again from the document's network name (§2.2): the standard aspects
  already say everything, so the common case stays plain CX2.
- **Validated on import** with zod. A malformed shape, a dangling
  `activeStyleId`, duplicate ids, an unsupported major `version` or more than
  `MAX_STYLES_PER_NETWORK` (50) entries logs a warning, and the network is read
  from the standard aspects alone: a bad aspect never breaks loading.
- **Kept when unusable.** The raw aspect then stays in `otherAspects` and is
  written back as it came, so a document from a newer format version survives
  an open-and-save. A save never replaces it with the network's own
  one-entry aspect, whatever the style is called: the registry can merge or
  number a style on import, so its name does not show a choice of the user. The
  cost is that a new name for that network's style is not saved; its look is, in
  the standard aspects. A raw copy this version can read is replaced.
- **The standard aspects win** for the active entry's content: tools that do
  not know this aspect edit only `visualProperties`, and a stale entry must not
  revert their edits.
- **Dependencies are not in this aspect.** The standard `visualEditorProperties`
  aspect carries them, with the network's table column configuration, as in
  Cytoscape Desktop. Import gives them to every style of the document
  (`getStyleDependencies` in `extractor.ts`: own keys and real booleans only,
  else the default). A document with no style of its own binds to Minimal, and
  its dependencies are ignored.

### 4.2 Styles in the NDEx workspace document (#1072)

Save Workspace writes them in the workspace's `options`, JSON that NDEx stores
without reading. The FILTER tab's filters are there too, as `filters`
(`FILTER_SPECIFICATION.md`). Reader, writer and merge rules are pure functions in
`src/data/workspaceStyles/workspaceStylesDocument.ts`.

```json
{ "currentNetwork": "<network id>",
  "visualStyles": {
    "version": 1,
    "styles": [{ "id": "…", "name": "…", "kind": "workspace",
                 "createdAt": 0, "visualStyle": {…},
                 "dependencies": {…} }],
    "bindings": [{ "networkId": "…", "styleId": "…", "networkModified": 0 }]
}}
```

`visualStyle` and `dependencies` have the form of a `cyStyles` row. For a network
with a binding here, the dependencies in its CX2 are ignored. `networkModified` is the NDEx
modification time (ms) of the version of the network this workspace had. The
favorite flag, the carried-over marker and bypasses are never written: the first
two belong to the browser, and bypasses are in each network's CX2.

**What is saved** (`isStyleSavedWithWorkspace`), always with full content:

| Style                                        | Saved                          |
| -------------------------------------------- | ------------------------------ |
| Workspace style, favorite or not             | Always                         |
| Favorite carried over from another workspace | Only if a network here uses it |
| Preset, edited                               | Always                         |
| Preset, unchanged                            | Only if a network here uses it |

So adding or removing a favorite does not change what a workspace saves of its
own styles, and opening workspaces one after another does not collect every
favorite in each of them. An edited preset is saved even when unused, because
opening a workspace resets the presets: its changes would be lost.

**Saving.** Save Workspace refuses when the stored styles cannot be read
(`waitForStoredStyles`): an incomplete list would overwrite the one on NDEx. A
local network gets a new id on NDEx; the copy gets a pending binding to the
style of its source (`bindSavedCopy`), so networks sharing a style still do.

**Opening** (`useLoadWorkspace`, `planWorkspaceStyles`). The document is parsed,
and the network times read from NDEx, before anything is deleted. Then, against
the favorites this browser kept:

- **Every preset goes back to the original**, whatever the workspace holds, and
  then gets the changes saved in the workspace, if any. The workspace opens as
  saved, there is no "Minimal 2", and changes made in one workspace do not reach
  another. Reset to Original still works. This is only for Open Workspace: a style
  arriving in CX2 never changes a preset (§2.3). A preset is recognized by id, not
  by name, so a user's own style named like a preset added in a later release
  stays the user's.
- **A style with the id and the content (`styleFingerprint`, dependencies
  included) of a local favorite
  is that favorite**, which belongs to this workspace too from then on (no
  `carriedOver`).
- **Any other style is added**, numbered when its name is taken ("F 2") and with
  a new id when a favorite has its id. A favorite is never changed.
- **Bindings** are written as pending (§1).

Styles, bindings and the workspace row are written in one transaction
(`putOpenedWorkspaceToDb`).

**Which copy wins.** A network's CX2 can be newer than the workspace: edited in
Cytoscape Desktop, or saved from another workspace. A network whose modification
time on NDEx is later than its `networkModified` (or than the workspace's own time,
when none was recorded) gets no binding, and takes the style of its CX2 when it
is opened. Otherwise the style of the workspace wins, which also keeps style
edits on networks the user cannot write to. It is decided once, on opening. When
the times cannot be read, or NDEx takes longer than 15 seconds
(`NETWORK_TIMES_TIMEOUT_MS`), the style of the workspace wins.

A change missed that way is found on a later opening. Each binding keeps the
version it was made for (`NetworkStyleBinding.networkModified`: the recorded one,
or the workspace's time), and Save Workspace writes that one back, not the
network's current time, until the network itself is saved (`noteNetworkSaved`). If NDEx
does not tell when that was, the binding says so (`null`) and the document records
no version, so the workspace's time is used. The clock of this browser is never
used: it can be behind that of NDEx.

**Validation.** The document is untrusted. The envelope is checked with zod, and
each style like a database row (`rowToSharedStyle`: safe ids, known kind, complete
visual style); an unreadable, duplicate or dangling entry is logged and skipped,
and so is a binding of a network that is not one of the workspace's: it would
choose the style of that network if it were added later.
Visual properties the document lacks, added in a later release than the one that
saved it, get their defaults. A preset this release does not ship becomes a
workspace style. `favorite` and `carriedOver` in a document are ignored. With no
`visualStyles`, or an unknown `version`, each network brings the style of its CX2;
the presets are reset all the same.

## 5. Known limits and follow-ups

Left for later: exposing favorites in the App API.

**Styles in the NDEx workspace** (§4.2).

- Changes to a preset that were not saved with a workspace are lost when another
  one is opened. The confirmation says so when a preset was changed. To keep them, duplicate the preset and
  add the copy to Favorites. Making the current presets the default for this
  browser, like Desktop's **Make Current Styles Default**, could be added later.
- The list of My Workspaces downloads the `options` of every workspace, so it
  grows with each saved style (about 13 kB).
- An older Cytoscape Web that overwrites the workspace drops its styles.
- A session held at v14 (§3.1) has no style tables: it opens a workspace without
  its styles, and saving that workspace from it drops the unused ones. It writes
  no legacy row for a pending binding, which such a row cannot express, so a
  local network saved from it takes the style of its CX2 after a reload.

**Networks opened after their shared style was edited.** Styles enter the
registry when a network is first opened, and a CX2 import merges only into a
style with the same content now. Two networks that arrive with identical styles
therefore share one only if both are opened before it is edited. Otherwise the
later one gets a style of its own, as its CX2 says. This is accepted: matching
a registry style by the content it arrived with as well (an "origin
fingerprint") was considered and rejected, see the implementation plan's §10.
CX2 cannot carry which networks share a style. The NDEx workspace document does
(§4.2), so networks of a workspace saved with its styles share them whatever the
order they are opened in.
