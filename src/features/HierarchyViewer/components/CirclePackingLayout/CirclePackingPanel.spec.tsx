import { act, cleanup, render, screen } from '@testing-library/react'
import * as d3Hierarchy from 'd3-hierarchy'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useFilterStore } from '../../../../data/hooks/stores/FilterStore'
import { useNetworkStore } from '../../../../data/hooks/stores/NetworkStore'
import { useNetworkSummaryStore } from '../../../../data/hooks/stores/NetworkSummaryStore'
import { trackWrite } from '../../../../data/hooks/stores/persistenceScheduler'
import { useRendererFunctionStore } from '../../../../data/hooks/stores/RendererFunctionStore'
import { useTableStore } from '../../../../data/hooks/stores/TableStore'
import { useViewModelStore } from '../../../../data/hooks/stores/ViewModelStore'
import { useVisualStyleStore } from '../../../../data/hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '../../../../data/hooks/stores/WorkspaceStore'
import { SearchRun } from '../../../../models/FilterModel/Search'
import { Network } from '../../../../models/NetworkModel'
import { createNetworkSummary } from '../../../../models/NetworkSummaryModel/impl/networkSummaryImpl'
import { NetworkSummary } from '../../../../models/NetworkSummaryModel'
import { Table } from '../../../../models/TableModel'
import { NetworkView } from '../../../../models/ViewModel'
import { VisualStyle } from '../../../../models/VisualStyleModel'
import { CirclePackingView } from '../../model/CirclePackingView'
import { HcxMetaTag } from '../../model/HcxMetaTag'
import { useSubNetworkStore } from '../../store/SubNetworkStore'
import { CirclePackingType, createTreeLayout } from './CirclePackingLayout'
import { CirclePackingPanel } from './CirclePackingPanel'
import { CpDefaults } from './CirclePackingUtils'
import { D3TreeNode } from './D3TreeNode'

// The layout builder is the boundary under test: it receives the interaction
// network the protein names are looked up in. By default it never resolves, so
// nothing past the build (d3 packing and drawing) runs in jsdom.
vi.mock('./CirclePackingLayout', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./CirclePackingLayout')>()
  return {
    ...actual,
    createTreeLayout: vi.fn(() => new Promise(() => {})),
  }
})

// The prefetch has its own tests; here only what the panel hands it counts
const { hoverSubsystem } = vi.hoisted(() => ({ hoverSubsystem: vi.fn() }))
vi.mock('./useSubsystemPrefetch', () => ({
  useSubsystemPrefetch: () => hoverSubsystem,
}))

// Style application has its own tests and needs a complete visual style
vi.mock(
  '../../../../models/VisualStyleModel/impl/visualStyleFnImpl',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    applyVisualStyle: vi.fn(
      ({ networkView }: { networkView: NetworkView }) => networkView,
    ),
  }),
)

// Tests that only count selections replace this action in the store
const realExclusiveSelect = useViewModelStore.getState().exclusiveSelect

const NETWORK_ID = 'hierarchy-1'
const OTHER_NETWORK_ID = 'hierarchy-2'
const INTERACTION_UUID = 'interaction-uuid'

const network = { id: NETWORK_ID } as unknown as Network
const otherNetwork = { id: OTHER_NETWORK_ID } as unknown as Network
const nodeTable = { columns: [], rows: new Map() } as unknown as Table
const edgeTable = { columns: [], rows: new Map() } as unknown as Table
const visualStyle = {} as unknown as VisualStyle
const primaryView = {
  id: NETWORK_ID,
  type: 'nodeLink',
  viewId: `${NETWORK_ID}-nodeLink-1`,
  nodeViews: {},
  edgeViews: {},
  selectedNodes: [],
  selectedEdges: [],
} as unknown as NetworkView

const hcxSummary = (
  host?: string,
  uuid: string = INTERACTION_UUID,
  networkId: string = NETWORK_ID,
): NetworkSummary =>
  createNetworkSummary({
    networkId,
    name: 'MuSIC',
    properties: [
      {
        predicateString: HcxMetaTag.interactionNetworkUUID,
        value: uuid,
        dataType: undefined as any,
        subNetworkId: null,
      },
      ...(host === undefined
        ? []
        : [
            {
              predicateString: HcxMetaTag.interactionNetworkHost,
              value: host,
              dataType: undefined as any,
              subNetworkId: null,
            },
          ]),
    ],
  })

const INITIAL_SIZE = { w: 400, h: 300 }

const panel = (target: Network = network, visible = false) => (
  <CirclePackingPanel
    rendererId="circlePacking"
    network={target}
    initialSize={INITIAL_SIZE}
    visible={visible}
  />
)

const renderPanel = () => render(panel())

/**
 * A hierarchy named after `rootId`: one subsystem with one protein ring,
 * whose id and name are `leaf`.
 */
const hierarchyOf = (rootId: string): d3Hierarchy.HierarchyNode<D3TreeNode> =>
  d3Hierarchy
    .stratify<D3TreeNode>()([
      {
        id: rootId,
        parentId: '',
        name: rootId,
        size: 1,
        members: ['leaf'],
      },
      {
        id: `${rootId}-leaf`,
        originalId: 'leaf',
        parentId: rootId,
        name: 'leaf',
        size: 1,
        members: [],
        isMember: true,
      },
    ] as unknown as D3TreeNode[])
    .sum(() => 1)

/** Hand out builds the test settles by hand, in call order */
const deferBuilds = () => {
  const builds: {
    resolve: (root: d3Hierarchy.HierarchyNode<D3TreeNode>) => void
    reject: (error: Error) => void
  }[] = []
  vi.mocked(createTreeLayout).mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        builds.push({ resolve, reject })
      }),
  )
  return builds
}

const registeredHierarchyRootId = (networkId: string): string | undefined => {
  const view = useViewModelStore
    .getState()
    .viewModels[networkId]?.find((v) => v.type === CirclePackingType) as
    | CirclePackingView
    | undefined
  return (view?.hierarchy as d3Hierarchy.HierarchyNode<D3TreeNode> | undefined)
    ?.data.id
}

const seedStores = (): void => {
  vi.mocked(createTreeLayout).mockClear()
  useTableStore.setState({
    tables: { [NETWORK_ID]: { nodeTable, edgeTable } },
  } as any)
  useVisualStyleStore.setState({
    visualStyles: { [NETWORK_ID]: visualStyle },
  } as any)
  useViewModelStore.setState({
    viewModels: { [NETWORK_ID]: [primaryView] },
  } as any)
  useNetworkSummaryStore.setState({ summaries: {} } as any)
  useNetworkStore.setState({
    networks: new Map([
      [NETWORK_ID, network],
      [OTHER_NETWORK_ID, otherNetwork],
    ]),
    awaitingFirstSave: new Set(),
  } as any)
}

describe('CirclePackingPanel name lookup source (#933)', () => {
  beforeEach(seedStores)

  afterEach(() => {
    // Back to the default build that never settles
    vi.mocked(createTreeLayout).mockImplementation(
      () => new Promise(() => {}) as any,
    )
  })

  // On a reload the hidden Cell View mounts and builds during startup. It used
  // to take the interaction network from a shared store that MainPanel filled
  // in only after reading the HCX metadata, so the startup build looked names
  // up in network '' and the rings kept their numeric member ids.
  it('waits for the network summary, then looks names up in its interaction network', () => {
    renderPanel()
    expect(createTreeLayout).not.toHaveBeenCalled()

    act(() => {
      useNetworkSummaryStore.setState({
        summaries: { [NETWORK_ID]: hcxSummary() },
      } as any)
    })

    expect(createTreeLayout).toHaveBeenCalledTimes(1)
    expect(vi.mocked(createTreeLayout).mock.calls[0][0]).toMatchObject({
      interactionNetworkId: INTERACTION_UUID,
    })
  })

  it('builds at once when the summary is already loaded', () => {
    useNetworkSummaryStore.setState({
      summaries: { [NETWORK_ID]: hcxSummary('https://other.ndex.org') },
    } as any)

    renderPanel()

    expect(createTreeLayout).toHaveBeenCalledTimes(1)
    expect(vi.mocked(createTreeLayout).mock.calls[0][0]).toMatchObject({
      interactionNetworkId: INTERACTION_UUID,
      interactionNetworkHostUrl: 'https://other.ndex.org',
    })
  })

  it('rebuilds when the interaction network of a loaded summary changes', () => {
    useNetworkSummaryStore.setState({
      summaries: { [NETWORK_ID]: hcxSummary() },
    } as any)
    renderPanel()
    vi.mocked(createTreeLayout).mockClear()

    act(() => {
      useNetworkSummaryStore.setState({
        summaries: { [NETWORK_ID]: hcxSummary(undefined, 'another-uuid') },
      } as any)
    })
    expect(createTreeLayout).toHaveBeenCalledTimes(1)
    expect(vi.mocked(createTreeLayout).mock.calls[0][0]).toMatchObject({
      interactionNetworkId: 'another-uuid',
    })

    vi.mocked(createTreeLayout).mockClear()
    act(() => {
      useNetworkSummaryStore.setState({
        summaries: {
          [NETWORK_ID]: hcxSummary('https://other.ndex.org', 'another-uuid'),
        },
      } as any)
    })
    expect(createTreeLayout).toHaveBeenCalledTimes(1)
    expect(vi.mocked(createTreeLayout).mock.calls[0][0]).toMatchObject({
      interactionNetworkHostUrl: 'https://other.ndex.org',
    })
  })

  it('does not rebuild when the summary changes but its interaction network does not', () => {
    useNetworkSummaryStore.setState({
      summaries: { [NETWORK_ID]: hcxSummary() },
    } as any)
    renderPanel()
    vi.mocked(createTreeLayout).mockClear()

    act(() => {
      useNetworkSummaryStore.setState({
        summaries: { [NETWORK_ID]: { ...hcxSummary(), isModified: true } },
      } as any)
    })

    expect(createTreeLayout).not.toHaveBeenCalled()
  })

  it('builds when the primary view arrives after mount', () => {
    useViewModelStore.setState({ viewModels: {} } as any)
    useNetworkSummaryStore.setState({
      summaries: { [NETWORK_ID]: hcxSummary() },
    } as any)

    renderPanel()
    expect(createTreeLayout).not.toHaveBeenCalled()

    act(() => {
      useViewModelStore.setState({
        viewModels: { [NETWORK_ID]: [primaryView] },
      } as any)
    })

    expect(createTreeLayout).toHaveBeenCalledTimes(1)
  })

  // Building and drawing a large hierarchy keeps the main thread busy, and an
  // imported one was lost when the tab was reloaded meanwhile (#1141)
  it('builds a new hierarchy only once it is saved', async () => {
    useNetworkSummaryStore.setState({
      summaries: { [NETWORK_ID]: hcxSummary() },
    } as any)
    useNetworkStore.setState({ awaitingFirstSave: new Set([NETWORK_ID]) })
    let finishWrite = (): void => {}
    void trackWrite(
      new Promise<void>((resolve) => {
        finishWrite = resolve
      }),
    )

    renderPanel()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(createTreeLayout).not.toHaveBeenCalled()

    // It still shows the previous hierarchy, whose rings change the selection
    const svg = screen.getByTestId('circle-packing-svg')
    expect(getComputedStyle(svg).pointerEvents).toBe('none')

    await act(async () => finishWrite())
    expect(createTreeLayout).toHaveBeenCalledTimes(1)
    expect(getComputedStyle(svg).pointerEvents).not.toBe('none')
  })

  // NetworkTabs reuses the panel when switching directly between hierarchies
  it('builds the next hierarchy when both share an interaction network', () => {
    useTableStore.setState({
      tables: {
        [NETWORK_ID]: { nodeTable, edgeTable },
        [OTHER_NETWORK_ID]: { nodeTable, edgeTable },
      },
    } as any)
    useVisualStyleStore.setState({
      visualStyles: {
        [NETWORK_ID]: visualStyle,
        [OTHER_NETWORK_ID]: visualStyle,
      },
    } as any)
    useViewModelStore.setState({
      viewModels: {
        [NETWORK_ID]: [primaryView],
        [OTHER_NETWORK_ID]: [{ ...primaryView, id: OTHER_NETWORK_ID }],
      },
    } as any)
    useNetworkSummaryStore.setState({
      summaries: {
        [NETWORK_ID]: hcxSummary(),
        [OTHER_NETWORK_ID]: hcxSummary(undefined, undefined, OTHER_NETWORK_ID),
      },
    } as any)

    const { rerender } = render(panel())
    vi.mocked(createTreeLayout).mockClear()

    rerender(panel(otherNetwork))

    expect(createTreeLayout).toHaveBeenCalledTimes(1)
    expect(vi.mocked(createTreeLayout).mock.calls[0][0]).toMatchObject({
      network: otherNetwork,
      interactionNetworkId: INTERACTION_UUID,
    })
  })

  describe('when a build finishes late', () => {
    beforeEach(() => {
      useNetworkSummaryStore.setState({
        summaries: { [NETWORK_ID]: hcxSummary() },
      } as any)
    })

    const startTwoBuilds = () => {
      const builds = deferBuilds()
      const rendered = renderPanel()
      act(() => {
        useNetworkSummaryStore.setState({
          summaries: { [NETWORK_ID]: hcxSummary(undefined, 'another-uuid') },
        } as any)
      })
      expect(builds).toHaveLength(2)
      return { builds, ...rendered }
    }

    it('keeps the view model of the newer build', async () => {
      const { builds } = startTwoBuilds()

      await act(async () => {
        builds[1].resolve(hierarchyOf('newer'))
      })
      await act(async () => {
        builds[0].resolve(hierarchyOf('older'))
      })

      expect(registeredHierarchyRootId(NETWORK_ID)).toBe('newer')
    })

    it('ignores the failure of a superseded build', async () => {
      const { builds, queryByTestId } = startTwoBuilds()

      await act(async () => {
        builds[1].resolve(hierarchyOf('newer'))
      })
      await act(async () => {
        builds[0].reject(new Error('older build failed'))
      })

      expect(queryByTestId('circle-packing-unavailable')).toBeNull()
      expect(registeredHierarchyRootId(NETWORK_ID)).toBe('newer')
    })

    it('does not recreate the view of a network deleted meanwhile', async () => {
      const builds = deferBuilds()
      renderPanel()

      act(() => {
        useNetworkStore.setState({ networks: new Map() } as any)
        useViewModelStore.setState({ viewModels: {} } as any)
      })
      await act(async () => {
        builds[0].resolve(hierarchyOf('late'))
      })

      expect(
        useViewModelStore.getState().viewModels[NETWORK_ID],
      ).toBeUndefined()
    })
  })

  describe('initial expansion to the selected leaves', () => {
    const exclusiveSelect = vi.fn()

    beforeEach(() => {
      vi.useFakeTimers()
      exclusiveSelect.mockClear()
      useViewModelStore.setState({ exclusiveSelect } as any)
      useNetworkSummaryStore.setState({
        summaries: { [NETWORK_ID]: hcxSummary() },
      } as any)
    })

    afterEach(() => {
      act(() => {
        useSubNetworkStore.setState({ selectedHierarchyNodeNames: [] } as any)
      })
      vi.clearAllTimers()
      vi.useRealTimers()
    })

    it('waits for a view model that is still building', async () => {
      const builds = deferBuilds()
      render(panel(network, true))

      act(() => {
        useSubNetworkStore.setState({
          selectedHierarchyNodeNames: ['leaf'],
        } as any)
      })
      expect(exclusiveSelect).not.toHaveBeenCalled()

      await act(async () => {
        builds[0].resolve(hierarchyOf('root'))
      })

      expect(exclusiveSelect).toHaveBeenCalledTimes(1)
      expect(exclusiveSelect).toHaveBeenCalledWith(NETWORK_ID, ['root'], [])
    })

    it('waits for the view model when the selection is there before mount', async () => {
      const builds = deferBuilds()
      useSubNetworkStore.setState({
        selectedHierarchyNodeNames: ['leaf'],
      } as any)

      render(panel(network, true))
      expect(exclusiveSelect).not.toHaveBeenCalled()

      await act(async () => {
        builds[0].resolve(hierarchyOf('root'))
      })

      expect(exclusiveSelect).toHaveBeenCalledTimes(1)
      expect(exclusiveSelect).toHaveBeenCalledWith(NETWORK_ID, ['root'], [])
    })

    it('keeps waiting while hidden, and expands once shown again', async () => {
      const builds = deferBuilds()
      const { rerender } = render(panel(network, true))

      act(() => {
        useSubNetworkStore.setState({
          selectedHierarchyNodeNames: ['leaf'],
        } as any)
      })
      rerender(panel(network, false))
      await act(async () => {
        builds[0].resolve(hierarchyOf('root'))
      })
      expect(exclusiveSelect).not.toHaveBeenCalled()

      rerender(panel(network, true))

      expect(exclusiveSelect).toHaveBeenCalledTimes(1)
      expect(exclusiveSelect).toHaveBeenCalledWith(NETWORK_ID, ['root'], [])
    })

    it('forgets the wait when the selection is cleared first', async () => {
      const builds = deferBuilds()
      render(panel(network, true))

      act(() => {
        useSubNetworkStore.setState({
          selectedHierarchyNodeNames: ['leaf'],
        } as any)
      })
      act(() => {
        useSubNetworkStore.setState({ selectedHierarchyNodeNames: [] } as any)
      })
      await act(async () => {
        builds[0].resolve(hierarchyOf('root'))
      })
      expect(exclusiveSelect).not.toHaveBeenCalled()

      // A stale wait would have used up the one expansion by now
      act(() => {
        useSubNetworkStore.setState({
          selectedHierarchyNodeNames: ['leaf'],
        } as any)
      })
      expect(exclusiveSelect).toHaveBeenCalledTimes(1)
    })
  })

  // A link that selects a subsystem (`selectednodes`) zooms the Cell View to it
  // once, whether or not the link also selects a protein (#871).
  describe('zoom to a subsystem a link selects', () => {
    const focus = () => useSubNetworkStore.getState().cellViewFocus

    beforeEach(() => {
      vi.useFakeTimers()
      useViewModelStore.setState({ exclusiveSelect: vi.fn() } as any)
      useNetworkSummaryStore.setState({
        summaries: { [NETWORK_ID]: hcxSummary() },
      } as any)
      useViewModelStore.setState({
        viewModels: {
          [NETWORK_ID]: [{ ...primaryView, selectedNodes: ['root'] }],
        },
      } as any)
      useSubNetworkStore.getState().requestCellViewFocus({
        networkId: NETWORK_ID,
        subsystemId: 'root',
      })
    })

    afterEach(() => {
      useSubNetworkStore.getState().clearCellViewFocus()
      vi.clearAllTimers()
      vi.useRealTimers()
    })

    it('zooms once the view model is built', async () => {
      const builds = deferBuilds()
      render(panel(network, true))
      expect(focus()).toEqual({ networkId: NETWORK_ID, subsystemId: 'root' })

      await act(async () => {
        builds[0].resolve(hierarchyOf('root'))
      })

      expect(focus()).toBeNull()
    })

    it('cancels the delayed focus timer when the network changes before it fires', async () => {
      useNetworkStore.setState({
        networks: new Map([
          [NETWORK_ID, network],
          [OTHER_NETWORK_ID, otherNetwork],
        ]),
      } as any)
      useViewModelStore.setState({
        viewModels: {
          [NETWORK_ID]: [{ ...primaryView, selectedNodes: ['root'] }],
          [OTHER_NETWORK_ID]: [{ ...primaryView, id: OTHER_NETWORK_ID }],
        },
      } as any)
      useNetworkSummaryStore.setState({
        summaries: {
          [NETWORK_ID]: hcxSummary(),
          [OTHER_NETWORK_ID]: hcxSummary(
            undefined,
            undefined,
            OTHER_NETWORK_ID,
          ),
        },
      } as any)

      const builds = deferBuilds()
      const { rerender } = render(panel(network, true))
      await act(async () => {
        builds[0].resolve(hierarchyOf('root'))
      })
      expect(focus()).toBeNull()
      // Delayed focus timer is now pending (500 ms).
      const timersBeforeSwitch = vi.getTimerCount()
      expect(timersBeforeSwitch).toBeGreaterThan(0)

      // Switch to another hierarchy before the 500 ms timer fires.
      rerender(panel(otherNetwork, true))

      expect(vi.getTimerCount()).toBe(timersBeforeSwitch - 1)
    })

    it('waits while the Cell View is hidden', async () => {
      const builds = deferBuilds()
      const { rerender } = render(panel(network, false))
      await act(async () => {
        builds[0].resolve(hierarchyOf('root'))
      })
      expect(focus()).toEqual({ networkId: NETWORK_ID, subsystemId: 'root' })

      rerender(panel(network, true))

      expect(focus()).toBeNull()
    })

    it('waits until the subsystem is selected', async () => {
      useViewModelStore.setState({
        viewModels: { [NETWORK_ID]: [primaryView] },
      } as any)
      const builds = deferBuilds()
      render(panel(network, true))
      await act(async () => {
        builds[0].resolve(hierarchyOf('root'))
      })
      expect(focus()).toEqual({ networkId: NETWORK_ID, subsystemId: 'root' })

      act(() => {
        realExclusiveSelect(NETWORK_ID, ['root'], [])
      })

      expect(focus()).toBeNull()
    })

    it('ignores a focus request scoped to a different hierarchy and clears it on network switch', async () => {
      useTableStore.setState({
        tables: {
          [NETWORK_ID]: { nodeTable, edgeTable },
          [OTHER_NETWORK_ID]: { nodeTable, edgeTable },
        },
      } as any)
      useVisualStyleStore.setState({
        visualStyles: {
          [NETWORK_ID]: visualStyle,
          [OTHER_NETWORK_ID]: visualStyle,
        },
      } as any)
      useNetworkSummaryStore.setState({
        summaries: {
          [NETWORK_ID]: hcxSummary(),
          [OTHER_NETWORK_ID]: hcxSummary(),
        },
      } as any)
      useViewModelStore.setState({
        viewModels: {
          [OTHER_NETWORK_ID]: [
            {
              ...primaryView,
              id: OTHER_NETWORK_ID,
              viewId: `${OTHER_NETWORK_ID}-nodeLink-1`,
              selectedNodes: ['root'],
            },
          ],
        },
      } as any)
      const builds = deferBuilds()
      render(panel(otherNetwork, true))
      await act(async () => {
        builds[0].resolve(hierarchyOf('root'))
      })

      // Request belongs to NETWORK_ID, so OTHER_NETWORK_ID must not consume it
      expect(focus()).toEqual({ networkId: NETWORK_ID, subsystemId: 'root' })

      // Switching workspace currentNetworkId clears the stale request
      act(() => {
        useWorkspaceStore.getState().setCurrentNetworkId(OTHER_NETWORK_ID)
      })
      expect(focus()).toBeNull()
    })
  })
})

// The labels are drawn over the rings, and only the rings have a click handler.
// A label that catches the pointer swallows the click: the ring's handler never
// runs and the background handler ignores it. jsdom cannot hit-test, so this
// pins the property; hierarchy-cell-view.spec.ts clicks a label for real.
describe('CirclePackingPanel ring labels (#931)', () => {
  beforeEach(() => {
    seedStores()
    useNetworkSummaryStore.setState({
      summaries: { [NETWORK_ID]: hcxSummary() },
    } as any)
  })

  afterEach(() => {
    vi.mocked(createTreeLayout).mockImplementation(
      () => new Promise(() => {}) as any,
    )
  })

  const pointerEventsOf = (container: Element, selector: string): string[] => {
    const elements = [...container.querySelectorAll(selector)]
    expect(elements.length).toBeGreaterThan(0)
    return [...new Set(elements.map((e) => getComputedStyle(e).pointerEvents))]
  }

  const drawn = async () => {
    const builds = deferBuilds()
    const rendered = render(panel())
    await act(async () => {
      builds[0].resolve(hierarchyOf('root'))
    })
    return { builds, ...rendered }
  }

  /** A new visual style rebuilds the layout over the existing drawing */
  const rebuild = async (
    builds: ReturnType<typeof deferBuilds>,
  ): Promise<void> => {
    act(() => {
      useVisualStyleStore.setState({
        visualStyles: { [NETWORK_ID]: { ...visualStyle } },
      } as any)
    })
    expect(builds).toHaveLength(2)
    await act(async () => {
      builds[1].resolve(hierarchyOf('root'))
    })
  }

  it('lets the pointer through the labels to the rings', async () => {
    const { container } = await drawn()

    expect(pointerEventsOf(container, 'text, tspan')).toEqual(['none'])
    expect(pointerEventsOf(container, 'circle')).not.toContain('none')
  })

  it('still does after a rebuild over the same drawing', async () => {
    const { builds, container } = await drawn()

    await rebuild(builds)

    expect(pointerEventsOf(container, 'text, tspan')).toEqual(['none'])
  })

  it('still does when a rebuild has to recreate the label group', async () => {
    const { builds, container } = await drawn()
    container
      .querySelector('.circle-packing-wrapper > g:nth-child(2)')
      ?.remove()
    expect(container.querySelector('text')).toBeNull()

    await rebuild(builds)

    expect(pointerEventsOf(container, 'text, tspan')).toEqual(['none'])
  })
})

// A protein ring's `originalId` is its member id (366 in MuSIC), while the Sub
// Network Viewer names proteins. Selecting by id lost the border as soon as the
// viewer's names came back, so rings are selected by name everywhere.
describe('CirclePackingPanel protein ring selection (#931)', () => {
  const RED = CpDefaults.leafBorderColor
  const ORANGE = CpDefaults.selectedBorderColor
  const GREY = CpDefaults.borderColor

  // DR1 is a member of two subsystems. A subsystem is named DR1 as well.
  const ring = (
    id: string,
    parentId: string,
    member: number,
    name: string,
  ) => ({
    id,
    originalId: member,
    parentId,
    name,
    size: 1,
    members: [],
    isMember: true,
  })
  const subsystem = (id: string, parentId: string, name: string) => ({
    id,
    parentId,
    name,
    size: 1,
    members: [],
  })
  const sharedProtein = () =>
    d3Hierarchy
      .stratify<D3TreeNode>()([
        subsystem('root', '', 'Cell'),
        subsystem('A', 'root', 'Nucleoplasm'),
        ring('A-366', 'A', 366, 'DR1'),
        ring('A-367', 'A', 367, 'TAF11'),
        subsystem('B', 'root', 'Cytoplasm'),
        ring('B-366', 'B', 366, 'DR1'),
        subsystem('C', 'root', 'DR1'),
        ring('C-368', 'C', 368, 'MYC'),
      ] as unknown as D3TreeNode[])
      .sum(() => 1)

  const circleOf = (container: Element, id: string): SVGCircleElement => {
    const circle = [...container.querySelectorAll('circle')].find(
      (element) =>
        (element as unknown as { __data__: { data: D3TreeNode } }).__data__.data
          .id === id,
    )
    if (circle === undefined) throw new Error(`No ring ${id}`)
    return circle
  }

  const strokes = (container: Element): Record<string, string | null> =>
    Object.fromEntries(
      ['A', 'A-366', 'A-367', 'B', 'B-366', 'C', 'C-368'].map((id) => [
        id,
        circleOf(container, id).getAttribute('stroke'),
      ]),
    )

  const click = (container: Element, id: string): void => {
    act(() => {
      circleOf(container, id).dispatchEvent(
        new MouseEvent('click', { bubbles: true }),
      )
    })
  }

  const echo = (names: string[]): void => {
    act(() => {
      useSubNetworkStore.getState().setSelectedHierarchyNodes(names)
    })
  }

  const drawn = async (root = sharedProtein()): Promise<Element> => {
    const builds = deferBuilds()
    const { container } = render(panel())
    await act(async () => {
      builds[0].resolve(root)
    })
    return container
  }

  beforeEach(() => {
    seedStores()
    useViewModelStore.setState({ exclusiveSelect: realExclusiveSelect } as any)
    useNetworkSummaryStore.setState({
      summaries: { [NETWORK_ID]: hcxSummary() },
    } as any)
    useSubNetworkStore.setState({
      selectedNodes: [],
      selectedHierarchyNodeNames: [],
    } as any)
  })

  afterEach(() => {
    cleanup()
    vi.mocked(createTreeLayout).mockImplementation(
      () => new Promise(() => {}) as any,
    )
  })

  it('outlines every ring of the clicked protein, and its parent', async () => {
    const container = await drawn()

    click(container, 'A-366')

    expect(strokes(container)).toEqual({
      A: ORANGE,
      'A-366': RED,
      'A-367': GREY,
      B: GREY,
      'B-366': RED,
      C: GREY,
      'C-368': GREY,
    })
  })

  it('names the protein for the Sub Network Viewer', async () => {
    const container = await drawn()

    click(container, 'A-366')

    expect(useSubNetworkStore.getState().selectedNodes).toEqual(['DR1'])
  })

  it('keeps the outline when the viewer names the same protein', async () => {
    const container = await drawn()
    click(container, 'A-366')

    echo(['DR1'])

    expect(strokes(container)['A-366']).toBe(RED)
    expect(strokes(container)['B-366']).toBe(RED)
  })

  it('outlines a protein selected in the viewer, by name', async () => {
    const container = await drawn()

    echo(['TAF11'])

    expect(strokes(container)['A-367']).toBe(RED)
    expect(strokes(container)['A-366']).toBe(GREY)
  })

  it('clears the outline when the viewer selection is cleared', async () => {
    const container = await drawn()
    click(container, 'A-366')
    echo(['DR1'])

    echo([])

    expect(strokes(container)['A-366']).toBe(GREY)
  })

  it('does not take a subsystem for a protein of the same name', async () => {
    const container = await drawn()

    echo(['DR1'])

    expect(strokes(container).C).toBe(GREY)
  })

  it('names the subnetwork a click is for', async () => {
    const container = await drawn()
    const target = () => useSubNetworkStore.getState().selectedNodesTarget

    click(container, 'A-366')
    expect(target()).toBe(`${NETWORK_ID}_A`)

    click(container, 'B')
    expect(target()).toBe(`${NETWORK_ID}_B`)

    // The background selects no subsystem, so nothing can receive the click
    act(() => {
      container
        .querySelector('[data-testid="circle-packing-svg"]')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(target()).toBeNull()
  })

  // The Cell View stays mounted while the viewer comes and goes, so it is the one
  // that can notice a click going stale. With the viewer on another tab, nothing
  // else would, and coming back would apply the old click.
  describe('a click waiting for its subnetwork', () => {
    const target = () => useSubNetworkStore.getState().selectedNodesTarget
    const select = (...nodeIds: string[]): void => {
      act(() => {
        useViewModelStore.getState().exclusiveSelect(NETWORK_ID, nodeIds, [])
      })
    }

    it('survives while its subsystem stays selected', async () => {
      const container = await drawn()
      click(container, 'A-366')

      select('A', 'B')

      expect(target()).toBe(`${NETWORK_ID}_A`)
    })

    it('is forgotten when another subsystem is selected', async () => {
      const container = await drawn()
      click(container, 'A-366')

      select('B')

      expect(target()).toBeNull()
    })

    it('stays forgotten when its subsystem is selected again', async () => {
      const container = await drawn()
      click(container, 'A-366')

      select('B')
      select('A')

      expect(target()).toBeNull()
    })

    it('is forgotten when the selection is cleared', async () => {
      const container = await drawn()
      click(container, 'A-366')

      select()

      expect(target()).toBeNull()
    })

    it('is forgotten when the view moves to another network', async () => {
      const builds = deferBuilds()
      const { container, rerender } = render(panel())
      await act(async () => {
        builds[0].resolve(sharedProtein())
      })
      click(container, 'A-366')

      rerender(panel(otherNetwork))

      expect(target()).toBeNull()
    })

    it('keeps a pending urlSelection while the circle packing view is absent and clears it only when selection excludes its subsystem', async () => {
      const builds = deferBuilds()
      useViewModelStore.getState().exclusiveSelect(NETWORK_ID, ['A'], [])
      useSubNetworkStore.getState().requestUrlSelection({
        subNetworkId: `${NETWORK_ID}_A`,
        nodeIds: ['n1'],
        edgeIds: [],
      })

      render(panel())

      // Circle packing view has not been built yet, so selectedNodes is not authoritative
      expect(useSubNetworkStore.getState().urlSelection).toEqual({
        subNetworkId: `${NETWORK_ID}_A`,
        nodeIds: ['n1'],
        edgeIds: [],
      })

      // Once built, the view inherits selectedNodes ['A'], so urlSelection stays pending
      await act(async () => {
        builds[0].resolve(sharedProtein())
      })
      expect(useSubNetworkStore.getState().urlSelection).toEqual({
        subNetworkId: `${NETWORK_ID}_A`,
        nodeIds: ['n1'],
        edgeIds: [],
      })

      // Genuine deselection clears urlSelection
      select()
      expect(useSubNetworkStore.getState().urlSelection).toBeNull()
    })

    it('clears a pending urlSelection once the circle packing view arrives without its subsystem selected', async () => {
      const builds = deferBuilds()
      useSubNetworkStore.getState().requestUrlSelection({
        subNetworkId: `${NETWORK_ID}_A`,
        nodeIds: ['n1'],
        edgeIds: [],
      })

      render(panel())
      expect(useSubNetworkStore.getState().urlSelection).not.toBeNull()

      await act(async () => {
        builds[0].resolve(sharedProtein())
      })
      expect(useSubNetworkStore.getState().urlSelection).toBeNull()
    })
  })

  // Protein names and node ids are both free text here: a failed name lookup
  // leaves a ring named with its numeric member id
  describe('a protein named like a subsystem with no members', () => {
    const withEmptySubsystem = () =>
      d3Hierarchy
        .stratify<D3TreeNode>()([
          subsystem('root', '', 'Cell'),
          subsystem('A', 'root', 'Complex'),
          ring('A-7', 'A', 7, '7'),
          subsystem('B', 'root', 'Other'),
          subsystem('7', 'B', 'Empty'),
          ring('B-8', 'B', 8, 'X'),
        ] as unknown as D3TreeNode[])
        .sum(() => 1)

    const strokeOf = (container: Element, id: string): string | null =>
      circleOf(container, id).getAttribute('stroke')

    it('does not outline the subsystem when the protein is clicked', async () => {
      const container = await drawn(withEmptySubsystem())

      click(container, 'A-7')

      expect(strokeOf(container, 'A-7')).toBe(RED)
      expect(strokeOf(container, '7')).toBe(GREY)
    })

    it('does not outline the subsystem when the viewer names the protein', async () => {
      const container = await drawn(withEmptySubsystem())

      echo(['7'])

      expect(strokeOf(container, 'A-7')).toBe(RED)
      expect(strokeOf(container, '7')).toBe(GREY)
    })

    it('does not outline the protein when the subsystem is clicked', async () => {
      const container = await drawn(withEmptySubsystem())

      click(container, '7')

      expect(strokeOf(container, '7')).toBe(RED)
      expect(strokeOf(container, 'A-7')).toBe(GREY)
    })
  })

  // A subsystem with several parents is drawn once per path. Its first drawing
  // has the node id, and the others are copies with an `originalId`.
  describe('inside a subsystem drawn more than once', () => {
    const withCopy = () =>
      d3Hierarchy
        .stratify<D3TreeNode>()([
          subsystem('root', '', 'Cell'),
          subsystem('P1', 'root', 'Parent 1'),
          subsystem('P2', 'root', 'Parent 2'),
          subsystem('A', 'P1', 'Complex'),
          ring('A-366', 'A', 366, 'RPL19'),
          { ...subsystem('A-2d', 'P2', 'Complex'), originalId: 'A' },
          ring('A-2d-366', 'A-2d', 366, 'RPL19'),
        ] as unknown as D3TreeNode[])
        .sum(() => 1)

    const hierarchySelection = (): string[] =>
      useViewModelStore.getState().viewModels[NETWORK_ID][0].selectedNodes

    const strokeOf = (container: Element, id: string): string | null =>
      circleOf(container, id).getAttribute('stroke')

    const drawings = (container: Element): (string | null)[] => [
      strokeOf(container, 'A'),
      strokeOf(container, 'A-2d'),
    ]

    it('outlines every drawing for a ring clicked in a copy', async () => {
      const container = await drawn(withCopy())

      click(container, 'A-2d-366')

      expect(drawings(container)).toEqual([ORANGE, ORANGE])
      expect(strokeOf(container, 'A-2d-366')).toBe(RED)
      expect(strokeOf(container, 'A-366')).toBe(RED)
    })

    it('outlines every drawing for a ring clicked in the first one', async () => {
      const container = await drawn(withCopy())

      click(container, 'A-366')

      expect(drawings(container)).toEqual([ORANGE, ORANGE])
    })

    it('outlines every drawing when a copy itself is clicked', async () => {
      const container = await drawn(withCopy())

      click(container, 'A-2d')

      expect(drawings(container)).toEqual([ORANGE, ORANGE])
    })

    it('outlines every drawing of a subsystem selected elsewhere', async () => {
      const container = await drawn(withCopy())

      act(() => {
        useViewModelStore.getState().exclusiveSelect(NETWORK_ID, ['A'], [])
      })

      expect(drawings(container)).toEqual([ORANGE, ORANGE])
    })

    // A copy has no table row, so its id would count as a selected node with
    // nothing behind it
    it.each(['A-2d-366', 'A-366', 'A-2d', 'A'])(
      'selects only the node itself for a click on %s',
      async (id) => {
        const container = await drawn(withCopy())

        click(container, id)

        expect(hierarchySelection()).toEqual(['A'])
      },
    )

    it('keeps every drawing outlined after a rebuild', async () => {
      const builds = deferBuilds()
      const { container } = render(panel())
      await act(async () => {
        builds[0].resolve(withCopy())
      })
      click(container, 'A-2d-366')

      act(() => {
        useVisualStyleStore.setState({
          visualStyles: { [NETWORK_ID]: { ...visualStyle } },
        } as any)
      })
      expect(builds).toHaveLength(2)
      await act(async () => {
        builds[1].resolve(withCopy())
      })

      expect(drawings(container)).toEqual([ORANGE, ORANGE])
    })

    // A protein ring's `originalId` is a member id, not a hierarchy node
    it('does not take a member id for the selected subsystem', async () => {
      const container = await drawn(
        d3Hierarchy
          .stratify<D3TreeNode>()([
            subsystem('root', '', 'Cell'),
            subsystem('A', 'root', 'Complex'),
            ring('A-x', 'A', 1, 'X'),
            subsystem('B', 'root', 'Other'),
            {
              ...ring('B-A', 'B', 1, 'Y'),
              originalId: 'A',
            },
          ] as unknown as D3TreeNode[])
          .sum(() => 1),
      )

      act(() => {
        useViewModelStore.getState().exclusiveSelect(NETWORK_ID, ['A'], [])
      })

      expect(strokeOf(container, 'B-A')).toBe(GREY)
    })
  })

  it('clears the outline when a subsystem ring is clicked', async () => {
    const container = await drawn()
    click(container, 'A-366')

    click(container, 'B')

    expect(strokes(container)['A-366']).toBe(GREY)
    expect(strokes(container).B).toBe(ORANGE)
  })

  describe('when the view is drawn again (#942)', () => {
    const widthOf = (container: Element, id: string): string | null =>
      circleOf(container, id).getAttribute('stroke-width')

    // A rebuild keeps the selection: ViewModelStore.add carries over the same
    // selectedNodes array, so nothing about the selection changes
    const changeVisualStyle = async (
      builds: ReturnType<typeof deferBuilds>,
    ): Promise<void> => {
      const nextBuild = builds.length
      act(() => {
        useVisualStyleStore.setState({
          visualStyles: { [NETWORK_ID]: { ...visualStyle } },
        } as any)
      })
      expect(builds).toHaveLength(nextBuild + 1)
      await act(async () => {
        builds[nextBuild].resolve(sharedProtein())
      })
    }

    it('keeps a clicked protein outlined after a visual style change', async () => {
      const builds = deferBuilds()
      const { container } = render(panel())
      await act(async () => {
        builds[0].resolve(sharedProtein())
      })
      click(container, 'A-366')

      await changeVisualStyle(builds)

      expect(strokes(container)).toEqual({
        A: ORANGE,
        'A-366': RED,
        'A-367': GREY,
        B: GREY,
        'B-366': RED,
        C: GREY,
        'C-368': GREY,
      })
      expect(widthOf(container, 'A-366')).toBe(
        String(CpDefaults.borderWidthHover),
      )
      expect(widthOf(container, 'A-367')).toBe(String(CpDefaults.borderWidth))
    })

    it('keeps a protein named by the viewer outlined after a visual style change', async () => {
      const builds = deferBuilds()
      const { container } = render(panel())
      await act(async () => {
        builds[0].resolve(sharedProtein())
      })
      echo(['TAF11'])

      await changeVisualStyle(builds)

      expect(strokes(container)['A-367']).toBe(RED)
    })

    it('keeps a search match outlined after a visual style change', async () => {
      const builds = deferBuilds()
      const { container } = render(panel())
      await act(async () => {
        builds[0].resolve(sharedProtein())
      })
      act(() => {
        useViewModelStore.getState().exclusiveSelect(NETWORK_ID, ['A'], [])
        useFilterStore.getState().setLastSearch({
          id: 1,
          networkId: NETWORK_ID,
          query: 'TAF11',
          options: { exact: false, operator: 'OR' },
          nodeIds: ['A'],
        } as SearchRun)
      })
      expect(strokes(container)['A-367']).toBe(RED)

      await changeVisualStyle(builds)

      expect(strokes(container)['A-367']).toBe(RED)
      expect(strokes(container)['A-366']).toBe(GREY)
    })

    it('does not bring back an outline cleared before the change', async () => {
      const builds = deferBuilds()
      const { container } = render(panel())
      await act(async () => {
        builds[0].resolve(sharedProtein())
      })
      click(container, 'A-366')
      click(container, 'B')

      await changeVisualStyle(builds)

      expect(strokes(container)).toEqual({
        A: GREY,
        'A-366': GREY,
        'A-367': GREY,
        B: ORANGE,
        'B-366': GREY,
        C: GREY,
        'C-368': GREY,
      })
    })

    // The view model may still be building when the viewer names a protein
    it('outlines a protein the viewer named before the first drawing', async () => {
      const builds = deferBuilds()
      const { container } = render(panel())
      echo(['DR1'])

      await act(async () => {
        builds[0].resolve(sharedProtein())
      })

      expect(strokes(container)['A-366']).toBe(RED)
      expect(strokes(container)['B-366']).toBe(RED)
    })

    // NetworkTabs reuses the panel between hierarchies, and a protein can be
    // a member of both. The click was on a ring of the other hierarchy.
    it('does not take a clicked protein along to another hierarchy', async () => {
      const builds = deferBuilds()
      const otherId = OTHER_NETWORK_ID
      useTableStore.setState({
        tables: {
          [NETWORK_ID]: { nodeTable, edgeTable },
          [otherId]: { nodeTable, edgeTable },
        },
      } as any)
      useVisualStyleStore.setState({
        visualStyles: { [NETWORK_ID]: visualStyle, [otherId]: visualStyle },
      } as any)
      useViewModelStore.setState({
        viewModels: {
          [NETWORK_ID]: [primaryView],
          [otherId]: [{ ...primaryView, id: otherId }],
        },
      } as any)
      useNetworkSummaryStore.setState({
        summaries: {
          [NETWORK_ID]: hcxSummary(),
          [otherId]: hcxSummary(undefined, INTERACTION_UUID, otherId),
        },
      } as any)
      const { container, rerender } = render(panel())
      await act(async () => {
        builds[0].resolve(sharedProtein())
      })
      click(container, 'A-366')

      rerender(panel(otherNetwork))
      await act(async () => {
        builds[builds.length - 1].resolve(sharedProtein())
      })

      expect(strokes(container)['A-366']).toBe(GREY)
      expect(strokes(container)['B-366']).toBe(GREY)
    })
  })
})

// NetworkTabs reports the size of the box the renderers live in, and that box
// can be 0 x 0 or mid-layout when the panel mounts after a reload. The first
// layout has to wait for the real size. Later sizes must not touch a drawn
// layout: a pane being resized is useCenterAnchoredZoom's business.
describe('CirclePackingPanel box size (#935)', () => {
  const sized = (size: { w: number; h: number }, visible = false) => (
    <CirclePackingPanel
      rendererId="circlePacking"
      network={network}
      initialSize={size}
      visible={visible}
    />
  )

  const packedSize = (): { w: number; h: number } | undefined => {
    const view = useViewModelStore
      .getState()
      .viewModels[NETWORK_ID]?.find((v) => v.type === CirclePackingType) as
      | CirclePackingView
      | undefined
    const root = view?.hierarchy as
      | d3Hierarchy.HierarchyCircularNode<D3TreeNode>
      | undefined
    return root === undefined ? undefined : { w: root.x * 2, h: root.y * 2 }
  }

  beforeEach(() => {
    seedStores()
    useNetworkSummaryStore.setState({
      summaries: { [NETWORK_ID]: hcxSummary() },
    } as any)
  })

  afterEach(() => {
    vi.mocked(createTreeLayout).mockImplementation(
      () => new Promise(() => {}) as any,
    )
  })

  it('waits for a box that is 0 x 0 at mount, then builds at its size', async () => {
    const builds = deferBuilds()
    const { rerender } = render(sized({ w: 0, h: 0 }))
    expect(createTreeLayout).not.toHaveBeenCalled()

    rerender(sized({ w: 422, h: 699 }))

    expect(createTreeLayout).toHaveBeenCalledTimes(1)
    await act(async () => {
      builds[0].resolve(hierarchyOf('root'))
    })
    expect(packedSize()).toEqual({ w: 422, h: 699 })
  })

  // Allotment keeps a pane at its 30 px minimum until it has laid the panes
  // out. A layout packed into that stays 30 px wide for good.
  it('does not build for a pane that is still being laid out', async () => {
    const builds = deferBuilds()
    const { rerender } = render(sized({ w: 30, h: 658 }))
    expect(createTreeLayout).not.toHaveBeenCalled()

    rerender(sized({ w: 422, h: 699 }))

    expect(createTreeLayout).toHaveBeenCalledTimes(1)
    await act(async () => {
      builds[0].resolve(hierarchyOf('root'))
    })
    expect(packedSize()).toEqual({ w: 422, h: 699 })
  })

  it('uses the latest size when the first build has to wait for more', async () => {
    const builds = deferBuilds()
    useNetworkSummaryStore.setState({ summaries: {} } as any)
    const { rerender } = render(sized({ w: 422, h: 699 }))
    rerender(sized({ w: 500, h: 699 }))

    act(() => {
      useNetworkSummaryStore.setState({
        summaries: { [NETWORK_ID]: hcxSummary() },
      } as any)
    })

    expect(builds).toHaveLength(1)
    await act(async () => {
      builds[0].resolve(hierarchyOf('root'))
    })
    expect(packedSize()).toEqual({ w: 500, h: 699 })
  })

  it('does not rebuild when the box is resized afterwards', async () => {
    const builds = deferBuilds()
    const { rerender } = render(sized({ w: 422, h: 699 }))
    await act(async () => {
      builds[0].resolve(hierarchyOf('root'))
    })

    rerender(sized({ w: 500, h: 600 }))

    expect(createTreeLayout).toHaveBeenCalledTimes(1)
    expect(packedSize()).toEqual({ w: 422, h: 699 })
  })

  describe('fitting', () => {
    const getBBox = vi.fn(() => ({ x: 0, y: 0, width: 100, height: 100 }))

    beforeEach(() => {
      getBBox.mockClear()
      // jsdom does no layout: give the SVG a box and the drawing a bounding box
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
        width: 422,
        height: 699,
      } as DOMRect)
      ;(SVGElement.prototype as any).getBBox = getBBox
      // d3 zoom's default extent reads these SVG lengths, which jsdom lacks
      for (const [name, value] of [
        ['width', 422],
        ['height', 699],
      ] as const) {
        Object.defineProperty(SVGSVGElement.prototype, name, {
          configurable: true,
          value: { baseVal: { value } },
        })
      }
    })

    afterEach(() => {
      vi.restoreAllMocks()
      delete (SVGElement.prototype as any).getBBox
      delete (SVGSVGElement.prototype as any).width
      delete (SVGSVGElement.prototype as any).height
    })

    const drawn = async () => {
      const builds = deferBuilds()
      const rendered = render(sized({ w: 422, h: 699 }, true))
      await act(async () => {
        builds[0].resolve(hierarchyOf('root'))
      })
      expect(getBBox).toHaveBeenCalled()
      getBBox.mockClear()
      return rendered
    }

    // A fit on every size would throw away the user's zoom and pan each time a
    // pane moves.
    it('does not fit again when the box is resized afterwards', async () => {
      const { rerender } = await drawn()

      rerender(sized({ w: 500, h: 600 }, true))

      expect(getBBox).not.toHaveBeenCalled()
    })

    it('fits again when the box comes back from being laid out', async () => {
      const { rerender } = await drawn()

      rerender(sized({ w: 30, h: 658 }, true))
      expect(getBBox).not.toHaveBeenCalled()
      rerender(sized({ w: 422, h: 699 }, true))

      expect(getBBox).toHaveBeenCalled()
    })
  })
})

/** root > subsystem `s1` > gene `g1`, as the Cell View draws them */
const threeLevels = (): d3Hierarchy.HierarchyNode<D3TreeNode> =>
  d3Hierarchy
    .stratify<D3TreeNode>()([
      { id: 'root', parentId: '', name: 'root', size: 1, members: ['g1'] },
      { id: 's1', parentId: 'root', name: 'S1', size: 1, members: ['g1'] },
      {
        id: 's1-g1',
        originalId: 'g1',
        parentId: 's1',
        name: 'g1',
        size: 1,
        members: [],
        isMember: true,
      },
    ] as unknown as D3TreeNode[])
    .sum(() => 1)

const circleOf = (container: Element, id: string): SVGCircleElement => {
  const circle = [...container.querySelectorAll('circle')].find(
    (c) => (c as any).__data__?.data.id === id,
  )
  expect(circle).toBeDefined()
  return circle as SVGCircleElement
}

// Resting on a circle downloads the network its click would open. The root
// holds every gene and the pointer crosses it on the way to any circle; a
// gene opens its parent, already prefetched on the way in.
describe('CirclePackingPanel hover prefetch', () => {
  beforeEach(() => {
    seedStores()
    hoverSubsystem.mockClear()
    useNetworkSummaryStore.setState({
      summaries: { [NETWORK_ID]: hcxSummary() },
    } as any)
  })

  afterEach(() => {
    vi.mocked(createTreeLayout).mockImplementation(
      () => new Promise(() => {}) as any,
    )
  })

  const drawn = async () => {
    const builds = deferBuilds()
    const rendered = render(panel())
    await act(async () => {
      builds[0].resolve(threeLevels())
    })
    return rendered
  }

  const enter = (circle: Element): void => {
    act(() => {
      circle.dispatchEvent(new MouseEvent('mouseenter'))
    })
  }

  it('prefetches a subsystem', async () => {
    const { container } = await drawn()

    enter(circleOf(container, 's1'))

    expect(hoverSubsystem).toHaveBeenLastCalledWith('s1')
  })

  it('cancels it for the root and for a gene', async () => {
    const { container } = await drawn()

    enter(circleOf(container, 's1'))
    enter(circleOf(container, 'root'))
    expect(hoverSubsystem).toHaveBeenLastCalledWith(undefined)

    enter(circleOf(container, 's1'))
    enter(circleOf(container, 's1-g1'))
    expect(hoverSubsystem).toHaveBeenLastCalledWith(undefined)
  })
})

// Every zoom frame runs the zoom handler. Restyling every circle and label on
// each was the Cell View's zoom cost; the shown depth changes far less often.
describe('CirclePackingPanel zoom restyle', () => {
  const W = 422
  const H = 699
  let box = { x: 0, y: 0, width: W, height: H }
  let displayWrites = 0

  beforeEach(() => {
    seedStores()
    useNetworkSummaryStore.setState({
      summaries: { [NETWORK_ID]: hcxSummary() },
    } as any)
    // The fit below must be this panel's, not one an earlier test registered
    useRendererFunctionStore.setState(
      useRendererFunctionStore.getInitialState(),
      true,
    )
    box = { x: 0, y: 0, width: W, height: H }
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      width: W,
      height: H,
    } as DOMRect)
    ;(SVGElement.prototype as any).getBBox = () => box
    for (const [name, value] of [
      ['width', W],
      ['height', H],
    ] as const) {
      Object.defineProperty(SVGSVGElement.prototype, name, {
        configurable: true,
        value: { baseVal: { value } },
      })
    }
    const setProperty = CSSStyleDeclaration.prototype.setProperty
    vi.spyOn(CSSStyleDeclaration.prototype, 'setProperty').mockImplementation(
      function (this: CSSStyleDeclaration, name, ...rest) {
        if (name === 'display') displayWrites += 1
        return setProperty.call(this, name, ...rest)
      },
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
    delete (SVGElement.prototype as any).getBBox
    delete (SVGSVGElement.prototype as any).width
    delete (SVGSVGElement.prototype as any).height
    document.querySelector('#other-svg')?.remove()
    vi.mocked(createTreeLayout).mockImplementation(
      () => new Promise(() => {}) as any,
    )
  })

  const drawn = async () => {
    const builds = deferBuilds()
    const rendered = render(
      <CirclePackingPanel
        rendererId="circlePacking"
        network={network}
        initialSize={{ w: W, h: H }}
        visible={true}
      />,
    )
    await act(async () => {
      builds[0].resolve(threeLevels())
    })
    return rendered
  }

  /** Fit the drawing at scale `k`: one zoom frame */
  const zoomTo = (k: number): void => {
    box = { x: 0, y: 0, width: W / k, height: H / k }
    const fit = useRendererFunctionStore
      .getState()
      .getFunction('circlePacking', 'fit')
    expect(fit).toBeDefined()
    act(() => {
      fit!()
    })
  }

  it('restyles once per depth, not once per zoom frame', async () => {
    await drawn()
    zoomTo(1)

    displayWrites = 0
    zoomTo(1.2)
    const perRestyle = displayWrites
    expect(perRestyle).toBeGreaterThan(0)

    // Depth 2 for every step
    zoomTo(1.4)
    zoomTo(1.7)
    zoomTo(1.9)
    expect(displayWrites).toBe(perRestyle)

    zoomTo(2.5)
    expect(displayWrites).toBe(2 * perRestyle)
  })

  it('restyles only the circles and labels of its own SVG', async () => {
    const other = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    other.id = 'other-svg'
    other.innerHTML = '<circle></circle><text></text>'
    document.body.appendChild(other)
    await drawn()

    zoomTo(1.2)
    zoomTo(2.5)

    for (const element of other.children) {
      expect((element as SVGElement).style.display).toBe('')
    }
  })
})
