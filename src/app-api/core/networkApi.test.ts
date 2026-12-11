import { beforeEach, describe, expect, it, vi } from 'vitest'

// src/app-api/core/networkApi.test.ts
// Plain Jest tests for networkApi core — no renderHook, no React context.
import { AppCodes, ElementCodes } from '../types/ApiResult'
import { networkApi } from './networkApi'

// ── Mock: uuid ────────────────────────────────────────────────────────────────

vi.mock('uuid', () => ({ v4: () => 'test-uuid' }))

// ── Mock: CX2 validator ───────────────────────────────────────────────────────

const mockValidateCX2 = vi.fn()

vi.mock('../../models/CxModel/impl/validator', () => ({
  validateCX2: (...args: unknown[]) => mockValidateCX2(...args),
}))

// ── Mock: CX2 → CyNetwork converter ──────────────────────────────────────────

const mockCreateCyNetworkFromCx2 = vi.fn()

vi.mock('../../models/CxModel/impl', () => ({
  createCyNetworkFromCx2: (...args: unknown[]) =>
    mockCreateCyNetworkFromCx2(...args),
}))

// ── Mock stores ───────────────────────────────────────────────────────────────

const mockNetworks = new Map<string, any>()
const mockNetworkActions = {
  add: vi.fn(),
  delete: vi.fn(),
  deleteAll: vi.fn(),
}

vi.mock('../../data/hooks/stores/NetworkStore', () => ({
  useNetworkStore: {
    getState: vi.fn(() => ({
      ...mockNetworkActions,
      networks: mockNetworks,
    })),
  },
}))

const mockSummaryActions = {
  add: vi.fn(),
  delete: vi.fn(),
  deleteAll: vi.fn(),
}
const mockSummaries: Record<string, any> = {}

vi.mock('../../data/hooks/stores/NetworkSummaryStore', () => ({
  useNetworkSummaryStore: {
    getState: vi.fn(() => ({
      ...mockSummaryActions,
      summaries: mockSummaries,
    })),
  },
}))

const mockViewModelActions = {
  add: vi.fn(),
  delete: vi.fn(),
  deleteAll: vi.fn(),
}
const mockGetViewModel = vi.fn()

vi.mock('../../data/hooks/stores/ViewModelStore', () => ({
  useViewModelStore: {
    getState: vi.fn(() => ({
      ...mockViewModelActions,
      getViewModel: mockGetViewModel,
    })),
  },
}))

const mockVisualStyleActions = {
  unbindNetwork: vi.fn(),
  unbindAll: vi.fn(),
  createPassthroughMapping: vi.fn(),
}
const mockVisualStyles: Record<string, any> = {}

// #1060: networks get their style through these, not the store's actions
const mockBindFallbackStyle = vi.fn()
const mockBindStyleLike = vi.fn()
const mockBindStylesOfCyNetwork = vi.fn()
const mockWithBoundStyle = vi.fn(
  (_networkId: unknown, cyNetwork: unknown) => cyNetwork,
)
vi.mock('../../data/hooks/stores/registerNetworkStyle', () => ({
  bindFallbackStyle: (...args: unknown[]) => mockBindFallbackStyle(...args),
  bindStyleLike: (...args: unknown[]) => mockBindStyleLike(...args),
  bindStylesOfCyNetwork: (...args: unknown[]) =>
    mockBindStylesOfCyNetwork(...args),
  withBoundStyle: (networkId: unknown, cyNetwork: unknown) =>
    mockWithBoundStyle(networkId, cyNetwork),
}))

vi.mock('../../data/hooks/stores/VisualStyleStore', () => ({
  useVisualStyleStore: {
    getState: vi.fn(() => ({
      ...mockVisualStyleActions,
      visualStyles: mockVisualStyles,
    })),
  },
}))

const mockTableActions = {
  add: vi.fn(),
  delete: vi.fn(),
  deleteAll: vi.fn(),
}
const mockTables: Record<string, any> = {}

vi.mock('../../data/hooks/stores/TableStore', () => ({
  useTableStore: {
    getState: vi.fn(() => ({
      ...mockTableActions,
      tables: mockTables,
    })),
  },
}))

const mockOpaqueAspectActions = {
  delete: vi.fn(),
  deleteAll: vi.fn(),
}

vi.mock('../../data/hooks/stores/OpaqueAspectStore', () => ({
  useOpaqueAspectStore: {
    getState: vi.fn(() => mockOpaqueAspectActions),
  },
}))

const mockUndoActions = {
  deleteStack: vi.fn(),
  deleteAllStacks: vi.fn(),
}

vi.mock('../../data/hooks/stores/UndoStore', () => ({
  useUndoStore: {
    getState: vi.fn(() => mockUndoActions),
  },
}))

let mockActiveNetworkView = ''
const mockUiStateActions = {
  setActiveNetworkView: vi.fn((id: string) => {
    mockActiveNetworkView = id
  }),
  deleteNetworkUiState: vi.fn(),
  deleteAllNetworkUiState: vi.fn(),
  setVisualStyleOptions: vi.fn((id: string, options: any) => {
    mockVisualStyleOptions[id] = options
  }),
}
const mockVisualStyleOptions: Record<string, any> = {}

const mockFilterActions = {
  deleteNetworkIndex: vi.fn(),
  deleteAllNetworkIndexes: vi.fn(),
  deleteNetworkFilterConfigs: vi.fn(),
  deleteAllFilterConfigs: vi.fn(),
  deleteNetworkAppliedWorkspaceFilters: vi.fn(),
  deleteAllAppliedWorkspaceFilters: vi.fn(),
}

vi.mock('../../data/hooks/stores/FilterStore', () => ({
  useFilterStore: {
    getState: vi.fn(() => mockFilterActions),
  },
}))

vi.mock('../../data/hooks/stores/UiStateStore', () => ({
  useUiStateStore: {
    getState: vi.fn(() => ({
      ...mockUiStateActions,
      ui: {
        activeNetworkView: mockActiveNetworkView,
        visualStyleOptions: mockVisualStyleOptions,
      },
    })),
  },
}))

let mockWorkspaceState = {
  networkIds: [] as string[],
  currentNetworkId: '',
  id: 'ws1',
}
const mockWorkspaceActions = {
  addNetworkIds: vi.fn((id: string) => {
    mockWorkspaceState.networkIds.push(id)
  }),
  setCurrentNetworkId: vi.fn((id: string) => {
    mockWorkspaceState.currentNetworkId = id
  }),
  deleteNetwork: vi.fn((id: string) => {
    mockWorkspaceState.networkIds = mockWorkspaceState.networkIds.filter(
      (n) => n !== id,
    )
  }),
  deleteAllNetworks: vi.fn(() => {
    mockWorkspaceState.networkIds = []
  }),
  deleteNetworkModifiedStatus: vi.fn(),
  deleteAllNetworkModifiedStatuses: vi.fn(),
}

vi.mock('../../data/hooks/stores/WorkspaceStore', () => ({
  useWorkspaceStore: {
    getState: vi.fn(() => ({
      ...mockWorkspaceActions,
      workspace: {
        networkIds: mockWorkspaceState.networkIds,
        currentNetworkId: mockWorkspaceState.currentNetworkId,
        id: mockWorkspaceState.id,
      },
    })),
  },
}))

const mockValidationResults: Record<string, any> = {}
const mockHcxActions = {
  deleteValidationResult: vi.fn((id: string) => {
    delete mockValidationResults[id]
  }),
  deleteAllValidationResults: vi.fn(() => {
    Object.keys(mockValidationResults).forEach(
      (k) => delete mockValidationResults[k],
    )
  }),
}

vi.mock('../../features/HierarchyViewer/store/HcxValidatorStore', () => ({
  useHcxValidatorStore: {
    getState: vi.fn(() => ({
      ...mockHcxActions,
      validationResults: mockValidationResults,
    })),
  },
}))

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeFakeCyNetwork(id: string) {
  return {
    network: {
      id,
      nodes: [{ id: '0' }, { id: '1' }],
      edges: [{ id: 'e0', s: '0', t: '1' }],
    },
    networkAttributes: {
      id,
      attributes: { name: 'Test Network', description: 'desc', version: '1' },
    },
    nodeTable: { id, rows: new Map() },
    edgeTable: { id, rows: new Map() },
    visualStyle: {},
    networkViews: [{}],
    undoRedoStack: { undoStack: [], redoStack: [] },
  }
}

function resetMocks() {
  mockNetworks.clear()
  mockWorkspaceState = { networkIds: [], currentNetworkId: '', id: 'ws1' }
  mockActiveNetworkView = ''
  Object.keys(mockValidationResults).forEach(
    (k) => delete mockValidationResults[k],
  )
  Object.keys(mockTables).forEach((k) => delete mockTables[k])
  Object.keys(mockSummaries).forEach((k) => delete mockSummaries[k])
  Object.keys(mockVisualStyleOptions).forEach(
    (k) => delete mockVisualStyleOptions[k],
  )
  vi.clearAllMocks()
  mockGetViewModel.mockReturnValue(undefined)
  mockValidateCX2.mockReturnValue({ isValid: true, errors: [], warnings: [] })
  mockCreateCyNetworkFromCx2.mockReturnValue(makeFakeCyNetwork('test-uuid'))
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('networkApi', () => {
  beforeEach(() => {
    resetMocks()
  })

  // ── createNetworkFromEdgeList ─────────────────────────────────────────────

  describe('createNetworkFromEdgeList', () => {
    const edgeList: Array<[string, string]> = [
      ['A', 'B'],
      ['B', 'C'],
    ]

    it('returns ok with networkId and cyNetwork on success', () => {
      const result = networkApi.createNetworkFromEdgeList({
        name: 'My Network',
        edgeList,
      })
      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.networkId).toBe('test-uuid')
        expect(result.data.cyNetwork).toBeDefined()
      }
    })

    it.each([undefined, null])(
      'returns fail(InvalidInput) when props is %s',
      (props) => {
        const result = networkApi.createNetworkFromEdgeList(props as any)
        expect(result.success).toBe(false)
        if (!result.success) {
          expect(result.error.code).toBe(AppCodes.INVALID_INPUT.code)
        }
        expect(mockNetworkActions.add).not.toHaveBeenCalled()
      },
    )

    it('adds to all 5 core stores', () => {
      networkApi.createNetworkFromEdgeList({ name: 'Net', edgeList })
      expect(mockNetworkActions.add).toHaveBeenCalledTimes(1)
      expect(mockBindFallbackStyle).toHaveBeenCalledTimes(1)
      expect(mockTableActions.add).toHaveBeenCalledTimes(1)
      expect(mockViewModelActions.add).toHaveBeenCalledTimes(1)
      expect(mockSummaryActions.add).toHaveBeenCalledTimes(1)
    })

    // #1060: Minimal already labels nodes by `name`; adding a mapping would
    // edit Minimal for every network that uses it.
    it('binds the network to Minimal without editing a style', () => {
      networkApi.createNetworkFromEdgeList({ name: 'Net', edgeList })
      expect(mockBindFallbackStyle).toHaveBeenCalledWith('test-uuid')
      expect(
        mockVisualStyleActions.createPassthroughMapping,
      ).not.toHaveBeenCalled()
    })

    it('adds to workspace by default (addToWorkspace defaults to true)', () => {
      networkApi.createNetworkFromEdgeList({ name: 'Net', edgeList })
      expect(mockWorkspaceActions.addNetworkIds).toHaveBeenCalledWith(
        'test-uuid',
      )
      expect(mockWorkspaceActions.setCurrentNetworkId).toHaveBeenCalledWith(
        'test-uuid',
      )
    })

    it('skips the workspace when addToWorkspace=false', () => {
      networkApi.createNetworkFromEdgeList({
        name: 'Net',
        edgeList,
        addToWorkspace: false,
      })
      expect(mockWorkspaceActions.addNetworkIds).not.toHaveBeenCalled()
      expect(mockWorkspaceActions.setCurrentNetworkId).not.toHaveBeenCalled()
    })

    it('returns fail(InvalidInput) when name is empty', () => {
      const result = networkApi.createNetworkFromEdgeList({
        name: '',
        edgeList,
      })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.code).toBe(AppCodes.INVALID_INPUT.code)
      }
    })

    it('returns fail(InvalidInput) when name is whitespace only', () => {
      const result = networkApi.createNetworkFromEdgeList({
        name: '   ',
        edgeList,
      })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.code).toBe(AppCodes.INVALID_INPUT.code)
      }
    })

    it('returns fail(InvalidInput) when edgeList is empty', () => {
      const result = networkApi.createNetworkFromEdgeList({
        name: 'Net',
        edgeList: [],
      })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.code).toBe(AppCodes.INVALID_INPUT.code)
      }
    })

    it('returns fail(OperationFailed) when a store throws', () => {
      mockNetworkActions.add.mockImplementationOnce(() => {
        throw new Error('store failure')
      })
      const result = networkApi.createNetworkFromEdgeList({
        name: 'Net',
        edgeList,
      })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.code).toBe(AppCodes.OPERATION_FAILED.code)
      }
    })
  })

  // ── createNetworkFromCx2 ──────────────────────────────────────────────────

  describe('createNetworkFromCx2', () => {
    const fakeCx2 = [{ CXVersion: '2.0', hasFragments: false }, []]

    it('calls validateCX2 before processing', () => {
      networkApi.createNetworkFromCx2({ cxData: fakeCx2 as any })
      expect(mockValidateCX2).toHaveBeenCalledWith(fakeCx2)
    })

    it('returns fail(InvalidCx2) when validation fails', () => {
      mockValidateCX2.mockReturnValueOnce({
        isValid: false,
        errors: [],
        warnings: [],
        errorMessage: 'Bad CX2',
      })
      const result = networkApi.createNetworkFromCx2({ cxData: fakeCx2 as any })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.code).toBe(AppCodes.INVALID_CX2.code)
        expect(result.error.message).toBe('Bad CX2')
      }
    })

    it('binds the style of the whole CyNetwork, merged like any CX2', () => {
      const result = networkApi.createNetworkFromCx2({ cxData: fakeCx2 as any })
      expect(result.success).toBe(true)
      expect(mockBindStylesOfCyNetwork).toHaveBeenCalledWith(
        'test-uuid',
        expect.objectContaining({ visualStyle: expect.anything() }),
        { fromCx2: true },
      )
    })

    // Review on #1063: the network may have been bound to another style
    // than the file's (merged, or Minimal for a file with none)
    it('returns the CyNetwork with the style it was bound to', () => {
      const bound = { bound: true }
      mockWithBoundStyle.mockReturnValueOnce(bound)
      const result = networkApi.createNetworkFromCx2({ cxData: fakeCx2 as any })
      expect(result.success).toBe(true)
      if (result.success) {
        expect(mockWithBoundStyle).toHaveBeenCalledWith(
          'test-uuid',
          expect.objectContaining({ visualStyle: expect.anything() }),
        )
        expect(result.data.cyNetwork).toBe(bound)
      }
    })

    it('returns ok with networkId and cyNetwork on success', () => {
      const result = networkApi.createNetworkFromCx2({ cxData: fakeCx2 as any })
      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.networkId).toBe('test-uuid')
        expect(result.data.cyNetwork).toBeDefined()
      }
    })

    it('adds to workspace and sets current network by default', () => {
      networkApi.createNetworkFromCx2({ cxData: fakeCx2 as any })
      expect(mockWorkspaceActions.addNetworkIds).toHaveBeenCalledWith(
        'test-uuid',
      )
      expect(mockWorkspaceActions.setCurrentNetworkId).toHaveBeenCalledWith(
        'test-uuid',
      )
    })

    it('skips addNetworkIds when addToWorkspace=false', () => {
      networkApi.createNetworkFromCx2({
        cxData: fakeCx2 as any,
        addToWorkspace: false,
      })
      expect(mockWorkspaceActions.addNetworkIds).not.toHaveBeenCalled()
    })

    it('skips setCurrentNetworkId when navigate=false', () => {
      networkApi.createNetworkFromCx2({
        cxData: fakeCx2 as any,
        navigate: false,
      })
      expect(mockWorkspaceActions.setCurrentNetworkId).not.toHaveBeenCalled()
    })

    it('keeps network attributes, __Annotations included, as summary properties', () => {
      const annotations = [
        'uuid=6723bbfb-39e1-49b5-83a3-b31b33426b53|type=SHAPE|x=1.0',
      ]
      const cx2 = [
        { CXVersion: '2.0', hasFragments: false },
        {
          attributeDeclarations: [
            {
              networkAttributes: {
                name: { d: 'string' },
                __Annotations: { d: 'list_of_string' },
                score: { d: 'double' },
              },
            },
          ],
        },
        {
          networkAttributes: [
            { name: 'N', __Annotations: annotations, score: 1.5 },
          ],
        },
      ]
      networkApi.createNetworkFromCx2({ cxData: cx2 as any })
      const summary = mockSummaryActions.add.mock.calls[0][1]
      expect(summary.properties).toEqual([
        {
          predicateString: '__Annotations',
          value: annotations,
          dataType: 'list_of_string',
          subNetworkId: null,
        },
        {
          predicateString: 'score',
          value: 1.5,
          dataType: 'double',
          subNetworkId: null,
        },
      ])
    })

    describe('visualEditorProperties', () => {
      const realCx2 = (extra: unknown[] = []) => [
        { CXVersion: '2.0', hasFragments: false },
        {
          attributeDeclarations: [
            { nodes: { name: { d: 'string' } }, edges: {} },
          ],
        },
        { nodes: [{ id: 0, v: { name: 'a' }, x: 0, y: 0 }] },
        { edges: [] },
        ...extra,
        { status: [{ error: '', success: true }] },
      ]

      const useRealConverter = async () => {
        const actual = await vi.importActual<
          typeof import('../../models/CxModel/impl')
        >('../../models/CxModel/impl')
        mockCreateCyNetworkFromCx2.mockImplementationOnce((id, cx) =>
          actual.createCyNetworkFromCx2(id, cx),
        )
      }

      it('writes the CX2 visualEditorProperties to UiStateStore before the network is added', async () => {
        await useRealConverter()
        const cx2 = realCx2([
          {
            visualEditorProperties: [
              {
                properties: {
                  nodeSizeLocked: true,
                  arrowColorMatchesEdge: false,
                  nodeCustomGraphicsSizeSync: false,
                },
              },
            ],
          },
        ])
        const result = networkApi.createNetworkFromCx2({ cxData: cx2 as any })
        expect(result.success).toBe(true)

        const props =
          mockVisualStyleOptions['test-uuid']?.visualEditorProperties
        expect(props?.nodeSizeLocked).toBe(true)
        expect(props?.nodeCustomGraphicsSizeSync).toBe(false)

        const setOrder =
          mockUiStateActions.setVisualStyleOptions.mock.invocationCallOrder[0]
        expect(setOrder).toBeLessThan(
          mockNetworkActions.add.mock.invocationCallOrder[0],
        )
      })

      it('writes the extractor defaults when the CX2 has no visualEditorProperties', async () => {
        await useRealConverter()
        networkApi.createNetworkFromCx2({ cxData: realCx2() as any })
        const props =
          mockVisualStyleOptions['test-uuid']?.visualEditorProperties
        expect(props).toMatchObject({
          nodeSizeLocked: false,
          arrowColorMatchesEdge: false,
          nodeCustomGraphicsSizeSync: true,
          tableDisplayConfiguration: {
            nodeTable: {
              columnConfiguration: [{ attributeName: 'name', visible: true }],
            },
            edgeTable: { columnConfiguration: [] },
          },
        })
      })
    })

    it.each([undefined, null])(
      'returns fail(InvalidInput) when props is %s',
      (props) => {
        const result = networkApi.createNetworkFromCx2(props as any)
        expect(result.success).toBe(false)
        if (!result.success) {
          expect(result.error.code).toBe(AppCodes.INVALID_INPUT.code)
        }
        expect(mockCreateCyNetworkFromCx2).not.toHaveBeenCalled()
      },
    )

    it('returns fail(OperationFailed) when converter throws', () => {
      mockCreateCyNetworkFromCx2.mockImplementationOnce(() => {
        throw new Error('convert failure')
      })
      const result = networkApi.createNetworkFromCx2({ cxData: fakeCx2 as any })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.code).toBe(AppCodes.OPERATION_FAILED.code)
      }
    })
  })

  // ── deleteNetwork ─────────────────────────────────────────────────────────

  describe('createNetworkFromNodeList', () => {
    const setupSourceNetwork = (): void => {
      mockNetworks.set('src', {
        id: 'src',
        nodes: [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }],
        edges: [
          { id: 'e0', s: 'n1', t: 'n2' },
          { id: 'e1', s: 'n2', t: 'n3' },
          { id: 'e2', s: 'n1', t: 'n3' },
        ],
      })
      mockTables['src'] = {
        nodeTable: {
          columns: [{ name: 'name', type: 'string' }],
          rows: new Map([
            ['n1', { name: 'Node 1' }],
            ['n2', { name: 'Node 2' }],
            ['n3', { name: 'Node 3' }],
          ]),
        },
        edgeTable: {
          columns: [{ name: 'weight', type: 'double' }],
          rows: new Map([['e0', { weight: 0.5 }]]),
        },
      }
      mockSummaries['src'] = { name: 'Source Net' }
    }

    it('creates an induced subgraph when edgeIds is omitted', () => {
      setupSourceNetwork()

      const result = networkApi.createNetworkFromNodeList('src', ['n1', 'n2'])

      expect(result.success).toBe(true)
      if (result.success) {
        expect(
          result.data.cyNetwork.network.nodes.map((n: any) => n.id),
        ).toEqual(['n1', 'n2'])
        expect(result.data.cyNetwork.network.edges).toEqual([
          { id: 'e0', s: 'n1', t: 'n2' },
        ])
      }
      expect(mockNetworkActions.add).toHaveBeenCalled()
    })

    // #1060: a subnetwork shares its source's style, with the bypasses of the
    // elements it kept (today a fresh default style was made for it).
    it("shares the source network's style", () => {
      setupSourceNetwork()

      const result = networkApi.createNetworkFromNodeList('src', ['n1', 'n2'])

      expect(result.success).toBe(true)
      expect(mockBindStyleLike).toHaveBeenCalledWith(
        expect.any(String),
        'src',
        new Set(['n1', 'n2', 'e0']),
      )
    })

    it('allows isolated nodes (the createNetworkFromEdgeList gap)', () => {
      setupSourceNetwork()

      const result = networkApi.createNetworkFromNodeList('src', ['n1'])

      expect(result.success).toBe(true)
      if (result.success) {
        expect(
          result.data.cyNetwork.network.nodes.map((n: any) => n.id),
        ).toEqual(['n1'])
        expect(result.data.cyNetwork.network.edges).toEqual([])
      }
    })

    it("treats edgeIds 'all' the same as omitted (induced subgraph)", () => {
      setupSourceNetwork()

      const result = networkApi.createNetworkFromNodeList(
        'src',
        ['n1', 'n3'],
        'all',
      )

      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.cyNetwork.network.edges).toEqual([
          { id: 'e2', s: 'n1', t: 'n3' },
        ])
      }
    })

    it('selects only the given edgeIds when provided', () => {
      setupSourceNetwork()

      const result = networkApi.createNetworkFromNodeList(
        'src',
        ['n1', 'n2', 'n3'],
        ['e1'],
      )

      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.cyNetwork.network.edges).toEqual([
          { id: 'e1', s: 'n2', t: 'n3' },
        ])
      }
    })

    it('rejects edgeIds whose endpoints are outside nodeIds', () => {
      setupSourceNetwork()

      const result = networkApi.createNetworkFromNodeList(
        'src',
        ['n1', 'n2'],
        ['e1'],
      )

      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.code).toBe(AppCodes.INVALID_INPUT.code)
        expect(result.error.message).toContain('e1')
      }
      expect(mockNetworkActions.add).not.toHaveBeenCalled()
    })

    it('rejects nodeIds that do not exist in the source (CX2 GL1)', () => {
      setupSourceNetwork()

      const result = networkApi.createNetworkFromNodeList('src', [
        'n1',
        'ghost',
      ])

      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.code).toBe(ElementCodes.NODE_NOT_FOUND.code)
      }
    })

    it('rejects edgeIds that do not exist in the source (CX2 GL2)', () => {
      setupSourceNetwork()

      const result = networkApi.createNetworkFromNodeList(
        'src',
        ['n1', 'n2'],
        ['ghostEdge'],
      )

      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.code).toBe(ElementCodes.EDGE_NOT_FOUND.code)
      }
    })

    it('copies column schemas and the selected rows from the source tables', () => {
      setupSourceNetwork()

      const result = networkApi.createNetworkFromNodeList('src', ['n1', 'n2'])

      expect(result.success).toBe(true)
      if (result.success) {
        const { nodeTable, edgeTable } = result.data.cyNetwork
        expect(nodeTable.columns).toEqual([{ name: 'name', type: 'string' }])
        expect(nodeTable.rows.get('n1')).toEqual({ name: 'Node 1' })
        expect(nodeTable.rows.get('n3')).toBeUndefined()
        expect(edgeTable.rows.get('e0')).toEqual({ weight: 0.5 })
      }
    })

    it('copies node positions from the source view model', () => {
      setupSourceNetwork()
      mockGetViewModel.mockReturnValue({
        nodeViews: {
          n1: { id: 'n1', x: 11, y: 22, z: 3 },
          n2: { id: 'n2', x: 44, y: 55 },
        },
      })

      const result = networkApi.createNetworkFromNodeList('src', ['n1', 'n2'])

      expect(result.success).toBe(true)
      if (result.success) {
        const view = result.data.cyNetwork.networkViews[0]
        expect(view.nodeViews['n1']).toMatchObject({ x: 11, y: 22, z: 3 })
        expect(view.nodeViews['n2']).toMatchObject({ x: 44, y: 55 })
      }
    })

    it('returns NetworkNotFound for a missing source network', () => {
      const result = networkApi.createNetworkFromNodeList('missing', ['n1'])

      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.code).toBe(AppCodes.NETWORK_NOT_FOUND.code)
      }
    })

    it('adds to workspace by default', () => {
      setupSourceNetwork()

      networkApi.createNetworkFromNodeList('src', ['n1'])

      expect(mockWorkspaceActions.addNetworkIds).toHaveBeenCalledWith(
        'test-uuid',
      )
      expect(mockWorkspaceActions.setCurrentNetworkId).toHaveBeenCalledWith(
        'test-uuid',
      )
    })

    it('skips the workspace when addToWorkspace=false', () => {
      setupSourceNetwork()

      networkApi.createNetworkFromNodeList('src', ['n1'], undefined, {
        addToWorkspace: false,
      })

      expect(mockWorkspaceActions.addNetworkIds).not.toHaveBeenCalled()
    })
  })

  describe('deleteNetwork', () => {
    beforeEach(() => {
      // Set up a network to delete
      mockNetworks.set('net1', { id: 'net1' })
      mockWorkspaceState.networkIds = ['net1', 'net2']
      mockWorkspaceState.currentNetworkId = 'net1'
    })

    it('returns ok() when network exists and is deleted', () => {
      const result = networkApi.deleteNetwork('net1')
      expect(result.success).toBe(true)
    })

    it('calls delete on all required stores', () => {
      networkApi.deleteNetwork('net1')
      expect(mockNetworkActions.delete).toHaveBeenCalledWith('net1')
      expect(mockSummaryActions.delete).toHaveBeenCalledWith('net1')
      expect(mockViewModelActions.delete).toHaveBeenCalledWith('net1')
      expect(mockVisualStyleActions.unbindNetwork).toHaveBeenCalledWith('net1')
      expect(mockTableActions.delete).toHaveBeenCalledWith('net1')
      expect(mockOpaqueAspectActions.delete).toHaveBeenCalledWith('net1')
      expect(mockUndoActions.deleteStack).toHaveBeenCalledWith('net1')
      expect(
        mockWorkspaceActions.deleteNetworkModifiedStatus,
      ).toHaveBeenCalledWith('net1')
      expect(mockWorkspaceActions.deleteNetwork).toHaveBeenCalledWith('net1')
      expect(mockFilterActions.deleteNetworkFilterConfigs).toHaveBeenCalledWith(
        'net1',
      )
    })

    it('purges per-network UI state (visualStyleOptions etc.)', () => {
      networkApi.deleteNetwork('net1')
      expect(mockUiStateActions.deleteNetworkUiState).toHaveBeenCalledWith(
        'net1',
      )
    })

    it('purges per-network UI state for every network on deleteAllNetworks', () => {
      mockWorkspaceState.networkIds = ['net1', 'net2']
      networkApi.deleteAllNetworks()
      // The delete orchestrator sweeps ALL per-network UI state in one
      // call rather than looping per id
      expect(mockUiStateActions.deleteAllNetworkUiState).toHaveBeenCalled()
    })

    it('navigates to next network by default (navigate=true)', () => {
      networkApi.deleteNetwork('net1')
      // 'net2' is the next network in workspace.networkIds
      expect(mockWorkspaceActions.setCurrentNetworkId).toHaveBeenCalledWith(
        'net2',
      )
    })

    // REVIEW.md R2-13: previously navigate:false left currentNetworkId
    // pointing at the deleted network. The orchestrator now owns the
    // invariant and repairs the pointer regardless of navigation.
    it('repairs currentNetworkId even when navigate=false (regression: R2-13)', () => {
      networkApi.deleteNetwork('net1', { navigate: false })
      expect(mockWorkspaceActions.setCurrentNetworkId).toHaveBeenCalledWith(
        'net2',
      )
    })

    it('does not touch currentNetworkId when a non-current network is deleted', () => {
      mockNetworks.set('net2', { id: 'net2' })
      networkApi.deleteNetwork('net2', { navigate: false })
      expect(mockWorkspaceActions.setCurrentNetworkId).not.toHaveBeenCalled()
    })

    // A workspace network that has never been shown (every sample but the
    // first after Open Sample Networks, every network after a reload) is
    // only a summary: it is in workspace.networkIds but not in NetworkStore
    // until it becomes current and WorkspaceEditor loads it.
    it('deletes a workspace network that has not been loaded yet', () => {
      // net2 is in the workspace but not in NetworkStore
      const result = networkApi.deleteNetwork('net2')
      expect(result.success).toBe(true)
      expect(mockSummaryActions.delete).toHaveBeenCalledWith('net2')
      expect(mockTableActions.delete).toHaveBeenCalledWith('net2')
      expect(mockWorkspaceActions.deleteNetwork).toHaveBeenCalledWith('net2')
      expect(mockWorkspaceState.networkIds).toEqual(['net1'])
    })

    it('deletes a network created with addToWorkspace: false', () => {
      mockNetworks.set('detached', { id: 'detached' })
      const result = networkApi.deleteNetwork('detached')
      expect(result.success).toBe(true)
      expect(mockNetworkActions.delete).toHaveBeenCalledWith('detached')
      // The workspace and its current network are left alone
      expect(mockWorkspaceState.networkIds).toEqual(['net1', 'net2'])
      expect(mockWorkspaceActions.setCurrentNetworkId).not.toHaveBeenCalled()
    })

    it('returns fail(NetworkNotFound) when network does not exist', () => {
      const result = networkApi.deleteNetwork('missing')
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.code).toBe(AppCodes.NETWORK_NOT_FOUND.code)
      }
      // Nothing is deleted
      expect(mockNetworkActions.delete).not.toHaveBeenCalled()
      expect(mockSummaryActions.delete).not.toHaveBeenCalled()
      expect(mockTableActions.delete).not.toHaveBeenCalled()
      expect(mockWorkspaceActions.deleteNetwork).not.toHaveBeenCalled()
      expect(mockWorkspaceState.networkIds).toEqual(['net1', 'net2'])
      expect(mockWorkspaceActions.setCurrentNetworkId).not.toHaveBeenCalled()
    })

    it('clears HCX validation result if present', () => {
      mockValidationResults['net1'] = { isValid: true }
      networkApi.deleteNetwork('net1')
      expect(mockHcxActions.deleteValidationResult).toHaveBeenCalledWith('net1')
    })

    it('does not call deleteValidationResult if no validation result exists', () => {
      networkApi.deleteNetwork('net1')
      expect(mockHcxActions.deleteValidationResult).not.toHaveBeenCalled()
    })

    it('returns fail(OperationFailed) when a store throws', () => {
      mockNetworkActions.delete.mockImplementationOnce(() => {
        throw new Error('store failure')
      })
      const result = networkApi.deleteNetwork('net1')
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.code).toBe(AppCodes.OPERATION_FAILED.code)
      }
    })
  })

  // ── deleteCurrentNetwork ──────────────────────────────────────────────────

  describe('deleteCurrentNetwork', () => {
    it('returns fail(NoCurrentNetwork) when no network is selected', () => {
      mockWorkspaceState.currentNetworkId = ''
      const result = networkApi.deleteCurrentNetwork()
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.code).toBe(AppCodes.NO_CURRENT_NETWORK.code)
      }
    })

    it('delegates to deleteNetwork with the current network ID', () => {
      mockNetworks.set('net1', { id: 'net1' })
      mockWorkspaceState.currentNetworkId = 'net1'
      mockWorkspaceState.networkIds = ['net1']
      const result = networkApi.deleteCurrentNetwork()
      expect(result.success).toBe(true)
      expect(mockNetworkActions.delete).toHaveBeenCalledWith('net1')
    })
  })

  // ── deleteAllNetworks ─────────────────────────────────────────────────────

  describe('deleteAllNetworks', () => {
    it('returns ok()', () => {
      const result = networkApi.deleteAllNetworks()
      expect(result.success).toBe(true)
    })

    it('calls deleteAll on all required stores', () => {
      networkApi.deleteAllNetworks()
      expect(mockNetworkActions.deleteAll).toHaveBeenCalled()
      expect(mockSummaryActions.deleteAll).toHaveBeenCalled()
      expect(mockViewModelActions.deleteAll).toHaveBeenCalled()
      expect(mockVisualStyleActions.unbindAll).toHaveBeenCalled()
      expect(mockTableActions.deleteAll).toHaveBeenCalled()
      expect(mockOpaqueAspectActions.deleteAll).toHaveBeenCalled()
      expect(mockUndoActions.deleteAllStacks).toHaveBeenCalled()
      expect(
        mockWorkspaceActions.deleteAllNetworkModifiedStatuses,
      ).toHaveBeenCalled()
      expect(mockHcxActions.deleteAllValidationResults).toHaveBeenCalled()
      expect(mockFilterActions.deleteAllFilterConfigs).toHaveBeenCalled()
      expect(mockWorkspaceActions.deleteAllNetworks).toHaveBeenCalled()
    })

    it('returns fail(OperationFailed) when a store throws', () => {
      mockNetworkActions.deleteAll.mockImplementationOnce(() => {
        throw new Error('store failure')
      })
      const result = networkApi.deleteAllNetworks()
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.code).toBe(AppCodes.OPERATION_FAILED.code)
      }
    })
  })
})
