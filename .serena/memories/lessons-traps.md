# Subsystem Traps (Area-Indexed)

Area-scoped traps split out of `lessons.md` so sessions only load what applies to the subsystem they touch.

Query with:
- `node scripts/lessons.mjs --area <area>` — active traps for an area (comma-separated allowed)
- `node scripts/lessons.mjs --area <area> --all` — include `Status: codified` / `archived` traps
- `node scripts/lessons.mjs --search <text>` — keyword search across all traps
- `node scripts/lessons.mjs --check` — validate `Area:` and `Status:` fields

Areas: `stores`, `db`, `ui`, `app-api`, `testing`, `build`.

When a trap is enforced by a test or lint rule, mark `Status: codified -> <path>` instead of deleting it so future refactors keep the rationale.

---

## Dexie transaction scope throws `NotFoundError` across tables

Area: db
Date: 2026-07-25

Inside `db.transaction('rw', db.someTable, ...)`, calling a helper that reads a different table throws `NotFoundError`. Keep a raw in-scope reader separate from the public getter that joins across tables.

## Per-tab state in shared IndexedDB rows leaks across tabs

Area: db, stores
Date: 2026-07-25

Keep per-tab state out of shared IndexedDB rows rather than filtering it on read. Masking on hydration is not enough — the next local mutation writes the tab's private value back into the shared row, and a newly opened tab inherits whatever tab wrote last.

## Dexie schema changes do not need `migrations.ts`

Area: db
Date: 2026-07-19

Row-shape changes need no version bump or migration (normalize legacy rows on read); adding an object store only needs a version bump — Dexie ≥3 auto-diffs the declared schema. The migrations array machinery in `migrations.ts` is untested — avoid relying on it.

## In-memory store fallback must never shadow a successful DB read

Area: db, stores
Date: 2026-08-11

Cross-tab sync (`SyncTabs.tsx`) deliberately leaves non-current networks stale in the stores and relies on the network swap re-reading IndexedDB. A memory-first load would resurrect stale copies across tabs; consult memory only on a DB cache miss (see `useLoadCyNetwork` + `getCyNetworkFromStores`).

## Store→DB async writes revoke Immer draft proxies

Area: db, stores
Date: 2026-07-19

Never pass Immer draft subtrees to async DB functions inside a producer — the proxies are revoked when the producer returns. Snapshot with `current(state)` first (see `VisualStyleStore.add`).

## Store objects are Immer-frozen — check `add()` for param mutation

Area: stores
Date: 2026-08-11

`setAutoFreeze` is never disabled, so anything read back out of a store is deeply frozen. `ViewModelStore.add` mutates the view it is given (`viewId`/type defaults, selection carry-over), so any path that hands store-held objects back into an `add` (e.g., the #665 in-memory cache-miss fallback) must pass shallow copies or it throws `Cannot assign to read only property`. Audit each `add()` for parameter mutation when building such a path.

## `VisualStyleStore.add()` is called after every render pass

Area: stores
Date: 2026-07-19

`CyjsRenderer` calls `add(id, vs)` after every render pass — any state keyed alongside `visualStyles` must be preserved when `add()` is called without the optional `styleSet` param, or it gets silently reset on each render.

## `Network` is a live view, not a snapshot

Area: stores, app-api, testing
Date: 2026-08-12
Status: codified -> src/app-api/core/*.store.spec.ts

`NetworkImpl.nodes`/`.edges` are getters over the underlying Cytoscape store, and `NetworkFn.addEdge`/`addNode` mutate that store in place and return the same object. `createEdgesCore` and `createNodesCore` double-counted new elements by reading `.length + ids.length` after mutating. Capture counts before mutating, like `deleteEdgesCore` does, and test summary bookkeeping against the real store (mocking `addEdge` hides the bug).

## `UiStateStore` persists by hand; raw `setState` drops data

Area: stores, db
Date: 2026-08-25

`UiStateStore` has no persist middleware — each setter calls `persistUiState` itself, and `useUiStateStore.setState(...)` calls none of them (#685). Always go through a store setter. The `ui` row write is on the 300 ms coalescer (`persistenceScheduler`, key `UiState`), and its `scheduleWrite` callback must read `useUiStateStore.getState().ui` at flush time (proxies from an Immer draft are revoked when the producer returns). Note when bisecting: a raw `setState` made while a `UiState` write is already queued rides along on it, so bisecting #685 requires reverting `UiStateStore.ts` and `persistenceScheduler.ts` alongside `tableApi.ts`.

## Shared defaults returned by reference get mutated for the session

Area: stores
Date: 2026-07-28

`applyTabViewState` spread `panels: tabState.panels`, handing callers `DEFAULT_TAB_VIEW_STATE` itself so the boot URL overlay mutated the module-level default. Copy any object taken from a module-level default before returning it.

## `networkModified` has one choke point (`markNetworkModified`)

Area: stores, app-api
Date: 2026-09-03

`markNetworkModified(networkId)` in `src/app-api/core/undo.ts` is called from `corePostEdit`, `useUndoStack.postEdit`, and undo/redo replay. Any new mutation path gets the flag for free if it records an undo entry; a path that records none must call `setNetworkModified` itself and say why in a comment (the old WorkspaceEditor subscriptions were removed in #680).

## `tableImpl.applyValueToElements` treats omitted vs `[]` `elementIds` differently

Area: stores, app-api
Date: 2026-09-03

`applyValueToElements` branches on `elementIds != null`: omitting the argument applies to every row, while passing `[]` applies to none. Undo/modified snapshots must distinguish them — `elementIds.length > 0 ? elementIds : allRows` silently snapshots every row for a no-op write.

## `PanelState` has four values (`OPEN`, `CLOSED`, `HIDDEN`, `MINIMIZED`)

Area: stores, ui
Date: 2026-07-25

Validating against only `OPEN`/`CLOSED` silently resets `HIDDEN` or `MINIMIZED` panels.

## Immer freeze reaches plugin code through `appData.get()`

Area: app-api, stores
Date: 2026-08-31
Status: codified -> src/data/hooks/stores/AppDataStore.spec.ts

`appData.get()` returns `local[key]` straight out of `AppDataStore`, so plugins receive a deeply frozen object (crashed MCODE behind `PluginErrorBoundary`). Apps must copy before mutating; any future API returning a store-held object must either return a copy or document the freeze.

## Network load overwrites in-flight App API writes to `visualStyleOptions`

Area: app-api, db, testing
Date: 2026-08-25

`loadCurrentNetworkById` (`WorkspaceEditor.tsx`) opens with `setVisualStyleOptions(networkId, <DB copy>)` and persists it; anything written via App API while a load is in flight is replaced by the stale DB copy (CX2 import runs that load twice). E2E specs must drive App API from a reloaded, quiet page after the node table has rows. Reloading is gated on durability (`cyNetworks`, `cyTables`, `cyVisualStyles`, `cyNetworkViews` all present, #665).

## App dialogs share one chrome (`AppDialogShell`) and `UriIcon`

Area: app-api, ui
Date: 2026-09-03

Both `ModalLauncherHost` and `AppDialogHost` render `features/AppManager/AppDialogShell.tsx` (CyDialog + Close "X" + Escape + AppIdProvider + PluginErrorBoundary + Suspense). New app dialog surfaces must use `AppDialogShell` (the one documented Escape exception to `dialog-dismiss.spec.ts`). `'apps-menu'` resources are plain data rendered by `AppMenu` (no `component` field); icon URIs render via `components/UriIcon.tsx` (CSS mask for SVG, plain `<img>` for raster).

## `modal-launcher` content must not treat unmount as "closed"

Area: app-api, ui
Date: 2026-08-28

Under `React.StrictMode`, dev double-mount runs effect cleanup immediately after mount — `useEffect(() => () => discardPayload(), [])` blanks an open modal (bit psicquic's `SelectDatabasesDialog`). Put close side effects on the closing buttons; reopening self-heals by rewriting payload before `openModal()`.

## Suspense reveal desyncs Allotment; `features/Error.tsx` shadows `Error`

Area: ui
Date: 2026-08-31

Key Allotment layouts with `useRemountKeyOnReveal` (`src/data/hooks/`), and never render an app-provided or `React.lazy` component without a local `<Suspense>` — suspending to the app-level boundary corrupts Allotment's split-view state (`Index out of bounds` on next pane unmount, #696). Also: `features/Error.tsx` shadows the global `Error` constructor — use `globalThis.Error` for `instanceof` checks there.

## MUI `Popper`/`Portal` content mounts one render after `open` flips true

Area: ui
Date: 2026-09-03

`Portal` resolves its container in a layout effect before rendering, so a parent effect keyed on `open` calling `document.getElementById(menuId)` finds nothing. Put mount-time focus/measuring in an effect inside the portal content and pass needed props computed in the same render that opened it.

## Menu-row dialogs are React children of the menu but DOM strangers

Area: ui
Date: 2026-09-10

A `CyDialog` rendered inside a `DropdownMenu` row portals to `body`, so its focus trap triggers menu focus-out and unmounts the dialog, while React still bubbles keydown/mousedown from the portal to menu handlers. Prefer hoisting dialogs to the menu component (like `HelpMenu/index.tsx` + `LicenseDialog`), closing the menu before showing the dialog. Any container with focus-out/key handlers hosting portaled templates must distinguish DOM containment (`[data-menu-owner]`) from React-tree focus (`focusWithinRef`).

## MUI `Popover` is modal with an invisible full-screen backdrop

Area: ui
Date: 2026-09-03

While a `Popover` is open, every other click on the page only closes it. Use it for a single detached surface, never for sibling triggers (menubar, tab strip) — those need a non-modal `Popper` + `ClickAwayListener` and shared open state (`MenuBar.tsx`). Handled keydowns inside portaled submenus must call `stopPropagation()` so ancestor levels don't also act on them.

## MUI dialog dismissal ignores `stopPropagation()`

Area: ui
Date: 2026-08-25
Status: codified -> .oxlintrc.json (CyDialog rule)

`stopPropagation()` on a `<Dialog>`'s `onClick`/`onKeyDown` blocks neither backdrop click nor Escape; `preventDefault()` breaks typing inside inputs. Render modals through `CyDialog` (`src/components/CyDialog.tsx`) with a visible Cancel/Close button (`docs/specifications/DIALOG_DISMISS_POLICY.md`).

## `Allotment` and `Allotment.Pane` drop unknown props (including `data-testid`)

Area: ui, testing
Date: 2026-08-28

`Allotment`/`Allotment.Pane` forward only their declared props and hardcode `data-testid="split-view-view"` on pane containers. Put `data-testid` on a real wrapper element (`Box`) inside the pane (e.g. `side-panel`), or Playwright waits will time out.

## `vi.clearAllMocks()` clears calls, not implementations

Area: testing
Date: 2026-09-03

A `mockImplementation(() => { throw ... })` set by one test leaks into every later test in the file (cost an hour on `viewportApi.test.ts`). Reset the specific mock in the block's own `beforeEach`.

## jsdom drops CSS values it cannot parse (`min(...)`)

Area: testing
Date: 2026-08-03

`getComputedStyle` returns `auto` for `width: min(500px, calc(100% - 32px))` while `calc(100% - 32px)` resolves. Stick to cssstyle-supported values in jsdom layout unit tests, or assert in Playwright.

## MUI `Popover` rows outlive close by a tick

Area: testing, ui
Date: 2026-09-03

Even with `transitionDuration={0}`, `Popover` unmounts children after the exit transition settles. Unit tests asserting a menu row is gone after `fireEvent.click` must `waitFor` it (`AppMenu.spec.tsx`).

## Playwright `getByRole` name matching is substring by default

Area: testing
Date: 2026-08-26

`getByRole('button', { name: 'Close' })` also matches "Close panel". Target dialogs by `data-testid` or pass `{ exact: true }`.

## E2E `switchCurrentNetwork` via App API does not move the address bar

Area: testing, app-api
Date: 2026-08-26

Boot resolves the current network from the URL first (`resolveInitialNetworkId`), so reloading `page.url()` after `switchCurrentNetwork` returns to the old network. Rebuild the path with the intended network id (anchored on `networks`) and do not assume `?import=` order sets the current network.

## Dynamic `await import()` in Vitest bodies trips the 1s timeout under load

Area: testing
Date: 2026-07-25

Module load time is charged to the 1s per-test timeout (passes alone, fails under full-suite load). Use static imports (`vi.mock` is hoisted).

## Vitest fails when passed a source file with no matching test

Area: testing
Date: 2026-07-15

Passing `src/features/SyncTabs.tsx` to `vitest run` exits 1 if no matching test file exists; locate the test file first or run `npm run test:unit:quiet`.

## `vi.mock` on store modules breaks when new named exports are added

Area: testing, stores
Date: 2026-07-19

Tests that `vi.mock` a store module (e.g., `exportApi.test.ts` mocking `VisualStyleStore`) must be updated when the module gains new named exports, or importers fail with "undefined is not iterable".

## `package.json` comment keys inside `dependencies` break `npm install`

Area: build
Date: 2026-08-28

A `"//foo": [...]` key inside `dependencies`/`devDependencies` fails `npm install` with "must provide string spec". Put comment arrays at the `package.json` top level only.

## `import.meta.env` requires the `vite/client` type reference

Area: build
Date: 2026-07-15

Source code using `import.meta.env` requires `vite/client` types; when replacing a config field, search and migrate every static and context consumer before running typecheck.
