// src/app-api/core/index.ts
// Assembles the domain API objects into the CyWebApi object.
// Assigned to window.CyWebApi in src/init.tsx.

import type { IdType } from '../../models/IdType'
import type { AnnotationApi } from './annotationApi'
import { annotationApi } from './annotationApi'
import type { ContextMenuApi } from './contextMenuApi'
import { contextMenuApi } from './contextMenuApi'
import type { ElementApi } from './elementApi'
import { elementApi } from './elementApi'
import type { ExportApi } from './exportApi'
import { exportApi } from './exportApi'
import type { LayoutApi } from './layoutApi'
import { layoutApi } from './layoutApi'
import type { NetworkApi } from './networkApi'
import { networkApi } from './networkApi'
import type { NodeGraphicsApi } from './nodeGraphicsApi'
import { nodeGraphicsApi } from './nodeGraphicsApi'
import type { PanelApi } from '../types/PanelTypes'
import { panelApi } from './panelApi'
import type { SelectionApi } from './selectionApi'
import { selectionApi } from './selectionApi'
import type { TableApi } from './tableApi'
import { tableApi } from './tableApi'
import { isReady, whenReadySignal } from './ready'
import { forNetwork, type ScopedCyWebApi } from './scopedApi'
import type { ViewportApi } from './viewportApi'
import { viewportApi } from './viewportApi'
import type { VisualStyleApi } from './visualStyleApi'
import { visualStyleApi } from './visualStyleApi'
import type { WorkspaceApi } from './workspaceApi'
import { workspaceApi } from './workspaceApi'

export interface CyWebApiType {
  element: ElementApi
  network: NetworkApi
  selection: SelectionApi
  viewport: ViewportApi
  table: TableApi
  visualStyle: VisualStyleApi
  layout: LayoutApi
  export: ExportApi
  workspace: WorkspaceApi
  contextMenu: ContextMenuApi
  /**
   * Register a per-node graphics render hook. Hook output is renderer-only and
   * is never exported to CX2 — Vizmapper custom graphics still are.
   */
  nodeGraphics: NodeGraphicsApi
  /**
   * Open one of the workspace's collapsible panes (left, right, bottom) and
   * select a tab inside it.
   */
  panel: PanelApi
  /**
   * Read and edit network annotations (the `__Annotations` network
   * attribute Cytoscape Desktop writes): CRUD, batches, z-order, canvas.
   */
  annotation: AnnotationApi
  /**
   * Return the network-scoped domains (element, table, selection,
   * viewport, visualStyle, export, plus `layout.applyLayout`) with
   * `networkId` pre-bound, so callers omit it on every call. Omit the
   * argument to target the workspace's current network, resolved at call
   * time.
   */
  forNetwork(networkId?: IdType): ScopedCyWebApi

  /** True once the app API and event bus are initialized. */
  isReady(): boolean

  /**
   * Resolves with the app API once it is ready (immediately if it already
   * is) — a promise wrapper around the one-shot `cywebapi:ready` event, so
   * consumers can `const api = await window.CyWebApi.whenReady()`.
   */
  whenReady(): Promise<CyWebApiType>
}

export const CyWebApi: CyWebApiType = {
  element: elementApi,
  network: networkApi,
  selection: selectionApi,
  viewport: viewportApi,
  table: tableApi,
  visualStyle: visualStyleApi,
  layout: layoutApi,
  export: exportApi,
  workspace: workspaceApi,
  contextMenu: contextMenuApi,
  nodeGraphics: nodeGraphicsApi,
  panel: panelApi,
  annotation: annotationApi,
  forNetwork,
  isReady,
  whenReady: () => whenReadySignal().then(() => CyWebApi),
}
