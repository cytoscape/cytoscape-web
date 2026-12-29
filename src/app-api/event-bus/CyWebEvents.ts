// src/app-api/event-bus/CyWebEvents.ts

import type { IdType } from '../../models/IdType'

/**
 * Map of all typed events dispatched by Cytoscape Web.
 * Keys are the CustomEvent type strings; values are the event detail shapes.
 */
export interface CyWebEvents {
  /** Fired when a new network is added to the workspace. */
  'network:created': { networkId: IdType }

  /** Fired when a network is removed from the workspace. */
  'network:deleted': { networkId: IdType }

  /**
   * Fired when nodes or edges are added to or removed from an existing
   * network. Not fired for network creation or deletion — see
   * network:created / network:deleted.
   */
  'network:changed': {
    networkId: IdType
    addedNodeIds: IdType[]
    removedNodeIds: IdType[]
    addedEdgeIds: IdType[]
    removedEdgeIds: IdType[]
  }

  /**
   * Fired when the active (current) network changes.
   * `previousId` is an empty string if no network was active before.
   */
  'network:switched': { networkId: IdType; previousId: IdType }

  /**
   * Fired once a network's data is readable through the API: its node and
   * edge tables and its view have all landed in the stores. Workspace
   * networks are loaded lazily the first time they become current after a
   * page reload, so `network:switched` can arrive before the tables exist
   * and a read made in that window fails with `APP1`. Read again on this
   * event. For a brand-new network it arrives once alongside
   * `network:created`. The first landing does not fire `data:changed`.
   */
  'network:loaded': { networkId: IdType }

  /** Fired when the selection state of the current network's view changes. */
  'selection:changed': {
    networkId: IdType
    selectedNodes: IdType[]
    selectedEdges: IdType[]
  }

  /** Fired immediately before a layout algorithm begins executing. */
  'layout:started': { networkId: IdType; algorithm: string }

  /** Fired when a layout algorithm has finished and node positions are updated. */
  'layout:completed': { networkId: IdType; algorithm: string }

  /**
   * Fired when what a network draws with changes, one event per visual
   * property: an edit of its style (styles are shared, so every network
   * using the style gets one), a bypass, or another style assigned.
   * `property` is the `VisualPropertyName` string (e.g., `'nodeBackgroundColor'`),
   * or the name of a style dependency (a key of `StyleDependencies`, e.g.
   * `'nodeSizeLocked'`), which `visualStyleApi.getDefault` does not take.
   */
  'style:changed': { networkId: IdType; property: string }

  /**
   * Fired when a network is assigned another style: the Styles dialog,
   * `visualStyleApi.assignStyle` / `applyVisualStyle`, an undone
   * assignment, or deleting the style it used (it moves to Minimal). One
   * event per assignment, ahead of the `style:changed` burst it causes.
   * Replaces `style:switched` (#1060).
   */
  'style:assigned': {
    networkId: IdType
    styleId: IdType
    previousStyleId: IdType
  }

  /**
   * Fired once per changed visual property or style dependency when a
   * style's content changes (see `style:changed` for `property`), whichever network the edit came through (or another tab, or a reset).
   * A rename is not reported here. Each network using the style also gets
   * `style:changed`.
   */
  'style:updated': { styleId: IdType; property: string }

  /** Fired when a style is added to the workspace. */
  'style:created': { styleId: IdType }

  /**
   * Fired when a style is deleted. `reassignedNetworkIds` are the workspace
   * networks that used it and now use Minimal (each also gets
   * `style:assigned`, before this event). Resetting the workspace deletes
   * every workspace style.
   */
  'style:deleted': { styleId: IdType; reassignedNetworkIds: IdType[] }

  /**
   * Fired when table data is written to a network's node or edge table.
   * `rowIds` is the set of node/edge IDs whose data changed in this write.
   * `addedColumns`/`removedColumns` carry schema changes: a column create
   * or delete appears there (a rename appears as one of each). Note that
   * column operations may ALSO report non-empty `rowIds` (e.g., default
   * values written to rows) — check the column fields first to
   * distinguish schema changes from plain row edits.
   */
  'data:changed': {
    networkId: IdType
    tableType: 'node' | 'edge'
    rowIds: IdType[]
    addedColumns: string[]
    removedColumns: string[]
  }

  /**
   * Fired when a network's annotations change: an app API write, an edit
   * on the canvas, or a list read again because the network summary's
   * `__Annotations` was replaced (an NDEx reload). `updatedIds` includes
   * annotations whose `z` was rewritten by a z-order or canvas move.
   * Not fired the first time a network's annotations are read.
   */
  'annotation:changed': {
    networkId: IdType
    addedIds: string[]
    updatedIds: string[]
    removedIds: string[]
  }
}

/**
 * WindowEventMap augmentation for TypeScript consumers.
 * Maps each CyWebEvents key to a typed CustomEvent so that
 * window.addEventListener overloads carry the correct detail type.
 */
export type CyWebEventMap = {
  [K in keyof CyWebEvents]: CustomEvent<CyWebEvents[K]>
}
