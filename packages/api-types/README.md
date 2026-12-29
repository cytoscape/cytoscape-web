# @cytoscape-web/api-types

TypeScript type declarations for the [Cytoscape Web](https://github.com/cytoscape/cytoscape-web) App API.

Install this package in your plugin app to get full IDE support — hover types, parameter names, and
completions — for all `cyweb/*` Module Federation imports and the `window.CyWebApi` global, without
needing the host repository.

## Installation

```bash
npm install --save-dev @cytoscape-web/api-types
```

The declarations reference React types, so `@types/react` (`^18 || ^19`) is a
peer dependency. npm installs it for you — nothing extra is required, including
for a consumer that does not otherwise use React.

## Setup

Add the package to your `tsconfig.json`:

```json
{
  "compilerOptions": {
    "types": ["@cytoscape-web/api-types"]
  }
}
```

That's it. No imports needed — global augmentations for `window.CyWebApi` and typed
`window.addEventListener` overloads are active automatically.

## What's included

| Export                                                 | Description                                                                                                  |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `CyWebApiType`                                         | Type of `window.CyWebApi` — one object per API domain, plus `forNetwork()`, `isReady()` and `whenReady()`    |
| `ElementApi`                                           | Create/delete nodes and edges, return full mutation data, batch edge topology reads, graph traversal queries |
| `NetworkApi`                                           | Create networks from edge lists, CX2, or node subsets; delete networks                                       |
| `SelectionApi`                                         | Read and modify node/edge selection state                                                                    |
| `ViewportApi`                                          | Fit the renderer and read/update node positions                                                              |
| `TableApi`                                             | Read schemas/rows, write node/edge attribute tables, and import/export TSV                                   |
| `VisualStyleApi`                                       | Set defaults, bypasses, and discrete/continuous/passthrough mappings                                         |
| `LayoutApi`                                            | Run layout algorithms and list available layouts                                                             |
| `ExportApi`                                            | Export networks to CX2                                                                                       |
| `WorkspaceApi`                                         | Read, switch, and rename workspace state                                                                     |
| `ContextMenuApi`                                       | Register custom items in the network context menu                                                            |
| `PanelApi`                                             | Open a workspace pane and select a tab in it                                                                 |
| `AnnotationApi`                                        | Read, add, update, delete and reorder network annotations (the `__Annotations` attribute)                    |
| `AnnotationCodes`                                      | Error code catalog of the annotation write rules                                                             |
| `AppContextApis`                                       | Per-app API shape passed to `mount()` (extends `CyWebApiType`)                                               |
| `ResourceApi`                                          | Register panels, menu items, modals, search providers and layout algorithms at runtime                       |
| `ResourceDeclaration`                                  | Declarative resource entry for `CyAppWithLifecycle.resources`                                                |
| `DialogApi`                                            | Open a modal whose frame the host owns and whose body the app renders (per-app)                              |
| `RegisterLayoutOptions`, `AppParameter`                | Register a layout algorithm; the parameter spec shared by app layouts and service apps                       |
| `ApiResult<T>`                                         | Discriminated union returned by fallible API functions                                                       |
| `ElementCodes`, `TableCodes`, `StyleCodes`, `AppCodes` | Domain-grouped error code catalogs — each entry is `{ code, severity, message }`                             |
| `ApiErrorCodeDef`, `ApiErrorSeverity`                  | Supporting types for the error code catalogs                                                                 |
| `CyWebEvents`                                          | Typed detail shapes for lifecycle, topology, selection, layout, style, table and `annotation:changed` events |
| Model types                                            | `IdType`, `Network`, `Node`, `Edge`, `Table`, `VisualStyle`, …                                               |

Ambient module declarations for all `cyweb/*` Module Federation remotes are also bundled, so imports
like `import { useElementApi } from 'cyweb/ElementApi'` resolve correctly in TypeScript.

## Version matching

Which Cytoscape Web release implements each version of this package:

| API version    | Published   | App version at that tag | First app release that implements it |
| -------------- | ----------- | ----------------------- | ------------------------------------ |
| `1.0.0-beta.6` | unpublished | –                       | None yet                             |
| `1.0.0-beta.5` | 2026-10-05  | `1.1.0-dev.0`           | **1.1.0** (2026-10-14), also 1.1.1   |
| `1.0.0-beta.4` | 2026-09-11  | `1.1.0-dev.0`           | None, development only               |

## `1.0.0-beta.6` migration notes (unpublished)

Styles are shared since #1060: a network uses one style of the workspace,
and editing it restyles every network that uses it. See the
[CHANGELOG](./CHANGELOG.md) for the details.

| Before                                                                                   | Now                                                                                                                      |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `visualStyle.getStyles(networkId)`                                                       | `getAssignedStyle(networkId)` and `listStyles()`                                                                         |
| `visualStyle.switchStyle(id, styleId)`                                                   | `assignStyle(id, styleId)`                                                                                               |
| `style:switched` event                                                                   | `style:assigned` (same detail)                                                                                           |
| `APP14 STYLE_SET_FULL`                                                                   | removed                                                                                                                  |
| `MAX_STYLES_PER_NETWORK` export                                                          | removed: styles are not capped per network (a CX2 `cyWebVisualStyles` aspect over 50 entries is still ignored on import) |
| `setDefault` etc. change one network                                                     | they change the shared style: duplicate and assign to isolate one                                                        |
| `nodeSizeLocked`, `arrowColorMatchesEdge` in the returned `cyNetwork.visualStyleOptions` | `getDependencies(networkId)`                                                                                             |

## `1.0.0-beta.5` migration notes

> **Host compatibility.** `1.0.0-beta.5` documents the App API as implemented
> by the Cytoscape Web build tagged `api-types-v1.0.0-beta.5` on `development`.
> **Cytoscape Web 1.1.0 and 1.1.1 implement it.** A deployment still on 1.0.x
> does not, and later builds that include the breaking `1.0.0-beta.6` changes
> no longer implement all of it. To check a deployment that is not on a
> release, such as [dev1.ndexbio.org/cytoscape](https://dev1.ndexbio.org/cytoscape),
> use **Help → About**, which shows its build commit as a seven-character
> prefix. A hash says nothing about order, so check ancestry in a clone of
> [cytoscape-web](https://github.com/cytoscape/cytoscape-web). When the release
> tag is an ancestor of the commit, the build is beta.5 **or newer**; the check
> does not rule out later breaking changes.
>
> ```bash
> git fetch --tags origin development
> git merge-base --is-ancestor api-types-v1.0.0-beta.5 <prefix> && echo yes
> ```

`1.0.0-beta.5` removes one field, and two of its additions can also stop
existing code from compiling:

- **`CyApp.components` is removed**, with the `ComponentMetadata` type and the
  `ComponentType` const. The host renders nothing from the field. Move each
  entry to `resources` (or register it in `mount()`). Both are declared on
  `CyAppWithLifecycle`, the app type to annotate with — this package does not
  export `CyApp`, so an app that typed itself with a local `CyApp` declaration
  switches to it:
  - `{ id, type: ComponentType.Panel, component }` →
    `{ slot: 'right-panel', id, title, component }`
  - `{ id, type: ComponentType.Menu, component }` →
    `{ slot: 'apps-menu', id, label, onClick(apis) }`, opening any UI from
    `onClick` with `apis.dialog.open({ title, render })`

  An app that has not migrated behaves differently depending on how it wrote
  `type`. With string literals (`type: 'panel'`) it still loads and mounts,
  the entries are ignored, and the host logs a warning naming the app (shown
  by default only in development builds). With the const
  (`type: ComponentType.Panel`) it **does not load at all**: `cyweb/ApiTypes`
  no longer exports `ComponentType`, so evaluating the app's `./AppConfig`
  throws. A panel that was loaded by name from the app's own Module Federation
  `exposes` needs no `exposes` entry any more.

- **Source-breaking additions.** `CyWebApiType` and `AppContextApis` gain a
  `panel` member that the types declare as required, so a test double or any
  other object typed as either needs one. `ResourceSlot` gains
  `'layout-algorithm'`, so an exhaustive `switch` over it needs a new case.

Also in beta.5 — see the bundled [CHANGELOG](./CHANGELOG.md) for details:

- **`apis.panel.open(panel, tabId?)`** brings a `'left'`, `'right'` or
  `'bottom'` pane into view and selects a tab in it — also `usePanelApi()` from
  `cyweb/PanelApi` and `window.CyWebApi.panel`. The types declare `panel` as
  required, but on a host older than this release it is `undefined` at
  runtime. An app that must also run on such a host calls
  `apis.panel?.open(...)`, which TypeScript accepts and which does nothing
  there.
- **The `'layout-algorithm'` slot.** `resource.registerLayout(options)` adds a
  layout algorithm that the host runs through its own layout engine and lists
  in the Layout menu, with parameters declared in the same `AppParameter` spec
  service apps use.
- **The `network:loaded` event.** Networks in a reloaded workspace are loaded
  lazily, so a read made on `network:switched` can fail with `APP1`; re-read on
  `network:loaded`.
- **`deleteNetwork` fixes.** It now deletes a workspace network that has never
  been opened instead of failing with `APP1`, and deleting the network the
  address bar names moves the URL off it.

## `1.0.0-beta.4` migration notes

> **Host compatibility.** `1.0.0-beta.4` was only used during the development of
> Cytoscape Web 1.1.0; **no release implements it exactly**. Cytoscape Web 1.1.0
> implements its successor, `1.0.0-beta.5`, which keeps the beta.4 additions but
> removes `CyApp.components`. Use `1.0.0-beta.5` to target a released host.

`1.0.0-beta.4` is the most breaking prerelease so far. These are the changes
that stop existing code from compiling or, for callers that reach the API by
name, from working:

- **`'apps-menu'` entries are plain data, not components.** `component`,
  `closeOnAction`, `errorFallback` and `title` are gone from
  `RegisterMenuItemOptions`; register with `label`, `onClick(apis)`, and
  optionally `tooltip`, `icon` and `isEnabled(apis)`. Passing a `component`
  fails with `APP9`. Move the old component's action into `onClick`; move any
  form or other UI into `apis.dialog.open({ title, render })` called from it.
  `'right-panel'` registrations are unchanged.
- **Selection methods take separate id arrays.** `additiveSelect`,
  `additiveDeselect` and `toggleSelected` are now
  `(networkId, nodeIds, edgeIds)`. An old two-argument call does not silently
  misbehave — the host spreads the missing `edgeIds`, which throws and comes
  back as `APP3` `OPERATION_FAILED` (`edgeIds is not iterable`). Split the array
  into nodes and edges. `additiveUnselect` is renamed `additiveDeselect`.
- **Renames:** `VisualStyleApi.removeMapping` → `deleteMapping`;
  `TableApi.setColumnName` → `renameColumn`; `WorkspaceApi.getNetworkList` →
  `getNetworks`, which now returns `{ networks }`.
- **`createContinuousMapping(networkId, vpName, options)`** replaces the
  nine-argument positional form. See `CreateContinuousMappingOptions`.
- **Collection getters return a named object.** `layout.getAvailableLayouts()`
  → `{ layouts }`; `viewport.getNodePositions()` → `{ positions, missing }`
  and takes an optional `nodeIds`; `element.getEdges()` → `{ edges, missing }`.
- **`ResourceApi` introspection returns `ApiResult`.** `getSupportedSlots()`,
  `getRegisteredResources()` and `getResourceVisibility()` used to return raw
  values; they now return `ApiResult`, with the first two wrapping their values
  as `{ slots }` and `{ resources }`. A caller treating the result as an array
  or a visibility object will read `undefined`.
- **Results carry more:** `deleteNodes` / `deleteEdges` gained `missing`;
  `getConnectedEdges` entries include `id`; `generateNextNodeId` /
  `generateNextEdgeId` return `ApiResult<{ nodeId }>` / `ApiResult<{ edgeId }>`
  rather than a bare string.
- `createNetworkFromEdgeList` / `createNetworkFromNodeList` now default
  `addToWorkspace` to `true`.
- `@types/react` is now a declared peer dependency (`^18 || ^19`). npm installs
  it; nothing is required of you.

**If you call the API by method name** — a bridge, an MCP server, anything that
dispatches `window.CyWebApi` through a string path — TypeScript will not catch
the renames or the signature changes above. Cross-check every method string
against this list before upgrading.

See the bundled [CHANGELOG](./CHANGELOG.md) for everything added in beta.4 —
the Dialog API, whole-style `applyVisualStyle` / `getVisualStyle`, named-style
`getStyles` / `switchStyle`, the `'modal-launcher'` and `'search-bar'` slots,
`whenReady()`, `forNetwork()`, batch element creation, and the Visual Style
read API.

## `1.0.0-beta.3` migration notes

`1.0.0-beta.3` contains a breaking error-model migration and several additive API changes:

- Replace comparisons against `ApiErrorCode` with the domain catalogs shown
  below. Failed results now include `error.severity`; `ApiError.cx2Code` (an
  interim field from a prior beta) is removed — the primary `code` now carries
  that identity directly.
- `fail()` changed signature: `fail(codeDef, ...templateArgs)` replaces
  `fail(code, message, cx2Code?)`. Only apps constructing `ApiError` values
  directly are affected.
- Boundary validation is stricter: invalid element attributes, table schemas
  and values, visual style values, bypass targets/scopes, and mapping
  sources/bounds that earlier prereleases accepted are now rejected.
- `NetworkApi.deleteNetwork()` no longer changes behavior based on
  `DeleteNetworkOptions.navigate` (kept for source compatibility): deleting the
  current network always repairs `currentNetworkId`, and deleting a non-current
  network never switches networks.
- `createNode`, `createEdge`, `deleteNodes`, and `deleteEdges` return complete
  element data as well as IDs/counts.
- `VisualStyleApi.createDiscreteMapping()` accepts an optional mapping-entry
  record; `createContinuousMapping()` accepts optional `controlPoints`,
  `ltMinVpValue`, and `gtMaxVpValue` arguments.
- `data:changed` handlers receive `addedColumns` and `removedColumns` arrays.
- New APIs include `ElementApi.getEdges`, `TableApi.getColumns`, and
  `NetworkApi.createNetworkFromNodeList`.
- `importTableFromTsv` returns `skippedRows` for TSV keys that do not match a
  node or edge.

See the bundled [CHANGELOG](./CHANGELOG.md) for the complete list and migration
mapping.

## Usage examples

### Error handling

Every failed call returns `{ success: false, error: { code, severity, message } }`.
Codes that enforce a CX2 validation requirement reuse the CX2 code string
directly (`FK1`, `BV1`, `MI3`, …); codes with no CX2 equivalent use a distinct
`APP1`–`APP9` namespace. Import the catalogs to compare against known codes
rather than hardcoding string literals:

```typescript
import { AppCodes, TableCodes } from 'cyweb/ApiTypes'

const result = tableApi.createColumn(networkId, 'node', 'id', 'string', '')
if (!result.success) {
  if (result.error.code === TableCodes.NODE_ID_COLUMN_FORBIDDEN.code) {
    // FK1 — "id" is a reserved column name
  } else if (result.error.code === AppCodes.NETWORK_NOT_FOUND.code) {
    // APP1 — networkId doesn't exist
  }
  console.error(result.error.severity, result.error.message)
}
```

See [ErrorCodes.md](https://github.com/cytoscape/cytoscape-web/blob/development/src/app-api/api_docs/ErrorCodes.md)
for the full code catalog.

### Declarative resource registration (recommended)

```typescript
import { lazy } from 'react'
import { VisualPropertyName } from 'cyweb/ApiTypes'
import type { CyAppWithLifecycle } from 'cyweb/ApiTypes'

export const MyApp: CyAppWithLifecycle = {
  id: 'myApp',
  name: 'My App',
  version: '1.0.0',
  apiVersion: '1.0',

  // Panels and menu items — host registers these automatically
  resources: [
    {
      slot: 'right-panel',
      id: 'MainPanel',
      title: 'My Panel',
      component: lazy(() => import('./components/MainPanel')),
    },
    {
      // Plain data — the host renders the row; custom UI opens in a dialog.
      slot: 'apps-menu',
      id: 'QuickAction',
      label: 'Quick Action',
      requires: { network: true },
      onClick: (apis) => {
        apis.dialog.open({
          title: 'Quick Action',
          render: ({ close }) => <QuickActionForm onDone={close} />,
        })
      },
    },
  ],

  // Context menus need apis access, so they go in mount()
  mount({ apis }) {
    apis.contextMenu.addContextMenuItem({
      label: 'Highlight node',
      targetTypes: ['node'],
      handler: ({ id, networkId }) => {
        if (id !== undefined) {
          apis.visualStyle.setBypass(
            networkId,
            VisualPropertyName.NodeBackgroundColor,
            [id],
            '#ff0000',
          )
        }
      },
    })
  },
}
```

### Module Federation (React component)

```typescript
import { useElementApi } from 'cyweb/ElementApi'
import { useWorkspaceApi } from 'cyweb/WorkspaceApi'
import { useCyWebEvent } from 'cyweb/EventBus'

function MyPanel() {
  const element = useElementApi()
  const workspace = useWorkspaceApi()

  useCyWebEvent('network:switched', ({ networkId }) => {
    console.log('switched to', networkId)
  })

  const handleAdd = () => {
    const net = workspace.getCurrentNetworkId()
    if (!net.success) return
    const result = element.createNode(net.data.networkId, [100, 200])
    if (result.success) {
      console.log('created node', result.data.nodeId)
    }
  }
}
```

### Per-app context in plugin components

```typescript
import { useAppContext } from 'cyweb/AppIdContext'

function MyComponent() {
  const ctx = useAppContext()
  if (!ctx) return null

  // ctx.apis is AppContextApis: every CyWebApiType domain, plus the per-app
  // resource, contextMenu, appData and dialog APIs
  const result = ctx.apis.resource.getRegisteredResources()
  if (result.success) {
    console.log(result.data.resources)
  }
}
```

### Vanilla JS / `window.CyWebApi`

```javascript
window.addEventListener('cywebapi:ready', () => {
  const api = window.CyWebApi

  const result = api.workspace.getCurrentNetworkId()
  if (result.success) {
    console.log('current network:', result.data.networkId)
  }
})
```

> **Note:** `window.CyWebApi` is typed as `CyWebApiType`. It includes the
> anonymous `contextMenu` singleton, but not `resource` or the lifecycle-bound
> context-menu factory. Those per-app APIs are available through
> `AppContextApis` inside `mount()` or `useAppContext()`.

## Available `cyweb/*` remotes

| Remote                 | Hook                                                           |
| ---------------------- | -------------------------------------------------------------- |
| `cyweb/ElementApi`     | `useElementApi()`                                              |
| `cyweb/NetworkApi`     | `useNetworkApi()`                                              |
| `cyweb/SelectionApi`   | `useSelectionApi()`                                            |
| `cyweb/ViewportApi`    | `useViewportApi()`                                             |
| `cyweb/TableApi`       | `useTableApi()`                                                |
| `cyweb/VisualStyleApi` | `useVisualStyleApi()`                                          |
| `cyweb/LayoutApi`      | `useLayoutApi()`                                               |
| `cyweb/ExportApi`      | `useExportApi()`                                               |
| `cyweb/WorkspaceApi`   | `useWorkspaceApi()`                                            |
| `cyweb/PanelApi`       | `usePanelApi()`                                                |
| `cyweb/AnnotationApi`  | `useAnnotationApi()`                                           |
| `cyweb/ScopedApi`      | `useScopedApi(networkId?)` — every domain bound to one network |
| `cyweb/AppDataApi`     | `useAppDataApi()` — `null` outside an app's context            |
| `cyweb/EventBus`       | `useCyWebEvent(type, handler)`                                 |
| `cyweb/AppIdContext`   | `useAppContext()` — per-app context for plugin components      |
| `cyweb/ApiTypes`       | Re-exports all types from this package                         |

## Releasing a new API bundle (core developers)

The host implementation and this package are one public contract. Release them
from the same `development` commit after the runtime behavior, exported types,
tests, and documentation have been aligned.

**Pushing the tag publishes the package.** There is no separate confirmation
step and no manual `npm publish` any more — `.github/workflows/release-api-types.yml`
runs on an `api-types-v*` tag push and goes all the way to the registry. Read
step 4 before you tag anything.

1. **Align the contract.** Update the framework-agnostic implementation and
   hook wrappers in `src/app-api/`, the public declarations in
   `src/app-api/types/`, and the exports in `packages/api-types/src/index.ts`.
   Update `mf-declarations.d.ts` when a `cyweb/*` exposure changes. Add or update
   tests, `src/app-api/api_docs/`, the App API specifications, and an ADR when a
   design decision changes. Document breaking changes and consumer migrations.

2. **Prepare the release before merging.** Bump the version in this package and
   the root lockfile, and give the `CHANGELOG.md` entry a release date — the
   heading must read `## <version> (YYYY-MM-DD)`, not `(unpublished)`, or the
   release workflow refuses to publish. State which host build implements the
   release and where it is deployed; `apiVersion` does not yet carry that.
   Point the **App API Reference** link under [Documentation](#documentation)
   at the new release tag — the README ships in the tarball and cannot be
   changed afterwards. These changes belong in the same pull request as the API
   change.

   A unit test (`src/app-api/federation/apiTypesRelease.test.ts`) already checks
   that the version, the lockfile and the changelog agree, so a forgotten
   `npm install` fails on the pull request rather than at release time.

3. **Verify the bundle.** From the repository root:

   ```bash
   npm run lint
   npm run test:unit
   npm run build:api-types
   npm pack -w packages/api-types --ignore-scripts
   npm run verify:api-types-pack -- <tarball>
   npm run verify:api-types-consumer -- <tarball>
   ```

   `--ignore-scripts` on the pack is deliberate: `prepack` would rebuild what
   was just built, and its output on stdout breaks `npm pack --json`.

   The same checks run on every pull request as the `API Types Package` job, so
   this is a convenience rather than a gate.

4. **Rehearse, then merge and tag the exact merge commit.** Merge the pull
   request into `development`, fetch the updated branch, and identify that pull
   request's merge commit. Do not tag a later `development` HEAD that includes
   unrelated changes — and note that the workflow refuses to publish a commit
   that is not reachable from `origin/development`.

   Rehearse first. A dry run exercises every guard, the build, the packaging
   and the consumer type-check without touching the registry:

   ```bash
   gh workflow run release-api-types.yml --ref development -f dry_run=true
   gh run watch
   ```

   Then tag. Extract the notes from the commit being tagged rather than the
   working tree, and confirm the extraction before creating the tag — `npm run`
   writes its banner to stdout, and the right-hand side of a pipe runs even when
   the left-hand side fails:

   ```bash
   set -euo pipefail
   SHA=<MERGE_COMMIT_SHA>
   git fetch origin development
   # Read the version from the commit being tagged — the workflow's tag guard
   # compares the tag against exactly this value, so a literal here can only
   # go stale.
   VERSION="$(git show "$SHA:packages/api-types/package.json" \
     | node -pe "JSON.parse(require('fs').readFileSync(0,'utf8')).version")"
   NOTES="$(mktemp)"
   git show "$SHA:packages/api-types/CHANGELOG.md" \
     | npm run --silent changelog:section -- \
         --version "$VERSION" --file /dev/stdin --require-date >| "$NOTES"
   test -s "$NOTES"
   git tag -a --cleanup=whitespace "api-types-v$VERSION" "$SHA" -F "$NOTES"
   git push origin "refs/tags/api-types-v$VERSION"
   ```

   Three details in that block were each learned the hard way on the first
   beta.4 attempt:
   - **`mktemp`, not a fixed path.** A fixed `/tmp/notes.md` left over from an
     earlier run passed `test -s` and went into the tag, so the tag carried
     notes from a commit that was not the one being tagged.
   - **`>|`, not `>`.** `mktemp` creates the file, so under `noclobber` a plain
     `>` refuses to overwrite it. With `set -e` that aborts the script, which is
     the good outcome; in an interactive shell without it, the stale-file
     problem above is what you get instead. `>|` forces the write in both bash
     and zsh.
   - **`--cleanup=whitespace`.** `git tag -F` strips lines starting with `#` as
     comments by default, which deletes every Markdown heading from the notes.
     Verify with `git tag -l --format='%(contents)' api-types-v$VERSION` before
     pushing; it should show `### Added` and friends.

5. **The workflow publishes.** The tag push starts it; nothing else is needed.
   It re-checks the tag against `package.json`, the lockfile, the changelog
   date, the `repository` field provenance is validated against, that the
   commit is on `development`, and that `ci.yml` passed for that exact commit.
   Then it builds once, packs one tarball, verifies it, type-checks a consumer
   against it, publishes **that** tarball, and reads the registry back. npm
   processes a publish asynchronously — the version can take minutes to appear
   (beta.5 took over three) — so the read-back waits up to ten minutes for it.

   The active beta stream uses the `latest` dist-tag. That is a decision with an
   end: once `1.0.0` ships, `latest` means stable and prereleases move to
   `next`. See `docs/release-automation-design.md` §Dist-tag policy.

   **There are no npm credentials in this repository.** Publishing authority
   comes from a Trusted Publisher configured on npmjs.com, bound to this
   repository and to the workflow filename. **Renaming
   `release-api-types.yml` breaks publishing** until that configuration is
   updated to match. Check it with `npm trust list @cytoscape-web/api-types`.

6. **Verify.** The workflow run's job summary is the primary record — version,
   integrity, the dist-tag it resolves to, and the release notes. Independently:

   ```bash
   git ls-remote --tags origin "refs/tags/api-types-v$VERSION*"
   npm view @cytoscape-web/api-types dist-tags
   npm view "@cytoscape-web/api-types@$VERSION" \
     version dist.shasum dist.integrity
   ```

   The npm package page should show a **Provenance** panel linking back to the
   workflow run and the tagged commit.

7. **Tell the consumers.** Six files across `cytoscape-web-app-examples` and
   `cy-agent-bridge` pin this package. Their lockfiles hold the old version
   until someone regenerates them, so the breakage arrives on the next
   dependency refresh rather than immediately — which is a reprieve, not
   safety. Rehearse the migration against a local tarball **before** releasing,
   while the version number can still change.

### Why there is no GitHub Release

Releases here are tags, not GitHub Releases. Repository webhook `527149929` is
a Zenodo receiver subscribed to the `release` event with no tag filter, so
**any** GitHub Release published from this repository mints a new version of
the Cytoscape Web software DOI record (10.5281/zenodo.14775458). An api-types
release is not a release of the application and must not appear in that
citation record.

The notes live in the annotated tag (`git show api-types-v<version>`), in the
workflow run's job summary, and in the `CHANGELOG.md` shipped inside the npm
tarball. If a GitHub Release is ever genuinely required, deactivate hook
`527149929` first and reactivate it immediately afterwards.

### If something goes wrong

npm versions are immutable. If the published bundle is wrong, prepare and
release the next version; do not try to overwrite the existing version or move
its Git tag to different content.

If the publish succeeded but a later step failed, **do not delete or move the
tag**. Re-run the workflow against the existing tag:

```bash
gh workflow run release-api-types.yml --ref "api-types-v$VERSION" \
  -f dry_run=false -f dist_tag=latest
```

Pass the dist-tag the release was published under — `latest` for the current
beta stream. A dispatch that omits it gets `latest`, so a release published to
`next` would be verified against the wrong tag.

It compares the registry against the tarball it just built, including the
provenance commit, and resumes at verification instead of refusing.

The likeliest case is **Verify the registry** timing out right after **Publish
to npm** succeeded: npm accepted the package and has not finished processing
it. The step's error prints the re-run command. Wait until
`npm view "@cytoscape-web/api-types@$VERSION" version` answers and the
dist-tag resolves to it, then re-run. Re-running before that does not help: the
decision step reads a version npm has not finished processing as unpublished
and tries to publish it again.

## Documentation

- [App API Reference for `1.0.0-beta.5`](https://github.com/cytoscape/cytoscape-web/blob/api-types-v1.0.0-beta.5/src/app-api/api_docs/Api.md) — Every API, resource slot and event in this release, pinned to its tag ([`development`](https://github.com/cytoscape/cytoscape-web/blob/development/src/app-api/api_docs/Api.md) may document newer APIs)
- [App API Specification](https://github.com/cytoscape/cytoscape-web/blob/development/docs/design/module-federation/specifications/app-api-specification.md) — Design specification; it predates beta.4, so use the reference above for the current surface
- [Event Bus Specification](https://github.com/cytoscape/cytoscape-web/blob/development/docs/design/module-federation/specifications/event-bus-specification.md) — Event bus design and subscription patterns; the reference above lists the current events
- [ADR 0001 — ApiResult design](https://github.com/cytoscape/cytoscape-web/blob/development/docs/design/module-federation/adr/0001-api-result-discriminated-union.md) (error code/severity shape superseded by ADR 0005)
- [ADR 0002 — Public type re-export strategy](https://github.com/cytoscape/cytoscape-web/blob/development/docs/design/module-federation/adr/0002-public-type-reexport-strategy.md)
- [ADR 0003 — Framework-agnostic core layer](https://github.com/cytoscape/cytoscape-web/blob/development/docs/design/module-federation/adr/0003-framework-agnostic-core-layer.md)
- [ADR 0005 — Structured, severity-tagged error codes](https://github.com/cytoscape/cytoscape-web/blob/development/docs/design/module-federation/adr/0005-structured-error-codes.md)
- [ErrorCodes.md — Full error code reference](https://github.com/cytoscape/cytoscape-web/blob/development/src/app-api/api_docs/ErrorCodes.md)

## License

MIT
