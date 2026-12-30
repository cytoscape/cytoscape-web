import Dexie from 'dexie'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { getTabId } from '@/data/tabState/tabId'

import { logDb } from '../../debug'

import { DisplayMode } from '../../models/FilterModel/DisplayMode'
import type { FilterConfig } from '../../models/FilterModel/FilterConfig'
import { FilterWidgetType } from '../../models/FilterModel/FilterWidgetType'
import { MatchType } from '../../models/FilterModel/FilterTree'
import {
  createCompositeFilter,
  createDegreeFilter,
  createWorkspaceFilter,
} from '../../models/FilterModel/impl/filterTreeImpl'
import { SelectionType } from '../../models/FilterModel/SelectionType'
import { IdType } from '../../models/IdType'
import type { Edge, Network, Node } from '../../models/NetworkModel'
import { GraphObjectType } from '../../models/NetworkModel/GraphObjectType'
import { NetworkSummary } from '../../models/NetworkSummaryModel'
import type { UndoRedoStack } from '../../models/StoreModel/UndoStoreModel'
import { UndoCommandType } from '../../models/StoreModel/UndoStoreModel'
import type { Table } from '../../models/TableModel'
import { ValueTypeName } from '../../models/TableModel/ValueTypeName'
import type { Ui } from '../../models/UiModel'
import { Panel } from '../../models/UiModel/Panel'
import { PanelState } from '../../models/UiModel/PanelState'
import { NetworkView } from '../../models/ViewModel'
import { FALLBACK_STYLE_ID } from '../../models/VisualStyleModel'
import { createVisualStyle } from '../../models/VisualStyleModel/impl/visualStyleFnImpl'
import type { DiscreteMappingFunction } from '../../models/VisualStyleModel/VisualMappingFunction/DiscreteMappingFunction'
import { MappingFunctionType } from '../../models/VisualStyleModel/VisualMappingFunction/MappingFunctionType'
import {
  NetworkVisualPropertyName,
  NodeVisualPropertyName,
} from '../../models/VisualStyleModel/VisualPropertyName'
import { VisualPropertyValueTypeName } from '../../models/VisualStyleModel/VisualPropertyValueTypeName'
import type { VisualStyleOptions } from '../../models/VisualStyleModel/VisualStyleOptions'
import type { Workspace } from '../../models/WorkspaceModel'
import { createWorkspace } from '../../models/WorkspaceModel/impl/workspaceImpl'
import { getNetworkViewId } from '../hooks/stores/ViewModelStore'
import {
  clearAppDataFromDb,
  clearAppliedWorkspaceFiltersFromDb,
  clearMatchingUndoStacksInDb,
  clearSharedStylesFromDb,
  clearStyleBindingsFromDb,
  deleteStyleBindingFromDb,
  deleteStyleBindingsFromDb,
  deleteAppliedWorkspaceFiltersFromDb,
  deleteNetworkAppliedWorkspaceFiltersFromDb,
  getAllAppliedWorkspaceFiltersFromDb,
  getAppliedWorkspaceFilterFromDb,
  putAppliedWorkspaceFilterToDb,
  putOpenedWorkspaceToDb,
  clearNetworksFromDb,
  clearNetworkSummaryFromDb,
  clearNetworkViewsFromDb,
  clearOpaqueAspectsFromDb,
  clearTablesFromDb,
  clearUndoRedoStackFromDb,
  closeDb,
  CyNetworkCacheMissError,
  DB_NAME,
  deleteAppDataFromDb,
  deleteDb,
  clearFiltersFromDb,
  deleteFilterFromDb,
  deleteFiltersFromDb,
  deleteNetworkFiltersFromDb,
  deleteNetworkAppDataFromDb,
  deleteNetworkFromDb,
  deleteNetworkSummaryFromDb,
  deleteNetworkViewsFromDb,
  deleteOpaqueAspectsFromDb,
  deleteTablesFromDb,
  deleteUiStateFromDb,
  deleteUndoRedoStackFromDb,
  deleteWorkspaceFilterFromDb,
  deleteNetworkScopedAppDataFromDb,
  getAllAppDataFromDb,
  getAllWorkspaceFiltersFromDb,
  getAllNetworkKeys,
  getCyNetworkFromDb,
  getDatabaseVersion,
  getAllSharedStylesFromDb,
  getDb,
  getNetworkStyleFromDb,
  getSharedStyleTablesFromDb,
  getStyleBindingFromDb,
  keepAppTablesThisSession,
  putLegacyNetworkStyleToDb,
  putSharedStyleToDb,
  putStyleBindingToDb,
  getAllFilterConfigsFromDb,
  getFilterFromDb,
  getNetworkFromDb,
  getNetworkSummariesFromDb,
  getNetworkSummaryFromDb,
  getNetworkViewsFromDb,
  getOpaqueAspectsFromDb,
  getTablesFromDb,
  getUiStateFromDb,
  getUndoRedoStackFromDb,
  getViewSelectionFromDb,
  getWorkspaceFilterFromDb,
  getWorkspaceFromDb,
  initializeDb,
  putAppDataToDb,
  putFilterToDb,
  putNetworkSummaryToDb,
  putNetworkToDb,
  putNetworkViewsToDb,
  putNetworkViewToDb,
  putOpaqueAspectsToDb,
  putTablesToDb,
  putUiStateToDb,
  putUndoRedoStackToDb,
  putViewSelectionToDb,
  putWorkspaceFilterToDb,
  putWorkspaceToDb,
  updateWorkspaceDb,
  verifyTransactionSourceStamp,
} from './index'
import {
  deserializeNetworkView,
  serializeNetworkView,
  serializeVisualStyle,
} from './serialization/mapSerialization'
import { bindingToRow } from './serialization/sharedStyleRows'
import { DEFAULT_STYLE_DEPENDENCIES } from '@/models/VisualStyleModel/impl/styleDependenciesImpl'

const ensureDebugNamespace = () => {
  ;(window as any).debug = {}
}

const createNetworkView = (viewId: string, color: string): NetworkView => {
  return {
    id: viewId,
    type: 'nodeLink',
    viewId,
    nodeViews: {
      n1: {
        id: 'n1',
        x: 0,
        y: 0,
        values: new Map([[NodeVisualPropertyName.NodeBackgroundColor, color]]),
      },
    },
    edgeViews: {},
    selectedNodes: [],
    selectedEdges: [],
    values: new Map([
      [NetworkVisualPropertyName.NetworkBackgroundColor, color],
    ]),
  }
}

const createTestSummary = (externalId: IdType): NetworkSummary => {
  const now = new Date()
  return {
    isNdex: false,
    ownerUUID: 'owner-1',
    isReadOnly: false,
    subnetworkIds: [],
    isValid: true,
    warnings: [],
    isShowcase: false,
    isCertified: false,
    indexLevel: 'all',
    hasLayout: false,
    hasSample: false,
    cxFileSize: 0,
    cx2FileSize: 0,
    name: `Network ${externalId}`,
    properties: [],
    owner: 'owner',
    version: '1.0',
    completed: true,
    visibility: 'PUBLIC',
    nodeCount: 10,
    edgeCount: 20,
    description: 'Test network',
    creationTime: now,
    externalId,
    isDeleted: false,
    modificationTime: now,
  }
}

const setupFreshDb = async (): Promise<void> => {
  await deleteDb()
  ensureDebugNamespace()
  await initializeDb()
}

const createNetworkTopology = (id: IdType): Network => {
  const nodes: Node[] = [{ id: `${id}-n1` }, { id: `${id}-n2` }]
  const edges: Edge[] = [{ id: `${id}-e1`, s: `${id}-n1`, t: `${id}-n2` }]
  return {
    id,
    nodes,
    edges,
  }
}

const createTableModel = (id: IdType, columnName: string): Table => {
  return {
    id,
    columns: [
      {
        name: columnName,
        type: ValueTypeName.String,
      },
    ],
    rows: new Map([
      [
        `${id}-row-1`,
        {
          [columnName]: `${id}-value-1`,
        },
      ],
    ]),
  }
}

const createVisualStyleOptionsModel = (): VisualStyleOptions => {
  return {
    visualEditorProperties: {
      tableDisplayConfiguration: {
        nodeTable: {
          columnConfiguration: [],
        },
        edgeTable: {
          columnConfiguration: [],
        },
      },
    },
  }
}

const createUiState = (
  networkId: IdType,
  visualStyleOptions: VisualStyleOptions,
): Ui => {
  return {
    panels: {
      [Panel.LEFT]: PanelState.OPEN,
      [Panel.RIGHT]: PanelState.CLOSED,
      [Panel.BOTTOM]: PanelState.MINIMIZED,
    },
    activeNetworkView: networkId,
    enablePopup: false,
    showErrorDialog: false,
    errorMessage: '',
    tableUi: {
      columnUiState: {},
      activeTabIndex: 0,
    },
    networkBrowserPanelUi: {
      activeTabIndex: 0,
    },
    visualStyleOptions: {
      [networkId]: visualStyleOptions,
    },
    networkViewUi: {
      activeTabIndex: 0,
    },
  }
}

const createUndoRedoStackModel = (): UndoRedoStack => {
  return {
    undoStack: [
      {
        undoCommand: UndoCommandType.SET_NETWORK_SUMMARY,
        description: 'Sample undo',
        undoParams: [],
        redoParams: [],
      },
    ],
    redoStack: [],
  }
}

const createWorkspaceModel = (id: IdType): Workspace => {
  const now = new Date()
  const networkId = `${id}-network`
  return {
    id,
    name: `Workspace ${id}`,
    currentNetworkId: networkId,
    networkIds: [networkId],
    localModificationTime: now,
    creationTime: now,
    networkModified: { [networkId]: false },
  }
}

const createFilterConfigModel = (name: string): FilterConfig => {
  const discreteMapping: DiscreteMappingFunction = {
    type: MappingFunctionType.Discrete,
    attribute: 'status',
    visualPropertyType: VisualPropertyValueTypeName.Color,
    defaultValue: '#000000',
    attributeType: ValueTypeName.String,
    vpValueMap: new Map([
      ['active', '#00ff00'],
      ['inactive', '#ff0000'],
    ]),
  }

  return {
    name,
    target: GraphObjectType.NODE,
    attributeName: 'status',
    label: 'Status',
    description: 'Node status filter',
    selectionType: SelectionType.MULTIPLE,
    widgetType: FilterWidgetType.CHECKBOX,
    displayMode: DisplayMode.SELECT,
    range: {
      values: ['active', 'inactive'],
    },
    visualMapping: discreteMapping,
  }
}

afterEach(async () => {
  await closeDb()
})

describe('CyDB regressions', () => {
  it('initializes the database even when window.debug is undefined', async () => {
    delete (window as any).debug
    await closeDb()

    await expect(initializeDb()).resolves.toBeUndefined()
  })

  it('returns undefined for missing network summaries when fetching in bulk', async () => {
    await deleteDb()
    ensureDebugNamespace()
    await initializeDb()

    const existingId: IdType = 'summary-1'
    const missingId: IdType = 'summary-missing'
    await putNetworkSummaryToDb(createTestSummary(existingId))

    const summaries = await getNetworkSummariesFromDb([existingId, missingId])
    expect(summaries).toHaveLength(2)
    expect(summaries[0]).toMatchObject({ externalId: existingId })
    expect(summaries[1]).toBeUndefined()
  })

  it('demonstrates bug when deserialization is missing in putNetworkViewToDb', async () => {
    await deleteDb()
    ensureDebugNamespace()
    await initializeDb()

    const networkId = 'network-bug-demo'
    const firstView = createNetworkView(`${networkId}-view-1`, '#ff0000')
    const secondView = createNetworkView(`${networkId}-view-2`, '#00ff00')

    // Store the first view (it gets serialized in the DB)
    await putNetworkViewToDb(networkId, firstView)

    // Simulate the bug: retrieve views WITHOUT deserializing (like the old buggy code)
    const dbInstance = await getDb()
    const networkViewsEntry = await dbInstance.cyNetworkViews.get({
      id: networkId,
    })
    // BUG: Not deserializing - views are still in serialized format (arrays instead of Maps)
    const viewListWithoutDeserialization = networkViewsEntry?.views || []

    // Problem 1: Map operations fail - values are arrays, not Maps
    const serializedView = viewListWithoutDeserialization[0] as any
    expect(Array.isArray(serializedView.nodeViews.n1.values)).toBe(true)
    expect(serializedView.nodeViews.n1.values instanceof Map).toBe(false)

    // Problem 2: Trying to use Map methods on arrays will fail
    expect(() => {
      // This would throw: "serializedView.nodeViews.n1.values.get is not a function"
      serializedView.nodeViews.n1.values.get(
        NodeVisualPropertyName.NodeBackgroundColor,
      )
    }).toThrow(/get is not a function|Cannot read property 'get'/)

    // Problem 3: viewId comparison might work (it's a string), but Map operations won't
    expect(serializedView.viewId).toBe(firstView.viewId) // This works

    // Problem 4: If we try to serialize again (double serialization), data gets corrupted
    // serializeNetworkView expects Maps, but we're passing arrays, which corrupts the structure
    const doubleSerialized = serializeNetworkView(serializedView as NetworkView)
    // The values are still arrays (serializeNetworkView converts Maps to arrays, but arrays stay arrays)
    expect(Array.isArray(doubleSerialized.nodeViews.n1.values)).toBe(true)
    // The structure is corrupted - serializeNetworkView tries to convert Maps but gets arrays
    // This demonstrates that serializing already-serialized data causes issues

    // Problem 5: getNetworkViewId might work for viewId access, but any code expecting
    // Map objects will fail. Let's simulate what happens when we try to use the viewList
    // without deserialization in putNetworkViewToDb logic:
    // Problem 6: If we try to call getNetworkViewId with serialized views, it might work
    // for basic properties, but any code that accesses Map properties will fail
    const viewId = getNetworkViewId(secondView, viewListWithoutDeserialization)
    expect(viewId).toBeDefined() // This works because it only accesses viewId

    // But if any code tries to access Map properties from the viewList, it will fail:
    viewListWithoutDeserialization.forEach((v: any) => {
      // This would fail: v.nodeViews.n1.values.get(...)
      expect(() => {
        if (v.nodeViews?.n1?.values?.get) {
          v.nodeViews.n1.values.get(NodeVisualPropertyName.NodeBackgroundColor)
        }
      }).not.toThrow() // It doesn't throw because .get doesn't exist, but the code would fail
      // The real issue: values is an array, not a Map, so Map methods don't exist
    })

    // The correct behavior: deserialize first, then everything works
    const viewListWithDeserialization = viewListWithoutDeserialization.map(
      (v: any) => deserializeNetworkView(v),
    )
    const deserializedView = viewListWithDeserialization[0]
    expect(deserializedView.nodeViews.n1.values instanceof Map).toBe(true)
    expect(
      deserializedView.values.get(
        NetworkVisualPropertyName.NetworkBackgroundColor,
      ),
    ).toBe('#ff0000') // This works correctly after deserialization
  })

  it('persists network views with generated ids and map values intact', async () => {
    await setupFreshDb()

    const networkId = 'network-view-persist'
    const initialView = {
      ...createNetworkView(`${networkId}-view`, '#123456'),
      viewId: undefined,
    } as NetworkView

    await putNetworkViewToDb(networkId, initialView)

    const storedViews = await getNetworkViewsFromDb(networkId)
    expect(storedViews).toHaveLength(1)

    const storedView = storedViews![0]
    expect(storedView.viewId).toBeDefined()
    const nodeKey = Object.keys(storedView.nodeViews)[0]
    expect(storedView.nodeViews[nodeKey].values).toBeInstanceOf(Map)
    // Per-element values are computed on render and not stored
    expect(storedView.nodeViews[nodeKey].values.size).toBe(0)
    expect(
      storedView.values.get(NetworkVisualPropertyName.NetworkBackgroundColor),
    ).toBe('#123456')

    const updatedView = createNetworkView(storedView.id, '#abcdef')
    updatedView.viewId = storedView.viewId

    await putNetworkViewToDb(networkId, updatedView)

    const updatedViews = await getNetworkViewsFromDb(networkId)
    expect(updatedViews).toHaveLength(1)
    const updatedViewStored = updatedViews![0]
    expect(
      updatedViewStored.values.get(
        NetworkVisualPropertyName.NetworkBackgroundColor,
      ),
    ).toBe('#abcdef')
  })

  it('filters out circle packing views when storing multiple views', async () => {
    await setupFreshDb()

    const networkId = 'network-view-filter'
    const defaultView = createNetworkView(`${networkId}-view`, '#135724')
    const circlePackingView = createNetworkView(
      `${networkId}-circle`,
      '#246813',
    )
    circlePackingView.type = 'circlePacking'

    await putNetworkViewsToDb(networkId, [defaultView, circlePackingView])

    const storedViews = await getNetworkViewsFromDb(networkId)
    expect(storedViews).toHaveLength(1)
    const [storedView] = storedViews ?? []
    expect(storedView?.type).not.toBe('circlePacking')
  })

  it('restores a complete CyNetwork when all components exist in the cache', async () => {
    await setupFreshDb()

    const networkId = 'network-complete'
    const network = createNetworkTopology(networkId)
    await putNetworkToDb(network)

    const nodeTable = createTableModel(networkId, 'nodeName')
    const edgeTable = createTableModel(`${networkId}-edges`, 'edgeName')
    await putTablesToDb(networkId, nodeTable, edgeTable)

    const view = createNetworkView(`${networkId}-view`, '#112233')
    await putNetworkViewToDb(networkId, view)

    // The network's style: a shared style and the network's binding to it
    await putSharedStyleToDb({
      id: 'style-complete',
      name: 'Complete',
      kind: 'workspace',
      dependencies: DEFAULT_STYLE_DEPENDENCIES,
      createdAt: 1,
      visualStyle: createVisualStyle(),
    })
    await putStyleBindingToDb({
      networkId,
      styleId: 'style-complete',
      bypasses: {},
    })

    const visualStyleOptions = createVisualStyleOptionsModel()
    await putUiStateToDb(createUiState(networkId, visualStyleOptions))

    await putOpaqueAspectsToDb(networkId, {
      layout: [{ nodes: [network.nodes[0].id] }],
    })

    const undoRedoStack = createUndoRedoStackModel()
    await putUndoRedoStackToDb(networkId, undoRedoStack)

    const cyNetwork = await getCyNetworkFromDb(networkId)

    expect(cyNetwork.network.id).toBe(networkId)
    expect(cyNetwork.network.nodes).toEqual(network.nodes)
    expect(cyNetwork.network.edges).toEqual(network.edges)

    expect(cyNetwork.nodeTable.rows instanceof Map).toBe(true)
    expect(cyNetwork.nodeTable.rows.get(`${networkId}-row-1`)?.nodeName).toBe(
      `${networkId}-value-1`,
    )

    expect(cyNetwork.edgeTable.rows instanceof Map).toBe(true)

    expect(
      cyNetwork.visualStyle[NetworkVisualPropertyName.NetworkBackgroundColor]
        .bypassMap,
    ).toBeInstanceOf(Map)

    expect(cyNetwork.networkViews).toHaveLength(1)
    const restoredView = cyNetwork.networkViews[0]
    expect(
      restoredView.nodeViews[Object.keys(restoredView.nodeViews)[0]].values,
    ).toBeInstanceOf(Map)

    expect(cyNetwork.visualStyleOptions).toEqual(visualStyleOptions)

    expect(cyNetwork.otherAspects).toEqual([
      {
        layout: [{ nodes: [network.nodes[0].id] }],
      },
    ])

    expect(cyNetwork.undoRedoStack).toEqual(undoRedoStack)
  })

  // #1060: a network's style is its binding in the shared registry. One with
  // no binding reads as Minimal; the loader then binds it.
  it('reads a network with no stored style as Minimal', async () => {
    await setupFreshDb()

    const networkId = 'network-without-style'
    await putNetworkToDb(createNetworkTopology(networkId))
    await putTablesToDb(
      networkId,
      createTableModel(networkId, 'nodeName'),
      createTableModel(`${networkId}-edges`, 'edgeName'),
    )
    await putNetworkViewToDb(
      networkId,
      createNetworkView(`${networkId}-view`, '#445566'),
    )

    const cyNetwork = await getCyNetworkFromDb(networkId)
    expect(cyNetwork.visualStyleSet?.activeStyleId).toBe(FALLBACK_STYLE_ID)
  })

  it('reads a network style from its binding, bypasses included', async () => {
    await setupFreshDb()
    await putStyleBindingToDb({
      networkId: 'bound',
      styleId: 'preset-dark',
      bypasses: { nodeBackgroundColor: new Map([['n1', '#FF0000']]) },
    })
    const { visualStyle, visualStyleSet } = await getNetworkStyleFromDb('bound')
    expect(visualStyleSet?.activeStyleId).toBe('preset-dark')
    expect(visualStyleSet?.styles['preset-dark'].name).toBe('Dark')
    expect(visualStyle.nodeBackgroundColor.bypassMap.get('n1')).toBe('#FF0000')
  })

  it('throws a cache miss when the network has no tables row', async () => {
    await setupFreshDb()

    const networkId = 'network-missing-tables'
    await putNetworkToDb(createNetworkTopology(networkId))

    // No putTablesToDb: the row is absent, not empty. getTablesFromDb() hands
    // out empty defaults here, which would let a half-persisted network restore
    // with no columns instead of falling back to the in-memory stores.
    expect((await getTablesFromDb(networkId)).nodeTable.columns).toEqual([])

    await expect(getCyNetworkFromDb(networkId)).rejects.toThrow(
      CyNetworkCacheMissError,
    )
    await expect(getCyNetworkFromDb(networkId)).rejects.toThrow(
      `Tables not found in IndexedDB for network ${networkId}`,
    )
  })
})

describe('CyDB helper coverage', () => {
  it('reports database version and handles closing connections', async () => {
    await setupFreshDb()

    expect(getDatabaseVersion()).toBeGreaterThanOrEqual(7)

    const dbInstance = await getDb()
    expect(dbInstance.isOpen()).toBe(true)

    await closeDb()
    expect(dbInstance.isOpen()).toBe(false)

    await initializeDb()
    expect(dbInstance.isOpen()).toBe(true)
  })

  it('resets the database when deleteDb is called', async () => {
    await setupFreshDb()

    const networkId = 'delete-db-network'
    await putNetworkToDb(createNetworkTopology(networkId))
    const keysBefore = await getAllNetworkKeys()
    expect(keysBefore).toEqual(expect.arrayContaining([networkId]))

    await deleteDb()

    const keysAfter = await getAllNetworkKeys()
    expect(keysAfter).toEqual([])
  })

  it('supports network CRUD helpers', async () => {
    await setupFreshDb()

    const networkA = createNetworkTopology('network-A')
    const networkB = createNetworkTopology('network-B')

    await putNetworkToDb(networkA)
    await putNetworkToDb(networkB)

    const primaryKeys = await getAllNetworkKeys()
    expect(primaryKeys).toEqual(
      expect.arrayContaining(['network-A', 'network-B']),
    )

    const retrieved = await getNetworkFromDb('network-A')
    expect(retrieved?.nodes.map((node) => node.id)).toEqual(
      networkA.nodes.map((node) => node.id),
    )
    expect(retrieved?.edges.map((edge) => edge.id)).toEqual(
      networkA.edges.map((edge) => edge.id),
    )

    await deleteNetworkFromDb('network-A')
    expect(await getNetworkFromDb('network-A')).toBeUndefined()

    await clearNetworksFromDb()
    expect(await getAllNetworkKeys()).toEqual([])
  })

  it('provides table CRUD helpers with proper serialization', async () => {
    await setupFreshDb()

    const missingTables = await getTablesFromDb('missing')
    expect(missingTables.nodeTable.id).toBe('missing-nodes')
    expect(missingTables.nodeTable.rows).toBeInstanceOf(Map)
    expect(missingTables.nodeTable.rows.size).toBe(0)

    const nodeTable = createTableModel('network-tables', 'label')
    const edgeTable = createTableModel('network-tables-edges', 'weight')
    await putTablesToDb('network-tables', nodeTable, edgeTable)

    const storedTables = await getTablesFromDb('network-tables')
    expect(storedTables.nodeTable.rows).toBeInstanceOf(Map)
    expect(storedTables.nodeTable.rows.get('network-tables-row-1')?.label).toBe(
      'network-tables-value-1',
    )

    await deleteTablesFromDb('network-tables')
    const afterDelete = await getTablesFromDb('network-tables')
    expect(afterDelete.nodeTable.rows.size).toBe(0)

    await putTablesToDb('network-tables', nodeTable, edgeTable)
    await clearTablesFromDb()
    const afterClear = await getTablesFromDb('network-tables')
    expect(afterClear.nodeTable.rows.size).toBe(0)
  })

  it('manages workspace persistence and updates', async () => {
    await setupFreshDb()

    const defaultWorkspace = await getWorkspaceFromDb()
    expect(defaultWorkspace.id).toBeTruthy()
    expect(defaultWorkspace.networkIds).toBeInstanceOf(Array)

    const workspace = createWorkspaceModel('workspace-1')
    await putWorkspaceToDb(workspace)

    const fetched = await getWorkspaceFromDb(workspace.id)
    expect(fetched.name).toBe(workspace.name)

    const updateResult = await updateWorkspaceDb(workspace.id, {
      name: 'Updated Workspace',
    })
    expect(updateResult).toBe(1)

    const updated = await getWorkspaceFromDb(workspace.id)
    expect(updated.name).toBe('Updated Workspace')
  })

  it('returns the first stored workspace when no id is given and several exist', async () => {
    // Documents the current (index-0) selection behavior of getWorkspaceFromDb.
    // See AMBIGUOUS_DB_CODE.md #5: there is a TODO to pick the newest workspace,
    // but today it returns db.workspace.toArray()[0] (first by primary key).
    await setupFreshDb()

    await putWorkspaceToDb(createWorkspaceModel('ws-a'))
    await putWorkspaceToDb(createWorkspaceModel('ws-b'))

    const selected = await getWorkspaceFromDb()
    expect(selected.id).toBe('ws-a')
  })

  it('falls back to the first workspace when the requested id is unknown', async () => {
    // Documents that an unknown id does not create a new workspace nor return
    // undefined when other workspaces exist - it returns the first one.
    await setupFreshDb()

    await putWorkspaceToDb(createWorkspaceModel('ws-a'))
    await putWorkspaceToDb(createWorkspaceModel('ws-b'))

    const selected = await getWorkspaceFromDb('does-not-exist')
    expect(selected.id).toBe('ws-a')
  })

  it('handles network summary storage and cleanup', async () => {
    await setupFreshDb()

    const summary = createTestSummary('summary-crud')
    await putNetworkSummaryToDb(summary)

    const fetched = await getNetworkSummaryFromDb('summary-crud')
    expect(fetched?.externalId).toBe('summary-crud')

    await deleteNetworkSummaryFromDb('summary-crud')
    expect(await getNetworkSummaryFromDb('summary-crud')).toBeUndefined()

    await putNetworkSummaryToDb(summary)
    await clearNetworkSummaryFromDb()
    expect(await getNetworkSummaryFromDb('summary-crud')).toBeUndefined()
  })

  it('clears stored network views when requested', async () => {
    await setupFreshDb()

    const networkId = 'view-cleanup'
    await putNetworkViewToDb(
      networkId,
      createNetworkView(`${networkId}-1`, '#123123'),
    )
    await deleteNetworkViewsFromDb(networkId)
    expect(await getNetworkViewsFromDb(networkId)).toBeUndefined()

    await putNetworkViewsToDb(networkId, [
      createNetworkView(`${networkId}-2`, '#222222'),
      createNetworkView(`${networkId}-3`, '#333333'),
    ])
    await clearNetworkViewsFromDb()
    expect(await getNetworkViewsFromDb(networkId)).toBeUndefined()
  })

  it('handles UI state persistence and deletion', async () => {
    await setupFreshDb()

    expect(await getUiStateFromDb()).toBeUndefined()

    const uiState = createUiState('ui-network', createVisualStyleOptionsModel())
    await putUiStateToDb(uiState)

    const stored = await getUiStateFromDb()
    expect(stored?.visualStyleOptions['ui-network']).toBeDefined()

    await deleteUiStateFromDb()
    expect(await getUiStateFromDb()).toBeUndefined()
  })

  it('persists filter configurations with map values intact', async () => {
    await setupFreshDb()

    const filterConfig = createFilterConfigModel('filter-1')
    await putFilterToDb(filterConfig)

    const stored = await getFilterFromDb('filter-1')
    expect(stored?.visualMapping?.type).toBe(MappingFunctionType.Discrete)
    expect(stored?.visualMapping && 'vpValueMap' in stored.visualMapping).toBe(
      true,
    )
    const vpMap = (stored?.visualMapping as DiscreteMappingFunction)?.vpValueMap
    expect(vpMap).toBeInstanceOf(Map)
    expect(vpMap?.get('active')).toBe('#00ff00')

    await deleteFilterFromDb('filter-1')
    expect(await getFilterFromDb('filter-1')).toBeUndefined()
  })

  // #774: FilterStore is hydrated from these rows at startup
  it('reads every filter configuration, dropping malformed rows', async () => {
    await setupFreshDb()
    const warn = vi.spyOn(logDb, 'warn').mockImplementation(() => {})

    await putFilterToDb({
      ...createFilterConfigModel('net1_1'),
      enabled: false,
    })
    await putFilterToDb(createFilterConfigModel('net2_1'))
    const db = await getDb()
    await db.filters.put({ id: 'bad', name: 'bad', range: 'nope' })

    const stored = await getAllFilterConfigsFromDb()

    expect(stored.map((c) => c.name).sort()).toEqual(['net1_1', 'net2_1'])
    const first = stored.find((c) => c.name === 'net1_1')!
    expect(first.enabled).toBe(false)
    expect(
      (first.visualMapping as DiscreteMappingFunction).vpValueMap,
    ).toBeInstanceOf(Map)
    // The stored row's primary key does not leak into the config
    expect(first).not.toHaveProperty('id')
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('deletes the filter configurations of a network and its subnetworks', async () => {
    await setupFreshDb()
    for (const name of ['net1', 'net1_1', 'net1_2', 'net10_1', 'net2_1']) {
      await putFilterToDb(createFilterConfigModel(name))
    }

    await deleteNetworkFiltersFromDb('net1')

    const names = (await getAllFilterConfigsFromDb()).map((c) => c.name)
    expect(names.sort()).toEqual(['net10_1', 'net2_1'])
  })

  it('deletes filter configurations by name', async () => {
    await setupFreshDb()
    for (const name of ['net1_1', 'net1_2', 'net2_1']) {
      await putFilterToDb(createFilterConfigModel(name))
    }

    await deleteFiltersFromDb(['net1_1', 'net2_1', 'missing'])

    const names = (await getAllFilterConfigsFromDb()).map((c) => c.name)
    expect(names).toEqual(['net1_2'])
  })

  it('clears every filter configuration', async () => {
    await setupFreshDb()
    await putFilterToDb(createFilterConfigModel('net1_1'))

    await clearFiltersFromDb()

    expect(await getAllFilterConfigsFromDb()).toEqual([])
  })

  it('handles opaque aspects persistence helpers', async () => {
    await setupFreshDb()

    await putOpaqueAspectsToDb('opaque-1', { layout: [{ nodes: ['n1'] }] })
    const stored = await getOpaqueAspectsFromDb('opaque-1')
    expect(stored?.aspects.layout).toHaveLength(1)

    await deleteOpaqueAspectsFromDb('opaque-1')
    expect(await getOpaqueAspectsFromDb('opaque-1')).toBeUndefined()

    await putOpaqueAspectsToDb('opaque-1', { layout: [] })
    await clearOpaqueAspectsFromDb()
    expect(await getOpaqueAspectsFromDb('opaque-1')).toBeUndefined()
  })

  it('stores and clears undo/redo stacks', async () => {
    await setupFreshDb()

    const undoRedoStack = createUndoRedoStackModel()
    await putUndoRedoStackToDb('undo-network', undoRedoStack)

    const stored = await getUndoRedoStackFromDb('undo-network')
    expect(stored?.undoRedoStack.undoStack).toHaveLength(1)

    await deleteUndoRedoStackFromDb('undo-network')
    expect(await getUndoRedoStackFromDb('undo-network')).toBeUndefined()

    await putUndoRedoStackToDb('undo-network', undoRedoStack)
    await clearUndoRedoStackFromDb()
    expect(await getUndoRedoStackFromDb('undo-network')).toBeUndefined()
  })
})

// REVIEW.md round-1 P0: db/validator.ts was a complete validation layer
// with zero callers — DB reads returned raw `any`. It is now wired into
// the read path in OBSERVE mode: shape mismatches are logged as warnings
// but the data is always returned unaltered, so corrupt or old-shape rows
// can never brick a workspace. Enforcement can be escalated once field
// warnings are quiet.
describe('read-path validation (observe mode)', () => {
  const validationWarnings = (spy: {
    mock: { calls: unknown[][] }
  }): string[] =>
    spy.mock.calls
      .map((call: unknown[]) => String(call[0]))
      .filter((message: string) => message.includes('validation'))

  it('warns when a workspace read from the DB fails shape validation', async () => {
    await setupFreshDb()
    const db = await getDb()
    // Malformed row: missing name/networkIds/timestamps
    await db.workspace.put({ id: 'malformed-ws' })
    const warnSpy = vi.spyOn(logDb, 'warn')

    const ws = await getWorkspaceFromDb('malformed-ws')

    // Observe mode: data is returned unaltered…
    expect(ws).toBeDefined()
    expect(ws.id).toBe('malformed-ws')
    // …but the mismatch is reported
    expect(validationWarnings(warnSpy).length).toBeGreaterThan(0)
    warnSpy.mockRestore()
  })

  it('does not warn for a well-formed workspace', async () => {
    await setupFreshDb()
    const workspace = createWorkspaceModel('well-formed-ws')
    await putWorkspaceToDb(workspace)
    const warnSpy = vi.spyOn(logDb, 'warn')

    await getWorkspaceFromDb('well-formed-ws')

    expect(validationWarnings(warnSpy)).toEqual([])
    warnSpy.mockRestore()
  })

  // REVIEW.md R2-10 (Safari half): mapSerialization.ts documents that
  // Safari IndexedDB cannot structured-clone Maps, which is why the
  // table/view serializers exist — but undo stacks were stored with raw
  // Maps in their params. They are now encoded to tagged plain objects on
  // write and decoded on read.
  it('stores undo stacks without raw Map instances and decodes them on read (regression: R2-10)', async () => {
    await setupFreshDb()
    await putUndoRedoStackToDb('safari-net', {
      undoStack: [
        {
          undoCommand: 'MOVE_NODES' as any,
          description: 'move',
          undoParams: [new Map([['n1', { x: 1, y: 2 }]])],
          redoParams: [new Map([['n1', { x: 3, y: 4 }]])],
        },
      ],
      redoStack: [],
    })

    // The RAW stored row must be Safari-safe: no Map instances anywhere
    const db = await getDb()
    const rawRow = await db.undoStacks.get({ id: 'safari-net' })
    const containsMap = (value: any): boolean => {
      if (value instanceof Map) return true
      if (Array.isArray(value)) return value.some(containsMap)
      if (value !== null && typeof value === 'object') {
        return Object.values(value).some(containsMap)
      }
      return false
    }
    expect(containsMap(rawRow)).toBe(false)

    // The public read path decodes back to real Maps
    const row = await getUndoRedoStackFromDb('safari-net')
    const param = row?.undoRedoStack?.undoStack[0].undoParams[0]
    expect(param).toBeInstanceOf(Map)
    expect((param as Map<string, any>).get('n1')).toEqual({ x: 1, y: 2 })
  })

  it('warns when an undo stack row fails shape validation but still returns it', async () => {
    await setupFreshDb()
    const db = await getDb()
    await db.undoStacks.put({ id: 'bad-stack', undoRedoStack: 'not a stack' })
    const warnSpy = vi.spyOn(logDb, 'warn')

    const row = await getUndoRedoStackFromDb('bad-stack')

    expect(row).toBeDefined()
    expect(validationWarnings(warnSpy).length).toBeGreaterThan(0)
    warnSpy.mockRestore()
  })

  it('clearMatchingUndoStacksInDb skips a row whose stack is null', async () => {
    await setupFreshDb()
    const db = await getDb()
    await db.undoStacks.put({ id: 'null-stack', undoRedoStack: null } as any)
    await db.undoStacks.put({
      id: 'match',
      undoRedoStack: { undoStack: [{} as any], redoStack: [] },
    })

    const cleared = await clearMatchingUndoStacksInDb(
      (stack) => stack.undoStack.length > 0,
    )

    expect(cleared).toEqual(['match'])
    expect((await db.undoStacks.get('match'))?.undoRedoStack).toEqual({
      undoStack: [],
      redoStack: [],
    })
  })
})

/**
 * Guard for the cross-tab origin tag (see `stampTransactionSource` in index.ts).
 *
 * Cross-tab sync ignores changes whose `source` equals this tab's id. If the
 * `_createTransaction` override ever stops firing — e.g. a Dexie upgrade
 * renames the internal — every change would read as foreign and each tab would
 * re-hydrate its own writes, silently reintroducing the echo loop. These tests
 * make that failure loud.
 */
describe('cross-tab change origin tagging', () => {
  it('stamps this tab id onto _changes rows written through the db helpers', async () => {
    await setupFreshDb()
    const db = await getDb()

    await putNetworkSummaryToDb(createTestSummary('origin-net'))

    const changes = await (db as any)._changes.toArray()
    const summaryChanges = changes.filter((c: any) => c.table === 'summaries')

    expect(summaryChanges.length).toBeGreaterThan(0)
    for (const change of summaryChanges) {
      expect(change.source).toBe(getTabId())
    }
  })

  it('does not overwrite a source set explicitly by the caller', async () => {
    await setupFreshDb()
    const db = await getDb()

    await db.transaction('rw', db.summaries, async () => {
      ;(Dexie.currentTransaction as any).source = 'explicit-source'
      await db.summaries.put({ ...createTestSummary('explicit-net') })
    })

    const changes = await (db as any)._changes.toArray()
    const row = changes.find(
      (c: any) => c.table === 'summaries' && c.key === 'explicit-net',
    )

    expect(row?.source).toBe('explicit-source')
  })

  it('self-check reports the stamp as present', async () => {
    await setupFreshDb()

    // The runtime counterpart of the two tests above: `openDatabaseForStartup`
    // calls this on every boot so a broken hook is visible in the field, not
    // just in CI.
    await expect(verifyTransactionSourceStamp()).resolves.toBe(true)
  })

  it('self-check reports failure when the hook stops firing', async () => {
    await setupFreshDb()
    const db = await getDb()

    // Simulate the regression: restore an unpatched _createTransaction.
    const patched = (db as any)._createTransaction
    ;(db as any)._createTransaction = function (...args: unknown[]) {
      const trans = patched.apply(this, args)
      trans.source = undefined
      return trans
    }

    try {
      await expect(verifyTransactionSourceStamp()).resolves.toBe(false)
    } finally {
      ;(db as any)._createTransaction = patched
    }
  })
})

/**
 * DB v11 moved node/edge selection out of the `cyNetworkViews` row into its own
 * `viewSelections` store. Two properties matter: rows written before v11 must
 * still surface their inline selection, and a selection change must not disturb
 * the view row (an identical row produces no dexie-observable change record,
 * which is what stops a click in one tab from replacing every other tab's view
 * model).
 */
describe('view selection storage (DB v11)', () => {
  it('round-trips a selection through its own store', async () => {
    await setupFreshDb()

    expect(await getViewSelectionFromDb('sel-net')).toBeUndefined()

    await putViewSelectionToDb('sel-net', {
      selectedNodes: ['n1', 'n2'],
      selectedEdges: ['e1'],
    })

    expect(await getViewSelectionFromDb('sel-net')).toEqual({
      selectedNodes: ['n1', 'n2'],
      selectedEdges: ['e1'],
    })
  })

  it('merges the stored selection into the views it reads', async () => {
    await setupFreshDb()
    const view = createNetworkView('merge-net-nodeLink-1', 'red')
    await putNetworkViewsToDb('merge-net', [
      { ...view, selectedNodes: [], selectedEdges: [] },
    ])
    await putViewSelectionToDb('merge-net', {
      selectedNodes: ['n1'],
      selectedEdges: ['e1'],
    })

    const views = await getNetworkViewsFromDb('merge-net')

    expect(views?.[0].selectedNodes).toEqual(['n1'])
    expect(views?.[0].selectedEdges).toEqual(['e1'])
  })

  it('falls back to inline selection for rows written before v11', async () => {
    await setupFreshDb()
    const db = await getDb()
    const view = createNetworkView('legacy-net-nodeLink-1', 'blue')
    // Write the row the way v10 did: selection inline, no viewSelections row.
    await db.cyNetworkViews.put({
      id: 'legacy-net',
      views: [
        {
          ...view,
          selectedNodes: ['legacy-n1'],
          selectedEdges: [],
          nodeViews: {},
          edgeViews: {},
          values: [],
        },
      ],
    })

    const views = await getNetworkViewsFromDb('legacy-net')

    expect(views?.[0].selectedNodes).toEqual(['legacy-n1'])
  })

  it('back-fills a pre-v11 inline selection so a later view write cannot erase it', async () => {
    await setupFreshDb()
    const db = await getDb()
    const view = createNetworkView('backfill-net-nodeLink-1', 'blue')
    // A v10 row: selection inline, no viewSelections row.
    await db.cyNetworkViews.put({
      id: 'backfill-net',
      views: [
        {
          ...view,
          selectedNodes: ['keep-n1'],
          selectedEdges: ['keep-e1'],
          nodeViews: {},
          edgeViews: {},
          values: [],
        },
      ],
    })

    // Loading the network reads it, which is the moment the selection must be
    // moved to its new home.
    await getNetworkViewsFromDb('backfill-net')
    expect(await getViewSelectionFromDb('backfill-net')).toEqual({
      selectedNodes: ['keep-n1'],
      selectedEdges: ['keep-e1'],
    })

    // Now any non-selection edit (a node move, a layout) rewrites the view row
    // with selection stripped — `withoutSelection` in ViewModelStore. Without
    // the back-fill above, the inline copy was the ONLY copy and this erased it.
    await putNetworkViewsToDb('backfill-net', [
      { ...view, selectedNodes: [], selectedEdges: [] },
    ])

    const reloaded = await getNetworkViewsFromDb('backfill-net')
    expect(reloaded?.[0].selectedNodes).toEqual(['keep-n1'])
    expect(reloaded?.[0].selectedEdges).toEqual(['keep-e1'])
  })

  it('does not create a selection row for a legacy view with no selection', async () => {
    await setupFreshDb()
    const db = await getDb()
    const view = createNetworkView('empty-sel-net-nodeLink-1', 'blue')
    await db.cyNetworkViews.put({
      id: 'empty-sel-net',
      views: [
        {
          ...view,
          selectedNodes: [],
          selectedEdges: [],
          nodeViews: {},
          edgeViews: {},
          values: [],
        },
      ],
    })

    await getNetworkViewsFromDb('empty-sel-net')

    // Nothing to preserve, so nothing is written — reading a network must not
    // mint a change record every other tab then hydrates.
    expect(await getViewSelectionFromDb('empty-sel-net')).toBeUndefined()
  })

  it('drops the selection row when the network views are deleted', async () => {
    await setupFreshDb()
    await putViewSelectionToDb('gone-net', {
      selectedNodes: ['n1'],
      selectedEdges: [],
    })

    await deleteNetworkViewsFromDb('gone-net')

    expect(await getViewSelectionFromDb('gone-net')).toBeUndefined()
  })

  it('writes no change record when only the selection changes', async () => {
    await setupFreshDb()
    const db = await getDb()
    const view = createNetworkView('quiet-net-nodeLink-1', 'green')
    const persistable = [{ ...view, selectedNodes: [], selectedEdges: [] }]

    await putNetworkViewsToDb('quiet-net', persistable)
    const before = (await (db as any)._changes.toArray()).filter(
      (c: any) => c.table === 'cyNetworkViews',
    ).length

    // Re-persisting the same views (what a selection-only change produces, now
    // that selection is stripped) must be a no-op at the change-log level.
    await putNetworkViewsToDb('quiet-net', persistable)
    const after = (await (db as any)._changes.toArray()).filter(
      (c: any) => c.table === 'cyNetworkViews',
    ).length

    expect(after).toBe(before)
  })
})

describe('app data storage (DB v12)', () => {
  const row = (
    id: string,
    networkId: string,
    key: string,
    value: unknown,
    appId = 'analyzer',
  ) => ({ id, appId, networkId, key, value })

  it('round-trips a row and reads every row back', async () => {
    await setupFreshDb()

    expect(await getAllAppDataFromDb()).toEqual([])

    await putAppDataToDb(row('a::n1::results', 'n1', 'results', { score: 1 }))

    expect(await getAllAppDataFromDb()).toEqual([
      {
        id: 'a::n1::results',
        appId: 'analyzer',
        networkId: 'n1',
        key: 'results',
        value: { score: 1 },
      },
    ])
  })

  it('drops a malformed row on read instead of failing the whole hydration', async () => {
    await setupFreshDb()
    const db = await getDb()
    await putAppDataToDb(row('good', 'n1', 'k', 1))
    // A row with no appId — impossible through putAppDataToDb, reachable via
    // a hand-edited or older-shape database.
    await db.appData.put({ id: 'bad', networkId: 'n1', key: 'k' } as any)

    const rows = await getAllAppDataFromDb()

    expect(rows.map((r) => r.id)).toEqual(['good'])
  })

  it('drops a row with no value, which would hydrate as undefined', async () => {
    await setupFreshDb()
    const db = await getDb()
    await putAppDataToDb(row('good', 'n1', 'k', 1))
    // z.unknown() is optional in Zod, so this validated before the row-level
    // refinement — and an undefined value is indistinguishable from the absent
    // key APP11 exists to report.
    await db.appData.put({
      id: 'no-value',
      appId: 'analyzer',
      networkId: 'n1',
      key: 'k2',
    } as any)

    expect((await getAllAppDataFromDb()).map((r) => r.id)).toEqual(['good'])
  })

  it('drops a row whose key is the reserved __proto__', async () => {
    await setupFreshDb()
    const db = await getDb()
    await putAppDataToDb(row('good', 'n1', 'k', 1))
    // Unreachable through the app API, which rejects the key on write. If such
    // a row existed, hydration's `entries[row.key] = row.value` would replace
    // the scope object's prototype instead of storing a value.
    await db.appData.put({
      id: 'proto',
      appId: 'analyzer',
      networkId: 'n1',
      key: '__proto__',
      value: { polluted: true },
    } as any)

    expect((await getAllAppDataFromDb()).map((r) => r.id)).toEqual(['good'])
  })

  it('deletes one row by id', async () => {
    await setupFreshDb()
    await putAppDataToDb(row('one', 'n1', 'a', 1))
    await putAppDataToDb(row('two', 'n1', 'b', 2))

    await deleteAppDataFromDb('one')

    expect((await getAllAppDataFromDb()).map((r) => r.id)).toEqual(['two'])
  })

  it("sweeps every app's rows for one network via the networkId index", async () => {
    await setupFreshDb()
    await putAppDataToDb(row('a-n1', 'n1', 'k', 1, 'analyzer'))
    await putAppDataToDb(row('b-n1', 'n1', 'k', 2, 'enrichment'))
    await putAppDataToDb(row('a-n2', 'n2', 'k', 3, 'analyzer'))

    await deleteNetworkAppDataFromDb('n1')

    expect((await getAllAppDataFromDb()).map((r) => r.id)).toEqual(['a-n2'])
  })

  it('keeps app-scoped rows when every network-scoped row is dropped', async () => {
    await setupFreshDb()
    await putAppDataToDb(row('scoped', 'n1', 'k', 1))
    // networkId '' is APP_DATA_GLOBAL_SCOPE — an appData.setGlobal entry.
    await putAppDataToDb(row('global', '', 'prefs', { theme: 'dark' }))

    await deleteNetworkScopedAppDataFromDb()

    expect((await getAllAppDataFromDb()).map((r) => r.id)).toEqual(['global'])
  })

  it('clears every row, app-scoped ones included', async () => {
    await setupFreshDb()
    await putAppDataToDb(row('scoped', 'n1', 'k', 1))
    await putAppDataToDb(row('global', '', 'prefs', 1))

    await clearAppDataFromDb()

    expect(await getAllAppDataFromDb()).toEqual([])
  })
})

describe('workspace filter storage (DB v13)', () => {
  const hubs = {
    ...createWorkspaceFilter('f1', 'Hubs', DisplayMode.SHOW_HIDE),
    root: createCompositeFilter(MatchType.ANY, [createDegreeFilter()]),
  }

  it('round-trips a filter and reads every filter back', async () => {
    await setupFreshDb()
    expect(await getAllWorkspaceFiltersFromDb()).toEqual([])

    await putWorkspaceFilterToDb(hubs)
    await putWorkspaceFilterToDb(createWorkspaceFilter('f2', 'Kinases'))

    expect(await getWorkspaceFilterFromDb('f1')).toEqual(hubs)
    expect(await getWorkspaceFilterFromDb('nope')).toBeUndefined()
    expect(
      (await getAllWorkspaceFiltersFromDb())?.map((filter) => filter.name),
    ).toEqual(['Hubs', 'Kinases'])
  })

  it('stores the filter as an entry of a Cytoscape Desktop filter file', async () => {
    await setupFreshDb()
    await putWorkspaceFilterToDb(hubs)
    const db = await getDb()
    const row = await db.workspaceFilters.get('f1')
    expect(row?.filter).toEqual({
      name: 'Hubs',
      transformers: [
        {
          id: 'org.cytoscape.CompositeFilter',
          parameters: { type: 'ANY' },
          transformers: [
            {
              id: 'org.cytoscape.DegreeFilter',
              parameters: {
                predicate: 'BETWEEN',
                criterion: null,
                edgeType: 'ANY',
              },
            },
          ],
        },
      ],
    })
  })

  it('drops a malformed row on read instead of failing the whole hydration', async () => {
    await setupFreshDb()
    const db = await getDb()
    await putWorkspaceFilterToDb(hubs)
    await db.workspaceFilters.put({
      id: 'bad',
      displayMode: 'select',
      filter: { name: 'Bad', transformers: [{ id: 'com.example.Foo' }] },
    } as any)

    expect(
      (await getAllWorkspaceFiltersFromDb())?.map((filter) => filter.id),
    ).toEqual(['f1'])
    expect(await getWorkspaceFilterFromDb('bad')).toBeUndefined()
  })

  // Not an empty list: Save Workspace would send it to NDEx (#1162)
  it('returns undefined when the table cannot be read', async () => {
    await setupFreshDb()
    const db = await getDb()
    const read = vi
      .spyOn(db.workspaceFilters, 'toArray')
      .mockRejectedValue(new Error('unreadable'))
    try {
      expect(await getAllWorkspaceFiltersFromDb()).toBeUndefined()
    } finally {
      read.mockRestore()
    }
  })

  // #1162: that session has no tables for the styles, but it has this one
  it('writes the filters of an opened workspace in a session held at v14', async () => {
    await deleteDb()
    await closeDb()
    await Dexie.delete(DB_NAME)
    await keepAppTablesThisSession(true)
    try {
      await initializeDb()
      await putOpenedWorkspaceToDb(
        { ...createWorkspace(), id: 'ws-1' },
        { styles: [], bindings: [] },
        [hubs],
      )
      expect(await getAllWorkspaceFiltersFromDb()).toEqual([hubs])
      expect((await getWorkspaceFromDb('ws-1')).id).toBe('ws-1')
    } finally {
      await closeDb()
      await keepAppTablesThisSession(false)
    }
  })

  it('deletes a filter', async () => {
    await setupFreshDb()
    await putWorkspaceFilterToDb(hubs)
    await deleteWorkspaceFilterFromDb('f1')
    expect(await getAllWorkspaceFiltersFromDb()).toEqual([])
  })
})

describe('applied workspace filter storage (DB v14)', () => {
  const show = { filterId: 'f1', displayMode: DisplayMode.SHOW_HIDE }
  const select = { filterId: 'f2', displayMode: DisplayMode.SELECT }

  it('round-trips the record of each network', async () => {
    await setupFreshDb()
    await putAppliedWorkspaceFilterToDb('net1', show)
    await putAppliedWorkspaceFilterToDb('net1_7', select)

    expect(await getAppliedWorkspaceFilterFromDb('net1')).toEqual(show)
    expect(await getAllAppliedWorkspaceFiltersFromDb()).toEqual({
      net1: show,
      net1_7: select,
    })
  })

  it('deletes a network with its subnetworks, by id, or all', async () => {
    await setupFreshDb()
    await putAppliedWorkspaceFilterToDb('net1', show)
    await putAppliedWorkspaceFilterToDb('net1_7', show)
    await putAppliedWorkspaceFilterToDb('net10', show)
    await putAppliedWorkspaceFilterToDb('net2', show)

    await deleteNetworkAppliedWorkspaceFiltersFromDb('net1')
    expect(
      Object.keys(await getAllAppliedWorkspaceFiltersFromDb()).sort(),
    ).toEqual(['net10', 'net2'])

    await deleteAppliedWorkspaceFiltersFromDb(['net10'])
    expect(Object.keys(await getAllAppliedWorkspaceFiltersFromDb())).toEqual([
      'net2',
    ])

    await clearAppliedWorkspaceFiltersFromDb()
    expect(await getAllAppliedWorkspaceFiltersFromDb()).toEqual({})
  })

  it('drops a malformed row on read', async () => {
    await setupFreshDb()
    const db = await getDb()
    await putAppliedWorkspaceFilterToDb('net1', show)
    await db.appliedWorkspaceFilters.put({
      id: 'bad',
      filterId: 'f1',
      displayMode: 'hide',
    } as any)

    expect(await getAllAppliedWorkspaceFiltersFromDb()).toEqual({ net1: show })
    expect(await getAppliedWorkspaceFilterFromDb('bad')).toBeUndefined()
  })
})

describe('schema upgrade from v13', () => {
  const storeNamesOnDisk = (): Promise<string[]> =>
    new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME)
      request.onsuccess = () => {
        const names = [...request.result.objectStoreNames]
        request.result.close()
        resolve(names)
      }
      request.onerror = () => reject(request.error)
    })

  // v13 shipped to local databases with `workspaceFilters` only; a store added
  // to v13 afterwards was never created there, because Dexie does not re-run
  // a version a database already has
  it('creates appliedWorkspaceFilters in a database already at v13', async () => {
    ensureDebugNamespace()
    // deleteDb reopens the app's database at the full current schema, so
    // close it before leaving an old one on disk in its place
    await deleteDb()
    await closeDb()
    await Dexie.delete(DB_NAME)
    const v13 = new Dexie(DB_NAME)
    v13.version(13).stores({ workspaceFilters: 'id' })
    await v13.open()
    v13.close()

    await initializeDb()

    expect(await storeNamesOnDisk()).toContain('appliedWorkspaceFilters')
    await putAppliedWorkspaceFilterToDb('net1', {
      filterId: 'f1',
      displayMode: DisplayMode.SHOW_HIDE,
    })
    expect(await getAppliedWorkspaceFilterFromDb('net1')).toEqual({
      filterId: 'f1',
      displayMode: DisplayMode.SHOW_HIDE,
    })
  })

  // #1026: installed apps moved to the profile database, so v15 drops the
  // three app tables and the workspace rows' installedApps field. Boot copies
  // them first (moveAppsToProfileDb.test.ts); this is the upgrade alone.
  it('drops the app tables and the workspace field when upgrading v14 to v15', async () => {
    ensureDebugNamespace()
    await deleteDb()
    await closeDb()
    await Dexie.delete(DB_NAME)
    const v14 = new Dexie(DB_NAME, { addons: [] })
    v14.version(14).stores({
      workspace: 'id',
      cyNetworks: 'id',
      apps: 'id',
      serviceApps: 'url',
      appSettings: 'key',
    })
    await v14.open()
    await v14.table('workspace').put({
      ...createWorkspaceModel('ws-1'),
      installedApps: [{ entry: { id: 'a' } }],
    })
    await v14.table('cyNetworks').put({ id: 'net-1', kept: true })
    await v14.table('apps').put({ id: 'legacy' })
    await v14.table('serviceApps').put({ url: 'https://service.local' })
    await v14.table('appSettings').put({ key: 'manifestSource', value: {} })
    v14.close()

    await initializeDb()

    const stores = await storeNamesOnDisk()
    expect(stores).not.toContain('apps')
    expect(stores).not.toContain('serviceApps')
    expect(stores).not.toContain('appSettings')
    const db = await getDb()
    const row = await db.workspace.get('ws-1')
    expect('installedApps' in row).toBe(false)
    expect(row.name).toBe(createWorkspaceModel('ws-1').name)
    expect(await db.table('cyNetworks').get('net-1')).toEqual({
      id: 'net-1',
      kept: true,
    })
  })

  // #1060 switch-over: v17 migrates the per-network style sets and the style
  // library into shared styles and bindings, then drops the old tables.
  const legacyStyle = (color: string) =>
    serializeVisualStyle({
      ...createVisualStyle(),
      nodeBackgroundColor: {
        ...createVisualStyle().nodeBackgroundColor,
        defaultValue: color,
      },
    })

  it.each([15, 16])(
    'migrates the styles of a v%i database and drops the old tables',
    async (version) => {
      ensureDebugNamespace()
      await deleteDb()
      await closeDb()
      await Dexie.delete(DB_NAME)
      const old = new Dexie(DB_NAME, { addons: [] })
      old.version(version).stores({
        workspace: 'id',
        cyVisualStyles: 'id',
        cyStyleLibrary: 'id',
        ...(version >= 16 ? { cyStyles: 'id', cyStyleBindings: 'id' } : {}),
      })
      await old.open()
      await old.table('workspace').put({
        ...createWorkspaceModel('ws-1'),
        networkIds: ['net-a', 'net-b'],
      })
      // Two networks whose styles are copies of each other, a legacy
      // single-style row, and a row for an id outside the workspace (a
      // Hierarchy Viewer subnetwork).
      for (const id of ['net-a', 'net-b']) {
        await old.table('cyVisualStyles').put({
          id,
          activeStyleId: `${id}-s`,
          styles: {
            [`${id}-s`]: {
              id: `${id}-s`,
              name: 'Default',
              visualStyle: legacyStyle('#111111'),
            },
          },
        })
      }
      await old.table('cyVisualStyles').put({
        id: 'hcx-root_42',
        visualStyle: legacyStyle('#222222'),
      })
      await old.table('cyStyleLibrary').put({
        id: 'template-1',
        name: 'Saved',
        visualStyle: legacyStyle('#333333'),
      })
      old.close()

      await initializeDb()

      const stores = await storeNamesOnDisk()
      expect(stores).not.toContain('cyVisualStyles')
      expect(stores).not.toContain('cyStyleLibrary')
      const a = await getStyleBindingFromDb('net-a')
      const b = await getStyleBindingFromDb('net-b')
      expect(a?.styleId).toBeDefined()
      // Identical styles of two networks became one shared style.
      expect(b?.styleId).toBe(a?.styleId)
      expect(await getStyleBindingFromDb('hcx-root_42')).toBeUndefined()
      const names = (await getAllSharedStylesFromDb()).map((s) => s.name)
      expect(names.sort()).toEqual(['Default', 'Saved'])
    },
  )

  // Review on #1063: before v10 there was no style library. Reading the
  // missing table failed the migration, and v17 then dropped the styles.
  it('migrates a v9 database, which has no style library', async () => {
    ensureDebugNamespace()
    await deleteDb()
    await closeDb()
    await Dexie.delete(DB_NAME)
    const old = new Dexie(DB_NAME, { addons: [] })
    old.version(9).stores({ workspace: 'id', cyVisualStyles: 'id' })
    await old.open()
    await old.table('workspace').put({
      ...createWorkspaceModel('ws-1'),
      networkIds: ['net-a'],
    })
    await old.table('cyVisualStyles').put({
      id: 'net-a',
      visualStyle: legacyStyle('#444444'),
    })
    old.close()

    await initializeDb()

    expect(await storeNamesOnDisk()).not.toContain('cyVisualStyles')
    const binding = await getStyleBindingFromDb('net-a')
    expect(binding?.styleId).toBeDefined()
    expect(binding?.styleId).not.toBe(FALLBACK_STYLE_ID)
    const { visualStyle } = await getNetworkStyleFromDb('net-a')
    expect(visualStyle.nodeBackgroundColor.defaultValue).toBe('#444444')
  })

  // #1060 phase 5: a pre-v17 style switch (SWITCH_STYLE) is no longer
  // replayed, so history holding one is cleared; the rest is kept
  it('clears stored undo history holding a pre-v17 style switch', async () => {
    ensureDebugNamespace()
    await deleteDb()
    await closeDb()
    await Dexie.delete(DB_NAME)
    const old = new Dexie(DB_NAME, { addons: [] })
    old.version(16).stores({
      workspace: 'id',
      cyVisualStyles: 'id',
      cyStyleLibrary: 'id',
      cyStyles: 'id',
      cyStyleBindings: 'id',
      undoStacks: 'id',
    })
    await old.open()
    await old.table('workspace').put({
      ...createWorkspaceModel('ws-1'),
      networkIds: ['net-a', 'net-b'],
    })
    for (const id of ['net-a', 'net-b']) {
      await old.table('cyVisualStyles').put({
        id,
        visualStyle: legacyStyle('#111111'),
      })
    }
    const shapeEdit = (networkId: string) => ({
      undoCommand: UndoCommandType.SET_DEFAULT_VP_VALUE,
      description: 'shape',
      undoParams: [networkId, 'nodeShape', 'ellipse'],
      redoParams: [networkId, 'nodeShape', 'diamond'],
    })
    await old.table('undoStacks').put({
      id: 'net-a',
      undoRedoStack: { undoStack: [shapeEdit('net-a')], redoStack: [] },
    })
    await old.table('undoStacks').put({
      id: 'net-b',
      undoRedoStack: {
        undoStack: [
          shapeEdit('net-b'),
          {
            undoCommand: 'SWITCH_STYLE',
            description: 'switch',
            undoParams: ['net-b', 'old-1'],
            redoParams: ['net-b', 'old-2'],
          },
        ],
        redoStack: [],
      },
    })
    old.close()

    await initializeDb()

    expect(
      (await getUndoRedoStackFromDb('net-a'))?.undoRedoStack.undoStack,
    ).toHaveLength(1)
    expect(
      (await getUndoRedoStackFromDb('net-b'))?.undoRedoStack.undoStack,
    ).toEqual([])
  })

  // Review on #1063: a v14 database from before the shared-style tables has
  // none; a session held at v14 must read that as nothing stored, not fail
  it('reads missing shared-style tables as empty in a session held at v14', async () => {
    ensureDebugNamespace()
    await deleteDb()
    await closeDb()
    await Dexie.delete(DB_NAME)
    // dexie-observable's addon is registered globally, as in the app
    const old = new Dexie(DB_NAME)
    old.version(14).stores({ workspace: 'id', cyVisualStyles: 'id' })
    await old.open()
    old.close()

    await keepAppTablesThisSession(true)
    try {
      await initializeDb()
      const stores = await storeNamesOnDisk()
      expect(stores).not.toContain('cyStyleBindings')
      expect(await getSharedStyleTablesFromDb()).toEqual({
        styles: [],
        bindings: [],
      })
    } finally {
      await closeDb()
      await keepAppTablesThisSession(false)
    }
  })

  it('reads the legacy style row in a session held at v14', async () => {
    ensureDebugNamespace()
    await deleteDb()
    await closeDb()
    await Dexie.delete(DB_NAME)
    await keepAppTablesThisSession(true)
    try {
      await initializeDb()
      const db = await getDb()
      expect(db.verno).toBe(14)
      await db.table('cyVisualStyles').put({
        id: 'net-a',
        visualStyle: legacyStyle('#555555'),
      })
      const { visualStyle } = await getNetworkStyleFromDb('net-a')
      expect(visualStyle.nodeBackgroundColor.defaultValue).toBe('#555555')
      const missing = await getNetworkStyleFromDb('no-row')
      expect(missing.visualStyleSet?.activeStyleId).toBe(FALLBACK_STYLE_ID)
    } finally {
      await closeDb()
      await keepAppTablesThisSession(false)
    }
  })

  // A v13 database whose app move failed opens at v14. Creating the shared
  // style tables there sends this session's style writes to tables the
  // session does not read, and the v17 upgrade later overwrites them.
  it('creates no shared-style tables when a v13 database is held at v14', async () => {
    ensureDebugNamespace()
    await deleteDb()
    await closeDb()
    await Dexie.delete(DB_NAME)
    const old = new Dexie(DB_NAME)
    old.version(13).stores({ workspace: 'id', cyVisualStyles: 'id' })
    await old.open()
    old.close()

    await keepAppTablesThisSession(true)
    try {
      await initializeDb()
      const stores = await storeNamesOnDisk()
      expect(stores).toContain('cyVisualStyles')
      expect(stores).not.toContain('cyStyles')
      expect(stores).not.toContain('cyStyleBindings')
      // Shared-table writes in a held session store nothing and do not throw
      await putSharedStyleToDb({
        id: 'style-x',
        name: 'X',
        kind: 'workspace',
        dependencies: DEFAULT_STYLE_DEPENDENCIES,
        visualStyle: createVisualStyle(),
        createdAt: 1,
      })
      await putStyleBindingToDb({
        networkId: 'net-a',
        styleId: 'style-x',
        bypasses: {},
      })
    } finally {
      await closeDb()
      await keepAppTablesThisSession(false)
    }
  })

  it('migrates a style written in a held session at the v17 upgrade', async () => {
    ensureDebugNamespace()
    await deleteDb()
    await closeDb()
    await Dexie.delete(DB_NAME)
    const old = new Dexie(DB_NAME)
    old.version(13).stores({ workspace: 'id', cyVisualStyles: 'id' })
    await old.open()
    await old.table('workspace').put({
      ...createWorkspaceModel('ws-1'),
      networkIds: ['net-a'],
    })
    old.close()

    await keepAppTablesThisSession(true)
    try {
      await initializeDb()
      await putLegacyNetworkStyleToDb('net-a', {
        id: 'style-a',
        name: 'Mine',
        dependencies: DEFAULT_STYLE_DEPENDENCIES,
        visualStyle: {
          ...createVisualStyle(),
          nodeBackgroundColor: {
            ...createVisualStyle().nodeBackgroundColor,
            defaultValue: '#777777',
          },
        },
      })
      const held = await getNetworkStyleFromDb('net-a')
      expect(held.visualStyle.nodeBackgroundColor.defaultValue).toBe('#777777')
    } finally {
      await closeDb()
      await keepAppTablesThisSession(false)
    }

    await initializeDb()
    expect((await getStyleBindingFromDb('net-a'))?.styleId).toBe('style-a')
    const { visualStyle } = await getNetworkStyleFromDb('net-a')
    expect(visualStyle.nodeBackgroundColor.defaultValue).toBe('#777777')
  })

  // #1155: Lock node width and height and the like were options of a network
  it('moves the options of each network into its style at the v17 upgrade', async () => {
    ensureDebugNamespace()
    await deleteDb()
    await closeDb()
    await Dexie.delete(DB_NAME)
    const old = new Dexie(DB_NAME)
    old.version(14).stores({
      workspace: 'id',
      cyVisualStyles: 'id',
      uiState: 'id',
    })
    await old.open()
    const networkIds = ['net-a', 'net-b', 'net-c']
    await old
      .table('workspace')
      .put({ ...createWorkspaceModel('ws-1'), networkIds })
    for (const id of networkIds) {
      await old
        .table('cyVisualStyles')
        .put({ id, visualStyle: legacyStyle('#111111') })
    }
    const tableDisplayConfiguration = {
      nodeTable: { columnConfiguration: [] },
      edgeTable: { columnConfiguration: [] },
    }
    const locked = {
      visualEditorProperties: {
        nodeSizeLocked: true,
        arrowColorMatchesEdge: true,
        nodeCustomGraphicsSizeSync: false,
        tableDisplayConfiguration,
      },
    }
    await old.table('uiState').put({
      id: 'uistate',
      enablePopup: true,
      visualStyleOptions: { 'net-b': locked, 'net-c': locked },
    })
    old.close()

    const dependenciesOf = async (networkId: string) => {
      const { visualStyleSet } = await getNetworkStyleFromDb(networkId)
      return visualStyleSet!.styles[visualStyleSet!.activeStyleId].dependencies
    }
    const all = {
      nodeSizeLocked: true,
      arrowColorMatchesEdge: true,
      nodeCustomGraphicsSizeSync: false,
    }

    // A session held at v14 reads them from where they are, and an edit goes
    // to the style's legacy row
    await keepAppTablesThisSession(true)
    try {
      await initializeDb()
      expect(await dependenciesOf('net-a')).toEqual(DEFAULT_STYLE_DEPENDENCIES)
      expect(await dependenciesOf('net-c')).toEqual(all)
      const { visualStyle, visualStyleSet } =
        await getNetworkStyleFromDb('net-c')
      await putLegacyNetworkStyleToDb('net-c', {
        id: visualStyleSet!.activeStyleId,
        name: 'C',
        visualStyle,
        dependencies: { ...all, nodeSizeLocked: false },
      })
      expect(await dependenciesOf('net-c')).toEqual({
        ...all,
        nodeSizeLocked: false,
      })
    } finally {
      await closeDb()
      await keepAppTablesThisSession(false)
    }

    await initializeDb()
    expect(await dependenciesOf('net-a')).toEqual(DEFAULT_STYLE_DEPENDENCIES)
    expect(await dependenciesOf('net-b')).toEqual(all)
    expect(await dependenciesOf('net-c')).toEqual({
      ...all,
      nodeSizeLocked: false,
    })
    // Identical but for the options: three styles, not one
    expect(await getAllSharedStylesFromDb()).toHaveLength(3)
    const ui = await getUiStateFromDb()
    expect(ui?.enablePopup).toBe(true)
    expect(ui?.visualStyleOptions['net-b']).toEqual({
      visualEditorProperties: { tableDisplayConfiguration },
    })
  })

  // A held session keeps each network's style in its legacy row, so the
  // binding and style deletes must remove that row, or the style survives.
  it('removes the legacy style rows on a binding or style delete in a session held at v14', async () => {
    ensureDebugNamespace()
    await deleteDb()
    await closeDb()
    await Dexie.delete(DB_NAME)
    await keepAppTablesThisSession(true)
    const colorOf = async (networkId: string) =>
      (await getNetworkStyleFromDb(networkId)).visualStyle.nodeBackgroundColor
        .defaultValue
    const putAll = async (ids: string[]) => {
      for (const id of ids) {
        await putLegacyNetworkStyleToDb(id, {
          id: `style-${id}`,
          name: id,
          dependencies: DEFAULT_STYLE_DEPENDENCIES,
          visualStyle: {
            ...createVisualStyle(),
            nodeBackgroundColor: {
              ...createVisualStyle().nodeBackgroundColor,
              defaultValue: '#777777',
            },
          },
        })
      }
    }
    try {
      await initializeDb()
      const db = await getDb()
      // A network with no legacy row reads as Minimal
      const minimal = await colorOf('no-row')
      expect(minimal).not.toBe('#777777')
      await putAll(['net-a', 'net-b', 'net-c'])
      expect(await colorOf('net-a')).toBe('#777777')

      await deleteStyleBindingFromDb('net-a')
      expect(await colorOf('net-a')).toBe(minimal)
      expect(await colorOf('net-b')).toBe('#777777')

      await deleteStyleBindingsFromDb(['net-b'])
      expect(await colorOf('net-b')).toBe(minimal)
      expect(await colorOf('net-c')).toBe('#777777')

      await clearStyleBindingsFromDb()
      expect(await db.table('cyVisualStyles').count()).toBe(0)

      await putAll(['net-a'])
      await db.table('cyStyleLibrary').put({ id: 'template-1', name: 'T' })
      await clearSharedStylesFromDb()
      expect(await db.table('cyVisualStyles').count()).toBe(0)
      expect(await db.table('cyStyleLibrary').count()).toBe(0)
    } finally {
      await closeDb()
      await keepAppTablesThisSession(false)
    }
  })

  // A held session writes only the network's active style. The row's other
  // styles exist nowhere else until the v17 upgrade migrates them.
  it('keeps the inactive styles of a legacy row written in a held session', async () => {
    ensureDebugNamespace()
    await deleteDb()
    await closeDb()
    await Dexie.delete(DB_NAME)
    const old = new Dexie(DB_NAME)
    old.version(13).stores({ workspace: 'id', cyVisualStyles: 'id' })
    await old.open()
    await old.table('workspace').put({
      ...createWorkspaceModel('ws-1'),
      networkIds: ['net-a'],
    })
    await old.table('cyVisualStyles').put({
      id: 'net-a',
      activeStyleId: 's1',
      styles: {
        s1: { id: 's1', name: 'One', visualStyle: legacyStyle('#111111') },
        s2: { id: 's2', name: 'Two', visualStyle: legacyStyle('#222222') },
      },
    })
    old.close()

    await keepAppTablesThisSession(true)
    try {
      await initializeDb()
      await putLegacyNetworkStyleToDb('net-a', {
        id: 's1',
        name: 'One',
        dependencies: DEFAULT_STYLE_DEPENDENCIES,
        visualStyle: {
          ...createVisualStyle(),
          nodeBackgroundColor: {
            ...createVisualStyle().nodeBackgroundColor,
            defaultValue: '#333333',
          },
        },
      })
      const held = await getNetworkStyleFromDb('net-a')
      expect(held.visualStyleSet?.activeStyleId).toBe('s1')
      expect(Object.keys(held.visualStyleSet?.styles ?? {}).sort()).toEqual([
        's1',
        's2',
      ])
      expect(held.visualStyle.nodeBackgroundColor.defaultValue).toBe('#333333')
    } finally {
      await closeDb()
      await keepAppTablesThisSession(false)
    }

    await initializeDb()
    const colors = (await getAllSharedStylesFromDb()).map(
      (style) => style.visualStyle.nodeBackgroundColor.defaultValue,
    )
    expect(colors).toContain('#222222')
    expect(colors).toContain('#333333')
  })

  it('keeps shared-style rows already on disk at the v17 upgrade', async () => {
    ensureDebugNamespace()
    await deleteDb()
    await closeDb()
    await Dexie.delete(DB_NAME)
    const old = new Dexie(DB_NAME)
    old.version(14).stores({
      workspace: 'id',
      cyVisualStyles: 'id',
      cyStyles: 'id',
      cyStyleBindings: 'id',
    })
    await old.open()
    await old.table('workspace').put({
      ...createWorkspaceModel('ws-1'),
      networkIds: ['net-a'],
    })
    await old.table('cyVisualStyles').put({
      id: 'net-a',
      visualStyle: legacyStyle('#111111'),
    })
    await old.table('cyStyleBindings').put(
      bindingToRow({
        networkId: 'net-a',
        styleId: FALLBACK_STYLE_ID,
        bypasses: {},
      }),
    )
    old.close()

    await initializeDb()

    expect((await getStyleBindingFromDb('net-a'))?.styleId).toBe(
      FALLBACK_STYLE_ID,
    )
  })

  it('never binds a network to an existing style whose content differs at the v17 upgrade', async () => {
    ensureDebugNamespace()
    await deleteDb()
    await closeDb()
    await Dexie.delete(DB_NAME)
    const old = new Dexie(DB_NAME)
    old.version(14).stores({
      workspace: 'id',
      cyVisualStyles: 'id',
      cyStyles: 'id',
      cyStyleBindings: 'id',
    })
    await old.open()
    await old.table('workspace').put({
      ...createWorkspaceModel('ws-1'),
      networkIds: ['net-a', 'net-b'],
    })
    const blue = (id: string) => ({
      id,
      activeStyleId: id,
      styles: { [id]: { id, name: id, visualStyle: legacyStyle('#0000ff') } },
    })
    await old.table('cyVisualStyles').bulkPut([
      { ...blue('s1'), id: 'net-a' },
      { ...blue('s2'), id: 'net-b' },
    ])
    // net-a edited s1 to red in a build that had the shared-style tables
    await old.table('cyStyles').put({
      id: 's1',
      name: 's1',
      kind: 'workspace',
      createdAt: 1,
      visualStyle: legacyStyle('#ff0000'),
    })
    await old
      .table('cyStyleBindings')
      .put(bindingToRow({ networkId: 'net-a', styleId: 's1', bypasses: {} }))
    old.close()

    await initializeDb()

    const styleA = await getNetworkStyleFromDb('net-a')
    const styleB = await getNetworkStyleFromDb('net-b')
    expect(styleA.visualStyle.nodeBackgroundColor.defaultValue).toBe('#ff0000')
    expect(styleB.visualStyle.nodeBackgroundColor.defaultValue).toBe('#0000ff')
    expect((await getStyleBindingFromDb('net-b'))?.styleId).not.toBe('s1')
  })

  it('creates no old style tables in a new database', async () => {
    ensureDebugNamespace()
    await deleteDb()
    await closeDb()
    await Dexie.delete(DB_NAME)

    await initializeDb()

    const stores = await storeNamesOnDisk()
    expect(stores).not.toContain('cyVisualStyles')
    expect(stores).toContain('cyStyles')
    expect(stores).toContain('cyStyleBindings')
  })

  it('creates no app tables in a new database', async () => {
    ensureDebugNamespace()
    await deleteDb()

    const stores = await storeNamesOnDisk()
    expect(stores).not.toContain('apps')
    expect(stores).not.toContain('serviceApps')
    expect(stores).not.toContain('appSettings')
    expect(stores).toContain('workspace')
  })
})
