import {
  CircularProgress,
  LinearProgress,
  Paper,
  Typography,
} from '@mui/material'
import Box from '@mui/material/Box'
import { alpha, Theme } from '@mui/material/styles'
import Cytoscape, {
  Core,
  EdgeSingular,
  EventObject,
  NodeSingular,
  SingularElementArgument,
} from 'cytoscape'
import type { DebouncedFunc } from 'lodash'
import debounce from 'lodash/debounce'
import {
  ReactElement,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { AppConfigContext } from '@/AppConfigContext'

import { createAnnotation } from '../../../data/edit/annotationEdits'
import { useAnnotationStore } from '../../../data/hooks/stores/AnnotationStore'
import { useLayoutStore } from '../../../data/hooks/stores/LayoutStore'
import { useMessageStore } from '../../../data/hooks/stores/MessageStore'
import { MessageSeverity } from '../../../models/MessageModel'
import { useNetworkStore } from '../../../data/hooks/stores/NetworkStore'
import { useNetworkSummaryStore } from '../../../data/hooks/stores/NetworkSummaryStore'
import { useRendererFunctionStore } from '../../../data/hooks/stores/RendererFunctionStore'
import { useRendererStore } from '../../../data/hooks/stores/RendererStore'
import { useTableStore } from '../../../data/hooks/stores/TableStore'
import { useUiStateStore } from '../../../data/hooks/stores/UiStateStore'
import { useViewModelStore } from '../../../data/hooks/stores/ViewModelStore'
import { useVisualStyleStore } from '../../../data/hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '../../../data/hooks/stores/WorkspaceStore'
import { useCreateEdge } from '../../../data/hooks/useCreateEdge'
import { useCreateNode } from '../../../data/hooks/useCreateNode'
import { useFirstSave } from '../../../data/hooks/useFirstSave'
import { useUndoStack } from '../../../data/hooks/useUndoStack'
import { logUi, registerDebugTool } from '../../../debug'
import { useAnnotationsReadOnly, useReadOnly } from '../../../ReadOnlyContext'
import { isHCX } from '../../../features/HierarchyViewer/utils/hierarchyUtil'
import { DisplayMode } from '../../../models/FilterModel/DisplayMode'
import type { CreatableAnnotationType } from '../../../models/AnnotationModel'
import { IdType } from '../../../models/IdType'
import { Network } from '../../../models/NetworkModel'
import type { ViewPort } from '../../../models/RendererModel/ViewPort'
import { isLayoutRunningOn } from '../../../models/StoreModel/impl/layoutStoreImpl'
import type { ResolvedNodeGraphics } from '../../../models/StoreModel/NodeGraphicsStoreModel'
import { UndoCommandType } from '../../../models/StoreModel/UndoStoreModel'
import ViewModelFn, { NetworkView, NodeView } from '../../../models/ViewModel'
import VisualStyleFn, { VisualStyle } from '../../../models/VisualStyleModel'
import { NetworkViewSources } from '../../../models/VisualStyleModel/VisualStyleFn'
// Type-only: a value import here would pull PdfExportForm (and the whole
// export-form graph) past the ExportImage lazy boundary into this chunk.
import type {
  Orientation,
  PaperSize,
} from '../../ToolBar/DataMenu/ExportNetworkToImage/PdfExportForm'
import { AnnotationContextMenu } from './annotations/AnnotationContextMenu'
import { AnnotationCreateHint } from './annotations/AnnotationCreateHint'
import { arrowAnchorAt } from './annotations/annotationEditing'
import {
  exportWithAnnotations,
  replacedImagesMessage,
} from './annotations/annotationExport'
import {
  AnnotationImageDialog,
  insertImageAnnotation,
} from './annotations/AnnotationImageDialog'
import {
  type AnnotationLayers,
  createAnnotationLayers,
} from './annotations/annotationLayers'
import { AnnotationPropertiesPanel } from './annotations/AnnotationPropertiesPanel'
import { useAnnotationEditor } from './annotations/useAnnotationEditor'
import { chartLimitWarner } from './chartLimitWarning'
import { createCyElements } from './cyjsFactoryUtil'
import { applyCyElementData } from './cyjsRenderUtil'
import {
  createCytoscape,
  disableWebgl,
  isLargeNetwork,
  releaseWebglContext,
  usesWebgl,
  useWebglAvailable,
  watchWebglContextLoss,
} from './cyjsWebgl'
import { useRendererOverride } from './rendererOverride'
import {
  EDGE_CREATION_MODE_OFF,
  EDGE_CREATION_ATTR,
  EdgeCreationModeState,
  isEdgeCreationSourceGone,
  isEdgeCreationTarget,
  resolveEdgeCreationTap,
} from './edgeCreationMode'
import {
  EDGE_RELEASES,
  FRAMED_LOAD_MIN_ELEMENTS,
  type FramedLoad,
  type LoadProgress,
  loadProgressLabel,
  startFramedLoad,
  STREAMED_EDGES,
} from './framedLoad'
import { ContextMenuState, NetworkContextMenu } from './NetworkContextMenu'
import {
  type AnnotationExtent,
  fitAfterPositionSync,
  FIT_PADDING,
  fitNetwork,
  fitToNodePositions,
} from './networkFit'
import { listenForNodeDrags } from './nodeDragUndo'
import { applyNodeGraphics, resetNodeGraphics } from './nodeGraphicsApply'
import { registerCyExtensions } from './registerCyExtensions'
import {
  isNetworkOnScreen,
  isSameStyleInputs,
  isShowing,
  RenderedNetwork,
  StyleInputs,
} from './renderGuard'
import { syncCyElements } from './syncCyElements'
import { syncCySelection } from './syncCySelection'
import {
  cancelPendingFit,
  hasPendingFit,
  panReferenceSize,
  setPanReferenceSize,
  useCenterAnchoredResize,
} from './useCenterAnchoredResize'
import { useNodeGraphicsSync } from './useNodeGraphicsSync'
import { traceZoomEvents, useViewportTrace } from './viewportTrace'
import { panForCanvasSize } from './viewportRestore'

registerCyExtensions()

/**
 * Translucent paper behind the boxes drawn over the canvas ("Applying
 * layout...", the edge creation hint), readable on any network background.
 */
const canvasOverlayBackground = (theme: Theme): string =>
  alpha(
    theme.palette.background.paper,
    theme.palette.mode === 'dark' ? 0.8 : 0.6,
  )

interface NetworkRendererProps {
  network?: Network

  /**
   * How to display the selections.
   *
   * If "select", then the selected objects will be highlighted.
   * If "show_hide", then the selected objects will be shown and
   * the others will be hidden.
   */
  displayMode?: DisplayMode
}

/**
 *
 * @returns
 */
const CyjsRenderer = ({ network }: NetworkRendererProps): ReactElement => {
  const id = network?.id as IdType

  // In the embed: no right-click menu (its items edit) and no node drag.
  const readOnly: boolean = useReadOnly()
  // Also in the Sub Network Viewer: annotations draw but do not edit.
  const annotationsReadOnly: boolean = useAnnotationsReadOnly()

  // ============================================================================
  //                            CyjsRenderer Local State
  // ============================================================================

  // Annotation canvases. They belong to the Cytoscape instance, not to a single
  // render: `cyCanvas()` appends a new canvas on every call, so creating them
  // per render left a frozen copy behind each time (issue #675).
  const annotationLayersRef = useRef<AnnotationLayers | null>(null)
  // The layers outlive a network switch, so they read the rendered network's
  // arrow-to-node bindings through this ref.
  const networkIdRef = useRef(id)
  useEffect(() => {
    networkIdRef.current = id
  }, [id])
  // The box every fit adds to the node extent (networkFit.ts): the annotations
  // the layers paint now, in model coordinates.
  const annotationExtent: AnnotationExtent = () =>
    annotationLayersRef.current?.bounds()

  // Cytoscape instance and container ref
  const [cy, setCy] = useState<any>(null)
  const cyContainer = useRef<HTMLDivElement | null>(null)

  // Select, move, resize, rotate and create annotations on the canvas.
  const annotationEditor = useAnnotationEditor(cy, annotationLayersRef, id)

  // Avoid duplicate initialization of Cyjs
  const isInitialized = useRef(false)

  // Holds the instance created by the mount effect: the `cy` state variable
  // is still null in that effect's closure, so cleanup must destroy via this
  // ref instead.
  const cyInstance = useRef<Core | null>(null)

  // The network the instance shows, set when renderNetwork completes. Until it
  // names the current network, there is nothing on screen to update in place.
  const renderedRef = useRef<RenderedNetwork | null>(null)

  // Settles with true when renderNetwork draws the network, or with false when
  // another one takes its place first. A `fit` of a new network waits for it
  // (#1141), and so does an image export.
  const firstRenderRef = useRef<{
    readonly isDrawn: Promise<boolean>
    readonly settle: (isDrawn: boolean) => void
  } | null>(null)
  useEffect(() => {
    let settle = (_isDrawn: boolean): void => {}
    const isDrawn = new Promise<boolean>((resolve) => {
      settle = resolve
    })
    firstRenderRef.current = { isDrawn, settle }
    return () => settle(false)
  }, [id])

  // Whether the network on screen had no nodes when it was rendered. Such a
  // render fits nothing, so it leaves no saved viewport (#1102).
  const openedEmptyRef = useRef<boolean>(false)

  // A large network's elements still being added across frames, and
  // the network they belong to. renderedRef is set when the last one is in.
  const loadRef = useRef<{
    readonly cy: Core
    readonly networkId: IdType
    load: FramedLoad | null
  } | null>(null)
  const [loadProgress, setLoadProgress] = useState<LoadProgress | null>(null)

  // Stops a framed load, so its later frames add nothing.
  const cancelFramedLoad = (): void => {
    loadRef.current?.load?.cancel()
    loadRef.current = null
  }

  // What the elements on screen were last styled from, so onStyleModelUpdate
  // skips inputs renderNetwork already applied in the same commit.
  const appliedStyleInputsRef = useRef<StyleInputs | null>(null)

  // The stylesheet on the instance, as JSON. cy.style() restyles every
  // element, so onStyleModelUpdate calls it only when the stylesheet changed.
  const appliedStylesheetRef = useRef<string | null>(null)

  // The nodeViews a drag wrote: cy already shows them, so the position effect
  // skips its sync and auto-fit for that object only. A ref compared by
  // identity, not a flag: a state flag set beside the store write landed a
  // render after it and swallowed the next position change.
  const draggedNodeViewsRef = useRef<NetworkView['nodeViews'] | null>(null)

  // The debounced viewport save of the network currently rendered. Kept so a
  // save still pending when that network is replaced (or the renderer unmounts)
  // can be flushed first — see flushPendingViewportSave.
  const viewportChangeHandlerRef = useRef<DebouncedFunc<() => void> | null>(
    null,
  )

  /**
   * Run the pending viewport save now, while the instance still shows the
   * network it belongs to.
   *
   * One Cytoscape.js instance renders every network, and the save reads the
   * camera from it when it fires. `cy.removeAllListeners()` stops new viewport
   * events but not a call the debounce already scheduled, which would otherwise
   * fire after the next network is rendered and store that network's pan/zoom
   * under the previous network's id — so switching back restored the wrong
   * camera. Flushing (rather than cancelling) keeps the user's last pan/zoom.
   */
  const flushPendingViewportSave = (): void => {
    viewportChangeHandlerRef.current?.flush()
    viewportChangeHandlerRef.current = null
  }

  // Context menu state
  const [contextMenu, setContextMenu] = useState<ContextMenuState>({
    open: false,
    anchorPosition: null,
    networkPosition: null,
    clickedNodeId: null,
    clickedEdgeId: null,
    networkId: id,
  })

  // Edge creation mode state
  const [edgeCreationMode, setEdgeCreationMode] =
    useState<EdgeCreationModeState>(EDGE_CREATION_MODE_OFF)

  // When cxttap fires, the MUI Menu opens and its backdrop renders before the
  // browser's contextmenu event fires. The contextmenu event then targets the
  // MUI backdrop (not cy-container), so a contains() check would miss it.
  // Solution: set this flag in the cxttap handler; the document listener uses
  // it to suppress the very next contextmenu event, then clears the flag.
  const suppressNextContextMenu = useRef(false)

  // Suppress the browser's native context menu after a Cytoscape right-click.
  useEffect(() => {
    const handler = (e: MouseEvent): void => {
      if (suppressNextContextMenu.current) {
        suppressNextContextMenu.current = false
        e.preventDefault()
      }
    }
    document.addEventListener('contextmenu', handler, true)
    return () => document.removeEventListener('contextmenu', handler, true)
  }, [])

  // Close context menu when left-clicking outside of it.
  // MUI's backdrop click does not work here because Cytoscape's mousedown
  // handler calls e.preventDefault() on the canvas, which prevents the
  // browser click event from reaching the MUI Modal backdrop.
  // We use a document mousedown listener instead.
  useEffect(() => {
    if (!contextMenu.open) return
    const handleMouseDown = (e: MouseEvent): void => {
      if (e.button !== 0) return // left-click only; right-click reopens the menu
      const target = e.target as Element | null
      if (target !== null && target.closest('[role="menu"]') !== null) return
      setContextMenu((prev) => ({ ...prev, open: false }))
    }
    document.addEventListener('mousedown', handleMouseDown, true)
    return () =>
      document.removeEventListener('mousedown', handleMouseDown, true)
  }, [contextMenu.open])

  // Reset edge creation mode when switching networks
  useEffect(() => {
    setEdgeCreationMode(EDGE_CREATION_MODE_OFF)
  }, [id])
  // Ref to track edge creation mode for event handlers
  const edgeCreationModeRef = useRef(edgeCreationMode)
  useEffect(() => {
    edgeCreationModeRef.current = edgeCreationMode
    logUi.info('[CyjsRenderer] edgeCreationMode state changed', {
      active: edgeCreationMode.active,
      sourceNodeId: edgeCreationMode.sourceNodeId,
    })

    // Leaving the mode does not move the pointer, so the node under it keeps
    // its target highlight until an unrelated mouseout: clear it here instead.
    if (!edgeCreationMode.active && cy !== null) {
      cy.nodes().removeClass('edge-creation-target')
    }

    // Apply cursor style to Cytoscape container when edge creation mode changes
    if (cy !== null && cyContainer.current) {
      const container = cy.container()
      if (container) {
        if (edgeCreationMode.active) {
          logUi.info(
            '[CyjsRenderer] Applying crosshair cursor to Cytoscape container',
          )
          container.style.cursor = 'crosshair'
        } else {
          logUi.info(
            '[CyjsRenderer] Removing crosshair cursor from Cytoscape container',
          )
          container.style.cursor = 'default'
        }
      }
    }
  }, [edgeCreationMode, cy])

  // Creation hooks
  const { createNode } = useCreateNode()
  const { createEdge } = useCreateEdge()
  // The Cytoscape.js listeners live until the next full render, which style and
  // table changes no longer cause (#861): call the latest createEdge, not the
  // one from the render that registered them. Updated in a layout effect, not
  // during render, so it only ever holds a committed render's callback and is
  // current before the next user event.
  const createEdgeRef = useRef(createEdge)
  useLayoutEffect(() => {
    createEdgeRef.current = createEdge
  }, [createEdge])

  // ============================================================================
  //                            Application Store State
  // ============================================================================
  // This section contains all state selectors and actions for accessing and
  // updating application-wide models and view state from various stores.
  // These include network view models, visual styles, tables, summaries,
  // selection state, viewport state, undo/redo, and debug flags.
  // ============================================================================

  // Active network view id from UI state
  const activeNetworkId: IdType = useUiStateStore(
    (state) => state.ui.activeNetworkView,
  )
  // Ref to keep track of the current active network id
  const activeNetworkIdRef = useRef(activeNetworkId)
  useEffect(() => {
    activeNetworkIdRef.current = activeNetworkId
  }, [activeNetworkId])

  // View model store actions and selectors
  const setComputedView = useViewModelStore((state) => state.setComputedView)
  const getViewModel: (id: IdType) => NetworkView | undefined =
    useViewModelStore((state) => state.getViewModel)
  const exclusiveSelect = useViewModelStore((state) => state.exclusiveSelect)
  const toggleSelected = useViewModelStore((state) => state.toggleSelected)
  const updateNodePositions = useViewModelStore(
    (state) => state.updateNodePositions,
  )

  // Visual style store actions and selectors
  const visualStyles = useVisualStyleStore((state) => state.visualStyles)

  // Visual editor properties from UI state
  const visualEditorProperties = useUiStateStore(
    (state) => state.ui.visualStyleOptions[id]?.visualEditorProperties,
  )

  // Table and summary stores
  const tables = useTableStore((state) => state.tables)
  const summaries = useNetworkSummaryStore((state) => state.summaries)
  // This network's typed annotations, as last read. Painting calls the store's
  // `get`, which re-reads a changed summary; this selector re-renders on that.
  const annotationList = useAnnotationStore((state) => state.annotations[id])

  // Bumped by every topology action. Networks are mutated in place, so this is
  // the only value that says their nodes or edges changed (#861).
  const topologyVersion: number | undefined = useNetworkStore((state) =>
    state.topologyVersions.get(id),
  )

  // Networks of config.json's webglMinElements or more draw with WebGL
  // (cyjsWebgl.ts). The renderer is chosen when the instance is created, so
  // crossing the threshold, or a renderer choice in the debug menu
  // (DebugIndicator), recreates it.
  const { webglMinElements, framedLoadStreamedEdges, framedLoadEdgeReleases } =
    useContext(AppConfigContext)
  const rendererOverride = useRendererOverride()
  const elementCount: number = useMemo(
    () =>
      network === undefined ? 0 : network.nodes.length + network.edges.length,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- networks are mutated in place; the topology version marks a change
    [network, topologyVersion],
  )
  // Whether the current instance shows the hover class: canvas instances only
  const hoverClassRef = useRef<boolean>(true)

  // Leave edge creation mode once its source node is gone, whatever removed
  // it (a menu, an undo, an app). Keyed on the topology version, which every
  // node or edge change bumps.
  useEffect(() => {
    const isGone = isEdgeCreationSourceGone(edgeCreationMode, (nodeId) =>
      (useNetworkStore.getState().networks.get(id)?.nodes ?? []).some(
        (node) => node.id === nodeId,
      ),
    )
    if (isGone) {
      logUi.info(
        '[CyjsRenderer] Edge creation mode ended: its source node is gone',
      )
      setEdgeCreationMode(EDGE_CREATION_MODE_OFF)
    }
  }, [edgeCreationMode, id, topologyVersion])

  // Renderer function and viewport state
  const setRendererFunction = useRendererFunctionStore(
    (state) => state.setFunction,
  )
  const setViewport = useRendererStore((state) => state.setViewport)
  const getViewport = useRendererStore((state) => state.getViewport)

  // Undo/redo stack for post-edit actions
  const { postEdit } = useUndoStack()

  // "Applying layout..." shows on the view of the network being laid out,
  // which need not be the active one (#979)
  const isRunning: boolean = useLayoutStore((state) =>
    isLayoutRunningOn(state, id, activeNetworkId),
  )

  const networkView: NetworkView | undefined = getViewModel(id)
  const vs: VisualStyle = visualStyles[id]

  // Whether this network met the WebGL threshold at the last commit. It keeps
  // WebGL down to 90% of the threshold, so an add and its undo at the
  // threshold do not recreate the instance twice (cyjsWebgl.ts). Another
  // network starts from the plain threshold.
  const lastLargeRef = useRef<{ id: IdType; large: boolean } | null>(null)
  const wasLarge: boolean =
    lastLargeRef.current?.id === id && lastLargeRef.current.large
  const large: boolean = isLargeNetwork(
    elementCount,
    webglMinElements,
    wasLarge,
  )
  useEffect(() => {
    lastLargeRef.current = { id, large }
  }, [id, large])

  // A network created in this tab is saved before it is drawn: drawing a large
  // one keeps the main thread busy, and nothing is written meanwhile (#1141).
  // An empty one takes no time to draw, and must be on screen before its first
  // nodes come: they are then not fitted (#1102).
  const isFirstSaveDone: boolean = useFirstSave(id)
  const mayDraw: boolean = isFirstSaveDone || elementCount === 0
  // Until then the canvas shows the previous network, and takes no clicks or
  // drags: they would change a network the user has left or, for an annotation,
  // the new network (useAnnotationEditor).
  const showsPreviousNetwork: boolean =
    !mayDraw && renderedRef.current?.networkId !== id

  const wantsWebgl: boolean = usesWebgl(
    elementCount,
    webglMinElements,
    rendererOverride,
    wasLarge,
  )
  // False once WebGL 2 is found missing, fails to start or loses its context;
  // every network then draws on the canvas renderer until reload.
  const webglAvailable: boolean = useWebglAvailable(mayDraw && wantsWebgl)
  // A network that waits for its save leaves the renderer as it is: starting
  // WebGL blocks the main thread too, for seconds when the GPU is busy.
  const lastWebglRef = useRef<boolean>(false)
  const webgl: boolean = mayDraw
    ? wantsWebgl && webglAvailable
    : lastWebglRef.current
  useEffect(() => {
    lastWebglRef.current = webgl
  }, [webgl])

  // Painted behind the annotations. Derived rather than held in state, which
  // lagged one render behind the style and painted the previous color.
  const bgColor: string =
    (vs?.networkBackgroundColor?.defaultValue as string | undefined) ??
    '#FFFFFF'

  const table = tables[id]
  const summary = summaries[id]

  // App-supplied per-node images. Applied as Cytoscape.js element style
  // bypasses, never as element data — see nodeGraphicsApply.ts for why, and for
  // why they cannot reach CX2.
  const nodeGraphics = useNodeGraphicsSync(id)

  // Keep the graph centered when a docked panel (or the window) resizes the
  // canvas, as Cytoscape Desktop does — Cytoscape.js alone anchors top-left.
  useCenterAnchoredResize(cy, cyContainer)
  // Record every zoom change and its cause (debug.viewportTrace()).
  useViewportTrace(cy, cyContainer)
  const nodeGraphicsRef = useRef<
    Record<IdType, ResolvedNodeGraphics> | undefined
  >(nodeGraphics)
  nodeGraphicsRef.current = nodeGraphics

  // Networks already warned that their chart custom graphics are hidden
  // (MAX_CHART_NODES), so a restyle does not repeat the warning.
  const addMessage = useMessageStore((state) => state.addMessage)
  const chartLimitWarnedRef = useRef(new Set<IdType>())

  /**
   * Paints the network's annotations, and the background behind them, on
   * the canvases created with the Cytoscape instance.
   *
   * The typed list comes from the annotation store, which parses
   * `__Annotations` once per value; a network with no summary (the
   * HierarchyViewer subnetwork) has its list loaded there directly.
   *
   * Runs on every full render and whenever the annotations or the background
   * color change, since style changes no longer redraw the network.
   * `cy.removeAllListeners()` in renderNetwork drops the canvases' redraw
   * handlers, so they are re-attached here; `attach()` is idempotent.
   */
  const paintAnnotations = (): void => {
    const annotationLayers = annotationLayersRef.current
    if (annotationLayers === null) {
      return
    }

    const annotations = useAnnotationStore.getState().get(id)

    annotationLayers.setAnnotations(annotations)
    annotationLayers.setBackgroundColor(
      annotations.length > 0 ? bgColor : undefined,
    )
    annotationLayers.attach()
    annotationLayers.redraw()
  }

  /**
   * Renders the Cytoscape.js network visualization based on the current network data, view, and visual style.
   *
   * This function is responsible for:
   *   - Clearing and re-initializing the Cytoscape.js instance with the latest network and style data.
   *   - Applying the current visual style to the network.
   *   - Adding nodes and edges to the Cytoscape.js instance.
   *   - Restoring or fitting the viewport as appropriate.
   *   - Setting up all relevant event listeners for user interaction, including:
   *       - Box selection
   *       - Single selection (tap)
   *       - Node dragging (grab/dragfree)
   *       - Mouseover/mouseout for hover effects
   *       - Viewport changes (zoom/pan)
   *   - Rendering network annotations if present.
   *   - Managing selection state and hover state.
   *   - Ensuring undo/redo support for node movement.
   *
   * @param {boolean} [forceFit=true] - If true, fits the network to the viewport if no saved viewport is found.
   *                                    If false, only restores the saved viewport or leaves the view unchanged.
   *
   * The function is idempotent: it returns early when the instance already shows this network at
   * its current topology version. Style, table and visual editor changes never need it:
   * onStyleModelUpdate applies them to the elements on screen (#861).
   */
  /**
   * The end of renderNetwork for a large network: adds the nodes, then
   * the edges, across animation frames, with a progress bar. renderNetwork
   * has already set the stylesheet, the listeners and the viewport.
   *
   * Once the last node is in, it applies node images and, when renderNetwork
   * fitted the node coordinates and the camera has not moved since, fits the
   * nodes with their sizes and labels. No edge is measured for a fit.
   *
   * The network is on screen (renderedRef) only when the last edge is in.
   * Until then the in-place updates skip it, so catchUpAfterLoad applies the
   * topology, style, annotation and selection changes made during the load.
   */
  const startFramedRender = (
    nodes: Parameters<typeof startFramedLoad>[1],
    edges: Parameters<typeof startFramedLoad>[2],
    refitNodes: boolean,
    inputs: StyleInputs,
  ): void => {
    const entry: {
      readonly cy: Core
      readonly networkId: IdType
      load: FramedLoad | null
    } = { cy, networkId: id, load: null }
    loadRef.current = entry
    const fittedTo = { zoom: cy.zoom(), pan: cy.pan() }
    const isCurrent = (): boolean => loadRef.current === entry

    entry.load = startFramedLoad(cy, nodes, edges, {
      streamedEdges:
        framedLoadStreamedEdges ??
        (webgl ? STREAMED_EDGES.webgl : STREAMED_EDGES.canvas),
      edgeReleases: framedLoadEdgeReleases ?? EDGE_RELEASES,
      onNodesAdded: () => {
        if (!isCurrent()) return
        resetNodeGraphics(cy)
        applyNodeGraphics(cy, nodeGraphicsRef.current)
        const pan = cy.pan()
        // A position fit made on a canvas not laid out yet stays pending:
        // useCenterAnchoredResize redoes it from the positions once it is.
        if (
          refitNodes &&
          !hasPendingFit(cy) &&
          cy.zoom() === fittedTo.zoom &&
          pan.x === fittedTo.pan.x &&
          pan.y === fittedTo.pan.y
        ) {
          fitNetwork(cy, annotationExtent)
        }
      },
      onFrame: (progress) => {
        if (isCurrent() && progress.added < progress.total) {
          setLoadProgress(progress)
        }
      },
      onDone: () => {
        if (!isCurrent()) return
        loadRef.current = null
        setLoadProgress(null)
        renderedRef.current = { cy, networkId: id, topologyVersion }
        appliedStyleInputsRef.current = inputs
        catchUpRef.current()
      },
    })
  }

  const renderNetwork = (forceFit: boolean = true): void => {
    // Early exit if Cytoscape instance is not ready or the network is already on screen
    if (
      network === undefined ||
      cy === null ||
      // `cy` state can hold an instance the mount effect's cleanup already
      // destroyed (React StrictMode re-runs effects before setCy lands).
      cy.destroyed() ||
      isNetworkOnScreen(renderedRef.current, cy, id, topologyVersion) ||
      // Being added in frames: the load applies what changed meanwhile when
      // it ends (catchUpAfterLoad)
      (loadRef.current?.cy === cy && loadRef.current?.networkId === id)
    ) {
      return
    }

    // The node/edge tables and the visual style are dereferenced unconditionally
    // below. A network can be present without them: `cyNetworks`, `cyTables` and
    // `cyStyleBindings` are separate IndexedDB rows, so cross-tab hydration can
    // deliver them in different batches, and a delete can remove them while this
    // renderer is still mounted. NetworkPanel already waits for the tables before
    // mounting; this is the backstop for the other mount paths (NetworkTabs) and
    // for data disappearing mid-session.
    //
    // A new network waits here for its first save (useFirstSave). The canvas
    // keeps the previous network until then: a few frames, as a rule.
    //
    // onNetworkDataCompleted renders the network once nothing is missing.
    if (table === undefined || vs === undefined || !mayDraw) {
      logUi.info(
        `[${CyjsRenderer.name}]: Skipping render of ${id} — ${mayDraw ? 'table or visual style not loaded' : 'not saved'} yet`,
      )
      // The outgoing network's load stops: its catch-up would apply this
      // network's annotations, positions and selection to its elements.
      if (loadRef.current !== null) {
        renderedRef.current = null
        cancelFramedLoad()
        setLoadProgress(null)
      }
      return
    }

    // Whoever waits goes on after this function has returned
    firstRenderRef.current?.settle(true)

    // Nothing is on screen until this render completes.
    renderedRef.current = null
    appliedStyleInputsRef.current = null
    // The outgoing network's load adds nothing more
    cancelFramedLoad()
    setLoadProgress(null)

    // Save the outgoing network's camera before the instance shows another one.
    flushPendingViewportSave()

    // Remove all event listeners and elements from the Cytoscape instance
    cy.removeAllListeners()
    // A fit still waiting to be redone belongs to the outgoing network.
    cancelPendingFit(cy)
    cy.startBatch()
    cy.remove('*')

    // The elements holding the node-graphics bypasses are gone, so the overlay
    // must be re-applied in full below rather than diffed against a stale copy.
    resetNodeGraphics(cy)

    // Prepare the data sources for visual style application
    const data: NetworkViewSources = {
      network,
      networkView,
      nodeTable: table.nodeTable,
      edgeTable: table.edgeTable,
      visualStyle: vs,
      visualEditorProperties,
      onChartsHidden: chartLimitWarner(
        id,
        chartLimitWarnedRef.current,
        addMessage,
      ),
    }

    // Apply the visual style to the network view model
    const updatedNetworkView: NetworkView = VisualStyleFn.applyVisualStyle(data)

    // Every element with its final data, selected as the view says
    const { nodes, edges, stylesheet } = createCyElements(
      network.edges,
      updatedNetworkView,
      vs,
      visualEditorProperties,
      {
        selection: {
          nodes: networkView?.selectedNodes ?? [],
          edges: networkView?.selectedEdges ?? [],
        },
      },
    )

    // The stylesheet goes in before the elements, so endBatch styles each
    // element once, from the new stylesheet
    cy.style(stylesheet as any)
    appliedStylesheetRef.current = JSON.stringify(stylesheet)
    openedEmptyRef.current = nodes.length === 0
    // A large network is added after the viewport is set, across frames:
    // one add of every element, then cy.fit, blocks for seconds.
    const framed = nodes.length + edges.length > FRAMED_LOAD_MIN_ELEMENTS
    if (!framed) {
      cy.add(nodes)
      cy.add(edges)
    }

    // The view row does not store computed values, so a view loaded from
    // IndexedDB has none until this point. Readers outside this renderer
    // (node-graphics requests) take node size from the store. A view that
    // already holds them (after a delete) is left alone: replacing it makes
    // every view subscriber re-render.
    if (
      networkView !== undefined &&
      ViewModelFn.lacksComputedValues(networkView, updatedNetworkView)
    ) {
      setComputedView(id, updatedNetworkView)
    }

    // --- Event Listeners ---

    // Box selection: handle selection after box selection ends (debounced)
    cy.on(
      'boxend',
      debounce(() => {
        const selectedNodes: IdType[] = []
        const selectedEdges: IdType[] = []
        cy.elements(':selected').forEach((ele: SingularElementArgument) => {
          const eleId: string = ele.data('id')
          if (ele.isNode()) {
            selectedNodes.push(eleId)
          } else {
            selectedEdges.push(eleId)
          }
        })
        exclusiveSelect(id, selectedNodes, selectedEdges)
      }, 100),
    )

    // --- Edge Creation Mode: Handle clicks when in creation mode ---
    // This handler must be registered BEFORE the general tap handler
    // to intercept node clicks during edge creation mode
    const edgeCreationTapHandler = (e: EventObject): void => {
      const currentMode = edgeCreationModeRef.current

      // Safety check: ensure target is an element with isNode method
      const targetIsNode =
        typeof e.target.isNode === 'function' && e.target.isNode()

      logUi.info('[CyjsRenderer] edgeCreationTapHandler fired', {
        modeActive: currentMode.active,
        sourceNodeId: currentMode.sourceNodeId,
        targetIsNode,
        targetId: targetIsNode ? e.target.data('id') : null,
        targetType:
          e.target === cy
            ? 'core'
            : typeof e.target.isNode === 'function'
              ? 'element'
              : 'unknown',
      })

      if (!currentMode.active || !currentMode.sourceNodeId) {
        logUi.info(
          '[CyjsRenderer] edgeCreationTapHandler: Mode not active, returning',
        )
        return
      }

      // Check if target is a node (and has the isNode method)
      if (!targetIsNode) {
        logUi.info(
          '[CyjsRenderer] edgeCreationTapHandler: Target is not a node, returning',
        )
        return
      }

      // Prevent default selection behavior in edge creation mode
      e.stopPropagation()
      e.stopImmediatePropagation()

      // Tapping the source node itself creates a self-loop
      const endpoints = resolveEdgeCreationTap(currentMode, e.target.data('id'))
      if (endpoints === null) {
        return
      }
      const { sourceNodeId, targetNodeId } = endpoints

      logUi.info(
        '[CyjsRenderer] edgeCreationTapHandler: Processing edge creation',
        {
          sourceNodeId,
          targetNodeId,
        },
      )

      // Exit edge creation mode
      logUi.info(
        '[CyjsRenderer] edgeCreationTapHandler: Exiting edge creation mode and creating edge',
      )
      setEdgeCreationMode(EDGE_CREATION_MODE_OFF)

      // Create edge directly with default empty attributes
      createEdgeRef.current(id, sourceNodeId, targetNodeId, { attributes: {} })
    }
    cy.on('tap', 'node', edgeCreationTapHandler)

    // Single selection: handle tap events for background, nodes, and edges
    cy.on('tap', (e: EventObject) => {
      // Get the currently active network ID from the ref
      const activeId: string = activeNetworkIdRef.current

      // If in edge creation mode, let the edge creation handler process node clicks
      if (edgeCreationModeRef.current.active) {
        const targetIsNode =
          typeof e.target.isNode === 'function' && e.target.isNode()

        logUi.info(
          '[CyjsRenderer] General tap handler: Edge creation mode is active',
          {
            targetIsNode,
            targetIsCy: e.target === cy,
            targetId: targetIsNode ? e.target.data('id') : null,
          },
        )

        if (e.target === cy) {
          // Background click: exit edge creation mode
          logUi.info(
            '[CyjsRenderer] General tap handler: Background click, exiting edge creation mode',
          )
          setEdgeCreationMode(EDGE_CREATION_MODE_OFF)
        } else if (targetIsNode) {
          // Node click: let the edge creation handler process it
          // Don't do normal selection
          logUi.info(
            '[CyjsRenderer] General tap handler: Node clicked in edge creation mode, returning early to let edgeCreationTapHandler process',
          )
          return
        }
        // For edges, still allow normal selection even in edge creation mode
      }

      // Determine if shift or meta key is pressed for multi-selection
      const shiftOrMetaKeyPressed =
        e.originalEvent.shiftKey || e.originalEvent.metaKey

      // If the active network is not the current one, prevent selection
      if (
        activeId !== undefined &&
        activeId !== '' &&
        id !== '' &&
        id !== activeId
      ) {
        // Lock selection for the rest of this tap only: Cytoscape.js selects
        // the tapped element right after emitting `tap`, in the same handler.
        // The lock also blocks programmatic select(), so left on it kept the
        // search's selection off this canvas once it became active (#921).
        cy.autounselectify(true)
        queueMicrotask(() => cy.autounselectify(false))
        return
      }

      // Handle background click
      if (e.target === cy) {
        if (shiftOrMetaKeyPressed === false) {
          // Deselect all if no modifier key is pressed
          exclusiveSelect(id, [], [])
        }
      } else {
        // Safety check: ensure target has element methods
        const targetIsNode =
          typeof e.target.isNode === 'function' && e.target.isNode()
        const targetIsEdge =
          typeof e.target.isEdge === 'function' && e.target.isEdge()

        if (targetIsNode || targetIsEdge) {
          // Handle node or edge click
          if (shiftOrMetaKeyPressed) {
            toggleSelected(id, [e.target.data('id')])
          } else {
            const selectedNodes: IdType[] = []
            const selectedEdges: IdType[] = []
            if (targetIsNode) {
              selectedNodes.push(e.target.data('id'))
            } else if (targetIsEdge) {
              selectedEdges.push(e.target.data('id'))
            }
            exclusiveSelect(id, selectedNodes, selectedEdges)
          }
        }
      }
      // Always re-enable selection after tap
      cy.autounselectify(false)
    })

    // Nodes stay put when dragged in a read-only view.
    cy.autoungrabify(readOnly)

    // --- Right-click Context Menu ---
    cy.on('cxttap', (e: EventObject) => {
      // Every item of the menu edits the network.
      if (readOnly) {
        return
      }

      // Safety check: ensure target methods exist before calling
      const targetIsNode =
        typeof e.target.isNode === 'function' && e.target.isNode()
      const targetIsEdge =
        typeof e.target.isEdge === 'function' && e.target.isEdge()

      logUi.info('[CyjsRenderer] cxttap event fired', {
        target: e.target,
        isNode: targetIsNode,
        isEdge: targetIsEdge,
        isCore: e.target === cy,
      })

      // Prevent default browser context menu
      e.originalEvent.preventDefault()

      // Get the currently active network ID from the ref
      const activeId: string = activeNetworkIdRef.current

      // If the active network is not the current one, ignore
      if (
        activeId !== undefined &&
        activeId !== '' &&
        id !== '' &&
        id !== activeId
      ) {
        logUi.info('[CyjsRenderer] cxttap: Ignoring - network not active', {
          activeId,
          currentId: id,
        })
        return
      }

      // Get click position in screen coordinates
      const containerElement = cy.container()
      if (!containerElement) {
        logUi.warn('[CyjsRenderer] cxttap: No container element')
        return
      }

      const clientX = e.originalEvent.clientX
      const clientY = e.originalEvent.clientY

      // Convert click coordinates to network coordinates.
      //
      // Cytoscape's renderer projection expects coordinates relative to the container,
      // not viewport (clientX/clientY). Prefer event-provided model coordinates when available.
      let networkPosition: [number, number] = [0, 0]
      const eventPos = (e as any).position
      if (
        eventPos &&
        typeof eventPos.x === 'number' &&
        !isNaN(eventPos.x) &&
        typeof eventPos.y === 'number' &&
        !isNaN(eventPos.y)
      ) {
        networkPosition = [eventPos.x, eventPos.y]
      } else {
        const rect = containerElement.getBoundingClientRect()
        const xInContainer = clientX - rect.left
        const yInContainer = clientY - rect.top
        const pos = cy
          .renderer()
          .projectIntoViewport(xInContainer, yInContainer)
        // Ensure position values are valid numbers (fallback to 0 if undefined/NaN)
        networkPosition = [
          typeof pos.x === 'number' && !isNaN(pos.x) ? pos.x : 0,
          typeof pos.y === 'number' && !isNaN(pos.y) ? pos.y : 0,
        ]
      }

      // Determine what was clicked
      let clickedNodeId: IdType | null = null
      let clickedEdgeId: IdType | null = null

      if (targetIsNode) {
        clickedNodeId = e.target.data('id')
        logUi.info('[CyjsRenderer] cxttap: Node clicked', { clickedNodeId })
      } else if (targetIsEdge) {
        clickedEdgeId = e.target.data('id')
        logUi.info('[CyjsRenderer] cxttap: Edge clicked', { clickedEdgeId })
      } else {
        logUi.info('[CyjsRenderer] cxttap: Canvas clicked', { networkPosition })
      }

      // Open context menu
      logUi.info('[CyjsRenderer] cxttap: Opening context menu', {
        anchorPosition: { top: clientY, left: clientX },
        networkPosition: clickedNodeId === null ? networkPosition : null,
        clickedNodeId,
        clickedEdgeId,
      })

      // Flag to suppress the browser's contextmenu event that follows cxttap.
      // The contextmenu DOM event fires after mouseup, by which time the MUI
      // backdrop is already rendered on top — so the event targets the backdrop,
      // not cy-container. We suppress it here regardless of the target element.
      suppressNextContextMenu.current = true

      setContextMenu({
        open: true,
        anchorPosition: { top: clientY, left: clientX },
        networkPosition: clickedNodeId === null ? networkPosition : null,
        clickedNodeId,
        clickedEdgeId,
        networkId: id,
      })
    })

    // --- Node Dragging ---

    // One drag is one undo entry, however many nodes it moved (#870)
    if (!readOnly) {
      listenForNodeDrags(
        cy,
        ({ from, to }): void => {
          updateNodePositions(id, to)
          // The position effect skips this object: no sync, no auto-fit
          draggedNodeViewsRef.current = getViewModel(id)?.nodeViews ?? null
          postEdit(
            UndoCommandType.MOVE_NODES,
            `Move Nodes`,
            [id, from],
            [id, to],
            id,
          )
        },
        {
          // Read the store: this listener outlives the render that registered it.
          positionBeforeDrag: (nodeId) => {
            const nodeView: NodeView | undefined =
              getViewModel(id)?.nodeViews[nodeId]
            return nodeView === undefined ? undefined : [nodeView.x, nodeView.y]
          },
        },
      )
    }

    // --- Hover Effects ---

    // The listeners set the class themselves: React state per hover would
    // re-render the whole component on top of the redraw the class costs.
    // A WebGL instance gets no hover class: its redraw still costs about
    // 340 ms per hover at 117,000 elements (CyjsRenderer_docs/performance.md).
    cy.on('mouseover', 'node, edge', (e: EventObject): void => {
      const targetNode = e.target
      if (hoverClassRef.current) {
        targetNode.addClass('hover')
      }

      // In edge creation mode, highlight valid target nodes.
      // The source node is a valid target too: it creates a self-loop.
      const currentMode = edgeCreationModeRef.current
      const targetIsNode =
        typeof targetNode.isNode === 'function' && targetNode.isNode()
      if (
        isEdgeCreationTarget(
          currentMode,
          targetIsNode ? targetNode.data('id') : null,
        )
      ) {
        targetNode.addClass('edge-creation-target')
      }
    })
    cy.on('mouseout', 'node, edge', (e: EventObject): void => {
      e.target.removeClass('hover edge-creation-target')
    })

    // --- Viewport Change Tracking ---

    /**
     * Handles viewport (zoom/pan) changes and updates the application state.
     * Debounced to avoid excessive updates.
     */
    const viewportChangeHandler = debounce((): void => {
      const zoom = cy.zoom()
      const pan = cy.pan()
      // Record the canvas size the pan is relative to, so a restore into a
      // canvas that was resized meanwhile keeps the same center (see
      // viewportRestore.ts). While hidden (0 x 0, e.g. the Cell View tab is
      // selected) that is still the last visible size, not 0 x 0.
      const size = panReferenceSize(cy)
      const newViewport: ViewPort = {
        zoom,
        pan: { x: pan.x, y: pan.y },
        ...(size !== null ? { width: size.width, height: size.height } : {}),
      }

      // Update viewport in the renderer store
      setViewport('cyjs', id, newViewport)
    }, 300)

    // Store the handler in a ref for later use
    viewportChangeHandlerRef.current = viewportChangeHandler
    cy.on('viewport', viewportChangeHandler)
    traceZoomEvents(cy, id)

    // --- Annotation Rendering ---
    paintAnnotations()

    // --- Finalize Rendering ---

    // End Cytoscape.js batch operation: styles every element
    cy.endBatch()

    // Must follow endBatch(): node.width()/height() feed the SVG size wrapper
    // and only report correct values once the elements are styled. A framed
    // load applies them once its last node is in.
    if (!framed) {
      applyNodeGraphics(cy, nodeGraphicsRef.current)
    }

    // Both the restore and the fit compute with cy's cached canvas size, which
    // can be stale here: a network switch that opens or closes the right panel
    // (a hierarchy network does) resizes the container before Cytoscape.js's
    // debounced resize or useCenterAnchoredResize has caught up. Refresh it so
    // the first frame is already right instead of jumping a frame later.
    cy.resize()

    // Restore saved viewport if available, otherwise fit the network if forceFit is true
    const savedViewport = getViewport('cyjs', id)
    if (savedViewport) {
      cy.zoom(savedViewport.zoom)
      cy.pan(panForCanvasSize(savedViewport, cy.width(), cy.height()))
      // Restored into a hidden canvas, the pan cannot be adjusted yet and stays
      // relative to the saved size: declare it, so the first show re-centers
      // it (a hierarchy network re-opened with its Cell View tab selected).
      if (
        savedViewport.width !== undefined &&
        savedViewport.height !== undefined
      ) {
        setPanReferenceSize(cy, {
          width: savedViewport.width,
          height: savedViewport.height,
        })
      }
    } else if (forceFit) {
      if (nodes.length === 0 && annotationExtent() === undefined) {
        // Nothing to fit: start at the origin, not at the camera the previous
        // network left on the shared instance. Not saved, so nodes an app
        // then adds out of frame are still fitted (fitAfterPositionSync).
        cy.reset()
        viewportChangeHandler.cancel()
      } else if (framed) {
        // No element is drawn yet: fit the node coordinates. On a canvas not
        // laid out yet the fit waits for its size. Without an extent (one
        // node) the camera is left alone, and the refit once the nodes are
        // in fits it. paintAnnotations() above set the annotations.
        fitToNodePositions(cy, nodes, FIT_PADDING, annotationExtent)
      } else {
        // The nodes with their sizes and labels, and the annotations. Edges
        // are not measured: computing every curve was most of the load of a
        // network of many parallel edges.
        fitNetwork(cy, annotationExtent)
      }
    }

    if (framed) {
      startFramedRender(nodes, edges, !savedViewport && forceFit, {
        visualStyle: vs,
        table,
        visualEditorProperties,
      })
      return
    }

    // The network is on screen, styled from these inputs. From here on,
    // onStyleModelUpdate applies changes in place. This used to be a 1000 ms
    // timer, and a change made before it fired was drawn but never written
    // back to ViewModelStore (#861).
    renderedRef.current = { cy, networkId: id, topologyVersion }
    appliedStyleInputsRef.current = {
      visualStyle: vs,
      table,
      visualEditorProperties,
    }
  }

  /**
   * Brings the network on screen to its current topology: adds the nodes and
   * edges it lacks, removes those the network no longer has, and leaves every
   * other element in place. `cy.add` styles only the added elements
   * and their connected nodes, so a node added to or deleted from a large
   * network no longer restyles and redraws the whole graph.
   *
   * Listeners, the viewport, annotations and the selection of the elements
   * that stay are untouched. Elements are built as renderNetwork builds them,
   * because an added or removed element can change the stylesheet's base
   * rules, the data of the elements that stay, and which edges are bundled.
   *
   * Only for the network `cy` already shows: renderNetwork draws a new network
   * or a new instance in full.
   */
  const updateTopology = (): void => {
    if (
      network === undefined ||
      cy === null ||
      cy.destroyed() ||
      !isShowing(renderedRef.current, cy, id) ||
      isNetworkOnScreen(renderedRef.current, cy, id, topologyVersion)
    ) {
      return
    }
    if (table === undefined || vs === undefined) {
      logUi.info(
        `[${CyjsRenderer.name}]: Skipping topology update of ${id} — table or visual style not loaded`,
      )
      return
    }

    const data: NetworkViewSources = {
      network,
      networkView,
      nodeTable: table.nodeTable,
      edgeTable: table.edgeTable,
      visualStyle: vs,
      visualEditorProperties,
      onChartsHidden: chartLimitWarner(
        id,
        chartLimitWarnedRef.current,
        addMessage,
      ),
    }
    const updatedNetworkView: NetworkView = VisualStyleFn.applyVisualStyle(data)
    const { nodes, edges, stylesheet } = createCyElements(
      network.edges,
      updatedNetworkView,
      vs,
      visualEditorProperties,
      {
        selection: {
          nodes: networkView?.selectedNodes ?? [],
          edges: networkView?.selectedEdges ?? [],
        },
      },
    )

    const stylesheetJson = JSON.stringify(stylesheet)
    cy.startBatch()
    // Before the elements are added, so endBatch styles each new element once
    if (stylesheetJson !== appliedStylesheetRef.current) {
      cy.style(stylesheet as any)
      appliedStylesheetRef.current = stylesheetJson
    }
    syncCyElements(cy, nodes, edges)
    cy.endBatch()

    // Paints the images of added nodes and forgets those of removed ones
    applyNodeGraphics(cy, nodeGraphicsRef.current)

    // Added elements have no computed values in the store yet
    if (
      networkView !== undefined &&
      ViewModelFn.lacksComputedValues(networkView, updatedNetworkView)
    ) {
      setComputedView(id, updatedNetworkView)
    }

    renderedRef.current = { cy, networkId: id, topologyVersion }
    appliedStyleInputsRef.current = {
      visualStyle: vs,
      table,
      visualEditorProperties,
    }
  }

  /**
   * Effect: Render the new network when the `network` prop changes.
   * e.g. when the users click another network in the workspace, the new network is loaded and this effect is triggered.
   */
  useEffect(
    function onLoadNewNetwork() {
      // An instance replaced for WebGL is destroyed until setCy lands; the
      // new one renders the network itself (onCyJsRendererChange)
      if (id === '' || cy === null || cy.destroyed()) return
      renderNetwork()
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on network prop; the [cy] effect covers instance creation
    [network],
  )

  /**
   * Effect: Adds and removes the changed elements, without fitting the view,
   * when the network's topology changes: nodes or edges added, removed or
   * replaced (e.g. creation, deletion, undo of a deletion, or an app editing
   * the network through the App API). The elements that stay are not redrawn;
   * see updateTopology.
   *
   * Keyed on `NetworkStore.topologyVersions`, which every topology action
   * bumps. Element counts used to be the trigger, and they miss a replacement
   * of as many elements as were removed (#861). The effect only acts once the
   * network is on screen; until then the first render draws every element
   * anyway, and updateTopology returns early when the version on screen is
   * current.
   */
  useEffect(
    function onTopologyChange() {
      if (network === undefined || id === '' || cy === null || cy.destroyed()) {
        return
      }
      if (!isShowing(renderedRef.current, cy, id)) {
        return
      }
      updateTopology()
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the topology version is the intended trigger; updateTopology is a new closure each render
    [topologyVersion],
  )

  /**
   * Effect: Updates the Cytoscape.js rendered style and view model when relevant application state changes.
   *
   * This effect is triggered whenever the visual style (`vs`), table data (`table`), or
   * visual editor properties (`visualEditorProperties`) change. It applies the computed
   * visual style to the Cytoscape.js instance, updates the node and edge styles,
   * and persists the updated view model.
   *
   * It is the only path for these changes once the network is on screen:
   * renderNetwork returns early then, rather than redrawing every element (#861).
   * Until the network is on screen there is nothing to update. The render that
   * puts it there applies the current inputs and records them, and this effect
   * skips inputs that were already applied (they reach it in that same commit).
   *
   * Note: `networkView` must NOT be a dependency — this effect writes it via
   * setComputedView with a new object each run, so adding it would loop forever.
   */
  const applyStyleInputs = (): void => {
    if (
      network === undefined ||
      cy === null ||
      cy.destroyed() ||
      table === undefined ||
      vs === undefined ||
      !isShowing(renderedRef.current, cy, id)
    ) {
      return
    }
    const inputs: StyleInputs = {
      visualStyle: vs,
      table,
      visualEditorProperties,
    }
    if (isSameStyleInputs(appliedStyleInputsRef.current, inputs)) {
      return
    }
    appliedStyleInputsRef.current = inputs

    const data: NetworkViewSources = {
      network,
      networkView,
      nodeTable: table.nodeTable,
      edgeTable: table.edgeTable,
      visualStyle: vs,
      visualEditorProperties,
      onChartsHidden: chartLimitWarner(
        id,
        chartLimitWarnedRef.current,
        addMessage,
      ),
    }
    const updatedNetworkView: NetworkView = VisualStyleFn.applyVisualStyle(data)
    // Built from the current style: which visual properties it maps decides
    // the stylesheet's selectors, and which values its base rules hold
    const { nodes, edges, stylesheet } = createCyElements(
      network.edges,
      updatedNetworkView,
      vs,
      visualEditorProperties,
    )

    // A one-cell edit usually leaves the stylesheet as it was. Setting it
    // again would restyle all elements, not only those whose data changed.
    const stylesheetJson = JSON.stringify(stylesheet)
    const stylesheetChanged = stylesheetJson !== appliedStylesheetRef.current
    cy.startBatch()
    if (stylesheetChanged) {
      cy.style(stylesheet as any)
      appliedStylesheetRef.current = stylesheetJson
    }
    applyCyElementData(cy, nodes)
    applyCyElementData(cy, edges)
    cy.endBatch()

    // A new stylesheet or a data write can change node sizes, so re-run the
    // apply to resize any SVG images. It skips nodes whose box is unchanged.
    applyNodeGraphics(cy, nodeGraphicsRef.current)

    // Keep the computed values in the store. The view row is not rewritten:
    // it does not store them.
    setComputedView(id, updatedNetworkView)
  }

  useEffect(
    function onStyleModelUpdate() {
      applyStyleInputs()
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- style/table triggers only; networkView is written here (loop)
    [vs, table, visualEditorProperties],
  )

  /**
   * Applies what changed while a framed load was adding the elements.
   * The in-place updates skip a network that is not on screen yet, so a
   * topology, style, annotation or selection change made during the load
   * reaches the canvas here. Each step is a no-op when nothing changed.
   */
  const catchUpAfterLoad = (): void => {
    // Built for the network on screen now: a load of another one skips it
    if (
      cy === null ||
      cy.destroyed() ||
      !isShowing(renderedRef.current, cy, id)
    ) {
      return
    }
    updateTopology()
    applyStyleInputs()
    paintAnnotations()
    const view = getViewModel(id)
    if (view === undefined) return
    // onNodePositionAndNodeDeletion skipped the load: a layout run meanwhile
    // moved nodes the load then added where the render first placed them
    cy.startBatch()
    cy.nodes().forEach((cyNode: NodeSingular) => {
      const nodeView = view.nodeViews[cyNode.id()]
      if (nodeView === undefined) return
      const { x, y } = cyNode.position()
      if (x !== nodeView.x || y !== nodeView.y) {
        cyNode.position({ x: nodeView.x, y: nodeView.y })
      }
    })
    cy.endBatch()
    syncCySelection(cy, view.selectedNodes, view.selectedEdges)
  }
  // Effect-event pattern: a load ends frames after the render that started it
  const catchUpRef = useRef(catchUpAfterLoad)
  useEffect(() => {
    catchUpRef.current = catchUpAfterLoad
  })

  /**
   * Effect: Paints app-supplied node images as they arrive.
   *
   * `useNodeGraphicsSync` runs render hooks in chunks across animation frames,
   * so most images land after the render that triggered them. The two apply
   * calls inside renderNetwork and onStyleModelUpdate only catch images that
   * already existed; this effect catches the rest.
   *
   * Cheap to run: applyNodeGraphics diffs against the last applied overlay and
   * returns immediately when nothing changed.
   */
  useEffect(
    function onNodeGraphicsChange() {
      if (cy === null || cy.destroyed()) return
      applyNodeGraphics(cy, nodeGraphics)
    },
    [nodeGraphics, cy],
  )

  /**
   * Effect: Synchronizes Cytoscape node elements with the application's nodeViews.
   * Updates node positions
   * Removes Cytoscape.js nodes not present in the view model
   * e.g. when a user deletes nodes from the network, the Cytoscape nodes are removed.
   * and fits the network if appropriate.
   *
   * A drag's own write is skipped by identity (`draggedNodeViewsRef`), so
   * the next layout, undo or app position change always reaches the canvas,
   * even after a drag during a framed load.
   */
  useEffect(
    function onNodePositionAndNodeDeletion() {
      const viewModel = getViewModel(id)
      // A destroyed instance (the `cy` state can still hold one right after the
      // mount effect's cleanup) has no renderer: cy.fit() below would throw,
      // and an error thrown in an effect takes down the whole renderer subtree.
      if (viewModel === undefined || cy === null || cy.destroyed()) {
        return
      }
      // A drag already placed its nodes: skip the sync and auto-fit
      if (viewModel.nodeViews === draggedNodeViewsRef.current) {
        draggedNodeViewsRef.current = null
        return
      }

      // Only the network on screen. Mid-load the node count differs from the
      // view's, and a cy.fit on the drawn elements is what the framed load
      // avoids: catchUpAfterLoad applies the positions once the load ends. A
      // network still waiting for its table or style has no elements here.
      if (!isShowing(renderedRef.current, cy, id)) {
        return
      }

      // Update node positions and remove nodes not in the view model
      const { nodeViews } = viewModel
      const viewCount = Object.keys(nodeViews).length
      const cyNodeCount = cy.nodes().length
      // Every style change writes a new view model and re-runs this, so
      // only nodes whose position differs are moved
      let moved = false
      cy.startBatch()
      cy.nodes().forEach((cyNode: NodeSingular) => {
        const nodeView = nodeViews[cyNode.id()]
        if (nodeView === undefined) {
          cy.remove(cyNode)
          moved = true
          return
        }
        const { x, y } = cyNode.position()
        if (x !== nodeView.x || y !== nodeView.y) {
          cyNode.position({ x: nodeView.x, y: nodeView.y })
          moved = true
        }
      })
      cy.endBatch()
      if (viewCount === cyNodeCount) {
        // Only fit if no saved viewport exists, otherwise preserve the current
        // viewport — unless new positions have moved the whole graph out of
        // frame, which is the one case where holding the camera still leaves
        // the user staring at blank canvas. A style or table edit moves no
        // node, so it never refits a saved camera.
        // The check reads node positions and styles: measuring every element
        // after a restyle cost about 6 s per edit at 18k nodes.
        const hasSavedViewport = !!getViewport('cyjs', id)
        const fitted = fitAfterPositionSync(
          cy,
          Object.values(nodeViews),
          { hasSavedViewport, moved, openedEmpty: openedEmptyRef.current },
          annotationExtent,
        )
        // The camera of a network opened empty was kept. No viewport event
        // saves it, and without a save the next open would fit the nodes.
        if (!fitted && !hasSavedViewport && viewCount > 0) {
          viewportChangeHandlerRef.current?.()
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on nodeViews; the rest is read fresh
    [networkView?.nodeViews],
  )

  /**
   * Effect: Synchronizes Cytoscape edge elements with the application's edgeViews.
   * Removes Cytoscape.js edges not present in the current view model.
   * e.g. when a user deletes edges from the network, the Cytoscape edges are removed.
   */
  useEffect(
    function onEdgeDeletion() {
      const viewModel = getViewModel(id)
      if (
        viewModel === undefined ||
        cy === null ||
        cy.destroyed() ||
        // Another network's edges, or a load that catchUpAfterLoad finishes
        !isShowing(renderedRef.current, cy, id)
      ) {
        return
      }

      const { edgeViews } = viewModel
      // Remove edges not present in the view model
      cy.edges().forEach((cyEdge: EdgeSingular) => {
        const cyEdgeId = cyEdge.data('id')
        if (edgeViews[cyEdgeId] === undefined) {
          cy.remove(cyEdge)
        }
      })
    },
    [networkView?.edgeViews, cy, id, getViewModel],
  )

  /**
   * Synchronize Cytoscape.js selection state with application-level selection state.
   * Ensures that the visual selection in Cytoscape matches the selection in the view model.
   * e.g. when a user changes the selected nodes or edges from the network, the Cytoscape nodes and edges are updated.
   */
  useEffect(
    function onElementSelection() {
      if (
        cy === null ||
        cy.destroyed() ||
        networkView === undefined ||
        networkView === null
      ) {
        return
      }
      // Elements of another network: one still waiting for its table or
      // style has none here yet
      const loading =
        loadRef.current?.cy === cy && loadRef.current?.networkId === id
      if (!isShowing(renderedRef.current, cy, id) && !loading) {
        return
      }

      syncCySelection(cy, networkView.selectedNodes, networkView.selectedEdges)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- selection fields are the intended granularity; whole networkView would resync on every view mutation
    [networkView?.selectedNodes, networkView?.selectedEdges],
  )

  /** Destroy the instance, releasing its WebGL context first. */
  const destroyInstance = (): void => {
    if (cyInstance.current !== null) {
      releaseWebglContext(cyInstance.current)
      cyInstance.current.destroy()
    }
    cyInstance.current = null
  }

  /**
   * Initialize Cytoscape.js instance on mount and clean up on unmount, and
   * recreate it when the network crosses the WebGL threshold.
   */
  useEffect(
    function initializeCyjsRenderer() {
      if (!isInitialized.current) {
        isInitialized.current = true
        // A WebGL instance that fails to start comes back on the canvas
        // renderer, and WebGL stays off for the session (cyjsWebgl.ts).
        const { cy, webgl: onWebgl } = createCytoscape(
          {
            container: cyContainer.current,
            hideEdgesOnViewport: false,
            // Edges stay visible and pan and zoom redraw the graph: a cached
            // image looked blurred and dropped the edges while moving. Large
            // networks take WebGL (webglMinElements), which redraws cheaply.
            textureOnViewport: false,
            boxSelectionEnabled: true,
          } as Cytoscape.CytoscapeOptions,
          webgl,
        )
        if (onWebgl) {
          // A lost context leaves a blank canvas that hit tests miss. Turning
          // WebGL off re-renders every open view on the canvas renderer.
          watchWebglContextLoss(cy, () => {
            if (disableWebgl('the WebGL context was lost')) {
              useMessageStore.getState().addMessage({
                message:
                  'The graphics card stopped drawing this network. It is drawn without WebGL until you reload the page.',
                duration: 8000,
                severity: MessageSeverity.WARNING,
              })
            }
          })
        } else {
          releaseWebglContext(cy)
        }
        cyInstance.current = cy
        hoverClassRef.current = !onWebgl

        // One annotation canvas set per instance, reused by every render.
        annotationLayersRef.current = createAnnotationLayers(
          cy as Parameters<typeof createAnnotationLayers>[0],
          (arrowUuid) =>
            useAnnotationStore.getState().arrowNodes[networkIdRef.current]?.[
              arrowUuid
            ],
        )

        const unregisterDebugTool = registerDebugTool('cy', cy)
        setCy(cy)

        return () => {
          cancelFramedLoad()
          flushPendingViewportSave()
          unregisterDebugTool()
          annotationLayersRef.current?.dispose()
          annotationLayersRef.current = null
          destroyInstance()
          isInitialized.current = false
        }
      }

      return () => {
        // Reset the guard so a StrictMode remount recreates the instance.
        cancelFramedLoad()
        flushPendingViewportSave()
        annotationLayersRef.current?.dispose()
        annotationLayersRef.current = null
        destroyInstance()
        isInitialized.current = false
      }
    },
    // A network crossing the WebGL threshold needs a new instance
    // eslint-disable-next-line react-hooks/exhaustive-deps -- cancelFramedLoad, destroyInstance and flushPendingViewportSave read refs only
    [webgl],
  )

  /**
   * Re-render network when Cytoscape instance changes.
   *
   * Effect-event pattern: the ref always points at the latest renderNetwork
   * closure, so the effect below fires only when `cy` changes (its intended
   * trigger) while still calling an up-to-date renderNetwork.
   */
  const renderNetworkRef = useRef(renderNetwork)
  useEffect(() => {
    renderNetworkRef.current = renderNetwork
  })

  useEffect(
    function onCyJsRendererChange() {
      if (cy !== null) {
        renderNetworkRef.current()
      }
    },
    [cy],
  )

  /**
   * Effect: render once the table and visual style arrive, and a new network is
   * saved.
   *
   * `renderNetwork` bails when either is missing (they are separate IndexedDB
   * rows, so cross-tab hydration can deliver them after the network), and while
   * the first save of a new network runs (#1141). Without this, nothing would
   * re-trigger the render and the canvas would stay blank — none of the other
   * render triggers watch these three.
   *
   * Once the network is on screen, a later style or table change makes this a
   * no-op: renderNetwork returns early unless the topology changed since it
   * drew the network, and onStyleModelUpdate applies the change in place.
   * It used to redraw every element on each change (#861).
   */
  useEffect(
    function onNetworkDataCompleted() {
      if (
        cy === null ||
        cy.destroyed() ||
        table === undefined ||
        vs === undefined ||
        !mayDraw
      ) {
        return
      }
      renderNetworkRef.current()
    },
    [cy, table, vs, mayDraw],
  )

  /**
   * Effect: repaint the annotations when they, the summary they are read from,
   * or the background color change after the network is on screen. Full
   * renders paint them too, and used to run on every style change, which hid
   * that nothing else did (#861).
   */
  useEffect(
    function onAnnotationSourcesChange() {
      if (
        cy === null ||
        cy.destroyed() ||
        !isShowing(renderedRef.current, cy, id)
      ) {
        return
      }
      paintAnnotations()
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- paintAnnotations reads exactly these three; it is a new closure each render
    [summary, annotationList, bgColor],
  )

  /**
   * Registers renderer functions for the current Cytoscape.js instance and network id.
   *
   * This effect runs every time the Cytoscape instance (`cy`) or the network id (`id`) changes.
   * It exposes a set of renderer functions (fit, exportPng, exportPdf, exportSvg, width, height)
   * to a global renderer function registry, allowing other components to invoke these functions
   * for the currently active network view.
   *
   * By registering these functions with the current network id, other parts of the application
   * can trigger actions such as fitting the network to the viewport, exporting images, or
   * querying the rendered dimensions, even if they do not have direct access to the Cytoscape instance.
   */
  useEffect(
    function registerCyJsRendererFunctions() {
      const firstRender = firstRenderRef.current

      /**
       * Whether a new network that waits for its first save gets drawn. Until
       * then the canvas shows the previous network. Undefined for a network
       * that does not wait.
       */
      const pendingRender = (): Promise<boolean> | undefined =>
        useNetworkStore.getState().awaitingFirstSave.has(id) &&
        !(cy !== null && isShowing(renderedRef.current, cy, id))
          ? firstRender?.isDrawn
          : undefined

      const fitFunction = (): void | Promise<boolean> => {
        // The view is closed or shows another network, whose camera this would
        // move. A network that is current again is about to be drawn.
        if (
          cy?.destroyed() === true ||
          (networkIdRef.current !== id &&
            useWorkspaceStore.getState().workspace.currentNetworkId !== id)
        ) {
          return Promise.resolve(false)
        }

        // The first render fits a new network. Answer then: apps take a
        // network for drawn once `fit` succeeds.
        const pending = pendingRender()
        if (pending !== undefined) {
          return pending
        }

        if (cy !== null) {
          // Use double requestAnimationFrame pattern to ensure DOM updates are complete.
          // This is a common pattern to ensure that the fit happens after the layout
          // has been applied and the DOM has been updated with the new positions.
          // The first requestAnimationFrame ensures that the layout changes are applied,
          // and the second one ensures that the DOM has been updated before the
          // fit function call.
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              // The instance may have been destroyed since this function was
              // registered or called (e.g. a layout completing after the view
              // was remounted): fitting it would throw.
              if (!cy.destroyed()) {
                // Nodes and annotations: measuring every edge curve is slow
                // at scale
                fitNetwork(cy, annotationExtent)
              }
            })
          })
        }
      }

      // An image whose server blocks cross-origin reads exports as a
      // placeholder; say how many did.
      const warnReplacedImages = (count: number): void => {
        addMessage(replacedImagesMessage(count))
      }

      /** The instance that has this network on it, if one does. */
      const findInstance = (): Core | undefined => {
        const shown = renderedRef.current ?? loadRef.current
        return shown?.networkId === id && !shown.cy.destroyed()
          ? shown.cy
          : undefined
      }

      /**
       * The instance to take an image from, once this network is on it. Not
       * `cy`: a new network that starts WebGL is drawn on another instance.
       * Untyped, because the SVG and PDF extensions are.
       */
      const instanceToExport = async (): Promise<any> => {
        if (findInstance() === undefined) {
          await firstRender?.isDrawn
        }
        const instance = findInstance()
        if (instance === undefined) {
          throw new Error(`Network ${id} is not on the canvas`)
        }
        return instance
      }

      // Dynamically import and register export extensions only when needed.
      // Before the instance is chosen: the view can change while they load.
      const loadExportExtensions = async (): Promise<void> => {
        const { registerExportExtensions } = await import(
          '../../ToolBar/DataMenu/ExportNetworkToImage/registerCyImageExportExtensions'
        )
        registerExportExtensions()
      }

      const exportPngFunction = async (
        fullBg: boolean,
        customWidth: number,
        customHeight: number,
        transparentBg: boolean,
      ): Promise<string> => {
        const instance = await instanceToExport()
        const opt: any = {
          full: fullBg,
          maxWidth: customWidth,
          maxHeight: customHeight,
        }

        // An opaque export paints the canvas color, as the screen does
        if (!transparentBg) {
          opt.bg = bgColor
        }

        return exportWithAnnotations(
          instance,
          annotationLayersRef.current,
          () => instance.png(opt),
          warnReplacedImages,
        )
      }

      const exportPdfFunction = async (
        fullBg: boolean,
        paperSize: PaperSize,
        orientation: Orientation,
        margin: number,
        customWidth?: number,
        customHeight?: number,
      ): Promise<Blob> => {
        await loadExportExtensions()
        const instance = await instanceToExport()

        return exportWithAnnotations(
          instance,
          annotationLayersRef.current,
          () =>
            instance.pdf({
              paperSize,
              orientation,
              full: fullBg,
              margin,
              width: customWidth,
              height: customHeight,
              debug: false,
            }),
          warnReplacedImages,
        )
      }

      const exportSvgFunction = async (fullBg: boolean): Promise<Blob> => {
        await loadExportExtensions()
        const instance = await instanceToExport()

        const result = exportWithAnnotations(
          instance,
          annotationLayersRef.current,
          () =>
            instance.svg({
              scale: 1,
              full: fullBg,
              // Paint the canvas color, as the screen and PNG export do.
              // cytoscape-svg reads bg; it ignores background.
              bg: bgColor,
            }),
          warnReplacedImages,
        )

        return new Blob([result], { type: 'image/svg+xml' })
      }

      const widthFunction = (): number => {
        if (cy !== null) {
          return cy.width()
        } else {
          return 0
        }
      }

      const heightFunction = (): number => {
        if (cy !== null) {
          return cy.height()
        } else {
          return 0
        }
      }

      // The annotation arrow-key nudge steps in screen pixels
      const zoomFunction = (): number => (cy !== null ? cy.zoom() : 1)

      // Register all renderer functions for the current network id
      setRendererFunction('cyjs', 'fit', fitFunction, id)
      setRendererFunction('cyjs', 'exportPng', exportPngFunction, id)
      setRendererFunction('cyjs', 'exportPdf', exportPdfFunction, id)
      setRendererFunction('cyjs', 'exportSvg', exportSvgFunction, id)
      setRendererFunction('cyjs', 'width', widthFunction, id)
      setRendererFunction('cyjs', 'height', heightFunction, id)
      setRendererFunction('cyjs', 'zoom', zoomFunction, id)
    },
    [cy, id, setRendererFunction, bgColor, addMessage],
  )

  // Context menu handlers
  const handleContextMenuClose = (): void => {
    logUi.info('[CyjsRenderer] handleContextMenuClose called')
    setContextMenu({
      open: false,
      anchorPosition: null,
      networkPosition: null,
      clickedNodeId: null,
      clickedEdgeId: null,
      networkId: id,
    })
  }

  const handleCreateNodeFromContext = (position: [number, number]): void => {
    logUi.info('[CyjsRenderer] handleCreateNodeFromContext called', {
      position,
    })
    // Create node directly with default empty attributes
    createNode(id, position, { attributes: {} })
  }

  /**
   * Context menu "Add <Type> Annotation": Shape, Text and Bounded Text land
   * at the right-clicked point; Image asks for its URL first; Arrow starts
   * from the annotation under the point, or waits for a click on one.
   */
  const handleCreateAnnotationFromContext = (
    type: CreatableAnnotationType,
    [x, y]: [number, number],
  ): void => {
    if (type === 'Image') {
      annotationEditor.requestImage({ x, y })
      return
    }
    if (type === 'Arrow') {
      const layers = annotationLayersRef.current
      const source =
        layers === null
          ? undefined
          : arrowAnchorAt(layers.annotations(), layers.boxes(), { x, y })
      useAnnotationStore
        .getState()
        .setCreating(source === undefined ? { type } : { type, source })
      return
    }
    createAnnotation(id, { type, x, y })
  }

  const handleCreateEdgeFromNode = (sourceNodeId: IdType): void => {
    logUi.info('[CyjsRenderer] handleCreateEdgeFromNode called', {
      sourceNodeId,
    })
    // Enter edge creation mode
    logUi.info(
      '[CyjsRenderer] handleCreateEdgeFromNode: Setting edge creation mode to active',
    )
    setEdgeCreationMode({ active: true, sourceNodeId })
    logUi.info(
      '[CyjsRenderer] handleCreateEdgeFromNode: Edge creation mode set, cursor should change to crosshair',
    )

    // Immediately apply cursor to container if available
    if (cy !== null) {
      const container = cy.container()
      if (container) {
        logUi.info(
          '[CyjsRenderer] handleCreateEdgeFromNode: Applying crosshair cursor immediately',
        )
        container.style.cursor = 'crosshair'
      }
    }

    // Log instructions for user
    logUi.info(
      '[CyjsRenderer] Edge creation mode activated! Click on another node to create an edge.',
    )
  }

  // Handle ESC key to cancel edge creation mode
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && edgeCreationMode.active) {
        setEdgeCreationMode(EDGE_CREATION_MODE_OFF)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [edgeCreationMode.active])

  // Handle background click to cancel edge creation mode
  useEffect(() => {
    if (!cy || !edgeCreationMode.active) return

    const handleBackgroundClick = (e: EventObject): void => {
      if (e.target === cy) {
        setEdgeCreationMode(EDGE_CREATION_MODE_OFF)
      }
    }

    cy.on('tap', handleBackgroundClick)
    return () => {
      cy.off('tap', handleBackgroundClick)
    }
  }, [cy, edgeCreationMode.active])

  if (network === undefined) {
    return <></>
  }

  return (
    <>
      {isRunning ? (
        <Box
          data-testid="layout-running-overlay"
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            position: 'absolute',
            inset: 0,
            p: 2,
            zIndex: 2,
          }}
        >
          <Box
            data-testid="layout-running-message"
            sx={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 1,
              p: 2,
              backgroundColor: canvasOverlayBackground,
              backdropFilter: 'blur(2px)',
              border: (theme) => `1px solid ${theme.palette.divider}`,
              borderRadius: '8px',
            }}
          >
            <CircularProgress size={40} />
            <Typography variant="h6">Applying layout...</Typography>
          </Box>
        </Box>
      ) : null}
      <Box
        data-testid="cyjs-renderer"
        {...{
          [EDGE_CREATION_ATTR]: edgeCreationMode.active ? 'true' : undefined,
        }}
        sx={{
          width: '100%',
          height: '100%',
          backgroundColor: 'rgba(0,0,0,0)',
          overflow: 'hidden',
          // Cytoscape.js sets this through a class of its own, which React
          // drops whenever this style changes. Without it, z-index does
          // nothing, and the canvas covers the side panel's open button.
          position: 'relative',
          zIndex: 0,
          // Cursor is applied directly to Cytoscape container via useEffect
          cursor: edgeCreationMode.active ? 'crosshair' : 'default',
          pointerEvents: showsPreviousNetwork ? 'none' : undefined,
        }}
        id="cy-container"
        ref={cyContainer}
      />
      {loadProgress !== null && (
        // A card in the lower left, as in the embed viewer: the count says
        // which phase is running, and the bar how far it has got.
        <Paper
          data-testid="cyjs-load-progress"
          elevation={2}
          sx={{
            position: 'absolute',
            left: 8,
            bottom: 8,
            zIndex: 2,
            minWidth: 240,
            px: 1.25,
            py: 0.75,
          }}
        >
          <Typography variant="caption" component="div">
            {loadProgressLabel(loadProgress)}
          </Typography>
          <LinearProgress
            aria-label="Loading network elements"
            variant="determinate"
            value={(100 * loadProgress.added) / loadProgress.total}
            sx={{ mt: 0.5, height: 4, borderRadius: 2 }}
          />
        </Paper>
      )}
      {edgeCreationMode.active && (
        <Box
          data-testid="edge-creation-hint"
          sx={{
            position: 'absolute',
            top: 2,
            left: 2,
            textAlign: 'center',
            backgroundColor: canvasOverlayBackground,
            backdropFilter: 'blur(2px)',
            border: (theme) => `1px solid ${theme.palette.divider}`,
            borderRadius: '8px',
            px: 2,
            py: 1,
            overflow: 'hidden',
            zIndex: 1,
            pointerEvents: 'none',
          }}
        >
          Edge creation mode: Click on a node to create an edge (ESC to cancel)
        </Box>
      )}
      <NetworkContextMenu
        contextMenu={contextMenu}
        networkView={networkView}
        onClose={handleContextMenuClose}
        onCreateNode={handleCreateNodeFromContext}
        onCreateEdgeFromNode={handleCreateEdgeFromNode}
        onCreateAnnotation={
          annotationsReadOnly ? undefined : handleCreateAnnotationFromContext
        }
        isHierarchy={summary ? isHCX(summary) : false}
      />
      <AnnotationContextMenu
        anchor={annotationEditor.menuAnchor}
        networkId={id}
        onClose={annotationEditor.closeMenu}
      />
      {!annotationsReadOnly && (
        <>
          <AnnotationCreateHint
            networkId={id}
            background={canvasOverlayBackground}
          />
          <AnnotationPropertiesPanel networkId={id} />
          <AnnotationImageDialog
            open={annotationEditor.imagePoint !== undefined}
            onCancel={annotationEditor.closeImage}
            onInsert={(url) => {
              const point = annotationEditor.imagePoint
              annotationEditor.closeImage()
              if (point !== undefined) {
                void insertImageAnnotation(id, point, url)
              }
            }}
          />
        </>
      )}
    </>
  )
}

export { CyjsRenderer }
