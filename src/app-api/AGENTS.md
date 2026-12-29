# AGENTS.md — App API Layer

> Local context for `src/app-api/`. Read this before implementing any app API hook, core function, or event bus code.

## Purpose

This directory is the **sole public API** for external apps consuming Cytoscape Web. It has two
access paths:

- **Module Federation** — React apps import `useXxxApi()` hooks from `cyweb/ElementApi` etc.
- **`window.CyWebApi`** — Vanilla JS consumers (browser extensions, LLM agent bridges) access the
  same operations via the global object assigned during app initialization.

Both paths execute the same domain logic, which lives entirely in `src/app-api/core/`.

## Directory Structure

```
src/app-api/
├── core/                        ← Framework-agnostic domain logic (no React)
│   ├── elementApi.ts
│   ├── networkApi.ts
│   ├── selectionApi.ts
│   ├── tableApi.ts
│   ├── visualStyleApi.ts
│   ├── layoutApi.ts            ← dispatches layout:started / layout:completed events directly
│   ├── viewportApi.ts
│   ├── exportApi.ts
│   ├── workspaceApi.ts         ← workspace state reads/writes (WorkspaceStore + NetworkSummaryStore)
│   ├── contextMenuApi.ts       ← context menu item registry (ContextMenuItemStore)
│   ├── nodeGraphicsApi.ts      ← node-graphics render hook registry (NodeGraphicsStore)
│   ├── resourceApi.ts          ← per-app panel/menu/search-provider/modal/layout registry (AppResourceStore; modal open-state in ModalLauncherStore). 'apps-menu' entries are plain data (label/icon/onClick; isChecked makes a show/hide toggle) — never a component
│   ├── appLayoutEngine.ts      ← 'layout-algorithm' adapter: one synthetic LayoutEngine per app in LayoutStore, the shared `apply` that runs the app's `run`, the run registry, AppCleanupRegistry wiring
│   ├── dialogApi.ts            ← per-app Dialog API: apis.dialog.open({ title, render }) (AppDialogStore; rendered by features/AppManager/AppDialogHost through the shared AppDialogShell)
│   ├── panelApi.ts             ← panel.open(panel, tabId?): open a collapsible pane, select a tab (UiStateStore + SidePanelStore; tabs listed by models/UiModel/impl/panelTabs.ts)
│   ├── appDataApi.ts           ← per-app key/value storage (AppDataStore + the cyAppData opaque aspect)
│   ├── annotationApi.ts        ← network annotations: CRUD, batches, z-order, canvas over AnnotationStore
│   ├── perAppApis.ts           ← buildPerAppApis(appId): the ONLY place AppContextApis is assembled
│   ├── ready.ts                ← isReady / whenReadySignal / markReady
│   ├── undo.ts                 ← corePostEdit, markNetworkModified
│   ├── validation.ts
│   ├── scopedApi.ts            ← forNetwork(id?): network-scoped domains with networkId pre-bound
│   └── index.ts                 ← Assembles CyWebApi object (incl. forNetwork); assigned to window.CyWebApi
├── event-bus/                   ← Typed event bus (Step 2, after Phase 1e)
│   ├── CyWebEvents.ts           ← CyWebEvents interface (15 event types + detail shapes)
│   ├── dispatchCyWebEvent.ts    ← Generic dispatch helper — sole place new CustomEvent() is called
│   └── initEventBus.ts          ← Zustand subscribeWithSelector → window.dispatchEvent
├── useElementApi.ts             ← React Hook: returns elementApi (thin wrapper)
├── useNetworkApi.ts
├── useSelectionApi.ts
├── useTableApi.ts
├── useVisualStyleApi.ts
├── useLayoutApi.ts
├── useViewportApi.ts
├── useExportApi.ts
├── useWorkspaceApi.ts           ← React Hook: returns workspaceApi (thin wrapper)
├── useScopedApi.ts              ← React Hook: forNetwork(id?) memoized per networkId
├── useAppDataApi.ts             ← React Hook: the calling app's appData, or null outside AppIdProvider
├── usePanelApi.ts               ← React Hook: the calling app's panel API, or the anonymous one outside AppIdProvider
├── useAnnotationApi.ts          ← React Hook: returns annotationApi (thin wrapper)
├── useCyWebEvent.ts             ← React Hook: window.addEventListener wrapper with cleanup
├── api_docs/
│   └── Api.md                   ← Behavioral documentation
├── types/
│   ├── ApiResult.ts             ← ApiResult<T>, ApiError, error code catalogs (ElementCodes, TableCodes, StyleCodes, AppCodes, AnnotationCodes)
│   ├── AppContext.ts            ← AppContext, CyAppWithLifecycle
│   ├── AppDataTypes.ts          ← AppDataApi, SetAppDataOptions, MAX_APP_DATA_VALUE_BYTES
│   ├── ElementTypes.ts          ← Curated re-exports of public model types
│   ├── PanelTypes.ts            ← PanelApi, PanelId, OpenPanelResult
│   └── index.ts                 ← Barrel export
└── index.ts                     ← Barrel export
```

## Core Principles

1. **Core logic is framework-agnostic** — All domain logic lives in `src/app-api/core/<domain>Api.ts`.
   These files use `useXxxStore.getState()` and never import React or call internal React hooks
   (`useCreateNode`, etc.).
2. **Hooks are thin wrappers** — `use<Domain>Api.ts` files return the corresponding core object.
   They contain no domain logic. `useElementApi = (): ElementApi => elementApi`.
3. **Wrap, never duplicate store coordination** — Core functions delegate to internal hooks where
   possible via `.getState()`. They do NOT call `useCreateNode()` etc. (React context required).
4. **Always return `ApiResult<T>`** — Never throw exceptions across the app API boundary.
5. **Validate before mutating** — Check store state existence before calling any store method.
6. **Hide `skipUndo`** — Hardcode to `false`; external apps must not corrupt the undo stack.
7. **No React imports in `core/`** — ESLint should flag any `import ... from 'react'` inside
   `src/app-api/core/`.
8. **`dispatchCyWebEvent` is the only dispatch site** — Every store-subscription-driven event goes
   through `event-bus/dispatchCyWebEvent.ts`. Never call `window.dispatchEvent(new CustomEvent(...))`
   directly anywhere else.
9. **`initEventBus()` is called once after hydration** — `window.CyWebApi = CyWebApi` is assigned
   via a dynamic import in `src/boot/bootstrap.tsx:41-42`. `initEventBus()` and `cywebapi:ready`
   are called in `src/boot/steps/publishWorkspace.ts:39,45`, immediately after
   `setWorkspace(workspace)` completes, so subscriptions are never active during the
   IndexedDB → store hydration transition and no spurious `network:created` /
   `network:switched` events fire on startup. Subscriptions that keep their own
   bookkeeping seed it from the stores at init for the same reason: `network:loaded`
   records every network whose tables and view are already present (URL imports run
   before `publishWorkspace`), so a later unrelated store change does not report them.
   Note the workspace's networks are NOT loaded at this point — after a reload only
   the summaries are hydrated, and each network's tables and view land the first time
   it becomes current (`WorkspaceEditor.loadCurrentNetworkById`). That is why
   `network:switched` can precede the data and why `network:loaded` exists.
10. **Layout events come from `core/layoutApi.ts`** — Not from store subscriptions. `layout:started`
    fires right after `LayoutStore.startLayout(networkId)` claims the run, `layout:completed` fires
    inside the layout promise resolution. Errors do NOT dispatch `layout:completed`. Only one
    layout runs at a time (#982): while one runs, `applyLayout` returns
    `fail(LAYOUT_ALREADY_RUNNING)` and dispatches nothing, unless the caller passed
    `waitIfBusy: true` — then it queues through `runLayoutWhenIdle` (first come first
    served; the freed slot is kept for waiters) and fires `layout:started` when its
    turn comes. An app layout's `run` gets `context.apis` with `waitIfBusy` turned off
    while it is pending (`withoutLayoutWaits` in `appLayoutEngine.ts`): the run holds
    the slot and would wait for itself. Every attempt (immediate or queued) goes
    through one `attemptLayout`, which validates, claims, and only then snapshots
    the positions for undo.
11. **Per-app API objects are built in exactly one place** — `core/perAppApis.ts`
    `buildPerAppApis(appId)`. Adding a per-app domain means editing that one function. Do NOT
    spread `CyWebApi` and override factories inline at a call site; three sites used to do that
    and a missed one produced an app silently lacking the new domain.
12. **`appData` is per-app but NOT cleaned up on disable** — every other
    `buildPerAppApis` domain registers with `AppCleanupRegistry`; `appData` must
    not. Its entries are results the user paid compute for and have to survive an
    enable/disable toggle. Apps discard them explicitly:
    `appData.remove(networkId, key)` for network entries, and
    `appData.removeGlobal(key)` for app-scoped ones written with `setGlobal`.
13. **App data reads hand back the host's frozen object** — both `appData` tiers
    live in Immer-backed stores with autofreeze on, so `get`/`getGlobal` return
    the stored object itself, deeply frozen. An app that mutates what it read
    gets a `TypeError`; the contract is documented on `AppDataApi.get` and in
    `api_docs/Api.md`, and the freeze is asserted in `AppDataStore.spec.ts`.
    Writes are the mirror image and already detached: `set` stores a JSON round
    trip of the caller's value.
14. **The local app-data tier is hydrated in full at boot** — in
    `loadWorkspaceState`, before `publishWorkspace` marks the API ready. That is
    what lets `appData.get()` be synchronous and still answer for a workspace
    network whose network data has not been loaded, and it is why
    `MAX_APP_DATA_VALUE_BYTES` exists. The exported tier needs no wiring: it is
    the `cyAppData` opaque aspect, so import, export, NDEx save, clone, merge and
    per-network delete all already handle it.
15. **Every write marks the network modified** — `markNetworkModified(networkId)` in
    `core/undo.ts` is the single choke point for `WorkspaceStore`'s `networkModified` flag,
    which decides whether Save Workspace uploads a network and whether Save to NDEx is
    enabled. `corePostEdit` calls it, so a mutator that records undo gets it for free.
    A mutator that records none must call it explicitly — `tableApi.createColumn`,
    `importTableFromTsv`, all of `visualStyleApi`, and `viewportApi.updateNodePositions`
    without `recordUndo` (or when nothing moves) do. Mark on the `networkId` the caller passed, never on `currentNetworkId`: networks
    stay resident in the stores after a switch, so app writes routinely target one that is
    not on screen. Do NOT mark when the write changed nothing — a rejected write, an empty
    edit list, a `deleteBypass` for an element that had none. A spurious flag shows the
    user unsaved changes that do not exist. Added in #680, which is also why no store
    subscription watches for this any more.
16. **App-supplied node graphics are renderer-only** — A render hook's images must NEVER be
    written to `VisualStyleStore` or `ViewModelStore`: both serialize (to CX2 and to IndexedDB
    respectively). They live in the non-persisted `NodeGraphicsStore` and reach Cytoscape.js as
    element style bypasses. Guarded by `src/models/CxModel/impl/exporter.nodeGraphics.test.ts`;
    rationale in `docs/design/custom-graphics-image/node-graphics-render-hook.md`.
    Two failure modes look identical to a broken feature, so check them first when a
    hook draws nothing: a namespace-prefixed value (STRING ships
    `string:data:image/png;base64,…`) is an unrecognised scheme and is discarded, and a
    remote host without an `Access-Control-Allow-Origin` header will not load under
    `crossOrigin: 'anonymous'` at all. See the STRING example in `api_docs/Api.md`.
17. **App layouts are ordinary engines, adapted once** — `resource.registerLayout` (the
    `'layout-algorithm'` slot, #734) never renders anything itself. `core/appLayoutEngine.ts`
    turns the options into a `LayoutAlgorithm` (name qualified `<appId>::<id>`; `editables`
    are the declared parameters with a `name` from the key rule, `parameters[name]` the live
    typed value `setLayoutOption` updates) inside ONE synthetic
    `LayoutEngine` per app (`name === appId`, `appId` set) in `LayoutStore.layoutEngines`, so
    the Layout menu, the Settings dialog, Apply Default Layout, the toolbar button and
    `layout.applyLayout` reach it with no special case — the menu only uses `engine.appId`
    to put app rows in their own block. The `run` functions live in the adapter's registry,
    not in the store (Immer-frozen, snapshot-serialized). The shared `apply` needs the 5th
    `networkId` argument every host call site now passes; it rejects on any failure and never
    calls `afterLayout` then, so callers own the `isRunning` reset (`runEngineLayout` in
    `models/LayoutModel/impl/` for every host path, the initial default layout of
    `useRegisterNetwork` included, `applyLayout` for the API). Every start claims the single
    layout run through `LayoutStore.startLayout` first (#982). Cleanup is
    the adapter's `registerAppCleanup` call plus the resource store's slot-agnostic
    `removeAllByAppId`; a dangling `preferredLayout` falls back to `defAlgorithm`. Layout
    events stay API-only (principle 10) — host UI paths do not dispatch them.
18. **One parameter spec, one form** — `RegisterLayoutOptions.parameters` is an ordered
    `LayoutParameter[]` (the service-app `AppParameter` JSON spec minus the host-filled types,
    `docs/specifications/APP_PARAMETERS_SPECIFICATION.md`), never a keyed record and never
    the internal `Property` model. Keys come from `parameterKeys` in
    `models/AppModel/impl/parameters.ts` (displayName, or the group path when two labels
    collide); values are typed by the declaration (`coerceParameterValue`); definition rules
    are `parameterDefinitionProblem(..., { strict: true })` and shared with the service
    metadata parser (non-strict, warn-only there). `features/ParameterForm/` renders every
    consumer — built-in layouts, app layouts, service apps — so a new parameter capability
    goes into the spec, the helpers and the form, not into a dialog. `registerLayout` rejects
    the unpublished beta.4 record shape (`type: 'integer'`, `range`) by name so an app built
    against it cannot register with silently wrong keys.

19. **`panel.open` resolves tabs through the model the UI renders from** —
    `core/panelApi.ts` never keeps its own idea of which tabs exist. The left and
    bottom strips and the right pane's app tabs are listed by
    `src/models/UiModel/impl/panelTabs.ts`, which `SidePanel/TabContents.tsx` also
    renders from, so a tab the API selects is one the strip shows (a tab hidden by
    `requires.network` or a disabled app does not match). The right pane's
    selection lives in the non-persisted `SidePanelStore` because `SidePanel` is
    unmounted while the pane is closed — the API selects first, then opens. The
    domain is per-app (`createPanelApi(appId)` in `buildPerAppApis`) only for the
    duplicate-id tie-break; it registers nothing and needs no cleanup. It imports
    `isHCX` from `features/HierarchyViewer/utils/` — a pure predicate, the one
    sanctioned `features/` import in `core/` — to know whether the left pane's
    `'llm-query'` tab and the right pane's `'sub-network-viewer'` tab exist. A
    new built-in tab needs an id in `models/UiModel/PanelTab.ts` (public
    contract) and an entry in `panelTabs.ts`.

20. **Annotations live in the network summary** — `core/annotationApi.ts`
    wraps `AnnotationStore`, which writes `__Annotations` back to the summary
    and marks the network modified on every change; the API adds the
    network check (own keys only, so `__proto__` is `APP1`), the argument
    shape checks (`APP9`), the canvas and type checks on reads, the
    `AnnotationCodes` mapping and the try/catch. Value rules (field types,
    groups, cycles, `z`, image URLs) belong in the model's `crud.ts`, not
    here, so canvas edits obey them too. A network
    exists for it once it has a summary or a directly loaded list (a Sub
    Network Viewer network). A loaded list with no summary is read-only:
    every write returns `AnnotationCodes.READ_ONLY`, because the viewer
    reloads the list on each fetch. API writes and canvas edits both record undo through
    `editAnnotations` in `src/data/edit/annotationEdits.ts`
    (`SET_ANNOTATIONS`, a patch from each list to the other,
    `diffAnnotationStrings` in `models/AnnotationModel/impl/listPatch.ts`;
    never two whole lists, which cost 80 MB per stack beside a 2 MB image).
    A patch names annotations by index in the list it was made against. A
    write made inside an `annotation:changed` listener runs during the outer
    write; `editAnnotations` posts its entry after the outer one. An outer
    edit of several store writes (ungroup) posts one entry per stretch of its
    own writes between listener entries, so the entries of a network stay
    consecutive. `AnnotationStore` changes `arrowNodes` in the same store
    write as the list (`commit`'s `bind`), so a listener reads the bindings
    of the list it hears. A write
    that skips `editAnnotations` and adds, removes or reorders
    annotations breaks every earlier entry: replay throws on a list of
    another length (the undo stack discards the entry) and patches the
    wrong annotation after a reorder. `AnnotationCodes` reuse the model's
    `AnnotationWriteCode` strings, so add a write code in the model and a
    catalog entry together.

## Two-Layer Pattern

### Layer 1: Core function (framework-agnostic)

```typescript
// src/app-api/core/elementApi.ts
import { useNetworkStore } from '../../data/hooks/stores/NetworkStore'
import { ok, fail, AppCodes } from '../types'
import type { ElementApi } from '../types'

export const elementApi: ElementApi = {
  createNode(networkId, position, options): ApiResult<{ nodeId: IdType }> {
    try {
      // 1. Validate inputs using .getState() — no React context needed
      const network = useNetworkStore.getState().networks.get(networkId)
      if (!network) return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      // 2. Coordinate stores directly
      // ...
      return ok({ nodeId })
    } catch (e) {
      // 3. Catch exceptions → ApiFailure
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },
}
```

### Layer 2: React hook wrapper (ultra-thin)

```typescript
// src/app-api/useElementApi.ts
import { elementApi } from './core/elementApi'
import type { ElementApi } from './types'

export const useElementApi = (): ElementApi => elementApi
```

### Global assignment (in `src/init.tsx`)

```typescript
import { CyWebApi } from './app-api/core'
window.CyWebApi = CyWebApi // accessible by browser extensions, LLM agent bridges, etc.
```

## `ApiResult<T>` Convention

```typescript
// Discriminated union — callers use `result.success` to narrow
type ApiResult<T = void> = ApiSuccess<T> | ApiFailure

// Helpers (named functions, not arrows — see ADR 0001)
function ok<T>(data: T): ApiSuccess<T>
function ok(): ApiSuccess<void>
function fail(codeDef: ApiErrorCodeDef, ...args: any[]): ApiFailure
```

`ApiError` is `{ code, severity, message }`. `code` and `severity` come from a
domain-grouped code catalog (`ElementCodes`, `TableCodes`, `StyleCodes`,
`AppCodes` in `types/ApiResult.ts`) rather than a flat enum — codes that
enforce a CX2 validation requirement reuse the CX2 code string directly
(`FK1`, `BV1`, …); codes with no CX2 equivalent use the `APP*` namespace. See
[ErrorCodes.md](./api_docs/ErrorCodes.md) for the full catalog and
[ADR 0005](../../docs/design/module-federation/adr/0005-structured-error-codes.md)
for the design rationale.

All properties are `readonly`. No `Object.freeze()`. See [ADR 0001](../../docs/design/module-federation/adr/0001-api-result-discriminated-union.md)
(discriminated-union structure) and [ADR 0005](../../docs/design/module-federation/adr/0005-structured-error-codes.md)
(error code/severity shape).

## Event Bus Pattern

### `CyWebEvents` interface (12 types)

```typescript
// src/app-api/event-bus/CyWebEvents.ts
export interface CyWebEvents {
  'network:created': { networkId: IdType }
  'network:deleted': { networkId: IdType }
  // Fired when nodes/edges are added to or removed from an existing network
  'network:changed': {
    networkId: IdType
    addedNodeIds: IdType[]
    removedNodeIds: IdType[]
    addedEdgeIds: IdType[]
    removedEdgeIds: IdType[]
  }
  'network:switched': { networkId: IdType; previousId: IdType }
  // Fired once a network's tables AND view are in the stores (readable via
  // the API). Lazily loaded workspace networks get it after network:switched;
  // new networks get it alongside network:created. Never for the first
  // landing's data:changed.
  'network:loaded': { networkId: IdType }
  'selection:changed': {
    networkId: IdType
    selectedNodes: IdType[]
    selectedEdges: IdType[]
  }
  'layout:started': { networkId: IdType; algorithm: string }
  'layout:completed': { networkId: IdType; algorithm: string }
  // `property`: a VisualPropertyName or a style dependency name (#1155)
  'style:changed': { networkId: IdType; property: string }
  'style:assigned': {
    networkId: IdType
    styleId: IdType
    previousStyleId: IdType
  }
  // Shared-style registry (#1060)
  'style:updated': { styleId: IdType; property: string }
  'style:created': { styleId: IdType }
  'style:deleted': { styleId: IdType; reassignedNetworkIds: IdType[] }
  'data:changed': {
    networkId: IdType
    tableType: 'node' | 'edge'
    rowIds: IdType[]
    addedColumns: string[]
    removedColumns: string[]
  }
  'annotation:changed': {
    networkId: IdType
    addedIds: string[]
    updatedIds: string[]
    removedIds: string[]
  }
}
```

### `dispatchCyWebEvent` helper (sole dispatch site)

```typescript
// src/app-api/event-bus/dispatchCyWebEvent.ts
export function dispatchCyWebEvent<K extends keyof CyWebEvents>(
  type: K,
  detail: CyWebEvents[K],
): void {
  window.dispatchEvent(new CustomEvent(type, { detail }))
}
```

### `initEventBus` (Zustand subscriptions)

```typescript
// src/app-api/event-bus/initEventBus.ts
import { subscribeWithSelector } from 'zustand/middleware'

export function initEventBus(): void {
  // network:created — fires when a new network is added to the workspace
  useWorkspaceStore.subscribe(
    (state) => state.networkIds,
    (curr, prev) => {
      const prevSet = new Set(prev)
      const currSet = new Set(curr)
      for (const id of currSet) {
        if (!prevSet.has(id))
          dispatchCyWebEvent('network:created', { networkId: id })
      }
      for (const id of prevSet) {
        if (!currSet.has(id))
          dispatchCyWebEvent('network:deleted', { networkId: id })
      }
    },
  )
  // ... similarly for network:switched, selection:changed,
  //     style:created / updated / assigned / changed / deleted, data:changed
  // network:loaded watches BOTH TableStore.tables and ViewModelStore.viewModels
  // (they land in either order) and keeps a Set of networks already reported,
  // seeded from the stores at init.
  // annotation:changed diffs AnnotationStore.annotations per network by each
  // annotation's serialized string; a list's first read is not a change.
  // layout:started and layout:completed are dispatched from core/layoutApi.ts, NOT here
}
```

### `useCyWebEvent` React hook (for external React apps)

```typescript
// src/app-api/useCyWebEvent.ts
import { useEffect } from 'react'
import type { CyWebEvents } from './event-bus/CyWebEvents'

export function useCyWebEvent<K extends keyof CyWebEvents>(
  eventType: K,
  handler: (detail: CyWebEvents[K]) => void,
): void {
  useEffect(() => {
    const listener = (e: Event): void => {
      handler((e as CustomEvent<CyWebEvents[K]>).detail)
    }
    window.addEventListener(eventType, listener)
    return () => {
      window.removeEventListener(eventType, listener)
    }
  }, [eventType, handler])
}
```

### Vanilla JS consumption (non-React)

```javascript
window.addEventListener('cywebapi:ready', () => {
  window.addEventListener('network:switched', (e) => {
    console.log('switched to', e.detail.networkId)
  })
})
```

`cywebapi:ready` fires on `window`, once, after stores and event bus are initialized.

## Testing Pattern

### Core function tests (no `renderHook` needed)

```typescript
// src/app-api/core/elementApi.test.ts
import { vi } from 'vitest'

vi.mock('../../data/hooks/stores/NetworkStore', () => ({ ... }))
vi.mock('../../data/hooks/stores/TableStore', () => ({ ... }))

describe('elementApi', () => {
  beforeEach(() => { /* reset mock store state */ })

  it('returns ok() with nodeId on success', ...)
  it('returns fail(NetworkNotFound) when network does not exist', ...)
  it('returns fail(OperationFailed) when store throws', ...)
  it('never passes skipUndo: true to internal stores', ...)
})
```

### Hook wrapper tests (trivial)

```typescript
// src/app-api/useElementApi.test.ts
import { renderHook } from '@testing-library/react'
import { useElementApi } from './useElementApi'
import { elementApi } from './core/elementApi'

it('returns the core elementApi object', () => {
  const { result } = renderHook(() => useElementApi())
  expect(result.current).toBe(elementApi)
})
```

### Event bus tests

```typescript
// src/app-api/event-bus/initEventBus.test.ts
import { vi } from 'vitest'

// Mock store subscriptions; call initEventBus(); mutate mock state; assert dispatchEvent called
vi.mock('../../data/hooks/stores/WorkspaceStore', () => ({ ... }))

it('dispatches network:created when a new network is added', () => {
  const spy = vi.spyOn(window, 'dispatchEvent')
  initEventBus()
  // trigger mock store change
  expect(spy).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'network:created', detail: { networkId: 'net1' } })
  )
})

it('does not dispatch on startup (startup suppression)', () => {
  // subscriptions set up AFTER initial state is already present → no spurious events
  const spy = vi.spyOn(window, 'dispatchEvent')
  initEventBus()
  expect(spy).not.toHaveBeenCalled()
})
```

## Vite Module Federation `exposes` Pattern

Add new app API entries to `FEDERATION_EXPOSES` in `src/app-api/federation/federationExposes.ts`; `vite.config.ts` consumes that map:

```javascript
export const FEDERATION_EXPOSES = {
  // Public App API (hook-based, for React apps via Module Federation)
  './ApiTypes':        './src/app-api/types/index.ts',
  './ElementApi':      './src/app-api/useElementApi.ts',
  './NetworkApi':      './src/app-api/useNetworkApi.ts',
  './SelectionApi':    './src/app-api/useSelectionApi.ts',
  './TableApi':        './src/app-api/useTableApi.ts',
  './VisualStyleApi':  './src/app-api/useVisualStyleApi.ts',
  './LayoutApi':       './src/app-api/useLayoutApi.ts',
  './ViewportApi':     './src/app-api/useViewportApi.ts',
  './ExportApi':       './src/app-api/useExportApi.ts',
  './WorkspaceApi':    './src/app-api/useWorkspaceApi.ts',
  './ScopedApi':       './src/app-api/useScopedApi.ts',
  './AppIdContext':    './src/app-api/AppIdContext.tsx',
  './EventBus':        './src/app-api/useCyWebEvent.ts',
  // Note: window.CyWebApi is NOT a Module Federation expose —
  // it is assigned globally in src/init.tsx for non-React consumers.
},
```

## Import Constraints

| From `core/` files, you CAN import                                                                              | You CANNOT import                               |
| --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `src/data/hooks/stores/*.ts` (via `useXxxStore.getState()`) — including `WorkspaceStore`, `NetworkSummaryStore` | Anything from `react` or `react-dom`            |
| `src/models/` (types and pure functions)                                                                        | Internal React hooks (`src/data/hooks/use*.ts`) |
| `./types/` (barrel export)                                                                                      | React components (`src/features/`)              |
| `./event-bus/dispatchCyWebEvent` (in `layoutApi.ts` only)                                                       | Other app API hooks (no cross-dependencies)     |

| From `use<Domain>Api.ts` files, you CAN import | You CANNOT import                     |
| ---------------------------------------------- | ------------------------------------- |
| `./core/<domain>Api` (the core object)         | `src/data/hooks/stores/*.ts` directly |
| `./types/` (for return type annotations)       | React components (`src/features/`)    |

| From `event-bus/` files, you CAN import                  | You CANNOT import                      |
| -------------------------------------------------------- | -------------------------------------- |
| `src/data/hooks/stores/*.ts` (in `initEventBus.ts` only) | Anything from `react` or `react-dom`   |
| `./CyWebEvents` (type imports)                           | `./core/` or `use<Domain>Api.ts` files |

## Code Style Reminders

- No semicolons, single quotes, trailing commas, 2-space indent
- Import sorting enforced by `eslint-plugin-simple-import-sort`
- New JSX transform — do NOT add `import React from 'react'`
- Use `debug` loggers from `src/debug.ts`, not `console.log`
- `core/` files must have zero React imports (enforced by linting or code review)

## Files to Read Per Phase

| Phase                             | Read before implementing                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Phase 0** (types)               | [phase0-shared-types-design.md](../../docs/design/module-federation/specifications/phase0-shared-types-design.md), [ADR 0001](../../docs/design/module-federation/adr/0001-api-result-discriminated-union.md), [ADR 0002](../../docs/design/module-federation/adr/0002-public-type-reexport-strategy.md), [ADR 0003](../../docs/design/module-federation/adr/0003-framework-agnostic-core-layer.md), `src/models/AppModel/CyApp.ts` |
| **Phase 1a** (Element)            | `src/data/hooks/useCreateNode.ts` (226L), `useCreateEdge.ts` (255L), `useDeleteNodes.ts` (271L), `useDeleteEdges.ts` (240L), app-api-spec §3.1 + §3.1.1                                                                                                                                                                                                                                                                             |
| **Phase 1b** (Network)            | `src/data/task/useCreateNetworkFromCx2.tsx` (127L), `src/data/task/useCreateNetwork.tsx` (236L), `src/data/hooks/useDeleteCyNetwork.ts` (171L), app-api-spec §3.2                                                                                                                                                                                                                                                                   |
| **Phase 1c** (Selection+Viewport) | `src/models/StoreModel/ViewModelStoreModel.ts` (165L), `src/data/hooks/stores/RendererFunctionStore.ts` (64L), app-api-spec §3.3 + §3.7                                                                                                                                                                                                                                                                                             |
| **Phase 1d** (Table+VisualStyle)  | `src/models/StoreModel/TableStoreModel.ts` (106L), `src/models/StoreModel/VisualStyleStoreModel.ts` (115L), app-api-spec §3.4 + §3.5                                                                                                                                                                                                                                                                                                |
| **Phase 1e** (Layout+Export)      | `src/models/LayoutModel/LayoutEngine.ts` (30L), `src/models/CxModel/impl/exporter.ts`, app-api-spec §3.6 + §3.8                                                                                                                                                                                                                                                                                                                     |
| **Phase 1f** (Workspace)          | `src/models/StoreModel/WorkspaceStoreModel.ts`, `src/models/StoreModel/NetworkSummaryStoreModel.ts`, `src/models/WorkspaceModel/Workspace.ts`, app-api-spec §1.5.10 + §3.9                                                                                                                                                                                                                                                          |
| **Phase 1a+** (Element bypass)    | `src/app-api/core/elementApi.ts`, `src/app-api/core/visualStyleApi.ts`, app-api-spec §1.5.1 (CreateNodeOptions/CreateEdgeOptions)                                                                                                                                                                                                                                                                                                   |
| **Phase 1h** (Context Menu)       | `src/data/hooks/stores/` (any store for pattern), context menu components in `src/features/`, app-api-spec §1.5.11, `src/models/StoreModel/ContextMenuItemStoreModel.ts` (to be created)                                                                                                                                                                                                                                            |
| **Step 2** (Event Bus)            | [event-bus-specification.md](../../docs/design/module-federation/specifications/event-bus-specification.md), `src/data/hooks/stores/WorkspaceStore.ts`, `src/data/hooks/stores/ViewModelStore.ts`, `src/data/hooks/stores/VisualStyleStore.ts`, `src/data/hooks/stores/TableStore.ts`, `src/init.tsx` (for init order)                                                                                                              |
| **Phase 3.6** (Graph Traversal)   | `src/app-api/core/elementApi.ts` (getNodeIds, getEdgeIds, getConnectedEdges, getConnectedNodes, getOutgoers, getIncomers, getSuccessors, getPredecessors, getRoots, getLeaves), `src/app-api/api_docs/Api.md` §Graph Traversal                                                                                                                                                                                                      |

## Parent Documents

- [app-api-specification.md](../../docs/design/module-federation/specifications/app-api-specification.md) — Full API spec (2,000+ lines)
- [event-bus-specification.md](../../docs/design/module-federation/specifications/event-bus-specification.md) — Event bus full spec (store mappings, edge cases, test patterns)
- [phase0-shared-types-design.md](../../docs/design/module-federation/specifications/phase0-shared-types-design.md) — Phase 0 line-by-line blueprint
- [module-federation-design.md](../../docs/design/module-federation/module-federation-design.md) — Roadmap and priorities
- [ADR 0001](../../docs/design/module-federation/adr/0001-api-result-discriminated-union.md) — `ApiResult<T>` design decisions
- [ADR 0002](../../docs/design/module-federation/adr/0002-public-type-reexport-strategy.md) — Public type re-export strategy
- [ADR 0003](../../docs/design/module-federation/adr/0003-framework-agnostic-core-layer.md) — Framework-agnostic core layer decision
- [ADR 0005](../../docs/design/module-federation/adr/0005-structured-error-codes.md) — Structured, severity-tagged error codes
- [ErrorCodes.md](./api_docs/ErrorCodes.md) — Full error code catalog
