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
   * Fired when a visual style property changes on any network.
   * `property` is the `VisualPropertyName` string (e.g., `'NODE_BACKGROUND_COLOR'`).
   */
  'style:changed': { networkId: IdType; property: string }

  /**
   * Fired when a network's ACTIVE named style changes — the Vizmapper's
   * style picker, `visualStyleApi.applyVisualStyle`, an undone switch, or
   * deleting the active style. One event per switch, ahead of the
   * `style:changed` burst the replacement causes.
   */
  'style:switched': {
    networkId: IdType
    styleId: IdType
    previousStyleId: IdType
  }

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
