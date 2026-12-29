// src/app-api/event-bus/initEventBus.ts
// Internal — never exposed via Module Federation.
// Sets up Zustand subscriptions that bridge store mutations to window CustomEvents.

import { useAnnotationStore } from '../../data/hooks/stores/AnnotationStore'
import { useNetworkStore } from '../../data/hooks/stores/NetworkStore'
import { useTableStore } from '../../data/hooks/stores/TableStore'
import { useViewModelStore } from '../../data/hooks/stores/ViewModelStore'
import {
  getStyleDependencies,
  useVisualStyleStore,
} from '../../data/hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '../../data/hooks/stores/WorkspaceStore'
import type { Annotation } from '../../models/AnnotationModel'
import { IdType } from '../../models/IdType'
import { Network } from '../../models/NetworkModel'
import { Table } from '../../models/TableModel'
import { detectChangedRowIds } from '../../models/TableModel/impl/tableDiff'
import { NetworkView } from '../../models/ViewModel'
import { isSameValue } from '../../models/VisualStyleModel/impl/sharedStyleImpl'
import { STYLE_DEPENDENCY_NAMES } from '../../models/VisualStyleModel/impl/styleDependenciesImpl'
import {
  StyleDependencies,
  StyleDependencyName,
} from '../../models/VisualStyleModel/StyleDependencies'
import { VisualPropertyName } from '../../models/VisualStyleModel/VisualPropertyName'
import { CyWebEvents } from './CyWebEvents'
import { dispatchCyWebEvent } from './dispatchCyWebEvent'

// ── Private helpers ───────────────────────────────────────────────────────────

/**
 * Compares two selection snapshots by value.
 * Prevents spurious selection:changed events when the store creates a new
 * array object with identical contents (e.g., re-clicking the same node).
 */
function selectionEqual(
  a: { networkId: IdType; selectedNodes: IdType[]; selectedEdges: IdType[] },
  b: { networkId: IdType; selectedNodes: IdType[]; selectedEdges: IdType[] },
): boolean {
  if (a.networkId !== b.networkId) return false
  if (a.selectedNodes.length !== b.selectedNodes.length) return false
  if (a.selectedEdges.length !== b.selectedEdges.length) return false
  for (let i = 0; i < a.selectedNodes.length; i++) {
    if (a.selectedNodes[i] !== b.selectedNodes[i]) return false
  }
  for (let i = 0; i < a.selectedEdges.length; i++) {
    if (a.selectedEdges[i] !== b.selectedEdges[i]) return false
  }
  return true
}

/**
 * Returns the column names added and removed between two table snapshots
 * so apps can distinguish schema changes from row edits. A rename appears
 * as one added and one removed name.
 */
function detectColumnChanges(
  curr: Table,
  prev: Table,
): { addedColumns: string[]; removedColumns: string[] } {
  const currNames = new Set(curr.columns.map((c) => c.name))
  const prevNames = new Set(prev.columns.map((c) => c.name))
  return {
    addedColumns: [...currNames].filter((name) => !prevNames.has(name)),
    removedColumns: [...prevNames].filter((name) => !currNames.has(name)),
  }
}

/** Returns element IDs present in curr but not prev, and vice versa */
function diffElementIds(
  curr: Set<IdType>,
  prev: Set<IdType>,
): { added: IdType[]; removed: IdType[] } {
  return {
    added: [...curr].filter((id) => !prev.has(id)),
    removed: [...prev].filter((id) => !curr.has(id)),
  }
}

/** Node and edge IDs of a network at one point in time */
interface TopologySnapshot {
  nodes: Set<IdType>
  edges: Set<IdType>
}

/**
 * Copies the current membership of a network out of the live cytoscape store.
 *
 * Network.nodes / .edges are getters over the backing cytoscape instance, so
 * they always report the present state — they must be copied at read time to
 * be usable as a "before" value later.
 */
function snapshotTopology(network: Network): TopologySnapshot {
  return {
    nodes: new Set(network.nodes.map((node) => node.id)),
    edges: new Set(network.edges.map((edge) => edge.id)),
  }
}

/**
 * A network is loaded — readable through tableApi, elementApi and
 * viewportApi — once both its tables and at least one view are in the
 * stores. The two land in either order: WorkspaceEditor adds tables first,
 * cross-tab hydration adds the view first.
 */
function isNetworkLoaded(
  networkId: IdType,
  tables: Record<IdType, unknown>,
  viewModels: Record<IdType, NetworkView[] | undefined>,
): boolean {
  return (
    tables[networkId] !== undefined && (viewModels[networkId]?.length ?? 0) > 0
  )
}

/**
 * Annotation uuids added, removed and changed between two lists of one
 * network. Uuids compare without case (AR1). An annotation changed when the
 * strings its uuid serializes to did; an imported list may repeat a uuid
 * (AW15), so each uuid keys all of its strings in list order.
 */
function diffAnnotations(
  curr: readonly Annotation[],
  prev: readonly Annotation[],
): { addedIds: string[]; updatedIds: string[]; removedIds: string[] } {
  const group = (list: readonly Annotation[]): Map<string, string[]> => {
    const byKey = new Map<string, string[]>()
    for (const a of list) {
      const key = a.uuid.toLowerCase()
      const raws = byKey.get(key)
      if (raws === undefined) {
        byKey.set(key, [a.raw])
      } else {
        raws.push(a.raw)
      }
    }
    return byKey
  }
  const before = group(prev)
  const after = group(curr)
  const same = (x: string[], y: string[]): boolean =>
    x.length === y.length && x.every((raw, i) => raw === y[i])
  // Each matching uuid once, spelled as its first occurrence in `list`.
  const firstOf = (
    list: readonly Annotation[],
    keep: (key: string) => boolean,
  ): string[] => {
    const seen = new Set<string>()
    const ids: string[] = []
    for (const a of list) {
      const key = a.uuid.toLowerCase()
      if (!seen.has(key) && keep(key)) {
        ids.push(a.uuid)
      }
      seen.add(key)
    }
    return ids
  }
  return {
    addedIds: firstOf(curr, (k) => !before.has(k)),
    updatedIds: firstOf(
      curr,
      (k) => before.has(k) && !same(before.get(k)!, after.get(k)!),
    ),
    removedIds: firstOf(prev, (k) => !after.has(k)),
  }
}

// ── Public init function ──────────────────────────────────────────────────────

/**
 * Wires Zustand store subscriptions to window CustomEvents.
 * Must be called once, after store hydration, in src/features/AppShell.tsx.
 *
 * layout:started and layout:completed are NOT set up here — they are
 * dispatched directly from core/layoutApi.ts via dispatchCyWebEvent.
 */
export function initEventBus(): void {
  // --- network:created / network:deleted ---
  useWorkspaceStore.subscribe(
    (state) => state.workspace.networkIds,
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

  // --- network:switched ---
  useWorkspaceStore.subscribe(
    (state) => state.workspace.currentNetworkId,
    (networkId, previousId) => {
      if (networkId !== previousId) {
        dispatchCyWebEvent('network:switched', { networkId, previousId })
      }
    },
  )

  // --- selection:changed ---
  // Watches the primary view for the current network. Uses selectionEqual to
  // avoid spurious events when the store creates a new array with the same
  // contents (e.g., re-clicking an already-selected node).
  useViewModelStore.subscribe(
    (state) => {
      const networkId = useWorkspaceStore.getState().workspace.currentNetworkId
      const views = state.viewModels[networkId]
      const view = views?.[0]
      return {
        networkId,
        selectedNodes: view?.selectedNodes ?? [],
        selectedEdges: view?.selectedEdges ?? [],
      }
    },
    ({ networkId, selectedNodes, selectedEdges }) => {
      dispatchCyWebEvent('selection:changed', {
        networkId,
        selectedNodes,
        selectedEdges,
      })
    },
    { equalityFn: selectionEqual },
  )

  // --- style:created / style:updated / style:assigned / style:changed /
  //     style:deleted ---
  // VisualStyleStore does not use subscribeWithSelector, so we use the
  // basic two-argument subscribe form (state, prevState). All five come from
  // one callback so their order within one store update is fixed: a style
  // exists (created) and has its content (updated) before a network is
  // assigned to it; the coarse assignment signal arrives before the
  // per-property burst it causes; and deleted comes last, after its networks
  // were reassigned (#1060).
  //
  // Listeners run synchronously, so one can change the store while an
  // update's events are still being dispatched (a style:created listener that
  // deletes the style). The store notifies this subscription again at once,
  // with the newer state; reporting it there would put its events before the
  // rest of the first update's, and the last style:assigned a consumer saw
  // could name the deleted style. Such updates are queued and reported after
  // the one in progress, in the order they happened (review on #1067).
  type StyleState = ReturnType<typeof useVisualStyleStore.getState>
  const emitStyleEvents = (curr: StyleState, prev: StyleState): void => {
    const own = <T>(record: Record<IdType, T>, key: IdType): T | undefined =>
      Object.prototype.hasOwnProperty.call(record, key)
        ? record[key]
        : undefined

    const changedDependencies = (
      before: StyleDependencies,
      after: StyleDependencies,
    ): StyleDependencyName[] =>
      before === after
        ? []
        : STYLE_DEPENDENCY_NAMES.filter((name) => before[name] !== after[name])

    // A style added to the registry. The built-ins exist from the start.
    for (const styleId of Object.keys(curr.styles) as IdType[]) {
      if (own(prev.styles, styleId) === undefined) {
        dispatchCyWebEvent('style:created', { styleId })
      }
    }

    // A style whose content changed: once per property, whichever network
    // (or tab) the edit came through. Compared by value: a workspace reset
    // rebuilds the built-ins as new objects with the same content. A rename
    // changes no property and is not reported.
    for (const styleId of Object.keys(curr.styles) as IdType[]) {
      const style = curr.styles[styleId]
      const prevStyle = own(prev.styles, styleId)
      if (
        prevStyle === undefined ||
        prevStyle === style ||
        (prevStyle.visualStyle === style.visualStyle &&
          prevStyle.dependencies === style.dependencies)
      ) {
        continue
      }
      for (const property of Object.keys(
        style.visualStyle,
      ) as VisualPropertyName[]) {
        const now = style.visualStyle[property]
        const before = prevStyle.visualStyle[property]
        if (now !== before && !isSameValue(now, before)) {
          dispatchCyWebEvent('style:updated', { styleId, property })
        }
      }
      for (const property of changedDependencies(
        prevStyle.dependencies,
        style.dependencies,
      )) {
        dispatchCyWebEvent('style:updated', { styleId, property })
      }
    }

    // A style assignment replaces what a network draws with wholesale, so
    // the loop after it reports one style:changed per differing property,
    // with nothing saying they are one operation. This is that signal.
    for (const networkId of Object.keys(curr.bindings) as IdType[]) {
      const styleId = curr.bindings[networkId]?.styleId
      const previousStyleId = own(prev.bindings, networkId)?.styleId
      // A network's first binding (network just registered) is covered by
      // network:created
      if (previousStyleId === undefined || styleId === undefined) continue
      if (styleId === previousStyleId) continue
      dispatchCyWebEvent('style:assigned', {
        networkId,
        styleId,
        previousStyleId,
      })
    }

    for (const networkId of Object.keys(curr.visualStyles) as IdType[]) {
      const style = curr.visualStyles[networkId]
      const prevStyle = prev.visualStyles[networkId]
      // A brand-new style (network just created) is covered by network:created
      if (prevStyle === undefined) continue
      if (prevStyle !== style) {
        for (const property of Object.keys(style) as VisualPropertyName[]) {
          if (style[property] !== prevStyle[property]) {
            dispatchCyWebEvent('style:changed', { networkId, property })
          }
        }
      }
      // Not in the effective style: its object is the same after such an edit
      for (const property of changedDependencies(
        getStyleDependencies(prev, networkId),
        getStyleDependencies(curr, networkId),
      )) {
        dispatchCyWebEvent('style:changed', { networkId, property })
      }
    }

    // A style removed from the registry, with the workspace networks that
    // used it and now use another style (Minimal)
    const workspaceIds = new Set(
      useWorkspaceStore.getState().workspace.networkIds,
    )
    for (const styleId of Object.keys(prev.styles) as IdType[]) {
      if (own(curr.styles, styleId) !== undefined) continue
      const reassignedNetworkIds = Object.values(prev.bindings)
        .filter(
          (binding) =>
            binding.styleId === styleId &&
            workspaceIds.has(binding.networkId) &&
            own(curr.bindings, binding.networkId) !== undefined,
        )
        .map((binding) => binding.networkId)
      dispatchCyWebEvent('style:deleted', { styleId, reassignedNetworkIds })
    }
  }
  let emittingStyleEvents = false
  const queuedStyleUpdates: Array<[StyleState, StyleState]> = []
  useVisualStyleStore.subscribe((curr, prev) => {
    queuedStyleUpdates.push([curr, prev])
    if (emittingStyleEvents) return
    emittingStyleEvents = true
    try {
      for (
        let update = queuedStyleUpdates.shift();
        update !== undefined;
        update = queuedStyleUpdates.shift()
      ) {
        emitStyleEvents(update[0], update[1])
      }
    } finally {
      emittingStyleEvents = false
      queuedStyleUpdates.length = 0
    }
  })

  // --- network:changed ---
  // Fires when nodes/edges are added to or removed from an existing
  // network. Creation and deletion are excluded — network:created and
  // network:deleted (workspace subscriptions above) cover those.
  //
  // Networks are cytoscape-backed and mutate in place, so neither the Network
  // object nor the networks Map changes identity on a topology edit, and
  // neither can be diffed against its own past self. The subscription
  // therefore watches topologyVersions (which the store bumps on every
  // topology mutation) and diffs against snapshots kept here.
  const topologySnapshots = new Map<IdType, TopologySnapshot>()
  for (const [networkId, network] of useNetworkStore.getState().networks) {
    topologySnapshots.set(networkId, snapshotTopology(network))
  }
  useNetworkStore.subscribe(
    (state) => state.topologyVersions,
    (curr, prev) => {
      // Bookkeeping first, dispatch second. Store subscribers and window event
      // listeners both run synchronously, so a listener that mutates the
      // network store re-enters this callback from inside the dispatch. While
      // that nested call runs, `curr` and `networks` here are already stale —
      // acting on them afterwards would clobber the snapshots the nested call
      // just recorded. Nothing below touches the store until the loop, the
      // cleanup, and every snapshot write are final.
      const pending: Array<CyWebEvents['network:changed']> = []
      const { networks } = useNetworkStore.getState()

      for (const [networkId, version] of curr) {
        if (prev.get(networkId) === version) continue
        const network = networks.get(networkId)
        if (network === undefined) continue

        const snapshot = snapshotTopology(network)
        const prevSnapshot = topologySnapshots.get(networkId)
        topologySnapshots.set(networkId, snapshot)
        // First sighting of this network: it was just added to the store, and
        // network:created covers that. Nothing to diff against yet.
        if (prevSnapshot === undefined) continue

        const nodeDiff = diffElementIds(snapshot.nodes, prevSnapshot.nodes)
        const edgeDiff = diffElementIds(snapshot.edges, prevSnapshot.edges)
        if (
          nodeDiff.added.length === 0 &&
          nodeDiff.removed.length === 0 &&
          edgeDiff.added.length === 0 &&
          edgeDiff.removed.length === 0
        ) {
          continue
        }
        pending.push({
          networkId,
          addedNodeIds: nodeDiff.added,
          removedNodeIds: nodeDiff.removed,
          addedEdgeIds: edgeDiff.added,
          removedEdgeIds: edgeDiff.removed,
        })
      }

      // Drop snapshots of networks that left the store. A retained snapshot
      // would be diffed against a later network reusing the same id.
      for (const networkId of topologySnapshots.keys()) {
        if (!curr.has(networkId)) topologySnapshots.delete(networkId)
      }

      for (const detail of pending) {
        dispatchCyWebEvent('network:changed', detail)
      }
    },
  )

  // --- data:changed ---
  useTableStore.subscribe(
    (state) => state.tables,
    (curr, prev) => {
      for (const networkId of Object.keys(curr) as IdType[]) {
        const tables = curr[networkId]
        const prevTables = prev[networkId]
        // First landing of this network's tables: that is a load, not an
        // edit, and network:loaded (below) covers it.
        if (prevTables === undefined) continue
        const tableTypes = ['node', 'edge'] as const
        for (const tableType of tableTypes) {
          const currTable =
            tableType === 'node' ? tables.nodeTable : tables.edgeTable
          const prevTable =
            tableType === 'node' ? prevTables.nodeTable : prevTables.edgeTable
          if (currTable === prevTable) continue
          const rowIds = detectChangedRowIds(currTable, prevTable)
          const { addedColumns, removedColumns } = detectColumnChanges(
            currTable,
            prevTable,
          )
          dispatchCyWebEvent('data:changed', {
            networkId,
            tableType,
            rowIds,
            addedColumns,
            removedColumns,
          })
        }
      }
    },
  )

  // --- network:loaded ---
  // Workspace networks are loaded lazily: after a page reload only the
  // summaries are in the stores, and a network's tables and view land the
  // first time it becomes current (WorkspaceEditor.loadCurrentNetworkById).
  // network:switched fires as soon as currentNetworkId changes, before that
  // async load resolves, so an app that reads the tables on the switch gets
  // APP1 and nothing else tells it to look again. This is that signal.
  //
  // "Loaded" means tables AND a view are present, in whichever order they
  // arrive, so both stores are watched and each check reads the other store.
  // The set is seeded with what is already in the stores at init so that
  // nothing hydrated before initEventBus() ran (URL imports during boot)
  // fires later just because another network's tables changed.
  const loadedNetworks = new Set<IdType>()
  const checkLoaded = (): void => {
    const { tables } = useTableStore.getState()
    const { viewModels } = useViewModelStore.getState()
    const pending: IdType[] = []
    for (const networkId of Object.keys(tables) as IdType[]) {
      if (loadedNetworks.has(networkId)) continue
      if (!isNetworkLoaded(networkId, tables, viewModels)) continue
      loadedNetworks.add(networkId)
      pending.push(networkId)
    }
    // A deleted network leaves the set so the same id loaded again (a
    // cross-tab re-add, or an undone delete) fires again.
    for (const networkId of loadedNetworks) {
      if (tables[networkId] === undefined) loadedNetworks.delete(networkId)
    }
    // Bookkeeping before dispatch: a listener that loads or deletes a network
    // re-enters this callback synchronously.
    for (const networkId of pending) {
      dispatchCyWebEvent('network:loaded', { networkId })
    }
  }
  const seedTables = useTableStore.getState().tables
  const seedViews = useViewModelStore.getState().viewModels
  for (const networkId of Object.keys(seedTables) as IdType[]) {
    if (isNetworkLoaded(networkId, seedTables, seedViews)) {
      loadedNetworks.add(networkId)
    }
  }
  useTableStore.subscribe((state) => state.tables, checkLoaded)
  useViewModelStore.subscribe((state) => state.viewModels, checkLoaded)

  // --- annotation:changed ---
  // AnnotationStore has no subscribeWithSelector; compare each network's
  // list by reference. A list's first read (prev undefined) and its removal
  // from memory (curr undefined) are not changes to the annotations.
  useAnnotationStore.subscribe((curr, prev) => {
    if (curr.annotations === prev.annotations) return
    for (const networkId of Object.keys(curr.annotations) as IdType[]) {
      const list = curr.annotations[networkId]
      const before = prev.annotations[networkId]
      if (before === undefined || before === list) continue
      const diff = diffAnnotations(list, before)
      if (
        diff.addedIds.length + diff.updatedIds.length + diff.removedIds.length >
        0
      ) {
        dispatchCyWebEvent('annotation:changed', { networkId, ...diff })
      }
    }
  })
}
