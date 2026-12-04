import { Box, Typography } from '@mui/material'
import { useQuery } from '@tanstack/react-query'
import { ReactElement, useContext, useEffect, useRef, useState } from 'react'

import { AppConfigContext } from '../../../AppConfigContext'
import { useAnnotationStore } from '../../../data/hooks/stores/AnnotationStore'
import { useCredentialStore } from '../../../data/hooks/stores/CredentialStore'
import { useFilterStore } from '../../../data/hooks/stores/FilterStore'
import { useLayoutStore } from '../../../data/hooks/stores/LayoutStore'
import { useNetworkStore } from '../../../data/hooks/stores/NetworkStore'
import { runInitialLayoutWhenIdle } from '../../../data/hooks/stores/runLayoutWhenIdle'
import { useTableStore } from '../../../data/hooks/stores/TableStore'
import { useUiStateStore } from '../../../data/hooks/stores/UiStateStore'
import { useUndoStore } from '../../../data/hooks/stores/UndoStore'
import { useViewModelStore } from '../../../data/hooks/stores/ViewModelStore'
import { useVisualStyleStore } from '../../../data/hooks/stores/VisualStyleStore'
import { logApi, logUi } from '../../../debug'
import { ANNOTATIONS_KEY } from '../../../models/AnnotationModel'
import { FilterConfig } from '../../../models/FilterModel'
import { DisplayMode } from '../../../models/FilterModel/DisplayMode'
import { IdType } from '../../../models/IdType'
import { LayoutAlgorithm, LayoutEngine } from '../../../models/LayoutModel'
import { runEngineLayout } from '../../../models/LayoutModel/impl/runEngineLayout'
import { Network } from '../../../models/NetworkModel'
import { Table, ValueType } from '../../../models/TableModel'
import { NetworkView } from '../../../models/ViewModel'
import { VisualStyle } from '../../../models/VisualStyleModel'
import { VisualStyleOptions } from '../../../models/VisualStyleModel/VisualStyleOptions'
import { DefaultRenderer } from '../../DefaultRenderer'
import { FloatingToolBar } from '../../FloatingToolBar'
import { MessagePanel } from '../../Messages'
import { CyjsRenderer } from '../../NetworkPanel/CyjsRenderer'
import { CirclePackingView } from '../model/CirclePackingView'
import {
  UrlSubNetworkSelection,
  useSubNetworkStore,
} from '../store/SubNetworkStore'
import {
  createFilterFromAspect,
  findFilterAspect,
} from '../utils/getFilterAspect'
import { applyCpLayout } from '../utils/hierarchyUtil'
import { registerFilterConfig } from '../utils/registerFilterConfig'
import {
  resolveShownSubNetworkId,
  resolveSubNetworkPanelView,
  SubNetworkPanelView,
} from '../utils/resolveShownSubNetworkId'
import {
  fetchNdexSubnetworkByQuery,
  NdexSubnetworkFetchError,
} from '../utils/subnetworkQueryUtil'
import { CirclePackingType } from './CirclePackingLayout/CirclePackingLayout'
import { Query } from './MainPanel'

interface SubNetworkPanelProps {
  // Hierarchy ID
  hierarchyId: IdType

  // Name of the network visualized here
  subNetworkName: string

  // The network id of the _*ROOT*_ interaction network
  rootNetworkId: IdType

  // Selected subsystem node id
  subsystemNodeId: IdType

  // ID of member nodes
  query: Query

  // ID of the interaction network
  interactionNetworkId: IdType

  // Optional: URL of the server storing the interaction network
  interactionNetworkHost: string
}

/**
 * Provides the secondary network view for the associated hierarchy
 *
 */
export const SubNetworkPanel = ({
  hierarchyId,
  subNetworkName,
  rootNetworkId,
  subsystemNodeId,
  query,
  interactionNetworkId,
  interactionNetworkHost,
}: SubNetworkPanelProps): ReactElement => {
  const filterConfigs = useFilterStore((state) => state.filterConfigs)
  const [isProcessing, setIsProcessing] = useState<boolean>(false)
  // Processing the fetched data ended without rendering it
  const [renderFailed, setRenderFailed] = useState<boolean>(false)

  // Tracking processing progress
  const [processingProgress, setProcessingProgress] = useState<number>(0)

  // Message to show during processing
  const [processingStage, setProcessingStage] = useState<string>('')

  /**
   * Helper function to yield control back to the UI thread
   *
   *  This will be used to prevent blocking the UI during
   * long-running CPU-bound operations.
   */
  const yieldToUI = async (): Promise<void> => {
    return new Promise((resolve) => setTimeout(resolve, 0))
  }

  // All networks in the main store
  const networks: Map<string, Network> = useNetworkStore(
    (state) => state.networks,
  )

  // A local state to keep track of the current query network id.
  // This is different from the current network id in the workspace.
  const [queryNetworkId, setQueryNetworkId] = useState<string>('')

  // Label of a new network to be created in the Desktop if the network does not have a summary
  const [networkLabel, setNetworkLabel] = useState<string>('')

  const addNewNetwork = useNetworkStore((state) => state.add)
  const loadAnnotations = useAnnotationStore((state) => state.load)
  const addVisualStyle = useVisualStyleStore((state) => state.add)
  const addTable = useTableStore((state) => state.add)
  const addViewModel = useViewModelStore((state) => state.add)
  const setActiveNetworkView: (id: IdType) => void = useUiStateStore(
    (state) => state.setActiveNetworkView,
  )
  const setVisualStyleOptions = useUiStateStore(
    (state) => state.setVisualStyleOptions,
  )

  const addStack = useUndoStore((state) => state.addStack)

  // For converting node names to node ids
  const tables = useTableStore((state) => state.tables)

  // Background color of the subnetwork, from its visual style
  const queryNetworkStyle: VisualStyle | undefined = useVisualStyleStore(
    (state) => state.visualStyles[queryNetworkId],
  )
  const bgColor = queryNetworkStyle?.networkBackgroundColor?.defaultValue as
    | string
    | undefined

  // Selected nodes in the sub network
  const selectedNodes: IdType[] = useSubNetworkStore(
    (state) => state.selectedNodes,
  )

  const getViewModel: (id: IdType) => NetworkView | undefined =
    useViewModelStore((state) => state.getViewModel)
  const exclusiveSelect = useViewModelStore((state) => state.exclusiveSelect)

  const viewModels: Record<string, NetworkView[]> = useViewModelStore(
    (state) => state.viewModels,
  )

  const [cpViewId, setCpViewId] = useState<IdType>('')
  const hierarchyViewModels: NetworkView[] = viewModels[hierarchyId]

  useEffect(() => {
    if (hierarchyViewModels === undefined) {
      return
    }
    hierarchyViewModels.forEach((hierarchyViewModel: NetworkView) => {
      const { type, viewId } = hierarchyViewModel
      if (type === CirclePackingType) {
        if (viewId !== undefined && viewId !== '' && viewId !== cpViewId)
          setCpViewId(viewId)
      } else {
        logUi.info(`[${SubNetworkPanel.name}]: Other model: ${type}`)
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- cpViewId is only a set-guard, written nowhere else
  }, [hierarchyViewModels])

  const queryNetworkViewModel: NetworkView | undefined =
    getViewModel(queryNetworkId)

  const selectedNodesInQueryNetwork: string[] =
    queryNetworkViewModel?.selectedNodes ?? []

  const setSelectedHierarchyNodeNames: (
    selectedHierarchyNodeNames: string[],
  ) => void = useSubNetworkStore((state) => state.setSelectedHierarchyNodes)

  const setCurrentSubNetworkId: (id: IdType) => void = useSubNetworkStore(
    (state) => state.setCurrentSubNetworkId,
  )

  const selectedNodesTarget: IdType | null = useSubNetworkStore(
    (state) => state.selectedNodesTarget,
  )
  const markSelectedNodesApplied = useSubNetworkStore(
    (state) => state.markSelectedNodesApplied,
  )
  const clearRingSelection: () => void = useSubNetworkStore(
    (state) => state.clearRingSelection,
  )
  const urlSelection: UrlSubNetworkSelection | null = useSubNetworkStore(
    (state) => state.urlSelection,
  )
  const clearUrlSelection: () => void = useSubNetworkStore(
    (state) => state.clearUrlSelection,
  )

  useEffect(() => {
    // Convert node IDs to names
    const tableRecord = tables[queryNetworkId]
    if (tableRecord === undefined) {
      return
    }

    // A subnetwork that just arrived, with a click about to select in it. Its
    // selection until then would clear the clicked ring's border.
    if (selectedNodesTarget === queryNetworkId) {
      return
    }

    // Sending a ring's own selection back would start the Cell View's expansion
    // to the initial selection. And when the protein has no node here, the empty
    // selection would clear the border.
    const { ringSelection } = useSubNetworkStore.getState()
    if (ringSelection !== null) {
      if (
        ringSelection.subNetworkId === queryNetworkId &&
        ringSelection.nodeIds.length === selectedNodesInQueryNetwork.length &&
        ringSelection.nodeIds.every((id) =>
          selectedNodesInQueryNetwork.includes(id),
        )
      ) {
        return
      }
      clearRingSelection()
    }

    const { nodeTable } = tableRecord
    const { rows } = nodeTable

    // Select nodes in the circle packing view
    if (selectedNodesInQueryNetwork.length > 0) {
      // Select nodes in the circle packing view here
      const selectedNodeNames: string[] = selectedNodesInQueryNetwork.map(
        (nodeId: IdType) => {
          const row: Record<string, ValueType> | undefined = rows.get(nodeId)
          if (row === undefined) {
            return ''
          }
          return row.name as string
        },
      )
      setSelectedHierarchyNodeNames(selectedNodeNames)
    } else {
      // Clear selection in the circle packing view
      setSelectedHierarchyNodeNames([])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- selection change is the trigger; a tables dep would churn on every table write
  }, [queryNetworkViewModel?.selectedNodes])

  // For applying default layout
  const defaultLayout: LayoutAlgorithm = useLayoutStore(
    (state) => state.preferredLayout,
  )

  const setIsRunning: (isRunning: boolean, networkId?: IdType) => void =
    useLayoutStore((state) => state.setIsRunning)

  const layoutEngines: LayoutEngine[] = useLayoutStore(
    (state) => state.layoutEngines,
  )

  const engine: LayoutEngine =
    layoutEngines.find((engine) => engine.name === defaultLayout.engineName) ??
    layoutEngines[0]

  const updateNodePositions: (
    networkId: IdType,
    positions: Map<IdType, [number, number, number?]>,
  ) => void = useViewModelStore((state) => state.updateNodePositions)

  // This will be used to highlight the active network border
  const ui = useUiStateStore((state) => state.ui)
  const { activeNetworkView } = ui

  const vs: Record<string, VisualStyle> = useVisualStyleStore(
    (state) => state.visualStyles,
  )

  const prevQueryNetworkIdRef = useRef<string>()

  // Which run of the data pipeline below is current. A run can outlive its
  // effect: its subnetwork's layout may wait for another layout (#982), and
  // the user may pick another subsystem meanwhile. A run that is no longer
  // current still registers and lays out its subnetwork, which it needs when
  // selected again, but publishes nothing.
  const pipelineRunRef = useRef<number>(0)

  const getToken = useCredentialStore((state) => state.getToken)
  let interactionSourceUrl = interactionNetworkHost
  const { ndexBaseUrl } = useContext(AppConfigContext)

  if (interactionSourceUrl === '') {
    interactionSourceUrl = ndexBaseUrl
  }

  // Convert query nodeIds to comma-separated string for the NDEx interconnect API
  const queryString = query?.nodeIds?.join(',') ?? ''

  const result = useQuery({
    queryKey: [
      hierarchyId,
      interactionSourceUrl,
      rootNetworkId,
      subsystemNodeId,
      queryString,
      interactionNetworkId,
    ],
    queryFn: async ({ queryKey }) => {
      const token = await getToken()
      const keys = queryKey as string[]
      const data = await fetchNdexSubnetworkByQuery([...keys, token])
      return data
    },
    refetchOnReconnect: 'always',
  })
  const { data, error, isFetching, isPaused } = result

  if (error !== undefined && error !== null) {
    logApi.error(`[${SubNetworkPanel.name}]: Failed to get network`, error)
  }

  // The query network to be rendered
  const queryNetwork: Network | undefined = networks.get(queryNetworkId)

  const handleClick = (): void => {
    setActiveNetworkView(queryNetworkId)
  }

  // Only the subnetwork fetched for the selected subsystem counts as shown, not
  // one left over while the next loads or after its fetch failed (#758).
  const shownSubNetworkId: IdType = resolveShownSubNetworkId({
    queryNetworkId,
    fetchedNetworkId: data?.network.id,
    hasError: error !== undefined && error !== null,
    // Offline, the query is paused rather than failed (#758)
    isLoading: isFetching || isProcessing || isPaused,
    hasViewModel: getViewModel(queryNetworkId) !== undefined,
  })

  useEffect(() => {
    if (shownSubNetworkId !== '') {
      prevQueryNetworkIdRef.current = shownSubNetworkId
    }
    // Publish the shown subnetwork so the hierarchy-side share URL can capture
    // it even when the user hasn't clicked the subnetwork pane (CW-654).
    setCurrentSubNetworkId(shownSubNetworkId)
  }, [shownSubNetworkId, setCurrentSubNetworkId])

  /**
   * Select what the last click in the Cell View named, in the subnetwork of the
   * subsystem it selected. That subnetwork is usually not there yet when the
   * click happens, so this waits until it is shown. `queryNetworkId` would not
   * do: it keeps naming the previous subnetwork while the next one loads.
   *
   * Only a click does this: with nothing pending, a subnetwork arriving keeps
   * the selection it has, such as one restored from the URL. Selecting another
   * subsystem first cancels the click, which the Cell View takes care of: it stays
   * mounted, and this panel does not.
   */
  useEffect(() => {
    if (
      selectedNodesTarget === null ||
      shownSubNetworkId !== selectedNodesTarget
    ) {
      return
    }
    const tableRecord = tables[shownSubNetworkId]
    if (tableRecord === undefined) {
      return
    }

    const { rows } = tableRecord.nodeTable
    const nodeIds = [...rows.keys()]

    const toBeSelected: IdType[] = []

    //find matched nodes by name
    selectedNodes.forEach((nodeName: string) => {
      // Find the row index of the node with the given name
      nodeIds.forEach((nodeId: IdType) => {
        const row = rows.get(nodeId)
        if (row === undefined) {
          return
        }
        if (row.name === nodeName) {
          toBeSelected.push(nodeId)
        }
      })
    })

    // A click on a subsystem ring names nothing. It clears the viewer, and the
    // Cell View is told so as with any selection made there.
    markSelectedNodesApplied(
      selectedNodes.length > 0
        ? { subNetworkId: shownSubNetworkId, nodeIds: [...toBeSelected] }
        : null,
    )
    exclusiveSelect(shownSubNetworkId, toBeSelected, [])
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fires on a click or when its subnetwork is shown; the rest is fresh at trigger time
  }, [selectedNodes, selectedNodesTarget, shownSubNetworkId])

  const shownTableRecord = tables[shownSubNetworkId]

  /**
   * Select what a link (`selectedSubnetworkNodes`) names, once its subnetwork is
   * shown. The fetch can take any time, so the request waits in the store
   * rather than on a timer. Ids the subnetwork does not have are skipped. The
   * selection then reaches the Cell View by name, like one made here.
   */
  useEffect(() => {
    if (
      urlSelection === null ||
      shownSubNetworkId !== urlSelection.subNetworkId
    ) {
      return
    }
    if (shownTableRecord === undefined) {
      return
    }
    const nodeIds = urlSelection.nodeIds.filter((id) =>
      shownTableRecord.nodeTable.rows.has(id),
    )
    const edgeIds = urlSelection.edgeIds.filter((id) =>
      shownTableRecord.edgeTable.rows.has(id),
    )
    clearUrlSelection()
    exclusiveSelect(shownSubNetworkId, nodeIds, edgeIds)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fires on the request, when its subnetwork is shown, or when that table arrives
  }, [urlSelection, shownSubNetworkId, shownTableRecord])

  useEffect(() => {
    // Clear the shown subnetwork when the viewer unmounts so it can't leak into
    // an unrelated network's share URL.
    return () => {
      setCurrentSubNetworkId('')
    }
  }, [setCurrentSubNetworkId])

  /**
   * Give a subnetwork the fetched style, falling back to the root network's
   * style, and register that root style the first time.
   */
  const addFetchedStyle = (
    newUuid: IdType,
    visualStyle: VisualStyle | undefined,
  ): void => {
    // Add parent network's style to the shared style store
    if (vs[rootNetworkId] === undefined && visualStyle !== undefined) {
      // Register the original style to DB
      addVisualStyle(rootNetworkId, visualStyle)
      addVisualStyle(newUuid, visualStyle)
    } else if (visualStyle === undefined) {
      addVisualStyle(newUuid, vs[rootNetworkId])
    } else {
      // Just use the given style as-is
      addVisualStyle(newUuid, visualStyle)
    }
  }

  /**
   * Show the fetched subnetwork. `addStyle` is false for a subnetwork this
   * run registered: it got its style before its layout, which can wait for
   * another layout (#982), and a service may have replaced the subnetwork,
   * style included, in the meantime.
   */
  const updateNetworkView = (addStyle: boolean): string => {
    if (data === undefined) {
      return ''
    }

    const { network, visualStyle, networkViews, networkAttributes } = data

    const { nodes } = network
    const nodeCount = nodes.length
    const nodeViews = networkViews[0].nodeViews
    const nodeViewCount = Object.keys(nodeViews).length
    if (nodeCount !== nodeViewCount) {
      logUi.error(
        `[${SubNetworkPanel.name}]:[${updateNetworkView.name}]: Node count mismatch`,
        nodeCount,
        nodeViewCount,
      )
      return ''
    }
    const newUuid: string = network.id.toString()

    setNetworkLabel(
      (networkAttributes?.attributes.name as string) ??
        'Interaction Network: ' + newUuid,
    )

    if (addStyle) {
      addFetchedStyle(newUuid, visualStyle)
    }
    // The subnetwork has no summary, so its annotations live in the
    // annotation store alone (Open in Desktop reads them there).
    loadAnnotations(newUuid, networkAttributes?.attributes[ANNOTATIONS_KEY])

    // Register objects to the stores.
    setQueryNetworkId(newUuid)
    return newUuid
  }

  // Re-add the missing getCpViewModel function
  const getCpViewModel = (): CirclePackingView | undefined => {
    if (cpViewId === '' || hierarchyViewModels === undefined) {
      return
    }
    const cpViewModel: NetworkView | undefined = hierarchyViewModels.find(
      (viewModel: NetworkView) => {
        if (viewModel.viewId === cpViewId) {
          return viewModel
        }
      },
    )
    if (cpViewModel === undefined) {
      return
    }
    return cpViewModel as CirclePackingView
  }

  const registerNetwork = async (
    network: Network,
    networkView: NetworkView,
    nodeTable: Table,
    edgeTable: Table,
    visualStyleOptions?: VisualStyleOptions,
  ): Promise<void> => {
    // Register new networks to the store if not cached
    const newNetworkId: string = network.id

    // Step 1: Add network to store
    setProcessingStage('Adding network data...')
    setProcessingProgress(45)
    addNewNetwork(network)
    await yieldToUI()

    // Step 2: Add table data
    setProcessingStage('Adding table data...')
    setProcessingProgress(50)
    addTable(newNetworkId, nodeTable, edgeTable)
    setVisualStyleOptions(newNetworkId, visualStyleOptions)
    addStack(newNetworkId, {
      undoStack: [],
      redoStack: [],
    })
    await yieldToUI()

    // Step 3: Calculate layout positions using Web Worker (heaviest operation)
    setProcessingStage(
      'Applying layout (this may take a while for the first time)...',
    )
    setProcessingProgress(55)
    await yieldToUI()

    const cpViewModel = getCpViewModel() as CirclePackingView

    // Create a promise that will resolve when the worker completes
    const calculatePositions = (): Promise<Map<IdType, [number, number]>> => {
      return new Promise((resolve, reject) => {
        try {
          // Create web worker
          const worker = new Worker(
            new URL('../workers/cpLayoutWorker.ts', import.meta.url),
            { type: 'module' },
          )

          // Handle worker response
          worker.onmessage = (event) => {
            if (event.data.success) {
              // Convert array back to Map
              const positionsMap = new Map<IdType, [number, number]>()
              // Add explicit type annotations to fix the type error
              event.data.positions.forEach(
                (entry: [IdType, [number, number]]) => {
                  const [id, pos] = entry
                  positionsMap.set(id, [pos[0], pos[1]])
                },
              )

              resolve(positionsMap)
              worker.terminate()
            } else {
              reject(new Error(event.data.error || 'Worker calculation failed'))
              worker.terminate()
            }
          }

          // Handle worker error
          worker.onerror = (error) => {
            logUi.error(
              `[${SubNetworkPanel.name}]:[${calculatePositions.name}]: Worker error:`,
              error,
            )
            reject(new Error('Worker error'))
            worker.terminate()
          }

          worker.postMessage({
            cpViewModel,
            subsystemNodeId,
            networkId: newNetworkId,
            nodeTable,
            nodeViews: networkView.nodeViews,
          })

          // Update progress while worker is running
          const progressInterval = setInterval(() => {
            setProcessingProgress((prev) => {
              const newProgress = Math.min(74, prev + 1)
              if (newProgress >= 74) {
                clearInterval(progressInterval)
              }
              return newProgress
            })
          }, 200)
        } catch (error) {
          // Fallback to synchronous calculation if worker fails
          logUi.warn(
            `[${SubNetworkPanel.name}]:[${calculatePositions.name}]: Web Worker failed, falling back to synchronous calculation:`,
            error,
          )
          const newPositions = applyCpLayout(
            cpViewModel,
            subsystemNodeId,
            newNetworkId,
            nodeTable,
            networkView.nodeViews,
          )
          resolve(newPositions)
        }
      })
    }

    // Execute worker and wait for result
    const newPositions = await calculatePositions()

    setProcessingProgress(75)
    await yieldToUI()

    // Step 4: Update node positions with the results from the worker
    setProcessingStage('Updating node positions...')
    setProcessingProgress(80)

    // Process positions in batches to prevent UI freezing
    const positionEntries = Array.from(newPositions.entries())
    const batchSize = 100 // Adjust based on performance
    for (let i = 0; i < positionEntries.length; i += batchSize) {
      const batch = positionEntries.slice(i, i + batchSize)
      batch.forEach(([nodeId, position]) => {
        const [x, y] = position
        networkView.nodeViews[nodeId].x = x
        networkView.nodeViews[nodeId].y = y
      })

      // Update progress proportionally
      const progress =
        80 + Math.min(15, Math.floor((i / positionEntries.length) * 15))
      setProcessingProgress(progress)
      await yieldToUI()
    }

    // Step 5: Add view model
    setProcessingStage('Finalizing network view...')
    setProcessingProgress(95)
    addViewModel(newNetworkId, networkView)
    // The style comes before the layout, which can wait: see updateNetworkView
    addFetchedStyle(newNetworkId, data?.visualStyle)
    await yieldToUI()

    // Step 6: Apply the preferred layout to an interconnect query result
    // the Cell View positions do not place. A subsystem with its own
    // interaction network (HCX::interactionNetworkUUID) never runs it. An
    // interconnect result whose every node has a Cell View position opens
    // on those positions: the force layout would block the first draw
    // behind the "Applying layout..." overlay (Q-40).
    const isInterconnect: boolean =
      interactionNetworkId === undefined || interactionNetworkId === ''
    const cpPositionsCoverNodes: boolean = network.nodes.every((node) =>
      newPositions.has(node.id),
    )
    if (isInterconnect && !cpPositionsCoverNodes) {
      setProcessingStage('Applying layout...')

      // Make layout application async. A throwing or rejecting engine
      // (an app engine rejects on any failure) must still settle the
      // promise, or this pipeline would hang with isRunning stuck.
      // Only one layout runs at a time (#982): when one is running (the
      // hierarchy's own default layout, typically), this one waits for it
      // rather than being dropped, which would leave the nodes unplaced.
      const applyLayoutAsync = (): Promise<void> => {
        return new Promise((resolve) => {
          if (network === undefined || engine === undefined) {
            resolve()
            return
          }
          const afterLayout = (
            positionMap: Map<IdType, [number, number]>,
          ): void => {
            updateNodePositions(network.id, positionMap)
            setIsRunning(false)
            resolve()
          }

          // The shared runner settles once per run and logs failures. It
          // lays out the network as it is on its turn, not as registered:
          // nodes may have been added or removed while it waited. It stops
          // waiting, and settles, if the network is removed meanwhile.
          runInitialLayoutWhenIdle(
            network.id,
            (live, claim) =>
              runEngineLayout({
                engine,
                algorithm: defaultLayout,
                network: live,
                networkId: network.id,
                afterLayout,
                startLayout: claim,
                setIsRunning,
                onFailed: () => resolve(),
              }),
            resolve,
          )
        })
      }

      await applyLayoutAsync()
    }

    setProcessingProgress(100)
  }

  // Process fetched network data once per arrival, keyed on `data` only.
  // registerNetwork/updateNetworkView are recreated every render and the
  // pipeline triggers renders itself, so adding them would re-run the heavy
  // registration/layout work in a loop.
  useEffect(() => {
    if (data === undefined) {
      return
    }

    const run = ++pipelineRunRef.current
    const isCurrent = (): boolean => pipelineRunRef.current === run

    // Define an async function for processing data
    const processData = async () => {
      try {
        setIsProcessing(true)
        setRenderFailed(false)
        setProcessingProgress(0)
        setProcessingStage('Initializing...')

        const { network, otherAspects, nodeTable, edgeTable } = data

        await yieldToUI()
        setProcessingProgress(10)
        setProcessingStage('Processing filter configuration...')

        // Check optional data
        if (otherAspects !== undefined && otherAspects.length > 0) {
          const filterConfigAspect = findFilterAspect(otherAspects)
          if (filterConfigAspect !== undefined) {
            // Untrusted: createFilterFromAspect validates it (#767)
            const filterAspects: unknown = filterConfigAspect.value

            const sourceNetworkId: IdType = network.id
            const filterConfig: FilterConfig | undefined =
              createFilterFromAspect(
                sourceNetworkId,
                filterAspects,
                nodeTable,
                edgeTable,
              )
            if (filterConfig !== undefined) {
              registerFilterConfig(filterConfig)
            }
          }
        }

        setProcessingProgress(40)
        setProcessingStage('Registering network...')
        await yieldToUI()

        // Check if the network is already in the store
        const newUuid: string = network.id.toString()
        const queryNetwork: Network | undefined = networks.get(newUuid)
        const registeredHere: boolean = queryNetwork === undefined
        if (registeredHere) {
          // Call the async version of registerNetwork
          await registerNetwork(
            network,
            data.networkViews[0],
            data.nodeTable,
            data.edgeTable,
            data.visualStyleOptions,
          )
        }
        // Superseded while registering (its layout may have waited): the
        // subnetwork is ready for later, but another one is on screen now
        if (!isCurrent()) {
          return
        }

        setProcessingProgress(80)
        setProcessingStage('Finalizing...')
        await yieldToUI()
        if (!isCurrent()) {
          return
        }

        // if (queryNetworkId === newUuid) {
        //   setProcessingProgress(100)
        //   setProcessingStage('Complete')
        //   await yieldToUI()
        //   setIsProcessing(false)
        //   return
        // }

        if (updateNetworkView(!registeredHere) === '') {
          setRenderFailed(true)
        }

        setProcessingProgress(100)
        setProcessingStage('Complete')
        await yieldToUI()
      } catch (error) {
        logUi.error(
          `[${SubNetworkPanel.name}]: Failed to render the subnetwork`,
          error,
        )
        if (isCurrent()) {
          setRenderFailed(true)
        }
      } finally {
        if (isCurrent()) {
          setIsProcessing(false)
        }
      }
    }

    // Start the async processing
    processData()

    // Cleanup function if the component unmounts during processing
    return () => {
      pipelineRunRef.current += 1
      setIsProcessing(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per fetched data; other deps would re-run the pipeline
  }, [data])

  const view: SubNetworkPanelView = resolveSubNetworkPanelView({
    isFetching,
    isProcessing,
    hasError: error !== undefined && error !== null,
    renderFailed,
    shownSubNetworkId,
  })

  if (view === 'processing' || view === 'loading') {
    return (
      <MessagePanel
        message={
          isProcessing
            ? `Rendering network: (${processingProgress}%)`
            : `Loading network data:`
        }
        subMessage={isProcessing ? `${processingStage}` : `(${subNetworkName})`}
        showProgress={isProcessing}
      />
    )
  }

  if (view === 'error') {
    let errorMessage: string
    // Check if it's our custom error type, or if the error has a cause that is our custom error
    let ndexError: NdexSubnetworkFetchError | null = null
    if (error instanceof NdexSubnetworkFetchError) {
      ndexError = error
    } else if (
      error instanceof Error &&
      'cause' in error &&
      error.cause instanceof NdexSubnetworkFetchError
    ) {
      ndexError = error.cause
    }

    if (ndexError !== null) {
      if (ndexError.fetchMethod === 'uuid') {
        errorMessage = `The subsystem with id ${subsystemNodeId} could not be loaded from NDEx. Failed to get network with UUID.`
      } else {
        errorMessage = `The subsystem with id ${subsystemNodeId} could not be loaded from NDEx. Failed to execute interconnect query.`
      }
    } else {
      errorMessage = `The subsystem with id ${subsystemNodeId} could not be loaded from NDEx`
    }
    return <MessagePanel message={errorMessage} showProgress={false} />
  }

  if (view === 'renderFailed') {
    return (
      <MessagePanel
        message={`The subsystem with id ${subsystemNodeId} could not be rendered`}
        showProgress={false}
      />
    )
  }

  if (queryNetwork === undefined) {
    return <MessagePanel message={`Select a subsystem`} />
  }

  const filterConfig: FilterConfig | undefined = filterConfigs[queryNetwork.id]
  const displayMode: DisplayMode =
    filterConfig?.displayMode ?? DisplayMode.SELECT
  const isActive: boolean = activeNetworkView === queryNetwork.id

  return (
    <Box
      data-testid="subnetwork-panel"
      sx={{
        height: '100%',
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        flexGrow: 1,
        flexShrink: 0,
        alignItems: 'flex-start',
        p: 0,
        m: 0,
      }}
    >
      <Box
        sx={{
          boxSizing: 'border-box',
          minHeight: 0,
          flexGrow: 1,
          width: '100%',
          position: 'relative',
          // Focus border (visible when active)
          border: (theme) =>
            isActive
              ? `2px solid ${theme.palette.primary.main}`
              : '2px solid transparent',
          backgroundColor: bgColor !== undefined ? bgColor : '#ffffff',
        }}
      >
        <Box
          sx={{
            boxSizing: 'border-box',
            height: '100%',
            width: '100%',
            // Gap so the border color does not disappear on darker backgrounds
            border: (theme) =>
              isActive
                ? `1px solid ${theme.palette.common.white}`
                : '1px solid transparent',
          }}
          onClick={handleClick}
        >
          <CyjsRenderer network={queryNetwork} displayMode={displayMode} />
          <FloatingToolBar
            rendererId={DefaultRenderer.id}
            targetNetworkId={queryNetworkId ?? undefined}
            networkLabel={networkLabel}
          />
        </Box>
      </Box>
      <Box
        sx={{
          width: '100%',
          p: 1,
          flexGrow: 0,
          backgroundColor: (theme) => theme.palette.background.default,
        }}
      >
        <Typography
          variant="subtitle2"
          sx={{
            width: '100%',
            textAlign: 'center',
            color: (theme) => theme.palette.text.secondary,
          }}
        >
          {subNetworkName}
        </Typography>
      </Box>
    </Box>
  )
}
