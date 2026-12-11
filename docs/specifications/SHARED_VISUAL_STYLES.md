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
  `{ id, name, kind, visualStyle, createdAt }`, a stand-alone entity in the
  workspace **registry**. Any number of networks use it, as in Cytoscape
  Desktop. A style's `visualStyle` never carries bypasses.
- **Binding** (`NetworkStyleBinding`) — `{ networkId, styleId, bypasses }`.
  Every network is bound to exactly one style and keeps its own bypass values,
  per visual property. Bypasses name elements of one network, so they never
  belong to a shared style (Desktop keeps them on the view for the same
  reason).
- **Effective style** — the network's style with its bypasses laid over it
  (`projectEffectiveStyle`). This is what the renderer draws and what CX2
  export writes.
- **Kinds.** `builtin`: the presets shipped with the app (Minimal, Directed,
  High Contrast, Dark, Big Labels, Outline, Box, Blueprint), shown under
  **Presets**. Their names never change and they cannot be deleted; their
  property values can be edited, and reset to the original. An edited built-in
  belongs to the browser, not the workspace: it is stored in
  `cyweb-profile-db` and survives **Open Workspace from NDEx** (§3.1, #1071).
  `workspace`: every other style.
- **Favorites** (#1070). A workspace style the user marks with **Add to
  Favorites** carries `favorite: true` (`isFavoriteStyle`); it is not a third
  kind, so the App API's `StyleInfo.kind` is unchanged (the App API does not
  expose favorites yet). The flag is toggled in place by `setFavorite`:
  nothing is copied, no name is asked for, and its networks keep it.
  **Remove from Favorites** makes it a plain workspace style again. A favorite
  is renamed, edited and deleted like any workspace style. It belongs to the
  browser: it is stored in `cyweb-profile-db` and survives Open Workspace from
  NDEx. Built-ins are never favorites. The picker lists favorites in their own
  **Favorites** section, between the workspace styles and **Presets**, with a
  star; the style bar shows a star after a favorite's name.
- **Fallback style** — `FALLBACK_STYLE_ID` = the built-in **Minimal**. A network
  imported from a source with no style (SIF, a table, an edge list, a CX2
  without `visualProperties`) is bound to it, and so is every network whose
  style is deleted. There is no built-in "Default": CX2 files already use that
  name for their own styles.

## 2. Rules

### 2.1 Editing

- Editing a style's properties (defaults, mappings) changes the style, and so
  every network bound to it. Setters keep their `networkId`-keyed signatures:
  they edit the style the network is bound to.
- Bypass setters change only that network's binding.
- Assigning a style to a network keeps the network's bypasses.

### 2.2 Names

- Names are unique in the registry, compared case-insensitively. A clash gets a
  number: "Default", "Default 2". Duplicates are never allowed.
- Names are untrusted text when they come from files or apps: control
  characters are removed, blanks collapsed, length capped at 200
  (`normalizeStyleName`). They are displayed as text only.

### 2.3 Styles arriving from CX2 merge; styles made in the app never do

- A style arriving from CX2 (a network opened from NDEx, a `.cx2` import, an
  App API CX2 import, a service-app result) is compared with **every** registry
  style, built-ins and styles created in the app included. If one is identical,
  the network is bound to it instead of a new style being created. Equality
  ignores bypasses and names.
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
    one decimal for Cytoscape Desktop. With "Lock Size to Node" off
    (`nodeCustomGraphicsSizeSync`) the renderer draws charts at the Size, so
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
- **Usage counts** (the picker's badges, the "Used by N networks — changes
  apply to all" notice, the delete and reset confirmations) count workspace
  networks only (`getStyleUsage`): Hierarchy Viewer subnetworks bound to their
  root's style are not networks the user sees.
- An edited built-in can be reset to the original (**Reset to Original**,
  `resetBuiltinStyle`, after a confirmation; not undoable). `isBuiltinEdited`
  enables it. The reset deletes its profile row, and other tabs reset it too.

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
  `setFavorite`, `deleteAll`, plus the `UpdateVisualStyleAction` setters; `hydrate`,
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
visualStyle }`) and `cyStyleBindings` (one row per network: `{ id: networkId,
styleId, bypasses }`), from v16. v17 migrates and drops the old
  `cyVisualStyles` and `cyStyleLibrary` (below).
- **Reading a network.** `getCyNetworkFromDb` reads no style table of its own:
  `getNetworkStyleFromDb` projects the network's binding onto its stored style
  (or the built-in, or Minimal when the network has no binding) and returns it
  with a one-entry style set. A built-in's edits are read from the profile
  database (an unreadable profile gives the original), never from `cyStyles`.
- **Write-through.** Every action writes the rows it changed after updating the
  store: an edit writes one style row however many networks use the style; a
  bypass edit writes one binding row.
- **Built-ins live in `cyweb-profile-db`** (#1071), in its `styles` store
  (`readProfileStyles`, `putProfileStyle`, `deleteProfileStyle` in
  `profileDb.ts`; same row shape and checks as `cyStyles`). **Open Workspace
  from NDEx** deletes `cyweb-db` but never the profile database, so an edited
  built-in keeps its edits; only Clear Local Cache removes them. A built-in has
  a row only while its content differs from the original
  (`isSameVisualStyle`); editing it back, or Reset, deletes the row. Each write
  or delete is followed by a hint to the other tabs (Cross-tab, below). A
  session held at v14 also writes the networks' legacy rows, which keep their
  look if the profile write fails. `cyStyles` holds workspace styles only:
  built-in rows there were written by development builds between #1060 and
  #1071 (production never had them); `hydrate()` ignores and deletes them,
  with no migration. `deleteAll()` clears `cyweb-db` only and leaves the
  profile rows.
- **Favorites live in `cyweb-profile-db` too** (#1070), in the same `styles`
  store; plain workspace styles stay in `cyStyles`. A favorite's edits and
  renames are written there and announced like a built-in's. Becoming, or
  ceasing to be, a favorite moves the row between the two databases: the new
  row is written first, then the old one deleted, then the other tabs are
  told. A move cut short leaves both rows; the profile row wins (`hydrate()`,
  `getStoredStyle`) and `hydrate()` deletes the `cyStyles` copy, so nothing is
  lost either way. Deleting a favorite deletes both rows. `hydrate()` reads
  favorites before the `cyStyles` rows, so a favorite keeps its name and a
  workspace style with the same name is renamed (`uniqueRegistryStyleName`)
  and saved. `getStoredStyle(id)` (`src/data/db/index.ts`) reads a style
  wherever it is kept: a built-in from the profile or as it ships, any other
  style from the profile before `cyStyles`; `getNetworkStyleFromDb` and both
  cross-tab paths use it.
- **Safety of favorites' storage** (review on #1083).
  - Every write of a style (edit, rename, move, delete, a boot cleanup or
    repair) runs under its write lock (`withStyleWriteLock`,
    `src/data/db/styleWriteLock.ts`): Web Locks, shared by every tab of the
    origin, where the browser has them; a per-tab queue elsewhere. Web Locks
    need a secure context (HTTPS or localhost): on a plain-HTTP origin
    other than localhost, tabs still sync but the lock covers one tab only,
    so cross-tab races between favorite moves remain possible there. Two
    overlapping moves can no longer delete each other's rows.
  - An unreadable profile database is not a deletion. `getStoredStyle`
    rejects for a non-built-in with no `cyStyles` copy, so the cross-tab
    paths skip it instead of deleting the style; `getNetworkStyleFromDb`
    then draws the network with Minimal without changing its binding.
    `hydrate()` keeps every binding whose style it could not find (drawn with
    Minimal, style id unchanged) and repairs none.
  - A binding repair and the deletion of a favorite's `cyStyles` copy happen
    under the style's lock, after checking again: the repair only when the
    profile database lacks the style too; the deletion only while the profile
    still holds the favorite and this tab still has it as one.
  - `getStoredStyle` itself runs under the style's write lock, so it never
    reads between a move's two writes; with `strict` it rejects for a
    built-in whose row cannot be read, which cross-tab sync uses. `hydrate()`
    reads again, under the lock, any style a binding names that neither
    database read found, before calling the binding orphaned.
  - Parallel writes inside a locked write wait for every branch
    (`settleAll`). A Remove from Favorites whose profile delete failed is
    remembered, and the next write of the style deletes that row first. A
    session held at v14 refuses Remove from Favorites (an unused style would
    keep no copy). The `cyStyles` peer handler applies a read only if the
    style did not change here while its batch waited.
  - Favorite names are unique like any other. `hydrate()` adds favorites
    oldest first (`createdAt`, then id), renaming a later one whose name is
    taken and saving the rename, so every tab names them alike. Snapshot
    import renames an incoming favorite whose name a style already in the
    profile database (another id) or a built-in has; a row replacing one
    here keeps its claim first.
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
  state, and rows read before a `deleteAll()` are dropped. It reads the edited
  built-ins from the profile database alongside; that read failing is logged
  and leaves the originals, never failing boot. A stored edited built-in
  replaces an unchanged in-memory one and keeps the built-in's name, and every
  bound network is re-projected. A binding whose style has no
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
  and style edits on it are ignored. A built-in row in `cyStyles` is ignored,
  written or deleted. A deleted `cyStyles` row of any other style is resolved
  with `getStoredStyle`: a style that just became a favorite moved to the
  profile database, and is not deleted here.
  `applyStoredStyle` / `applyStoredBinding` never write; a deleted workspace
  style moves its networks to Minimal, as the peer's binding rows will.
  Edited built-ins and favorites are in the profile database, which
  dexie-observable does not track. After each write the tab posts the style's
  id on a BroadcastChannel (`profileStyleChannel.ts`, one per profile
  database); `profileStyleSync.ts`, started by `SyncTabs.tsx`, reads the style
  again with `getStoredStyle` and applies it with `applyStoredStyle`: a
  built-in with no row resets to the original, a favorite no longer in the
  profile is read back from `cyStyles`, and a style stored nowhere is deleted
  (its networks move to Minimal). The
  message is only a hint: payloads are checked, and the row is what is
  applied. Messages that arrive before boot has read the stored styles wait
  for the cross-tab sync gate. BroadcastChannel has no replay, so a tab shown
  again reads every built-in and favorite and applies those that differ;
  a favorite here that the profile no longer has is re-read where it is
  kept now. Reads run one at a
  time, and notifications for a built-in whose read has not started join it.
  A row read is not applied when this tab edited that built-in after the
  notification arrived (object identity, as in `hydrate()`; entries the sync
  applied itself do not count): the local edit is newer and already written
  over the row. A snapshot import announces each preset it writes. A peer's row never
  renames a built-in.
- **Migration** (DB v17). The upgrade reads the workspace's `networkIds`, the
  old `cyVisualStyles` rows and the `cyStyleLibrary` templates
  (`legacyStyleRows.ts`, which checks every row), runs `migrateLegacyStyles`,
  and writes styles and bindings; Dexie then drops the old tables. Per-network
  style sets and library templates become styles and bindings: identical
  entries merge across networks (bypasses and names ignored; the accepted
  trade-off in the plan's §5), never within one network's set; an entry
  identical to a built-in binds to it; templates are added as they are; the
  active entry becomes the binding with its bypasses, inactive entries'
  bypasses are dropped. Only workspace networks are migrated: rows for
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
  before anything is cleared: a legacy table that is present but not an array
  rejects the import and leaves the current data alone. Importing without
  clearing, a migrated style whose id the destination already has gets a free
  id, and its bindings follow. If the destination's style ids cannot be read,
  the import stops before writing anything. The snapshot's undo history
  holding a style switch is cleared, as in the upgrade, whatever the
  snapshot's version.
- **A tab that cannot upgrade** (an older app holding the database at v16)
  keeps reading: `hydrate()` survives missing tables, and the networks use
  Minimal for that session. **A session held at v14** (boot could not copy
  the installed apps, `keepAppTablesThisSession`) has no binding table:
  `getNetworkStyleFromDb` reads the network's legacy `cyVisualStyles` row
  instead, `hydrate()` reads the missing tables as empty (nothing stored yet,
  not a failed read), and the next start migrates it. Unbinding a network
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
aspect carrying the style's id and name (§4.1; omitted when the name is
"Default"). Import binds the
network through `bindNetworkStyle`; every entry of a legacy multi-style
`cyWebVisualStyles` aspect goes through the same merge, the active one becomes
the binding, and bypasses of inactive entries are dropped. A network saved with
several named styles by an earlier version is written back with only its
applied style.

The NDEx workspace document carries no styles. A network's style enters the
registry when the network is first opened (lazy, as today).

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

- **Omitted** when the style is named "Default": the standard aspects already
  say everything, so the common case stays plain CX2.
- **Validated on import** with zod. A malformed shape, a dangling
  `activeStyleId`, duplicate ids, an unsupported major `version` or more than
  `MAX_STYLES_PER_NETWORK` (50) entries logs a warning, and the network is read
  from the standard aspects alone: a bad aspect never breaks loading.
- **Kept when unusable.** The raw aspect then stays in `otherAspects` and is
  written back as it came, so a document from a newer format version survives
  an open-and-save. A raw copy is dropped only when export writes a fresh
  aspect.
- **The standard aspects win** for the active entry's content: tools that do
  not know this aspect edit only `visualProperties`, and a stale entry must not
  revert their edits.
- `visualEditorProperties` (`nodeSizeLocked` etc.) stay per network (§5).

## 5. Known limits and follow-ups

`nodeSizeLocked`, `arrowColorMatchesEdge` and `nodeCustomGraphicsSizeSync`
("Lock Size to Node" for custom graphics) belong to the style (Desktop keeps
them as style dependencies) but are still stored per network; moving them is a
follow-up. Two networks on one style can therefore draw its charts at
different sizes, and the style fingerprint ignores these flags when a CX2
import merges styles. Also left for later: saving styles, favorites
included, with the NDEx workspace (#1072), and exposing favorites in the App
API.

**Networks opened after their shared style was edited.** Styles enter the
registry when a network is first opened, and a CX2 import merges only into a
style with the same content now. Two networks that arrive with identical styles
therefore share one only if both are opened before it is edited. Otherwise the
later one gets a style of its own, as its CX2 says. This is accepted: matching
a registry style by the content it arrived with as well (an "origin
fingerprint") was considered and rejected, see the implementation plan's §10.
CX2 cannot carry which networks share a style; only saving the shared styles
with the NDEx workspace (#1072) can guarantee it.
