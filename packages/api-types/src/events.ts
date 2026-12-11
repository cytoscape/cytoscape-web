// packages/api-types/src/events.ts

import type { IdType } from '../../../src/app-api/types'

/**
 * Map of all typed events dispatched by Cytoscape Web.
 * Keys are the CustomEvent type strings; values are the event detail shapes.
 *
 * Vanilla JS consumers use `window.addEventListener` with these keys.
 * React consumers use the `useCyWebEvent` hook from `cyweb/EventBus`.
 *
 * When `@cytoscape-web/api-types` is added to tsconfig `types`, all
 * `window.addEventListener` overloads carry the correct detail type.
 */
export interface CyWebEvents {
  /**
   * Fired once when the Cytoscape Web App API is fully initialized
   * and `window.CyWebApi` is ready to use. Subscribe to this event
   * before accessing `window.CyWebApi`.
   */
  'cywebapi:ready': Record<string, never>

  /** Fired when a new network is added to the workspace. */
  'network:created': { networkId: IdType }

  /** Fired when a network is removed from the workspace. */
  'network:deleted': { networkId: IdType }

  /**
   * Fired when nodes or edges are added to or removed from an existing
   * network (not for network creation or deletion).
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
   * edge tables and its view have all landed in the host's stores.
   * Workspace networks are loaded lazily the first time they become current
   * after a page reload, so `network:switched` can arrive before the tables
   * exist and a `tableApi` / `elementApi` read made in that window fails
   * with `APP1`. Read again on this event. For a brand-new network it
   * arrives once alongside `network:created`. The first landing does not
   * fire `data:changed`.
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
   * `property` is the `VisualPropertyName` string (e.g., `'nodeBackgroundColor'`).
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
   * Fired once per changed visual property when a style's content changes,
   * whichever network the edit came through (or another tab, or a reset).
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
   * `addedColumns`/`removedColumns` carry schema changes (a rename appears
   * as one of each); check them first to distinguish column operations
   * from plain row edits, since column operations may also report rowIds.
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
 * Mapped type used to augment `WindowEventMap`.
 * Maps each `CyWebEvents` key to a `CustomEvent` with the correct detail type
 * so that `window.addEventListener` overloads carry full type information.
 */
export type CyWebEventMap = {
  [K in keyof CyWebEvents]: CustomEvent<CyWebEvents[K]>
}
