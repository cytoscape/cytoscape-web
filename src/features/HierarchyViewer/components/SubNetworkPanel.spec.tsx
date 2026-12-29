import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, Mock, vi } from 'vitest'

import { useCredentialStore } from '../../../data/hooks/stores/CredentialStore'
import { useLayoutStore } from '../../../data/hooks/stores/LayoutStore'
import { useNetworkStore } from '../../../data/hooks/stores/NetworkStore'
import { useTableStore } from '../../../data/hooks/stores/TableStore'
import { useViewModelStore } from '../../../data/hooks/stores/ViewModelStore'
import { useVisualStyleStore } from '../../../data/hooks/stores/VisualStyleStore'
import { CyNetwork } from '../../../models/CyNetworkModel'
import { IdType } from '../../../models/IdType'
import { disposeG6LayoutWorker } from '../../../models/LayoutModel/impl/G6/g6LayoutWorkerClient'
import { useSubNetworkStore } from '../store/SubNetworkStore'
import {
  fetchNdexSubnetworkByQuery,
  getSubNetworkId,
} from '../utils/subnetworkQueryUtil'
import { CirclePackingType } from './CirclePackingLayout/CirclePackingLayout'
import { SubNetworkPanel } from './SubNetworkPanel'

// The renderers have their own tests and need a real canvas
vi.mock('../../NetworkPanel/CyjsRenderer', () => ({
  CyjsRenderer: () => <div data-testid="cyjs-renderer" />,
}))
vi.mock('../../FloatingToolBar', () => ({
  FloatingToolBar: () => null,
}))
vi.mock('../utils/subnetworkQueryUtil', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchNdexSubnetworkByQuery: vi.fn(),
}))

const HIERARCHY_ID = 'hierarchy-1'
const SUBSYSTEM_A = 'A'
const SUBSYSTEM_B = 'B'
const SUB_A = getSubNetworkId(HIERARCHY_ID, SUBSYSTEM_A)
const SUB_B = getSubNetworkId(HIERARCHY_ID, SUBSYSTEM_B)

// Node ids of each subnetwork, by protein name. DR1 is in both.
const NODES: Record<IdType, Record<string, IdType>> = {
  [SUB_A]: { DR1: 'a1', TAF11: 'a2' },
  [SUB_B]: { DR1: 'b1', MYC: 'b2' },
}

const cyNetworkOf = (id: IdType): CyNetwork => {
  const nodeIds = Object.values(NODES[id])
  return {
    network: {
      id,
      nodes: nodeIds.map((nodeId) => ({ id: nodeId })),
      edges: [],
    },
    nodeTable: {
      columns: [],
      rows: new Map(
        Object.entries(NODES[id]).map(([name, nodeId]) => [nodeId, { name }]),
      ),
    },
    edgeTable: { columns: [], rows: new Map() },
    visualStyle: {},
    otherAspects: [],
    networkViews: [
      {
        id,
        type: 'nodeLink',
        nodeViews: Object.fromEntries(
          nodeIds.map((nodeId) => [nodeId, { id: nodeId }]),
        ),
        edgeViews: {},
        selectedNodes: [],
        selectedEdges: [],
      },
    ],
  } as unknown as CyNetwork
}

const fetchAtOnce = async ([hierarchyId, , , subsystemId]: string[]) =>
  cyNetworkOf(getSubNetworkId(hierarchyId, subsystemId))

/** Fetches the test settles by hand, by subnetwork id */
const deferFetches = () => {
  const resolvers = new Map<IdType, () => void>()
  vi.mocked(fetchNdexSubnetworkByQuery).mockImplementation(
    ([hierarchyId, , , subsystemId]) => {
      const id = getSubNetworkId(hierarchyId, subsystemId)
      return new Promise((resolve) => {
        resolvers.set(id, () => resolve(cyNetworkOf(id)))
      })
    },
  )
  return resolvers
}

const selectedIn = (id: IdType): IdType[] | undefined =>
  useViewModelStore.getState().viewModels[id]?.[0].selectedNodes

const shown = (id: IdType): Promise<void> =>
  waitFor(() => {
    expect(useSubNetworkStore.getState().currentSubNetworkId).toBe(id)
  })

/** A click in the Cell View, which names the protein for the viewer to select */
const clickRing = (...names: string[]): void => {
  act(() => {
    useSubNetworkStore.getState().setSelectedNodes(names, SUB_A)
  })
}

/** A selection made in the viewer itself */
const selectInViewer = (id: IdType, nodeIds: IdType[]): void => {
  act(() => {
    useViewModelStore.getState().exclusiveSelect(id, nodeIds, [])
  })
}

describe('SubNetworkPanel selection sync with the Cell View (#931)', () => {
  let client: QueryClient
  // Every value the viewer published to the Cell View
  let echoes: string[][]
  let unsubscribe: () => void

  const panel = (subsystemNodeId: IdType) => (
    <QueryClientProvider client={client}>
      <SubNetworkPanel
        hierarchyId={HIERARCHY_ID}
        subNetworkName="Subsystem"
        rootNetworkId="root"
        subsystemNodeId={subsystemNodeId}
        query={{ nodeIds: [1, 2] }}
        interactionNetworkId=""
        interactionNetworkHost="https://ndex.test"
      />
    </QueryClientProvider>
  )

  // As in MainPanel, the subsystem comes from the hierarchy's selection, so a
  // click changes it and the protein in one commit
  const FollowsHierarchy = () => {
    const subsystem = useViewModelStore(
      (state) => state.viewModels[HIERARCHY_ID]?.[0].selectedNodes[0],
    )
    return panel(subsystem)
  }

  const followHierarchy = (): void => {
    act(() => {
      useViewModelStore.setState(
        (state) =>
          ({
            viewModels: {
              ...state.viewModels,
              [HIERARCHY_ID]: [
                {
                  id: HIERARCHY_ID,
                  type: 'nodeLink',
                  selectedNodes: [SUBSYSTEM_A],
                },
              ],
            },
          }) as any,
      )
    })
  }

  const selectInHierarchy = (subsystem: IdType): void => {
    useViewModelStore.getState().exclusiveSelect(HIERARCHY_ID, [subsystem], [])
  }

  beforeEach(() => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    vi.mocked(fetchNdexSubnetworkByQuery).mockReset()
    vi.mocked(fetchNdexSubnetworkByQuery).mockImplementation(fetchAtOnce)

    // Both are in the stores already, which skips registration and its worker
    const networks = [SUB_A, SUB_B].map(cyNetworkOf)
    useNetworkStore.setState({
      networks: new Map(networks.map((n) => [n.network.id, n.network])),
    } as any)
    useTableStore.setState({
      tables: Object.fromEntries(
        networks.map((n) => [
          n.network.id,
          { nodeTable: n.nodeTable, edgeTable: n.edgeTable },
        ]),
      ),
    } as any)
    useViewModelStore.setState({
      viewModels: Object.fromEntries(
        networks.map((n) => [n.network.id, n.networkViews]),
      ),
    } as any)
    useVisualStyleStore.setState({
      bindNetworkStyle: vi.fn(),
      bindNetworkLike: vi.fn(() => true),
      bindings: {},
      visualStyles: {},
    } as any)
    useCredentialStore.setState({ getToken: async () => 'token' } as any)
    useSubNetworkStore.setState({
      selectedNodes: [],
      selectedHierarchyNodeNames: [],
      selectedNodesTarget: null,
      currentSubNetworkId: '',
      urlSelection: null,
    } as any)

    echoes = []
    unsubscribe = useSubNetworkStore.subscribe((state, previous) => {
      if (
        state.selectedHierarchyNodeNames !== previous.selectedHierarchyNodeNames
      ) {
        echoes.push(state.selectedHierarchyNodeNames)
      }
    })
  })

  afterEach(() => {
    unsubscribe()
    cleanup()
    client.clear()
  })

  describe('a clicked protein ring', () => {
    // The first click on a ring selects its subsystem, which mounts the panel.
    // The panel used to select the protein only when the click happened, and
    // no subnetwork was there yet.
    it('selects its protein in a subnetwork that was not rendered yet', async () => {
      clickRing('DR1')

      render(panel(SUBSYSTEM_A))
      await shown(SUB_A)

      await waitFor(() => expect(selectedIn(SUB_A)).toEqual(['a1']))
    })

    it('selects its protein at once in the subnetwork on screen', async () => {
      render(panel(SUBSYSTEM_A))
      await shown(SUB_A)

      clickRing('TAF11')

      expect(selectedIn(SUB_A)).toEqual(['a2'])
    })

    // The previous subnetwork stays in the panel's state while the next loads
    it('leaves the previous subnetwork alone while its own loads', async () => {
      followHierarchy()
      render(<FollowsHierarchy />)
      await shown(SUB_A)
      const fetches = deferFetches()

      act(() => {
        useSubNetworkStore.getState().setSelectedNodes(['DR1'], SUB_B)
        selectInHierarchy(SUBSYSTEM_B)
      })
      await waitFor(() => expect(fetches.has(SUB_B)).toBe(true))

      expect(selectedIn(SUB_A)).toEqual([])
      expect(selectedIn(SUB_B)).toEqual([])

      await act(async () => {
        fetches.get(SUB_B)?.()
      })
      await shown(SUB_B)

      await waitFor(() => expect(selectedIn(SUB_B)).toEqual(['b1']))
      expect(selectedIn(SUB_A)).toEqual([])
    })

    // The Cell View already paints the ring. An echo would clear the red border
    // when empty, and start the Cell View's expansion to the initial selection.
    it('is not echoed back to the Cell View', async () => {
      clickRing('DR1')

      render(panel(SUBSYSTEM_A))
      await shown(SUB_A)
      await waitFor(() => expect(selectedIn(SUB_A)).toEqual(['a1']))

      expect(echoes).toEqual([])
    })

    it('is not echoed back when the subnetwork is on screen', async () => {
      render(panel(SUBSYSTEM_A))
      await shown(SUB_A)
      echoes.length = 0

      clickRing('DR1')

      expect(selectedIn(SUB_A)).toEqual(['a1'])
      expect(echoes).toEqual([])
    })

    it('keeps its border when the subnetwork has no node for its protein', async () => {
      render(panel(SUBSYSTEM_A))
      await shown(SUB_A)
      selectInViewer(SUB_A, ['a2'])
      echoes.length = 0

      clickRing('NOT-IN-THE-SUBNETWORK')

      expect(selectedIn(SUB_A)).toEqual([])
      expect(echoes).toEqual([])
    })

    it('applies only once when the subnetwork is fetched again', async () => {
      render(panel(SUBSYSTEM_A))
      await shown(SUB_A)
      clickRing('DR1')
      selectInViewer(SUB_A, ['a2'])

      await act(async () => {
        await client.refetchQueries()
      })
      await shown(SUB_A)

      expect(selectedIn(SUB_A)).toEqual(['a2'])
    })

    it('applies only once when the panel is mounted again', async () => {
      const first = render(panel(SUBSYSTEM_A))
      await shown(SUB_A)
      clickRing('DR1')
      selectInViewer(SUB_A, ['a2'])
      first.unmount()

      render(panel(SUBSYSTEM_A))
      await shown(SUB_A)

      expect(selectedIn(SUB_A)).toEqual(['a2'])
    })
  })

  // The viewer unmounts with its tab, or when the right panel closes, while the
  // Cell View stays and keeps outlining the ring. A viewer that comes back must not
  // report a selection the Cell View already knows about.
  describe('a ring click across a remount of the viewer', () => {
    const remounted = async (...names: string[]) => {
      const first = render(panel(SUBSYSTEM_A))
      await shown(SUB_A)
      selectInViewer(SUB_A, ['a2'])
      clickRing(...names)
      first.unmount()
      echoes.length = 0

      render(panel(SUBSYSTEM_A))
      await shown(SUB_A)
    }

    it('is not echoed back', async () => {
      await remounted('DR1')

      expect(selectedIn(SUB_A)).toEqual(['a1'])
      expect(echoes).toEqual([])
    })

    it('keeps its border when the subnetwork has no node for its protein', async () => {
      await remounted('NOT-IN-THE-SUBNETWORK')

      expect(selectedIn(SUB_A)).toEqual([])
      expect(echoes).toEqual([])
    })

    it('does not stop the next viewer selection from being sent', async () => {
      await remounted('DR1')

      selectInViewer(SUB_A, ['a2'])

      expect(echoes).toEqual([['TAF11']])
    })

    // The background click cleared the Cell View, so it no longer shows this
    it('is sent again once another click has cleared the Cell View', async () => {
      const first = render(panel(SUBSYSTEM_A))
      await shown(SUB_A)
      clickRing('DR1')
      first.unmount()
      act(() => {
        useSubNetworkStore.getState().setSelectedNodes([], null)
      })
      echoes.length = 0

      render(panel(SUBSYSTEM_A))
      await shown(SUB_A)

      await waitFor(() => expect(echoes.at(-1)).toEqual(['DR1']))
    })
  })

  // A click is for the subnetwork of the subsystem it selected. Another subsystem
  // can be selected before that one arrives, in the Tree View for example.
  // Review of #985: a subnetwork's default layout can wait for another
  // layout. The pipeline that registered it must not publish its view once
  // the user has moved on to another subsystem.
  describe('a subnetwork whose layout waits', () => {
    const layoutApply = vi.fn(
      (
        nodes: { id: IdType }[],
        _edges: unknown,
        afterLayout: (p: Map<IdType, [number, number]>) => void,
        _algorithm?: unknown,
        _networkId?: IdType,
      ) => {
        afterLayout(new Map(nodes.map(({ id }) => [id, [1, 2]])))
      },
    )
    const algorithm = {
      name: 'fake',
      engineName: 'fake',
      displayName: 'Fake',
      type: 'force',
      description: '',
      parameters: {},
    }
    let savedLayout: object
    // What the Cell View positions worker returns
    let workerPositions: [IdType, [number, number]][]

    beforeEach(() => {
      layoutApply.mockClear()
      workerPositions = []
      savedLayout = useLayoutStore.getState()
      useLayoutStore.setState({
        layoutEngines: [
          {
            name: 'fake',
            defaultAlgorithmName: 'fake',
            algorithms: { fake: algorithm },
            apply: layoutApply,
          },
        ],
        preferredLayout: algorithm,
      } as any)
      // Registration lays out the Cell View positions in a worker first
      vi.stubGlobal(
        'Worker',
        class {
          onmessage: ((event: { data: unknown }) => void) | null = null
          postMessage(): void {
            setTimeout(() =>
              this.onmessage?.({
                data: { success: true, positions: workerPositions },
              }),
            )
          }
          terminate(): void {}
        },
      )
      // A is not in the stores, so selecting it registers and lays it out
      useNetworkStore.getState().delete(SUB_A)
    })

    afterEach(() => {
      vi.unstubAllGlobals()
      useLayoutStore.getState().setIsRunning(false)
      useLayoutStore.setState(savedLayout as any)
    })

    it('does not replace the subnetwork shown after it', async () => {
      act(() => {
        useLayoutStore.getState().startLayout('another-network')
      })
      followHierarchy()
      render(<FollowsHierarchy />)
      // A is registered and its layout is waiting
      await waitFor(() =>
        expect(useNetworkStore.getState().networks.has(SUB_A)).toBe(true),
      )
      await waitFor(() =>
        expect(useLayoutStore.getState().layoutQueued).toBe(true),
      )

      act(() => {
        selectInHierarchy(SUBSYSTEM_B)
      })
      await shown(SUB_B)

      await act(async () => {
        useLayoutStore.getState().setIsRunning(false)
        await new Promise((resolve) => setTimeout(resolve, 50))
      })

      // A still got its layout, for when it is selected again
      expect(layoutApply).toHaveBeenCalledTimes(1)
      expect(layoutApply.mock.calls[0][4]).toBe(SUB_A)
      expect(useSubNetworkStore.getState().currentSubNetworkId).toBe(SUB_B)
    })

    // It comes from NDEx: only a network created in this tab waits for its
    // first save (#1141)
    it('may be drawn at once', async () => {
      const awaited: boolean[] = []
      const unsubscribeFromStore = useNetworkStore.subscribe((state) => {
        awaited.push(state.awaitingFirstSave.has(SUB_A))
      })
      followHierarchy()
      render(<FollowsHierarchy />)
      await shown(SUB_A)
      unsubscribeFromStore()

      expect(useNetworkStore.getState().networks.has(SUB_A)).toBe(true)
      expect(awaited).not.toContain(true)
    })

    // Review on #1063: the root is registered from the whole fetched network,
    // so one that carried no style binds to Minimal, not the converter's
    // default
    it('binds the root to Minimal when the fetched network has no style', async () => {
      vi.mocked(fetchNdexSubnetworkByQuery).mockImplementation(
        async ([hierarchyId, , , subsystemId]) => ({
          ...cyNetworkOf(getSubNetworkId(hierarchyId, subsystemId)),
          sourceHasStyle: false,
        }),
      )
      const bindStyle = useVisualStyleStore.getState()
        .bindNetworkStyle as unknown as Mock
      followHierarchy()
      render(<FollowsHierarchy />)
      await shown(SUB_A)

      const rootCalls = bindStyle.mock.calls.filter(([id]) => id === 'root')
      // bindFallbackStyle: no incoming style at all
      expect(rootCalls).toEqual([['root']])
    })

    // Review of #985: a service may replace the subnetwork, style included,
    // while its layout waits. The fetched style is added before the wait,
    // and finishing the run must not write it again over the replacement.
    it('adds the fetched style before its layout waits, and not again after', async () => {
      // The subnetwork shares the root's style by identity (#1060), so its
      // style is written through bindNetworkLike
      const bindLike = useVisualStyleStore.getState()
        .bindNetworkLike as unknown as Mock
      const bindStyle = useVisualStyleStore.getState()
        .bindNetworkStyle as unknown as Mock
      const stylesFor = (id: IdType): number =>
        [...bindLike.mock.calls, ...bindStyle.mock.calls].filter(
          ([networkId]) => networkId === id,
        ).length
      act(() => {
        useLayoutStore.getState().startLayout('another-network')
      })
      followHierarchy()
      render(<FollowsHierarchy />)
      await waitFor(() =>
        expect(useLayoutStore.getState().layoutQueued).toBe(true),
      )
      expect(stylesFor(SUB_A)).toBe(1)
      // The root's style, with the subnetwork's own bypasses
      expect(bindLike).toHaveBeenCalledWith(
        SUB_A,
        'root',
        undefined,
        expect.any(Object),
      )

      await act(async () => {
        useLayoutStore.getState().setIsRunning(false)
      })
      await shown(SUB_A)

      expect(stylesFor(SUB_A)).toBe(1)
    })

    // An interconnect subsystem the Cell View places opens on those
    // positions, without the preferred layout and its overlay
    it('skips the preferred layout when Cell View positions cover every node', async () => {
      workerPositions = [
        ['a1', [10, 20]],
        ['a2', [30, 40]],
      ]
      followHierarchy()
      render(<FollowsHierarchy />)
      await shown(SUB_A)

      expect(layoutApply).not.toHaveBeenCalled()
      expect(useLayoutStore.getState().isRunning).toBe(false)
      // The registered view, after the one beforeEach left in the store
      const { nodeViews } = useViewModelStore
        .getState()
        .viewModels[SUB_A]!.at(-1)!
      expect([nodeViews.a1.x, nodeViews.a1.y]).toEqual([10, 20])
      expect([nodeViews.a2.x, nodeViews.a2.y]).toEqual([30, 40])
    })

    it('runs the preferred layout when Cell View positions miss a node', async () => {
      workerPositions = [['a1', [10, 20]]]
      followHierarchy()
      render(<FollowsHierarchy />)
      await shown(SUB_A)

      expect(layoutApply).toHaveBeenCalledTimes(1)
      expect(layoutApply.mock.calls[0][4]).toBe(SUB_A)
    })
  })

  describe('a subnetwork whose layout waits (live network)', () => {
    afterEach(() => {
      vi.unstubAllGlobals()
    })

    // Review of #985: the queued layout used the nodes captured at
    // registration, so a node added meanwhile was left unplaced.
    it('lays out the nodes the network has on its turn', async () => {
      const apply = vi.fn(
        (
          nodes: { id: IdType }[],
          _edges: unknown,
          afterLayout: (p: Map<IdType, [number, number]>) => void,
        ) => afterLayout(new Map(nodes.map(({ id }) => [id, [1, 2]]))),
      )
      const algorithm = {
        name: 'fake',
        engineName: 'fake',
        displayName: 'Fake',
        type: 'force',
        description: '',
        parameters: {},
      }
      const savedLayout = useLayoutStore.getState()
      useLayoutStore.setState({
        layoutEngines: [
          {
            name: 'fake',
            defaultAlgorithmName: 'fake',
            algorithms: { fake: algorithm },
            apply,
          },
        ],
        preferredLayout: algorithm,
      } as any)
      vi.stubGlobal(
        'Worker',
        class {
          onmessage: ((event: { data: unknown }) => void) | null = null
          postMessage(): void {
            setTimeout(() =>
              this.onmessage?.({ data: { success: true, positions: [] } }),
            )
          }
          terminate(): void {}
        },
      )
      useNetworkStore.getState().delete(SUB_A)
      act(() => {
        useLayoutStore.getState().startLayout('another-network')
      })

      followHierarchy()
      render(<FollowsHierarchy />)
      await waitFor(() =>
        expect(useLayoutStore.getState().layoutQueued).toBe(true),
      )
      // A node is added while the layout waits
      act(() => {
        const registered = useNetworkStore.getState().networks.get(SUB_A)!
        useNetworkStore.setState({
          networks: new Map(useNetworkStore.getState().networks).set(SUB_A, {
            ...registered,
            nodes: [...registered.nodes, { id: 'a3' }],
          }),
        } as any)
      })

      await act(async () => {
        useLayoutStore.getState().setIsRunning(false)
        await new Promise((resolve) => setTimeout(resolve, 50))
      })

      expect(apply).toHaveBeenCalledTimes(1)
      expect(apply.mock.calls[0][0].map((n: { id: IdType }) => n.id)).toEqual([
        'a1',
        'a2',
        'a3',
      ])
      useLayoutStore.getState().setIsRunning(false)
      useLayoutStore.setState(savedLayout as any)
    })
  })

  describe('a click overtaken by another selection', () => {
    const overtaken = async () => {
      followHierarchy()
      render(<FollowsHierarchy />)
      await shown(SUB_A)
      const fetches = deferFetches()

      act(() => {
        useSubNetworkStore.getState().setSelectedNodes(['DR1'], SUB_B)
        selectInHierarchy(SUBSYSTEM_B)
      })
      await waitFor(() => expect(fetches.has(SUB_B)).toBe(true))
      fetches.delete(SUB_A)

      act(() => {
        selectInHierarchy(SUBSYSTEM_A)
      })
      await waitFor(() => expect(fetches.has(SUB_A)).toBe(true))
      await act(async () => {
        fetches.get(SUB_A)?.()
      })
      await shown(SUB_A)
      return fetches
    }

    it('selects nothing in the subnetwork shown instead', async () => {
      await overtaken()

      expect(selectedIn(SUB_A)).toEqual([])
    })

    it('does not stop viewer selections from reaching the Cell View', async () => {
      await overtaken()
      echoes.length = 0

      selectInViewer(SUB_A, ['a2'])

      expect(echoes).toEqual([['TAF11']])
    })

    it('is not applied by a panel showing another subnetwork', async () => {
      useSubNetworkStore.getState().setSelectedNodes(['DR1'], SUB_B)

      render(panel(SUBSYSTEM_A))
      await shown(SUB_A)

      expect(selectedIn(SUB_A)).toEqual([])
    })
  })

  // Loading used to replace the whole panel with a centered message
  describe('while a subnetwork loads', () => {
    const statusText = (): string | null =>
      screen.queryByTestId('subnetwork-load-status')?.textContent ?? null

    afterEach(() => {
      // The G6 layout client keeps the worker it created from the stub
      disposeG6LayoutWorker()
      vi.unstubAllGlobals()
    })

    it('shows a status card on an empty canvas, not a message, while downloading', async () => {
      deferFetches()
      render(panel(SUBSYSTEM_A))

      await waitFor(() =>
        expect(statusText()).toContain('Downloading interactions'),
      )
      expect(screen.queryByText(/Loading network data/)).toBeNull()
      expect(screen.queryByTestId('cyjs-renderer')).toBeNull()
      expect(screen.getByTestId('subnetwork-loading-overlay')).toBeTruthy()
    })

    it('keeps the previous subnetwork on screen under the overlay', async () => {
      followHierarchy()
      render(<FollowsHierarchy />)
      await shown(SUB_A)
      const fetches = deferFetches()

      act(() => {
        selectInHierarchy(SUBSYSTEM_B)
      })
      await waitFor(() => expect(fetches.has(SUB_B)).toBe(true))

      expect(statusText()).toContain('Downloading interactions')
      expect(screen.getByTestId('cyjs-renderer')).toBeTruthy()
      expect(screen.getByTestId('subnetwork-loading-overlay')).toBeTruthy()
      expect(screen.queryByText(/Loading network data/)).toBeNull()

      await act(async () => {
        fetches.get(SUB_B)?.()
      })
      await shown(SUB_B)
      expect(screen.queryByTestId('subnetwork-load-status')).toBeNull()
      expect(screen.queryByTestId('subnetwork-loading-overlay')).toBeNull()
    })

    it('names the stage while placing nodes', async () => {
      let answer: (() => void) | undefined
      vi.stubGlobal(
        'Worker',
        class {
          onmessage: ((event: { data: unknown }) => void) | null = null
          postMessage(data: { requestId?: number }): void {
            // The preferred layout (G6) runs in its own worker after the
            // Cell View positions: answer it at once, with no positions.
            if (data?.requestId !== undefined) {
              setTimeout(() =>
                this.onmessage?.({
                  data: {
                    requestId: data.requestId,
                    success: true,
                    positions: [],
                  },
                }),
              )
              return
            }
            answer = () =>
              this.onmessage?.({ data: { success: true, positions: [] } })
          }
          terminate(): void {}
        },
      )
      useNetworkStore.getState().delete(SUB_A)
      render(panel(SUBSYSTEM_A))

      await waitFor(() => expect(statusText()).toContain('Placing nodes'))
      expect(screen.queryByText(/Rendering network/)).toBeNull()

      await act(async () => {
        answer?.()
      })
      await shown(SUB_A)
      expect(screen.queryByTestId('subnetwork-load-status')).toBeNull()
    })
  })

  // The Cell View model was read from state an effect set after mount,
  // so a subnetwork whose data was there at mount got no Cell View positions
  // and ran the preferred layout
  describe('Cell View positions', () => {
    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('come from the Cell View model for data already there at mount', async () => {
      const posted: { cpViewModel?: { viewId?: string } }[] = []
      vi.stubGlobal(
        'Worker',
        class {
          onmessage: ((event: { data: unknown }) => void) | null = null
          postMessage(data: { cpViewModel?: { viewId?: string } }): void {
            posted.push(data)
            setTimeout(() =>
              this.onmessage?.({ data: { success: true, positions: [] } }),
            )
          }
          terminate(): void {}
        },
      )
      act(() => {
        useViewModelStore.setState(
          (state) =>
            ({
              viewModels: {
                ...state.viewModels,
                [HIERARCHY_ID]: [
                  { id: HIERARCHY_ID, type: 'nodeLink', selectedNodes: [] },
                  {
                    id: HIERARCHY_ID,
                    type: CirclePackingType,
                    viewId: 'cp-1',
                    selectedNodes: [],
                  },
                ],
              },
            }) as any,
        )
      })
      useNetworkStore.getState().delete(SUB_A)
      client.setQueryData(
        [HIERARCHY_ID, 'https://ndex.test', 'root', SUBSYSTEM_A, '1,2', ''],
        cyNetworkOf(SUB_A),
      )

      render(panel(SUBSYSTEM_A))
      await waitFor(() => expect(posted).toHaveLength(1))

      expect(posted[0].cpViewModel?.viewId).toBe('cp-1')
    })
  })

  describe('other selections', () => {
    it('sends a selection made in the viewer to the Cell View by name', async () => {
      render(panel(SUBSYSTEM_A))
      await shown(SUB_A)
      echoes.length = 0

      selectInViewer(SUB_A, ['a2'])

      expect(echoes).toEqual([['TAF11']])
    })

    it('sends the next viewer selection after a ring click', async () => {
      render(panel(SUBSYSTEM_A))
      await shown(SUB_A)
      clickRing('DR1')
      echoes.length = 0

      selectInViewer(SUB_A, ['a2'])
      selectInViewer(SUB_A, ['a1'])

      expect(echoes).toEqual([['TAF11'], ['DR1']])
    })

    // `selectedSubnetworkNodes` in the URL restores into the view model, with no
    // click in the Cell View. A subnetwork arriving must not clear it.
    it('keeps a selection restored from the URL', async () => {
      useViewModelStore.getState().exclusiveSelect(SUB_A, ['a2'], [])

      render(panel(SUBSYSTEM_A))
      await shown(SUB_A)

      expect(selectedIn(SUB_A)).toEqual(['a2'])
      await waitFor(() => expect(echoes).toEqual([['TAF11']]))
    })

    // A click on the background selects no subsystem, so there is nowhere to apply it
    it('keeps a selection when the last click selected no subsystem', async () => {
      useViewModelStore.getState().exclusiveSelect(SUB_A, ['a2'], [])
      useSubNetworkStore.getState().setSelectedNodes([], null)

      render(panel(SUBSYSTEM_A))
      await shown(SUB_A)

      expect(selectedIn(SUB_A)).toEqual(['a2'])
    })

    it('clears the viewer when a subsystem ring is clicked', async () => {
      render(panel(SUBSYSTEM_A))
      await shown(SUB_A)
      selectInViewer(SUB_A, ['a2'])
      echoes.length = 0

      clickRing()

      expect(selectedIn(SUB_A)).toEqual([])
      expect(echoes).toEqual([[]])
    })
  })

  // `selectedSubnetworkNodes` in a link, by node id (#871). The subnetwork is
  // fetched after the link is read, so the request waits for it.
  describe('a selection from a link', () => {
    const requestFromLink = (subNetworkId: IdType, nodeIds: IdType[]) => {
      act(() => {
        useSubNetworkStore
          .getState()
          .requestUrlSelection({ subNetworkId, nodeIds, edgeIds: [] })
      })
    }

    it('selects its nodes once the subnetwork is shown', async () => {
      const fetches = deferFetches()
      requestFromLink(SUB_A, ['a2'])
      render(panel(SUBSYSTEM_A))
      await waitFor(() => expect(fetches.has(SUB_A)).toBe(true))
      expect(selectedIn(SUB_A)).toEqual([])

      await act(async () => {
        fetches.get(SUB_A)?.()
      })
      await shown(SUB_A)

      await waitFor(() => expect(selectedIn(SUB_A)).toEqual(['a2']))
      expect(useSubNetworkStore.getState().urlSelection).toBeNull()
    })

    it('is sent to the Cell View by name', async () => {
      requestFromLink(SUB_A, ['a1'])
      render(panel(SUBSYSTEM_A))
      await shown(SUB_A)

      await waitFor(() => expect(echoes.at(-1)).toEqual(['DR1']))
    })

    it('skips ids the subnetwork does not have', async () => {
      requestFromLink(SUB_A, ['a1', 'missing'])
      render(panel(SUBSYSTEM_A))
      await shown(SUB_A)

      await waitFor(() => expect(selectedIn(SUB_A)).toEqual(['a1']))
    })

    it('is not applied by a panel showing another subnetwork', async () => {
      requestFromLink(SUB_B, ['b2'])
      render(panel(SUBSYSTEM_A))
      await shown(SUB_A)

      expect(selectedIn(SUB_A)).toEqual([])
      expect(useSubNetworkStore.getState().urlSelection).not.toBeNull()
    })

    it('retries once the subnetwork table arrives after the view is shown', async () => {
      render(panel(SUBSYSTEM_A))
      await shown(SUB_A)
      const savedTable = useTableStore.getState().tables[SUB_A]

      // Remove the table while the subnetwork is already shown, then request
      // a URL selection and restore the table on a later render.
      act(() => {
        const rest = { ...useTableStore.getState().tables }
        delete rest[SUB_A]
        useTableStore.setState({ tables: rest })
      })
      requestFromLink(SUB_A, ['a2'])
      expect(selectedIn(SUB_A)).toEqual([])

      act(() => {
        useTableStore.setState({
          tables: { ...useTableStore.getState().tables, [SUB_A]: savedTable },
        })
      })

      await waitFor(() => expect(selectedIn(SUB_A)).toEqual(['a2']))
      expect(useSubNetworkStore.getState().urlSelection).toBeNull()
    })

    it('is discarded when a newer ring click supersedes it', async () => {
      render(panel(SUBSYSTEM_A))
      await shown(SUB_A)
      const savedTable = useTableStore.getState().tables[SUB_A]

      // Simulate a pending URL selection waiting on SUB_A's table.
      act(() => {
        const rest = { ...useTableStore.getState().tables }
        delete rest[SUB_A]
        useTableStore.setState({ tables: rest })
      })
      requestFromLink(SUB_A, ['a2'])

      // A newer ring click arrives before the URL selection applies, then the
      // table becomes available: the ring click ('a1') must win, not 'a2'.
      act(() => {
        useSubNetworkStore.getState().setSelectedNodes(['DR1'], SUB_A)
        useTableStore.setState({
          tables: { ...useTableStore.getState().tables, [SUB_A]: savedTable },
        })
      })

      await waitFor(() => expect(selectedIn(SUB_A)).toEqual(['a1']))
      expect(useSubNetworkStore.getState().urlSelection).toBeNull()
    })
  })
})
