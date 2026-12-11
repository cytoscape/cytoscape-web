# Stores

## Overview

This directory defines the core application state stores used across features and hooks. Stores centralize domain and UI state (networks, views, tables, styles, credentials, layout, messages) and expose typed selectors and mutation APIs. They are the single source of truth; hooks orchestrate behavior on top.

## Architecture

Stores are organized by domain responsibility:

- App-level: `AppStore`, `UiStateStore`, `WorkspaceStore`, `MessageStore`
- Network domain: `NetworkStore`, `NetworkSummaryStore`, `ViewModelStore`, `UndoStore`, `AnnotationStore`
- Tables and filters: `TableStore`, `FilterStore`
- Rendering and layout: `RendererStore`, `RendererFunctionStore`, `LayoutStore`, `SharedStyleStore` (alias `VisualStyleStore`), `OpaqueAspectStore`
- Credentials: `CredentialStore`

Key characteristics:

- Encapsulated state with explicit mutations
- Derived selectors for computed values
- Cross-store coordination via hooks, not direct coupling
- Tested behavior for invariants and edge cases (see `*.spec.ts`)

## Behavior

### State Mutation

- Mutations are explicit and validated
- Guard clauses enforce invariants (e.g., selected IDs exist before assignment)
- Batched updates minimize re-renders where supported

### Derived State

- Selectors compute view models, filtered tables, and render-ready properties
- Memoization applied to avoid unnecessary computation

### Undo/Redo

- `UndoStore` coordinates reversible mutations across active domain stores
- Actions register inverse operations and metadata
- Hooks like `useUndoStack` provide the user-facing API

### Persistence and Integration

- Credential and NDEx-related stores mediate authentication and tokens
- UI and workspace stores persist layout and panel state for session continuity
- Renderer and style stores maintain consistent visualization state across reloads

### Immer Proxy Handling

All stores use Zustand with Immer middleware, which wraps state in Immer proxies. When persisting to IndexedDB, stores use the `toPlainObject` utility function (`src/data/db/serialization`) to convert Immer proxies to plain objects before database operations. This prevents serialization errors and ensures data integrity.

**Stores that persist to IndexedDB:**

- `AppStore` - App metadata and status
- `NetworkStore` - Network topology
- `NetworkSummaryStore` - Network summaries
- `OpaqueAspectStore` - Opaque aspect data
- `UiStateStore` - UI state and preferences
- `UndoStore` - Undo/redo stacks
- `WorkspaceStore` - Workspace configuration
- `FilterStore` - Subnetwork filter configurations and the FILTER tab's workspace filters (`workspaceFilters` table, see `docs/specifications/FILTER_SPECIFICATION.md`)
- `TableStore` - Table data (uses serialization)
- `ViewModelStore` - Network views (uses serialization)
- `SharedStyleStore` - Visual styles: the workspace style registry and each network's binding (`cyStyles`, `cyStyleBindings`; `VisualStyleStore` is an alias, see `docs/specifications/SHARED_VISUAL_STYLES.md`)

## Integration Points

- `hooks/*`: Primary consumers; orchestrate async flows and side effects
- `features/*`: Read-only selectors or hook-mediated mutations; features should not bypass hooks for complex flows
- `api/*`: Service results are normalized then committed to stores
- `hooks/navigation/*`: URL decode/encode applied to/from store state

## Design Decisions

### Single Source of Truth

- Stores own domain state; components remain stateless where possible

### Clear Boundaries

- Domain-specific stores keep responsibilities narrow and composable
- Cross-cutting concerns handled by hooks or coordinator utilities

### Testability

- Rich set of `*.spec.ts` files validate invariants and behavior
- Deterministic updates and pure selectors facilitate testing

## Store Index

- `AppStore`: App-wide flags/config and environment
- `UiStateStore`: Panel visibility, sizing, and UI configuration
- `WorkspaceStore`: Active workspace context and composition
- `NetworkStore`: Networks, current network ID, and core graph entities
- `NetworkSummaryStore`: Summary metadata and listings
- `ViewModelStore`: View-layer models (selection, camera, decorators)
- `TableStore`: Node/edge table state, sorting, paging, selection
- `FilterStore`: Filter definitions and active filters
- `RendererStore`: Renderer settings and runtime parameters
- `RendererFunctionStore`: Custom renderer function registry
- `LayoutStore`: Layout algorithm parameters and results
- `SharedStyleStore` (also imported as `VisualStyleStore`): the style registry, which style each network uses, its bypasses, and each network's effective style in `visualStyles`
- `OpaqueAspectStore`: Non-core aspects attached to networks
- `AnnotationStore`: Typed network annotations (`src/models/AnnotationModel`). Not persisted itself: every change writes the `__Annotations` summary property, which `NetworkSummaryStore` persists. A list is read from the summary again whenever that property changes elsewhere. A network with no summary (an HCX subnetwork) gets its list through `load`; a change to such a network is held the same way until a summary appears (the App API rejects that write with `ANNOTATIONS_READ_ONLY`). Deleting a network calls `remove`, and emptying the workspace `removeAll`, from `deleteNetworkOrchestrator.ts`. It also holds the selected annotation uuids per network (`selected`), the pending create (`creating`: a type, an arrow's source once chosen, and `missed` after an arrow's first click landed on no annotation), each type's last-used style (`lastStyles`, inherited by the next new annotation), whether the properties editor is open (`propertiesOpen`), and a per-network `arrowNodes` map (`arrow uuid -> node id`, lazily resolved against `NetworkView` positions and set directly on arrow creation); none is persisted. `ViewModelStore.updateNodePositions` and `setNodePosition` call `retargetNodeArrows` so node-target arrows update their saved `targetNode` coordinates without posting an undo entry. `setSelected` sets `propertiesOpen` to false when the new selection is not exactly one annotation, so a later single selection does not reopen the editor. `replace` writes a whole `__Annotations` snapshot back, for undo and redo of canvas edits (`src/data/edit/annotationEdits.ts`, undo command `SET_ANNOTATIONS`).
- `UndoStore`: Undo/redo stacks and commands
- `CredentialStore`: Auth tokens and credentials
- `MessageStore`: User-facing messages and notifications
- `TableScrollStore`: Short-lived request for the Table Browser to scroll a column into view (not persisted)

## Future Improvements

- Consolidate shared selector patterns into utilities
- Strengthen typing for cross-store references and IDs
- Expand undoable operations coverage
- Formalize persistence boundaries and versioning for stored state
