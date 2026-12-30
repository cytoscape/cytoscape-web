import { useCallback, useContext } from 'react'

import {
  buildEdgeStoreActions,
  buildNodeStoreActions,
} from '../../app-api/core/elementApi'
import { markNetworkModified } from '../../app-api/core/undo'
import { AppConfigContext } from '../../AppConfigContext'
import {
  replayAnnotationSnapshot,
  summaryKeepingAnnotations,
} from '../edit/annotationEdits'
import {
  detachArrowsFromNodes,
  reattachArrowsToNodes,
} from '../edit/nodeArrowTargets'
import { logHistory } from '../../debug'
import {
  Edge,
  EdgeView,
  IdType,
  NodeView,
  TableType,
  ValueType,
} from '../../models'
import {
  createEdgesCore,
  type CreateEdgesParams,
  createNodesCore,
  type CreateNodesParams,
  deleteEdgesCore,
  deleteNodesCore,
  type EdgeOperationStoreActions,
  type NodeOperationStoreActions,
} from '../../models/CyNetworkModel'
import { DEFAULT_RENDERER_ID } from '../../models/RendererModel/impl/defaultRenderer'
import { UndoCommandType } from '../../models/StoreModel/UndoStoreModel'
import ViewModelFn from '../../models/ViewModel'
import { isStyleDependencyName } from '../../models/VisualStyleModel/impl/styleDependenciesImpl'
import { VisualPropertyName } from '../../models/VisualStyleModel/VisualPropertyName'
import {
  redoHideElements,
  redoShowAllElements,
  undoHideElements,
  undoShowAllElements,
} from '../select/visibilityEdits'
import {
  dropColumnEntries,
  dropColumnEntry,
  renameStoredColumnEntry,
  restoreDeletedColumnEntries,
  restoreDeletedColumnEntry,
} from '../tableDisplay/columnConfiguration'
import {
  cascadeColumnMappings,
  findColumnMappingUndo,
  restoreColumnMappings,
  withColumnMappingRecord,
} from '../tableDisplay/columnMappingUndo'
import { useNetworkStore } from './stores/NetworkStore'
import { useNetworkSummaryStore } from './stores/NetworkSummaryStore'
import { useRendererFunctionStore } from './stores/RendererFunctionStore'
import { useTableStore } from './stores/TableStore'
import { useUiStateStore } from './stores/UiStateStore'
import { useUndoStore } from './stores/UndoStore'
import { useViewModelStore } from './stores/ViewModelStore'
import { isStyleLoaded, useVisualStyleStore } from './stores/VisualStyleStore'
import { useWorkspaceStore } from './stores/WorkspaceStore'

/**
 * Replay SET_STYLE_DEPENDENCY: `[networkId, dependency name, boolean]`. The
 * params come from a stored stack, and the store ignores a value it cannot use,
 * and any edit while the network's style has not arrived from another tab:
 * without the throws, the edit would count as replayed.
 */
const replayStyleDependency = (params: any[]): void => {
  const [networkId, name, value] = params
  if (!isStyleDependencyName(name) || typeof value !== 'boolean') {
    throw new Error('Malformed SET_STYLE_DEPENDENCY params')
  }
  const store = useVisualStyleStore.getState()
  if (!isStyleLoaded(store, networkId)) {
    throw new Error(`The style of network ${networkId} is not loaded`)
  }
  store.setStyleDependencies(networkId, { [name]: value })
}

export const useUndoStack = () => {
  const updateNetworkSummary = useNetworkSummaryStore((state) => state.update)
  const setCellValue = useTableStore((state) => state.setValue)
  const setUndoStack = useUndoStore((state) => state.setUndoStack)
  const setRedoStack = useUndoStore((state) => state.setRedoStack)
  const setDefault = useVisualStyleStore((state) => state.setDefault)
  const updateNodePositions = useViewModelStore(
    (state) => state.updateNodePositions,
  )

  const addNodeViews = useViewModelStore((state) => state.addNodeViews)
  const addEdgeViews = useViewModelStore((state) => state.addEdgeViews)

  // Store actions for delete operations
  const deleteNodesFromNetwork = useNetworkStore((state) => state.deleteNodes)
  const deleteEdgesFromNetwork = useNetworkStore((state) => state.deleteEdges)
  const deleteRows = useTableStore((state) => state.deleteRows)
  const deleteViewObjects = useViewModelStore((state) => state.deleteObjects)

  // Store actions for create operations
  const addNode = useNetworkStore((state) => state.addNode)
  const addEdge = useNetworkStore((state) => state.addEdge)
  const addNodeView = useViewModelStore((state) => state.addNodeView)
  const addEdgeView = useViewModelStore((state) => state.addEdgeView)
  const networks = useNetworkStore((state) => state.networks)
  const tables = useTableStore((state) => state.tables)
  const viewModels = useViewModelStore((state) => state.viewModels)
  const visualStyles = useVisualStyleStore((state) => state.visualStyles)

  const setDiscreteMappingValue = useVisualStyleStore(
    (state) => state.setDiscreteMappingValue,
  )
  const deleteDiscreteMappingValue = useVisualStyleStore(
    (state) => state.deleteDiscreteMappingValue,
  )
  const setBypassMap = useVisualStyleStore((state) => state.setBypassMap)
  const setBypass = useVisualStyleStore((state) => state.setBypass)
  const deleteBypass = useVisualStyleStore((state) => state.deleteBypass)

  const setMapping = useVisualStyleStore((state) => state.setMapping)
  const createMapping = useVisualStyleStore((state) => state.createMapping)
  const assignStyle = useVisualStyleStore((state) => state.assignStyle)
  const setTable = useTableStore((state) => state.setTable)
  const setColumnName = useTableStore((state) => state.setColumnName)
  const addEdges = useNetworkStore((state) => state.addEdges)
  const editRows = useTableStore((state) => state.editRows)
  const deleteColumn = useTableStore((state) => state.deleteColumn)
  const addNodesAndEdges = useNetworkStore((state) => state.addNodesAndEdges)
  const setValues = useTableStore((state) => state.setValues)
  const { undoStackSize } = useContext(AppConfigContext)

  // ID of the network on focus (can be different from the main network)
  const activeNetworkViewId: IdType = useUiStateStore(
    (state) => state.ui.activeNetworkView,
  )
  const currentNetworkId: IdType = useWorkspaceStore(
    (state) => state.workspace.currentNetworkId,
  )

  const targetNetworkId: IdType =
    activeNetworkViewId === '' ? currentNetworkId : activeNetworkViewId

  const undoRedoStack = useUndoStore(
    (state) => state.undoRedoStacks[targetNetworkId],
  ) ?? { undoStack: [], redoStack: [] }

  const undoStack = undoRedoStack.undoStack

  /**
   * Replay a style assignment (recorded as ASSIGN_STYLE: `[networkId,
   * styleId]`), failing loudly when the target style is gone.
   *
   * assignStyle() only logs a warning and no-ops on an unknown style. Returning
   * quietly would let the framework move the edit onto the redo stack as though
   * it had worked, and every older edit in the stack would then be replayed
   * against whichever style happened to be assigned. Throwing routes into the
   * command runner's catch, which logs and discards the edit (REVIEW.md B5).
   */
  const assignStyleOrThrow = useCallback(
    (networkId: IdType, styleId: IdType) => {
      if (assignStyle(networkId, styleId)) {
        return
      }
      // assignStyle also returns false for a no-op — the network already uses
      // that style. That is the state the edit asked for, so treating it as a
      // failure discarded a perfectly replayable edit (and, with it, every
      // older edit behind it in the stack).
      const { bindings } = useVisualStyleStore.getState()
      if (
        Object.prototype.hasOwnProperty.call(bindings, networkId) &&
        bindings[networkId].styleId === styleId
      ) {
        return
      }
      throw new Error(`Cannot assign style ${styleId} to network ${networkId}`)
    },
    [assignStyle],
  )

  /**
   * Replay a node move. Params are `[networkId, Map<nodeId, position>]`, one
   * entry for every node a drag moved (#870). Stacks persisted before #870
   * hold one edit per node, `[networkId, nodeId, position]`; those still
   * replay. Persisted params come back from IndexedDB unchecked, so a
   * malformed edit throws, and the command runner discards it.
   */
  const replayMoveNodes = useCallback(
    (params: any[]) => {
      const [networkId, positionsOrNodeId, legacyPosition] = params
      const positions: unknown =
        typeof positionsOrNodeId === 'string'
          ? new Map([[positionsOrNodeId, legacyPosition]])
          : positionsOrNodeId
      if (
        typeof networkId !== 'string' ||
        !(positions instanceof Map) ||
        ![...positions.values()].every(ViewModelFn.isNodePosition)
      ) {
        throw new Error('Malformed MOVE_NODES params')
      }
      updateNodePositions(networkId, positions)
    },
    [updateNodePositions],
  )

  const postEdit = useCallback(
    (
      undoCommand: UndoCommandType,
      description: string,
      undoParams: any[],
      redoParams: any[],
      /**
       * Network whose stack this edit belongs on. Defaults to the focused
       * network, which is right for edits driven by the current view.
       *
       * Pass it when the caller already knows which network it mutated. The
       * default is derived from live store state, while a component's own
       * notion of its target network is often useEffect-derived state — for one
       * render after the focus changes the two disagree, and the edit would be
       * filed against a network it did not touch.
       */
      networkId?: IdType,
    ) => {
      // Get the LATEST targetNetworkId at the moment of execution
      // This is necessary to avoid "stale closure" issues
      const latestUiState = useUiStateStore.getState()
      const latestWorkspaceState = useWorkspaceStore.getState()
      const latestActiveNetworkViewId = latestUiState.ui.activeNetworkView
      const latestCurrentNetworkId =
        latestWorkspaceState.workspace.currentNetworkId
      // Undo stacks are per-network. Callers that know which network they
      // mutated pass it explicitly; otherwise fall back to the focused
      // network (correct for UI call sites, which only edit that network).
      const currentTargetNetworkId =
        networkId ??
        (latestActiveNetworkViewId === ''
          ? latestCurrentNetworkId
          : latestActiveNetworkViewId)

      // Get the latest undo stack for the current network
      const currentState = useUndoStore.getState()
      const currentNetworkStack = currentState.undoRedoStacks[
        currentTargetNetworkId // Use the latest targetNetworkId
      ] ?? { undoStack: [], redoStack: [] }
      const currentUndoStack = currentNetworkStack.undoStack

      const newEdit = { undoCommand, description, undoParams, redoParams }

      // slice(-0) === slice(0), so a size of 0 must be handled explicitly:
      // it disables undo rather than unbounding the stack (REVIEW.md B10)
      const nextUndoStack =
        undoStackSize > 0
          ? [...currentUndoStack, newEdit].slice(-undoStackSize)
          : []

      // Same choke point the app API uses (corePostEdit calls it too), so
      // every recorded edit marks the network it mutated. Before the stack
      // write, so undoStackSize: 0 still marks.
      markNetworkModified(currentTargetNetworkId)

      setUndoStack(currentTargetNetworkId, nextUndoStack)
      setRedoStack(currentTargetNetworkId, [])
    },
    [setUndoStack, setRedoStack, undoStackSize],
  )

  const undoLastEdit = useCallback(() => {
    // Put the bypasses of deleted elements back INTO each visual property's
    // bypass map. setBypassMap replaces the whole map, so passing it only the
    // restored entries dropped the bypasses of every element that was never
    // deleted.
    const restoreBypasses = (
      networkId: IdType,
      deletedBypasses: Map<VisualPropertyName, Map<IdType, any>>,
    ): void => {
      deletedBypasses.forEach((restored, vpName) => {
        const current =
          useVisualStyleStore.getState().visualStyles[networkId]?.[vpName]
            ?.bypassMap ?? new Map()
        setBypassMap(networkId, vpName, new Map([...current, ...restored]))
      })
    }

    // Undo of DELETE_NODES, and of DELETE_ELEMENTS, whose undo params have
    // the same shape (every deleted edge, not only those of the nodes)
    const restoreDeletedNodes = (params: any[]): void => {
      const networkId: IdType = params[0]
      const nodeIds: IdType[] = params[1]
      const deletedEdges: Edge[] = params[2]
      const deletedNodeViewModels: NodeView[] = params[3]
      const deletedEdgeViewModels: EdgeView[] = params[4]
      const deletedNodeRows: Map<IdType, Record<string, ValueType>> = params[5]
      const deletedEdgeRows: Map<IdType, Record<string, ValueType>> = params[6]
      const deletedBypasses: Map<
        VisualPropertyName,
        Map<IdType, any>
      > = params[7] || new Map()

      // 1. Add back the deleted nodes and connected edges
      addNodesAndEdges(networkId, nodeIds, deletedEdges)

      // 2. Restore table rows
      if (deletedNodeRows.size > 0) {
        editRows(networkId, TableType.NODE, deletedNodeRows)
      }
      if (deletedEdgeRows.size > 0) {
        editRows(networkId, TableType.EDGE, deletedEdgeRows)
      }

      // 3. Restore view models
      if (deletedNodeViewModels.length > 0) {
        addNodeViews(networkId, deletedNodeViewModels)
      }
      if (deletedEdgeViewModels.length > 0) {
        addEdgeViews(networkId, deletedEdgeViewModels)
      }

      // 4. Restore visual style bypasses
      restoreBypasses(networkId, deletedBypasses)

      // 4b. Put arrow annotations back on the restored nodes
      reattachArrowsToNodes(networkId, params[8])

      // 5. Restore network summary counts (get network after restoration)
      const network = useNetworkStore.getState().networks.get(networkId)
      if (network) {
        updateNetworkSummary(networkId, {
          nodeCount: network.nodes.length,
          edgeCount: network.edges.length,
        })
      }
    }

    const commandMap = {
      [UndoCommandType.SET_NETWORK_SUMMARY]: (params: any[]) => {
        updateNetworkSummary(
          params[0],
          summaryKeepingAnnotations(params[0], params[1]),
        )
      },
      [UndoCommandType.SET_CELL_VALUE]: (params: any[]) => {
        setCellValue(params[0], params[1], params[2], params[3], params[4])
      },
      [UndoCommandType.APPLY_VALUE_TO_COLUMN]: (params: any[]) => {
        setValues(params[0], params[1], params[2])
      },
      [UndoCommandType.APPLY_VALUE_TO_SELECTED]: (params: any[]) => {
        setValues(params[0], params[1], params[2])
      },
      [UndoCommandType.SET_DEFAULT_VP_VALUE]: (params: any[]) => {
        setDefault(params[0], params[1], params[2])
      },
      [UndoCommandType.APPLY_LAYOUT]: (params: any[]) => {
        const networkId = params[0]
        const positions = params[1]

        // Update node positions
        updateNodePositions(networkId, positions)

        // Fit viewport to center the layout
        const fitFunction = useRendererFunctionStore
          .getState()
          .getFunction(DEFAULT_RENDERER_ID, 'fit', networkId)
        if (fitFunction) {
          fitFunction()
        }
      },
      [UndoCommandType.DELETE_COLUMN]: (params: any[]) => {
        setTable(params[0], params[1], params[2])
        // Put the column back where the Table Browser listed it (#1051);
        // entries recorded before that carry no params[4]
        restoreDeletedColumnEntry(params[0], params[1], params[4])
        // ...and the mappings the delete removed (#1053); none in entries
        // recorded before that, or when the delete left mappings alone
        restoreColumnMappings(params[0], findColumnMappingUndo(params.slice(4)))
      },
      [UndoCommandType.DELETE_COLUMNS]: (params: any[]) => {
        setTable(params[0], params[1], params[2])
        restoreDeletedColumnEntries(params[0], params[1], params[4])
        restoreColumnMappings(params[0], findColumnMappingUndo(params.slice(5)))
      },
      [UndoCommandType.RENAME_COLUMN]: (params: any[]) => {
        setColumnName(params[0], params[1], params[2], params[3])
        // The display entry follows the name, as on the rename itself
        renameStoredColumnEntry(params[0], params[1], params[2], params[3])
        // The mappings the rename retargeted or deleted, as they were (#1053)
        restoreColumnMappings(params[0], findColumnMappingUndo(params.slice(4)))
      },
      [UndoCommandType.DELETE_EDGES]: (params: any[]) => {
        // Undo function for deleting edges
        const networkId: IdType = params[0]
        const deletedEdges: Edge[] = params[1]
        const deletedEdgeViewModels: EdgeView[] = params[2]
        const deletedEdgeRows: Map<
          IdType,
          Record<string, ValueType>
        > = params[3]
        const deletedBypasses: Map<
          VisualPropertyName,
          Map<IdType, any>
        > = params[4] || new Map()

        // 1. Add back the deleted edges
        addEdges(networkId, deletedEdges)

        // 2. Restore table rows
        if (deletedEdgeRows.size > 0) {
          editRows(networkId, TableType.EDGE, deletedEdgeRows)
        }

        // 3. Restore view models
        if (deletedEdgeViewModels.length > 0) {
          addEdgeViews(networkId, deletedEdgeViewModels)
        }

        // 4. Restore visual style bypasses
        restoreBypasses(networkId, deletedBypasses)

        // 5. Restore network summary counts (get network after restoration)
        const network = useNetworkStore.getState().networks.get(networkId)
        if (network) {
          updateNetworkSummary(networkId, {
            nodeCount: network.nodes.length,
            edgeCount: network.edges.length,
          })
        }
      },
      [UndoCommandType.DELETE_NODES]: restoreDeletedNodes,
      [UndoCommandType.DELETE_ELEMENTS]: restoreDeletedNodes,
      [UndoCommandType.CREATE_NODES]: (params: any[]) => {
        // Undo node creation by deleting the created nodes
        const networkId: IdType = params[0]
        const nodeIds: IdType[] = params[1]

        // Get fresh network state from store
        const network = useNetworkStore.getState().networks.get(networkId)
        if (!network) {
          throw new Error(`Network ${networkId} not found`)
        }

        // Build store actions object
        const storeActions: NodeOperationStoreActions = {
          deleteNodesFromNetwork,
          addNode,
          deleteRows,
          editRows,
          deleteViewObjects,
          addNodeView,
          updateNetworkSummary,
          networks,
          tables,
          viewModels,
          visualStyles,
        }

        // Use the pure function to delete nodes
        deleteNodesCore(networkId, nodeIds, network, storeActions)
      },
      [UndoCommandType.CREATE_EDGES]: (params: any[]) => {
        // Undo edge creation by deleting the created edges
        const networkId: IdType = params[0]
        const edgeIds: IdType[] = params[1]

        // Get fresh network state from store
        const network = useNetworkStore.getState().networks.get(networkId)
        if (!network) {
          throw new Error(`Network ${networkId} not found`)
        }

        // Build store actions object
        const storeActions: EdgeOperationStoreActions = {
          deleteEdgesFromNetwork,
          addEdge,
          deleteRows,
          editRows,
          deleteViewObjects,
          addEdgeView,
          updateNetworkSummary,
          networks,
          tables,
          viewModels,
          visualStyles,
        }

        // Use the pure function to delete edges
        deleteEdgesCore(networkId, edgeIds, network, storeActions)
      },
      [UndoCommandType.CREATE_NODES_BATCH]: (params: any[]) => {
        // Undo batch node creation by deleting the created nodes
        const networkId: IdType = params[0]
        const nodeIds: IdType[] = params[1]
        const network = useNetworkStore.getState().networks.get(networkId)
        if (!network) {
          throw new Error(`Network ${networkId} not found`)
        }
        const storeActions: NodeOperationStoreActions = {
          deleteNodesFromNetwork,
          addNode,
          deleteRows,
          editRows,
          deleteViewObjects,
          addNodeView,
          updateNetworkSummary,
          networks,
          tables,
          viewModels,
          visualStyles,
        }
        deleteNodesCore(networkId, nodeIds, network, storeActions)
      },
      [UndoCommandType.CREATE_EDGES_BATCH]: (params: any[]) => {
        // Undo batch edge creation by deleting the created edges
        const networkId: IdType = params[0]
        const edgeIds: IdType[] = params[1]
        const network = useNetworkStore.getState().networks.get(networkId)
        if (!network) {
          throw new Error(`Network ${networkId} not found`)
        }
        const storeActions: EdgeOperationStoreActions = {
          deleteEdgesFromNetwork,
          addEdge,
          deleteRows,
          editRows,
          deleteViewObjects,
          addEdgeView,
          updateNetworkSummary,
          networks,
          tables,
          viewModels,
          visualStyles,
        }
        deleteEdgesCore(networkId, edgeIds, network, storeActions)
      },

      [UndoCommandType.MOVE_NODES]: (params: any[]) => {
        replayMoveNodes(params)
      },
      [UndoCommandType.MOVE_EDGES]: (params: any[]) => {
        useNetworkStore
          .getState()
          .moveEdge(params[0], params[1], params[2], params[3])
      },

      [UndoCommandType.SET_BYPASS]: (params: any[]) => {
        setBypassMap(params[0], params[1], params[2])
      },
      [UndoCommandType.SET_BYPASS_MAP]: (params: any[]) => {
        setBypassMap(params[0], params[1], params[2])
      },
      [UndoCommandType.SET_DISCRETE_VALUE]: (params: any[]) => {
        setDiscreteMappingValue(params[0], params[1], params[2], params[3])
      },
      [UndoCommandType.SET_DISCRETE_VALUE_MAP]: (params: any[]) => {
        setMapping(params[0], params[1], params[2])
      },
      [UndoCommandType.SET_MAPPING_COLUMN]: (params: any[]) => {
        setMapping(params[0], params[1], params[2])
      },
      [UndoCommandType.SET_MAPPING_TYPE]: (params: any[]) => {
        setMapping(params[0], params[1], params[2])
      },
      [UndoCommandType.REMOVE_MAPPING]: (params: any[]) => {
        setMapping(params[0], params[1], params[2])
      },
      [UndoCommandType.CREATE_MAPPING]: (params: any[]) => {
        setMapping(params[0], params[1], undefined)
      },
      [UndoCommandType.DELETE_BYPASS]: (params: any[]) => {
        setBypass(params[0], params[1], params[2], params[3])
      },
      [UndoCommandType.DELETE_BYPASS_MAP]: (params: any[]) => {
        setBypassMap(params[0], params[1], params[2])
      },
      [UndoCommandType.DELETE_DISCRETE_VALUE]: (params: any[]) => {
        setDiscreteMappingValue(params[0], params[1], params[2], params[3])
      },
      [UndoCommandType.DELETE_DISCRETE_VALUE_MAP]: (params: any[]) => {
        setMapping(params[0], params[1], params[2])
      },
      [UndoCommandType.SET_CONTINUOUS_MAPPING]: (params: any[]) => {
        setMapping(params[0], params[1], params[2])
      },
      [UndoCommandType.ASSIGN_STYLE]: (params: any[]) => {
        assignStyleOrThrow(params[0], params[1])
      },
      [UndoCommandType.SET_STYLE_DEPENDENCY]: replayStyleDependency,
      [UndoCommandType.SET_ANNOTATIONS]: replayAnnotationSnapshot,
      [UndoCommandType.HIDE_ELEMENTS]: undoHideElements,
      [UndoCommandType.SHOW_ALL_ELEMENTS]: undoShowAllElements,
    }

    // Read the LATEST state at execution time — the render-captured
    // undoStack/targetNetworkId are stale when undo is invoked twice
    // before a re-render (REVIEW.md B4; postEdit was already fixed
    // this way)
    const latestActiveNetworkViewId =
      useUiStateStore.getState().ui.activeNetworkView
    const latestTargetNetworkId =
      latestActiveNetworkViewId === ''
        ? useWorkspaceStore.getState().workspace.currentNetworkId
        : latestActiveNetworkViewId
    const latestStacks = useUndoStore.getState().undoRedoStacks[
      latestTargetNetworkId
    ] ?? { undoStack: [], redoStack: [] }
    const latestUndoStack = latestStacks.undoStack
    const latestRedoStack = latestStacks.redoStack

    const lastEdit = latestUndoStack[latestUndoStack.length - 1]
    const nextUndoStack = latestUndoStack.slice(0, latestUndoStack.length - 1)
    if (lastEdit) {
      const undoCommand = commandMap[lastEdit.undoCommand]
      if (undoCommand === undefined) {
        // A stack persisted by a different app version can contain a
        // command this build does not know. Discard the edit so the
        // stack is not wedged (REVIEW.md B5)
        logHistory.warn(
          `[useUndoStack] Discarding edit with unknown undo command: ${String(lastEdit.undoCommand)}`,
        )
        setUndoStack(latestTargetNetworkId, nextUndoStack)
        return
      }
      try {
        undoCommand(lastEdit.undoParams)
      } catch (e) {
        // A failing command (e.g. its network no longer exists) must not
        // escape into the click handler or wedge the stack; pop the edit
        // and do NOT move it to redo (its state is unknown) (REVIEW.md B5)
        logHistory.warn(
          '[useUndoStack] Undo command failed; discarding edit:',
          e,
        )
        setUndoStack(latestTargetNetworkId, nextUndoStack)
        return
      }
      // Replaying an edit leaves the network differing from what NDEx holds,
      // so undo is itself a modification. It used to be marked as a side
      // effect of the view-model/visual-style subscriptions in
      // WorkspaceEditor; those are gone, and undoing after a save would
      // otherwise leave the network looking saved.
      markNetworkModified(latestTargetNetworkId)

      setRedoStack(latestTargetNetworkId, [...latestRedoStack, lastEdit])
      setUndoStack(latestTargetNetworkId, nextUndoStack)
    }
  }, [
    updateNetworkSummary,
    setValues,
    setCellValue,
    setDefault,
    setUndoStack,
    setRedoStack,
    replayMoveNodes,
    updateNodePositions,
    setMapping,
    setDiscreteMappingValue,
    setBypass,
    setBypassMap,
    setTable,
    setColumnName,
    addEdges,
    editRows,
    deleteNodesFromNetwork,
    deleteEdgesFromNetwork,
    deleteRows,
    deleteViewObjects,
    addNode,
    addEdge,
    addNodeView,
    addEdgeView,
    networks,
    tables,
    viewModels,
    visualStyles,
    addNodeViews,
    addEdgeViews,
    addNodesAndEdges,
    assignStyleOrThrow,
  ])

  const redoLastEdit = useCallback(() => {
    // Redo deletes through the delete cores, which leave style bypasses
    // alone. Drop those of every deleted element, as the first deletion did:
    // a node created later can reuse a deleted id (useCreateNode takes the
    // highest id + 1) and would inherit the deleted node's bypasses.
    const deleteBypassesOf = (networkId: IdType, ids: IdType[]): void => {
      const visualStyle = useVisualStyleStore.getState().visualStyles[networkId]
      if (visualStyle === undefined || ids.length === 0) return
      Object.keys(visualStyle).forEach((vpName) => {
        const bypassMap = visualStyle[vpName as VisualPropertyName]?.bypassMap
        if (bypassMap !== undefined && ids.some((id) => bypassMap.has(id))) {
          deleteBypass(networkId, vpName as VisualPropertyName, ids)
        }
      })
    }

    const commandMap = {
      [UndoCommandType.SET_NETWORK_SUMMARY]: (params: any[]) => {
        updateNetworkSummary(
          params[0],
          summaryKeepingAnnotations(params[0], params[1]),
        )
      },
      [UndoCommandType.SET_CELL_VALUE]: (params: any[]) => {
        setCellValue(params[0], params[1], params[2], params[3], params[4])
      },
      [UndoCommandType.APPLY_VALUE_TO_COLUMN]: (params: any[]) => {
        setValues(params[0], params[1], params[2])
      },
      [UndoCommandType.APPLY_VALUE_TO_SELECTED]: (params: any[]) => {
        setValues(params[0], params[1], params[2])
      },
      [UndoCommandType.SET_DEFAULT_VP_VALUE]: (params: any[]) => {
        setDefault(params[0], params[1], params[2])
      },
      [UndoCommandType.APPLY_LAYOUT]: (params: any[]) => {
        const networkId = params[0]
        const positions = params[1]

        // Update node positions
        updateNodePositions(networkId, positions)

        // Fit viewport to center the layout
        const fitFunction = useRendererFunctionStore
          .getState()
          .getFunction(DEFAULT_RENDERER_ID, 'fit', networkId)
        if (fitFunction) {
          fitFunction()
        }
      },
      [UndoCommandType.DELETE_COLUMN]: (params: any[]) => {
        deleteColumn(params[0], params[1], params[3].id)
        dropColumnEntry(params[0], params[1], params[3].id)
        // Delete the column's mappings again (#1053), as they are after the
        // write, which a store listener may have changed. The record of what
        // this deleted replaces the entry's, so the next undo restores it.
        return cascadeColumnMappings(
          params[0],
          params[1],
          params[3].id,
          findColumnMappingUndo(params.slice(4))?.action,
        )
      },
      [UndoCommandType.DELETE_COLUMNS]: (params: any[]) => {
        const ids: string[] = params[3].ids
        ids.forEach((id) => deleteColumn(params[0], params[1], id))
        dropColumnEntries(params[0], params[1], ids)
        // As for DELETE_COLUMN: one record covers every column's mappings
        return cascadeColumnMappings(
          params[0],
          params[1],
          ids,
          findColumnMappingUndo(params.slice(5))?.action,
        )
      },
      [UndoCommandType.RENAME_COLUMN]: (params: any[]) => {
        setColumnName(params[0], params[1], params[2], params[3])
        // The display entry follows the name, as on the rename itself
        renameStoredColumnEntry(params[0], params[1], params[2], params[3])
        // Repeat the mapping choice made with the rename (#1053): retarget
        // the mappings reading the old name after the write, which a store
        // listener may have changed, or delete them. The record of what this
        // changed replaces the entry's, so the next undo restores it.
        return cascadeColumnMappings(
          params[0],
          params[1],
          params[2],
          findColumnMappingUndo(params.slice(4))?.action,
          params[3],
        )
      },
      [UndoCommandType.DELETE_EDGES]: (params: any[]) => {
        // Redo edge deletion
        const networkId: IdType = params[0]
        const edgeIds: IdType[] = params[1]

        // Get fresh network state from store
        const network = useNetworkStore.getState().networks.get(networkId)
        if (!network) {
          throw new Error(`Network ${networkId} not found`)
        }

        // Build store actions object
        const storeActions: EdgeOperationStoreActions = {
          deleteEdgesFromNetwork,
          addEdge,
          deleteRows,
          editRows,
          deleteViewObjects,
          addEdgeView,
          updateNetworkSummary,
          networks,
          tables,
          viewModels,
          visualStyles,
        }

        // Use the pure function to delete edges
        deleteEdgesCore(networkId, edgeIds, network, storeActions)
        deleteBypassesOf(networkId, edgeIds)
      },
      [UndoCommandType.DELETE_NODES]: (params: any[]) => {
        // Redo node deletion
        const networkId: IdType = params[0]
        const nodeIds: IdType[] = params[1]

        // Get fresh network state from store
        const network = useNetworkStore.getState().networks.get(networkId)
        if (!network) {
          throw new Error(`Network ${networkId} not found`)
        }

        // Build store actions object
        const storeActions: NodeOperationStoreActions = {
          deleteNodesFromNetwork,
          addNode,
          deleteRows,
          editRows,
          deleteViewObjects,
          addNodeView,
          updateNetworkSummary,
          networks,
          tables,
          viewModels,
          visualStyles,
        }

        // Use the pure function to delete nodes
        detachArrowsFromNodes(networkId, nodeIds)
        const { deletedEdges } = deleteNodesCore(
          networkId,
          nodeIds,
          network,
          storeActions,
        )
        deleteBypassesOf(networkId, [
          ...nodeIds,
          ...deletedEdges.map((edge) => edge.id),
        ])
      },
      [UndoCommandType.DELETE_ELEMENTS]: (params: any[]) => {
        // Redo: the selected edges, then the nodes (with their other edges)
        const networkId: IdType = params[0]
        const nodeIds: IdType[] = params[1]
        const edgeIds: IdType[] = params[2]

        const network = useNetworkStore.getState().networks.get(networkId)
        if (!network) {
          throw new Error(`Network ${networkId} not found`)
        }

        const deletedIds = [...edgeIds]
        if (edgeIds.length > 0) {
          deleteEdgesCore(networkId, edgeIds, network, buildEdgeStoreActions())
        }
        if (nodeIds.length > 0) {
          detachArrowsFromNodes(networkId, nodeIds)
          const { deletedEdges } = deleteNodesCore(
            networkId,
            nodeIds,
            useNetworkStore.getState().networks.get(networkId) ?? network,
            buildNodeStoreActions(),
          )
          deletedIds.push(...nodeIds, ...deletedEdges.map((edge) => edge.id))
        }
        deleteBypassesOf(networkId, deletedIds)
      },
      [UndoCommandType.CREATE_NODES]: (params: any[]) => {
        // Redo node creation
        const paramsObj: CreateNodesParams = {
          networkId: params[0],
          nodeIds: params[1],
          position: params[2],
          attributes: params[3],
        }

        // Build store actions object
        const storeActions: NodeOperationStoreActions = {
          deleteNodesFromNetwork,
          addNode,
          deleteRows,
          editRows,
          deleteViewObjects,
          addNodeView,
          updateNetworkSummary,
          networks,
          tables,
          viewModels,
          visualStyles,
        }

        // Use the pure function to create nodes
        createNodesCore(paramsObj, storeActions)
      },
      [UndoCommandType.CREATE_EDGES]: (params: any[]) => {
        // Redo edge creation
        const paramsObj: CreateEdgesParams = {
          networkId: params[0],
          edgeIds: params[1],
          sourceId: params[2],
          targetId: params[3],
          attributes: params[4],
        }

        // Build store actions object
        const storeActions: EdgeOperationStoreActions = {
          deleteEdgesFromNetwork,
          addEdge,
          deleteRows,
          editRows,
          deleteViewObjects,
          addEdgeView,
          updateNetworkSummary,
          networks,
          tables,
          viewModels,
          visualStyles,
        }

        // Use the pure function to create edges
        createEdgesCore(paramsObj, storeActions)
      },
      [UndoCommandType.CREATE_NODES_BATCH]: (params: any[]) => {
        // Redo batch node creation — recreate each node with its own
        // position and attributes (fidelity CREATE_NODES cannot provide)
        const networkId: IdType = params[0]
        const specs: Array<{
          nodeId: IdType
          position: [number, number, number?]
          attributes: Record<string, ValueType>
        }> = params[1]
        const storeActions: NodeOperationStoreActions = {
          deleteNodesFromNetwork,
          addNode,
          deleteRows,
          editRows,
          deleteViewObjects,
          addNodeView,
          updateNetworkSummary,
          networks,
          tables,
          viewModels,
          visualStyles,
        }
        for (const spec of specs) {
          createNodesCore(
            {
              networkId,
              nodeIds: [spec.nodeId],
              position: spec.position,
              attributes: spec.attributes,
            },
            storeActions,
          )
        }
      },
      [UndoCommandType.CREATE_EDGES_BATCH]: (params: any[]) => {
        // Redo batch edge creation — recreate each edge individually
        const networkId: IdType = params[0]
        const specs: Array<{
          edgeId: IdType
          sourceId: IdType
          targetId: IdType
          attributes: Record<string, ValueType>
        }> = params[1]
        const storeActions: EdgeOperationStoreActions = {
          deleteEdgesFromNetwork,
          addEdge,
          deleteRows,
          editRows,
          deleteViewObjects,
          addEdgeView,
          updateNetworkSummary,
          networks,
          tables,
          viewModels,
          visualStyles,
        }
        for (const spec of specs) {
          createEdgesCore(
            {
              networkId,
              edgeIds: [spec.edgeId],
              sourceId: spec.sourceId,
              targetId: spec.targetId,
              attributes: spec.attributes,
            },
            storeActions,
          )
        }
      },
      [UndoCommandType.MOVE_NODES]: (params: any[]) => {
        replayMoveNodes(params)
      },
      [UndoCommandType.MOVE_EDGES]: (params: any[]) => {
        useNetworkStore
          .getState()
          .moveEdge(params[0], params[1], params[2], params[3])
      },
      [UndoCommandType.SET_BYPASS]: (params: any[]) => {
        setBypass(params[0], params[1], params[2], params[3])
      },
      [UndoCommandType.SET_BYPASS_MAP]: (params: any[]) => {
        setBypass(params[0], params[1], params[2], params[3])
      },
      [UndoCommandType.SET_DISCRETE_VALUE]: (params: any[]) => {
        setDiscreteMappingValue(params[0], params[1], params[2], params[3])
      },
      [UndoCommandType.SET_DISCRETE_VALUE_MAP]: (params: any[]) => {
        setDiscreteMappingValue(params[0], params[1], params[2], params[3])
      },
      [UndoCommandType.DELETE_DISCRETE_VALUE_MAP]: (params: any[]) => {
        deleteDiscreteMappingValue(params[0], params[1], params[2])
      },
      [UndoCommandType.SET_MAPPING_COLUMN]: (params: any[]) => {
        createMapping(
          params[0],
          params[1],
          params[2],
          params[3],
          params[4],
          params[5],
          params[6],
        )
      },
      [UndoCommandType.SET_MAPPING_TYPE]: (params: any[]) => {
        createMapping(
          params[0],
          params[1],
          params[2],
          params[3],
          params[4],
          params[5],
          params[6],
        )
      },
      [UndoCommandType.REMOVE_MAPPING]: (params: any[]) => {
        setMapping(params[0], params[1], undefined)
      },
      [UndoCommandType.CREATE_MAPPING]: (params: any[]) => {
        createMapping(
          params[0],
          params[1],
          params[2],
          params[3],
          params[4],
          params[5],
          params[6],
        )
      },
      [UndoCommandType.DELETE_BYPASS]: (params: any[]) => {
        deleteBypass(params[0], params[1], params[2])
      },
      [UndoCommandType.DELETE_BYPASS_MAP]: (params: any[]) => {
        setBypassMap(params[0], params[1], new Map())
      },
      [UndoCommandType.DELETE_DISCRETE_VALUE]: (params: any[]) => {
        deleteDiscreteMappingValue(params[0], params[1], params[2])
      },
      [UndoCommandType.SET_CONTINUOUS_MAPPING]: (params: any[]) => {
        setMapping(params[0], params[1], params[2])
      },
      [UndoCommandType.ASSIGN_STYLE]: (params: any[]) => {
        assignStyleOrThrow(params[0], params[1])
      },
      [UndoCommandType.SET_STYLE_DEPENDENCY]: replayStyleDependency,
      [UndoCommandType.SET_ANNOTATIONS]: replayAnnotationSnapshot,
      [UndoCommandType.HIDE_ELEMENTS]: redoHideElements,
      [UndoCommandType.SHOW_ALL_ELEMENTS]: redoShowAllElements,
    }
    // Same latest-state discipline as undoLastEdit (REVIEW.md B4/B5)
    const latestActiveNetworkViewId =
      useUiStateStore.getState().ui.activeNetworkView
    const latestTargetNetworkId =
      latestActiveNetworkViewId === ''
        ? useWorkspaceStore.getState().workspace.currentNetworkId
        : latestActiveNetworkViewId
    const latestStacks = useUndoStore.getState().undoRedoStacks[
      latestTargetNetworkId
    ] ?? { undoStack: [], redoStack: [] }
    const latestUndoStack = latestStacks.undoStack
    const latestRedoStack = latestStacks.redoStack

    const lastEdit = latestRedoStack[latestRedoStack.length - 1]
    const nextRedoStack = latestRedoStack.slice(0, latestRedoStack.length - 1)
    if (lastEdit) {
      const undoCommand = commandMap[lastEdit.undoCommand]

      if (undoCommand === undefined) {
        logHistory.warn(
          `[useUndoStack] Discarding edit with unknown redo command: ${String(lastEdit.undoCommand)}`,
        )
        setRedoStack(latestTargetNetworkId, nextRedoStack)
        return
      }
      let replayed = lastEdit
      try {
        const result: unknown = undoCommand(lastEdit.redoParams)
        // A column delete or rename returns the record of the mappings its
        // cascade changed this time (#1053): the next undo restores those
        const record = findColumnMappingUndo([result])
        if (record !== undefined) {
          replayed = {
            ...lastEdit,
            undoParams: withColumnMappingRecord(lastEdit.undoParams, record),
            redoParams: withColumnMappingRecord(lastEdit.redoParams, record),
          }
        }
        // Hide Selected and Show All return new undo params: a filter, which
        // records no entry, may have changed the visibility since the undo
        if (
          (lastEdit.undoCommand === UndoCommandType.HIDE_ELEMENTS ||
            lastEdit.undoCommand === UndoCommandType.SHOW_ALL_ELEMENTS) &&
          Array.isArray(result)
        ) {
          replayed = { ...lastEdit, undoParams: result }
        }
      } catch (e) {
        logHistory.warn(
          '[useUndoStack] Redo command failed; discarding edit:',
          e,
        )
        setRedoStack(latestTargetNetworkId, nextRedoStack)
        return
      }
      // Redo is a modification for the same reason undo is.
      markNetworkModified(latestTargetNetworkId)

      setRedoStack(latestTargetNetworkId, nextRedoStack)
      setUndoStack(latestTargetNetworkId, [...latestUndoStack, replayed])
    }
  }, [
    updateNetworkSummary,
    setValues,
    setCellValue,
    setDefault,
    setUndoStack,
    setRedoStack,
    replayMoveNodes,
    updateNodePositions,
    createMapping,
    setMapping,
    setDiscreteMappingValue,
    deleteDiscreteMappingValue,
    deleteBypass,
    setBypassMap,
    setBypass,
    setColumnName,
    editRows,
    deleteColumn,
    deleteNodesFromNetwork,
    deleteEdgesFromNetwork,
    deleteRows,
    deleteViewObjects,
    addNode,
    addEdge,
    addNodeView,
    addEdgeView,
    networks,
    tables,
    viewModels,
    visualStyles,
    assignStyleOrThrow,
  ])

  // Clears both stacks for the target network (this was a no-op before —
  // REVIEW.md B6). deleteStack also removes the persisted row via the
  // store's removeSlice wiring.
  const clearStack = useCallback(() => {
    const latestActiveNetworkViewId =
      useUiStateStore.getState().ui.activeNetworkView
    const latestTargetNetworkId =
      latestActiveNetworkViewId === ''
        ? useWorkspaceStore.getState().workspace.currentNetworkId
        : latestActiveNetworkViewId
    useUndoStore.getState().deleteStack(latestTargetNetworkId)
  }, [])

  return { undoStack, postEdit, undoLastEdit, redoLastEdit, clearStack }
}
