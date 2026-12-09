# Shared Visual Styles Specification

> How styles live in one workspace registry, how each network is bound to one
> of them, and how styles arrive from and leave in CX2.
>
> **Status: being implemented (#1060).** The model and the registry store
> (`useSharedStyleStore`) exist; the app still runs on the per-network style
> sets of [MULTIPLE_VISUAL_STYLES.md](MULTIPLE_VISUAL_STYLES.md) until the
> switch-over phase. Phases and open design notes:
> `docs/design/shared-visual-styles/implementation-plan.md`. Sections marked
> _(planned)_ describe behavior not built yet.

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
  property values can be edited, and reset to the original. `workspace`: every
  other style.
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
    one decimal for Cytoscape Desktop. Today's renderer sizes charts by the
    node, so this protects the stored style and its CX2 export, not current
    pixels.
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
- Styles no network uses are kept, as in Desktop. _(planned)_ The confirmation
  for removing networks offers **Also remove styles no other network uses**,
  limited to workspace styles whose only networks are the ones being removed.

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
  `deleteAll`, plus the `UpdateVisualStyleAction` setters.
- _(planned)_ IndexedDB persistence, boot hydration and cross-tab sync; marking
  every network bound to an edited style as modified; undo (`ASSIGN_STYLE`).

## 4. CX2 _(planned)_

The CX2 a network is saved as does not change. Export writes the effective
style into the standard aspects (`visualProperties`, `nodeBypasses`,
`edgeBypasses`, `visualEditorProperties`) and, under the existing rules of
MULTIPLE_VISUAL_STYLES.md §4, a one-entry `cyWebVisualStyles` aspect carrying
the style's id and name (omitted when the name is "Default"). Import binds the
network through `bindNetworkStyle`; every entry of a legacy multi-style
`cyWebVisualStyles` aspect goes through the same merge, the active one becomes
the binding, and bypasses of inactive entries are dropped. A network saved with
several named styles by an earlier version is written back with only its
applied style.

The NDEx workspace document carries no styles. A network's style enters the
registry when the network is first opened (lazy, as today).

## 5. Not yet decided here

`nodeSizeLocked` and `arrowColorMatchesEdge` belong to the style (Desktop keeps
them as style dependencies) but are still stored per network; moving them is a
follow-up. User presets ("Save Style as Preset…") and storing edited built-ins
in `cyweb-profile-db` are out of scope for #1060.
