import {
  act,
  cleanup,
  render,
  type RenderResult,
  screen,
  waitFor,
} from '@testing-library/react'
import cytoscape, { type Core } from 'cytoscape'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

import { viewportApi } from '@/app-api/core/viewportApi'
import { AppCodes } from '@/app-api/types/ApiResult'
import { AppConfigContext, defaultAppConfig } from '@/AppConfigContext'
import { putNetworkToDb } from '@/data/db'
import { useAnnotationStore } from '@/data/hooks/stores/AnnotationStore'
import { useMessageStore } from '@/data/hooks/stores/MessageStore'
import { useNetworkStore } from '@/data/hooks/stores/NetworkStore'
import { flushPendingWrites } from '@/data/hooks/stores/persistenceScheduler'
import { useRendererFunctionStore } from '@/data/hooks/stores/RendererFunctionStore'
import { useRendererStore } from '@/data/hooks/stores/RendererStore'
import { useTableStore } from '@/data/hooks/stores/TableStore'
import { useUiStateStore } from '@/data/hooks/stores/UiStateStore'
import { useViewModelStore } from '@/data/hooks/stores/ViewModelStore'
import { useVisualStyleStore } from '@/data/hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import { MAX_FIRST_SAVE_WAIT_MS } from '@/data/hooks/useFirstSave'
import { IdType } from '@/models/IdType'
import NetworkFn, { Network } from '@/models/NetworkModel'
import { Column } from '@/models/TableModel'
import { createTable } from '@/models/TableModel/impl/inMemoryTable'
import { createViewModel } from '@/models/ViewModel/impl/viewModelImpl'
import VisualStyleFn, {
  MappingFunctionType,
  VisualPropertyName,
} from '@/models/VisualStyleModel'
import { CyjsRenderer } from './CyjsRenderer'
import { resetWebglAvailabilityForTests } from './cyjsWebgl'

// #861: renderNetwork's "already on screen" check never matched, so every
// style or table change removed and re-added every element on top of the
// incremental update in onStyleModelUpdate. Each of those renders also closed
// onStyleModelUpdate's write-back for one second, so a change made inside that
// window reached the canvas but never ViewModelStore. Topology changes are now
// detected with NetworkStore.topologyVersions rather than element counts, which
// missed a replacement of as many elements as were removed.
//
// This mounts the real renderer. jsdom has no canvas, so every Cytoscape.js
// instance is created headless; the instance the renderer creates for its
// container is captured to inspect what it shows. Assertions compare plain
// values: a failing matcher would try to print a Cytoscape.js collection,
// which references the whole instance and exhausts the heap.

const created = vi.hoisted(() => ({
  instances: [] as Core[],
  options: [] as Record<string, unknown>[],
  /** Options of every WebGL construction that threw */
  failed: [] as Record<string, unknown>[],
}))
/** Instances whose WebGL context was released, and whether still alive. */
const released = vi.hoisted(() => ({ alive: [] as boolean[] }))
/** When set, constructing a WebGL instance throws, as without WebGL 2. */
const webglFails = vi.hoisted(() => ({ current: false }))
/** The context-loss callback of every WebGL instance created. */
const contextLoss = vi.hoisted(() => ({ callbacks: [] as (() => void)[] }))
const cancelPendingFit = vi.hoisted(() => vi.fn())
/** Every list handed to the annotation layers, in order. */
const painted = vi.hoisted(() => ({ lists: [] as unknown[][] }))
/** What the annotation layers report as the box around their annotations. */
const annotationBox = vi.hoisted(() => ({
  current: undefined as
    | { x: number; y: number; width: number; height: number }
    | undefined,
}))

vi.mock('cytoscape', async (importOriginal) => {
  // `export =` module: its namespace's `default` is the factory itself.
  const actual = await importOriginal<{
    default: (options: Record<string, unknown>) => Core
  }>()
  const real = actual.default
  const headless = (options: Record<string, unknown> = {}, ...rest: any[]) => {
    // Extension lookups, e.g. cytoscape('renderer', 'canvas')
    if (typeof options === 'string') {
      return (real as any)(options, ...rest)
    }
    if (options.webgl === true && webglFails.current) {
      created.failed.push(options)
      throw new Error('Could not create canvas of type webgl2')
    }
    const cy = real({
      ...options,
      container: undefined,
      headless: true,
      styleEnabled: true,
    })
    if (options.container !== undefined) {
      created.instances.push(cy)
      created.options.push(options)
    }
    return cy
  }
  Object.assign(headless, real)
  return { ...actual, default: headless }
})

vi.mock('./cyjsWebgl', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./cyjsWebgl')>()),
  releaseWebglContext: (cy: Core) => released.alive.push(!cy.destroyed()),
  watchWebglContextLoss: (_cy: Core, onLost: () => void) =>
    contextLoss.callbacks.push(onLost),
}))

// jsdom has no WebGL. The probe sees a WebGL 2 context unless a test removes
// it; the instances themselves are headless and never ask for one.
const webgl2Context = vi.hoisted(() => ({ supported: true, requests: 0 }))
const originalGetContext = HTMLCanvasElement.prototype.getContext
HTMLCanvasElement.prototype.getContext = function (
  this: HTMLCanvasElement,
  type: string,
  ...rest: unknown[]
) {
  if (type === 'webgl2') {
    webgl2Context.requests += 1
    return webgl2Context.supported ? { getExtension: () => null } : null
  }
  return (originalGetContext as any).call(this, type, ...rest)
} as any

// Canvas-backed extensions and the resize observer have nothing to work on in
// jsdom.
vi.mock('./registerCyExtensions', () => ({ registerCyExtensions: () => {} }))
vi.mock(
  '../../ToolBar/DataMenu/ExportNetworkToImage/registerCyImageExportExtensions',
  () => ({ registerExportExtensions: () => {} }),
)
vi.mock('./annotations/annotationLayers', () => ({
  createAnnotationLayers: () => ({
    attach: () => {},
    setAnnotations: (list: unknown[]) => painted.lists.push(list),
    setBackgroundColor: () => {},
    redraw: () => {},
    dispose: () => {},
    // No annotations unless a test sets them
    bounds: () => annotationBox.current,
  }),
}))
vi.mock('./useCenterAnchoredResize', () => ({
  useCenterAnchoredResize: () => {},
  panReferenceSize: () => null,
  setPanReferenceSize: () => {},
  cancelPendingFit,
  recordFit: () => false,
  hasPendingFit: () => false,
}))
vi.mock('./useNodeGraphicsSync', () => ({
  useNodeGraphicsSync: () => undefined,
}))

vi.mock('@/data/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/data/db')>()
  return {
    ...actual,
    putNetworkToDb: vi.fn().mockResolvedValue(undefined),
    putTablesToDb: vi.fn().mockResolvedValue(undefined),
    putVisualStyleToDb: vi.fn().mockResolvedValue(undefined),
    putNetworkViewsToDb: vi.fn().mockResolvedValue(undefined),
    putViewSelectionToDb: vi.fn().mockResolvedValue(undefined),
  }
})

const NETWORK_ID: IdType = 'redraw-net'
const nodeColumns: Column[] = [{ name: 'name', type: 'string' }]
const edgeColumns: Column[] = [{ name: 'interaction', type: 'string' }]

/**
 * A network `n1 -e1-> n2` (by default) with its tables, style and view, added
 * to the stores the way a loaded network is, or with `isStored: false` a new one.
 */
const seed = (
  networkId: IdType = NETWORK_ID,
  nodeIds: IdType[] = ['n1', 'n2'],
  { isStored }: { isStored: boolean } = { isStored: true },
): Network => {
  const network = NetworkFn.createNetworkFromLists(
    networkId,
    nodeIds.map((id) => ({ id })),
    nodeIds.length > 1 ? [{ id: 'e1', s: nodeIds[0], t: nodeIds[1] }] : [],
  )
  const vs = VisualStyleFn.createVisualStyle()
  vs.nodeLabel.mapping = {
    type: MappingFunctionType.Passthrough,
    attribute: 'name',
    visualPropertyType: 'string',
    defaultValue: '',
  }
  act(() => {
    useTableStore
      .getState()
      .add(
        networkId,
        createTable(
          `${networkId}-nodes`,
          nodeColumns,
          new Map(nodeIds.map((id) => [id, { name: id }])),
        ),
        createTable(
          `${networkId}-edges`,
          edgeColumns,
          new Map([['e1', { interaction: 'pp' }]]),
        ),
      )
    useVisualStyleStore
      .getState()
      .bindNetworkStyle(networkId, { visualStyle: vs, fromCx2: false })
    useNetworkStore.getState().add(network, { isStored })
    useViewModelStore.getState().add(networkId, createViewModel(network))
  })
  return network
}

/** Mounts the renderer and waits until it shows the seeded network. */
const mount = async (network: Network) => {
  const view = render(<CyjsRenderer network={network} />)
  await waitFor(() => {
    expect(created.instances.at(-1)?.nodes().length).toBe(2)
  })
  return { ...view, cy: created.instances.at(-1)! }
}

const nodesOnCanvas = (cy: Core): IdType[] =>
  cy
    .nodes()
    .map((node) => node.id())
    .sort()

/** Long enough for everything that is not held back. */
const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50))
  })
}

/** Exports the image of a network, as the export dialog does. */
const exportImage = (type: string, networkId: IdType): Promise<unknown> =>
  useRendererFunctionStore
    .getState()
    .getFunction('cyjs', `export${type}`, networkId)?.(true)

/**
 * Stands in for the image export of every instance: jsdom has no canvas.
 * Returns the nodes on the canvas at each export.
 */
const recordImages = (type: string): (IdType[] | string)[] => {
  const core = Object.getPrototypeOf(created.instances.at(-1)!)
  const method = type.toLowerCase()
  const original = core[method]
  const images: (IdType[] | string)[] = []
  core[method] = function (this: Core) {
    images.push(this.destroyed() ? 'destroyed instance' : nodesOnCanvas(this))
    return ''
  }
  onTestFinished(() => {
    core[method] = original
  })
  return images
}

const storedNodeValue = (
  nodeId: IdType,
  vp: VisualPropertyName,
  networkId: IdType = NETWORK_ID,
): unknown =>
  useViewModelStore
    .getState()
    .getViewModel(networkId)
    ?.nodeViews[nodeId]?.values.get(vp)

const setDefault = (
  vp: VisualPropertyName,
  value: number,
  networkId: IdType = NETWORK_ID,
): void => {
  act(() => {
    useVisualStyleStore.getState().setDefault(networkId, vp, value)
  })
}

const setName = (nodeId: IdType, name: string): void => {
  act(() => {
    useTableStore.getState().setValue(NETWORK_ID, 'node', nodeId, 'name', name)
  })
}

describe('CyjsRenderer style and table updates (regression: #861)', () => {
  beforeEach(() => {
    created.instances.length = 0
    useNetworkStore.setState({
      networks: new Map(),
      topologyVersions: new Map(),
    } as any)
    useTableStore.setState({ tables: {} } as any)
    useVisualStyleStore.setState({ visualStyles: {} } as any)
    useViewModelStore.setState({ viewModels: {} } as any)
  })

  it('updates the elements on screen instead of redrawing them', async () => {
    const { cy } = await mount(seed())
    const n1 = cy.getElementById('n1')[0]
    const e1 = cy.getElementById('e1')[0]

    setDefault(VisualPropertyName.NodeWidth, 40)
    setName('n1', 'renamed')

    // A full render removes every element and adds a new one in its place.
    expect(cy.getElementById('n1')[0] === n1).toBe(true)
    expect(cy.getElementById('e1')[0] === e1).toBe(true)
    // Read the computed style: a value every node shares sits in the
    // stylesheet's base node rule, not in the element data
    expect(cy.getElementById('n1').style('width')).toBe('40px')
    expect(cy.getElementById('n1').style('label')).toBe('renamed')
  })

  it('sets the stylesheet again only when it changed', async () => {
    const { cy } = await mount(seed())
    const styleSpy = vi.spyOn(cy, 'style')
    const stylesheetWrites = (): number =>
      styleSpy.mock.calls.filter((args) => args.length > 0).length

    // A cell edit changes element data; cy.style() would restyle every element
    setName('n1', 'renamed')
    expect(cy.getElementById('n1').style('label')).toBe('renamed')
    expect(stylesheetWrites()).toBe(0)

    // A shared default lives in the base node rule, so the stylesheet changes
    setDefault(VisualPropertyName.NodeWidth, 40)
    expect(stylesheetWrites()).toBe(1)
    expect(cy.getElementById('n1').style('width')).toBe('40px')
  })

  it('writes back every change, however quickly they follow each other', async () => {
    const { cy } = await mount(seed())

    // No waiting between changes: each used to land inside the one-second
    // window the previous render had opened.
    setDefault(VisualPropertyName.NodeWidth, 40)
    expect(storedNodeValue('n1', VisualPropertyName.NodeWidth)).toBe(40)

    setDefault(VisualPropertyName.NodeHeight, 70)
    expect(storedNodeValue('n1', VisualPropertyName.NodeHeight)).toBe(70)

    setName('n1', 'renamed')
    expect(storedNodeValue('n1', VisualPropertyName.NodeLabel)).toBe('renamed')
    expect(storedNodeValue('n1', VisualPropertyName.NodeWidth)).toBe(40)
    expect(cy.getElementById('n1').style('height')).toBe('70px')
  })

  it('still draws nodes and edges added to the network', async () => {
    const { cy } = await mount(seed())

    act(() => {
      useNetworkStore
        .getState()
        .addNodesAndEdges(NETWORK_ID, ['n3'], [{ id: 'e2', s: 'n2', t: 'n3' }])
    })

    await waitFor(() => {
      expect(cy.nodes().length).toBe(3)
    })
    expect(cy.edges().length).toBe(2)
  })

  it('redraws a replacement of as many elements as were removed', async () => {
    const { cy } = await mount(seed())

    // One edge out, one in: every count is unchanged, which the count-based
    // guard and trigger could not see. e1 stayed on screen and e2 never
    // appeared.
    act(() => {
      useNetworkStore.getState().deleteEdges(NETWORK_ID, ['e1'])
      useNetworkStore.getState().addEdge(NETWORK_ID, 'e2', 'n2', 'n1')
      useViewModelStore.getState().deleteObjects(NETWORK_ID, ['e1'])
      useViewModelStore
        .getState()
        .addEdgeView(NETWORK_ID, { id: 'e2', values: new Map() })
    })

    await waitFor(() => {
      expect(cy.getElementById('e2').length).toBe(1)
    })
    expect(cy.getElementById('e1').length).toBe(0)
    expect(cy.getElementById('e2').source().id()).toBe('n2')
    expect(cy.edges().length).toBe(1)
  })

  it('adds and removes only the changed elements on a topology change', async () => {
    const { cy } = await mount(seed())
    act(() => {
      useViewModelStore.getState().exclusiveSelect(NETWORK_ID, ['n1'], [])
    })
    const n1 = cy.getElementById('n1')[0]
    const e1 = cy.getElementById('e1')[0]
    const removeAll = vi.spyOn(cy, 'removeAllListeners')

    // Add: the elements on screen stay, the new ones join them
    act(() => {
      useNetworkStore
        .getState()
        .addNodesAndEdges(NETWORK_ID, ['n3'], [{ id: 'e2', s: 'n2', t: 'n3' }])
      useViewModelStore
        .getState()
        .addNodeView(NETWORK_ID, { id: 'n3', x: 30, y: 40, values: new Map() })
    })
    await waitFor(() => {
      expect(cy.nodes().length).toBe(3)
    })
    expect(cy.edges().length).toBe(2)
    expect(cy.getElementById('n1')[0] === n1).toBe(true)
    expect(cy.getElementById('e1')[0] === e1).toBe(true)
    expect(cy.getElementById('n1').selected()).toBe(true)
    expect(cy.getElementById('n3').position('x')).toBe(30)
    expect(cy.getElementById('e2').source().id()).toBe('n2')
    expect(cy.getElementById('n3').style('shape')).toBe(
      cy.getElementById('n1').style('shape'),
    )

    // Delete: only the deleted node and its edge go
    act(() => {
      useNetworkStore.getState().deleteNodes(NETWORK_ID, ['n2'])
      useViewModelStore.getState().deleteObjects(NETWORK_ID, ['n2', 'e1', 'e2'])
    })
    await waitFor(() => {
      expect(cy.nodes().length).toBe(2)
    })
    expect(cy.edges().length).toBe(0)
    expect(cy.getElementById('n1')[0] === n1).toBe(true)
    expect(cy.getElementById('n1').selected()).toBe(true)

    // The listeners registered by the first render are still in place
    expect(removeAll).not.toHaveBeenCalled()
    removeAll.mockRestore()
  })

  it('does not rewrite computed values the store already holds on a full render', async () => {
    const { cy } = await mount(seed())
    // The first render computed and stored every element's values
    expect(storedNodeValue('n2', VisualPropertyName.NodeShape)).toBeDefined()
    const setComputedView = vi.spyOn(
      useViewModelStore.getState(),
      'setComputedView',
    )

    // A delete is a topology change, so it redraws every element
    act(() => {
      useNetworkStore.getState().deleteEdges(NETWORK_ID, ['e1'])
      useViewModelStore.getState().deleteObjects(NETWORK_ID, ['e1'])
    })
    await waitFor(() => {
      expect(cy.edges().length).toBe(0)
    })

    expect(setComputedView).not.toHaveBeenCalled()
    setComputedView.mockRestore()
  })

  it('stores computed values for elements a full render finds without them', async () => {
    const { cy } = await mount(seed())

    act(() => {
      useNetworkStore
        .getState()
        .addNodesAndEdges(NETWORK_ID, ['n3'], [{ id: 'e2', s: 'n2', t: 'n3' }])
      useViewModelStore
        .getState()
        .addNodeView(NETWORK_ID, { id: 'n3', x: 0, y: 0, values: new Map() })
    })
    await waitFor(() => {
      expect(cy.nodes().length).toBe(3)
    })

    expect(storedNodeValue('n3', VisualPropertyName.NodeShape)).toBeDefined()
  })

  it('redraws in full when handed another network', async () => {
    const { cy, rerender } = await mount(seed())
    const other = seed('other-net', ['m1', 'm2', 'm3'])
    cancelPendingFit.mockClear()

    rerender(<CyjsRenderer network={other} />)

    await waitFor(() => {
      expect(cy.nodes().length).toBe(3)
    })
    expect(cy.getElementById('n1').length).toBe(0)
    // A fit still waiting to be redone belonged to the network before (#1005).
    expect(cancelPendingFit).toHaveBeenCalledWith(cy)

    // Changes now go to the network on screen, not the one before it.
    setDefault(VisualPropertyName.NodeWidth, 55, 'other-net')
    expect(
      storedNodeValue('m1', VisualPropertyName.NodeWidth, 'other-net'),
    ).toBe(55)
    expect(cy.getElementById('m1').style('width')).toBe('55px')
  })
})

// A fit of every element computed the bounds of every edge curve: 615 ms of
// an 866 ms load on a network of 11,913 parallel edges between 336 nodes. The
// load and layout fits measure the nodes only.
describe('CyjsRenderer fits to the nodes', () => {
  beforeEach(() => {
    created.instances.length = 0
    useNetworkStore.setState({
      networks: new Map(),
      topologyVersions: new Map(),
    } as any)
    useTableStore.setState({ tables: {} } as any)
    useVisualStyleStore.setState({ visualStyles: {} } as any)
    useViewModelStore.setState({ viewModels: {} } as any)
  })

  /** Calls to collection.boundingBox() on a collection holding an edge. */
  const edgeBoundsDuring = async (
    run: () => Promise<void>,
  ): Promise<number> => {
    const collection = Object.getPrototypeOf(cytoscape().collection())
    const boundingBox = vi.spyOn(collection, 'boundingBox')
    try {
      await run()
      return boundingBox.mock.contexts.filter(
        (eles) => (eles as { edges: () => unknown[] }).edges().length > 0,
      ).length
    } finally {
      boundingBox.mockRestore()
    }
  }

  it('fits a loaded network without measuring edges', async () => {
    const network = seed()
    let cy: Core | undefined
    expect(
      await edgeBoundsDuring(async () => {
        cy = (await mount(network)).cy
      }),
    ).toBe(0)
    expect(cy?.edges().length).toBe(1)
  })

  // A fit padded by 0 put the outermost node against the canvas edge, so its
  // self-loops and edge labels were clipped.
  it('pads the load fit by FIT_PADDING', async () => {
    const core = Object.getPrototypeOf(cytoscape({ headless: true }))
    const fit = vi.spyOn(core, 'fit')
    // A saved viewport is restored instead of fitted
    useRendererStore.setState({ viewports: {} } as any)
    try {
      await mount(seed())
      // Plain values only: a collection argument would exhaust the heap
      const paddings = fit.mock.calls.map((call) => call[1])
      expect(paddings.length).toBeGreaterThan(0)
      expect(paddings.every((padding) => padding === 30)).toBe(true)
    } finally {
      fit.mockRestore()
    }
  })

  it('fits after a layout without measuring edges', async () => {
    await mount(seed())
    const fit = useRendererFunctionStore
      .getState()
      .getFunction('cyjs', 'fit', NETWORK_ID) as () => void
    // Frames run when the test says: headless Cytoscape.js also asks for them
    let queued: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      queued.push(callback)
      return queued.length
    })
    const runFrame = (): void => {
      const frame = queued
      queued = []
      frame.forEach((callback) => callback(0))
    }
    try {
      const zoom = vi.spyOn(created.instances.at(-1)!, 'fit')
      expect(
        await edgeBoundsDuring(async () => {
          fit()
          runFrame()
          runFrame()
        }),
      ).toBe(0)
      expect(zoom).toHaveBeenCalledTimes(1)
      // The Fit button pads as the load fit does
      expect(zoom.mock.calls.map((call) => call[1])).toEqual([30])
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

// A camera zoomed onto the labels below a row of nodes has every node centre
// off-screen. A style or cell edit writes new node views without moving a
// node; the renderer must not refit that camera back to the whole network.
describe('CyjsRenderer keeps a zoomed-in camera through edits', () => {
  beforeEach(() => {
    created.instances.length = 0
    useNetworkStore.setState({
      networks: new Map(),
      topologyVersions: new Map(),
    } as any)
    useTableStore.setState({ tables: {} } as any)
    useVisualStyleStore.setState({ visualStyles: {} } as any)
    useViewModelStore.setState({ viewModels: {} } as any)
    useRendererStore.setState({ viewports: {} } as any)
  })

  /** Mounts n1, n2 at y = 0 and zooms onto the strip just below them. */
  const mountZoomedBelowRow = async (): Promise<Core> => {
    const network = seed()
    act(() => {
      useViewModelStore.getState().updateNodePositions(
        NETWORK_ID,
        new Map([
          ['n1', [0, 0]],
          ['n2', [100, 0]],
        ]),
      )
    })
    const { cy } = await mount(network)
    const viewport = { zoom: 2, pan: { x: 20, y: -40 } }
    act(() => {
      cy.viewport(viewport)
      useRendererStore.getState().setViewport('cyjs', NETWORK_ID, viewport)
    })
    // Below the node centres, above their labels' far edge
    expect(cy.extent().y1).toBeGreaterThan(0)
    expect(cy.extent().y1).toBeLessThan(40)
    return cy
  }

  const camera = (cy: Core): string =>
    JSON.stringify({ zoom: cy.zoom(), pan: cy.pan() })

  it('a style edit keeps the camera', async () => {
    const cy = await mountZoomedBelowRow()
    const before = camera(cy)
    setDefault('nodeWidth', 90)
    expect(camera(cy)).toBe(before)
  })

  it('a cell edit keeps the camera', async () => {
    const cy = await mountZoomedBelowRow()
    const before = camera(cy)
    setName('n1', 'renamed')
    expect(camera(cy)).toBe(before)
  })

  it('still refits when new positions move the graph out of frame', async () => {
    const cy = await mountZoomedBelowRow()
    const before = camera(cy)
    act(() => {
      useViewModelStore.getState().updateNodePositions(
        NETWORK_ID,
        new Map([
          ['n1', [50000, 50000]],
          ['n2', [50100, 50000]],
        ]),
      )
    })
    expect(camera(cy)).not.toBe(before)
  })
})

// An empty canvas saves no viewport, so the first node created on it was
// fitted: one node filled the canvas (#1102).
describe('CyjsRenderer keeps the camera of a network opened empty', () => {
  beforeEach(() => {
    created.instances.length = 0
    useNetworkStore.setState({
      networks: new Map(),
      topologyVersions: new Map(),
    } as any)
    useTableStore.setState({ tables: {} } as any)
    useVisualStyleStore.setState({ visualStyles: {} } as any)
    useViewModelStore.setState({ viewModels: {} } as any)
    useRendererStore.setState({ viewports: {} } as any)
  })

  const seedEmpty = (): Network => {
    const network = NetworkFn.createNetworkFromLists(NETWORK_ID, [], [])
    act(() => {
      useTableStore
        .getState()
        .add(
          NETWORK_ID,
          createTable(`${NETWORK_ID}-nodes`, nodeColumns, new Map()),
          createTable(`${NETWORK_ID}-edges`, edgeColumns, new Map()),
        )
      useVisualStyleStore.getState().bindNetworkStyle(NETWORK_ID, {
        visualStyle: VisualStyleFn.createVisualStyle(),
        fromCx2: false,
      })
      useNetworkStore.getState().add(network)
      useViewModelStore.getState().add(NETWORK_ID, createViewModel(network))
    })
    return network
  }

  const mountEmpty = async (): Promise<Core> => {
    render(<CyjsRenderer network={seedEmpty()} />)
    await waitFor(() => {
      expect(
        useRendererFunctionStore
          .getState()
          .getFunction('cyjs', 'fit', NETWORK_ID),
      ).toBeDefined()
    })
    const cy = created.instances.at(-1)!
    vi.spyOn(cy, 'width').mockReturnValue(800)
    vi.spyOn(cy, 'height').mockReturnValue(600)
    return cy
  }

  /** The store writes of useCreateNode. */
  const createNodeAt = (nodeId: IdType, x: number, y: number): void => {
    act(() => {
      useNetworkStore.getState().addNode(NETWORK_ID, nodeId)
      useTableStore
        .getState()
        .editRows(NETWORK_ID, 'node', new Map([[nodeId, { name: nodeId }]]))
      useViewModelStore
        .getState()
        .addNodeView(NETWORK_ID, { id: nodeId, x, y, values: new Map() })
    })
  }

  it('creating nodes in frame does not zoom', async () => {
    const cy = await mountEmpty()
    createNodeAt('0', 60, 60)
    expect(cy.nodes().length).toBe(1)
    expect(cy.zoom()).toBe(1)
    expect(cy.pan()).toEqual({ x: 0, y: 0 })
    createNodeAt('1', 90, 75)
    expect(cy.nodes().length).toBe(2)
    expect(cy.zoom()).toBe(1)
    expect(cy.pan()).toEqual({ x: 0, y: 0 })
  })

  // One instance draws every network: Create Node places its node for a camera
  // at the origin with zoom 1, which the previous network's camera is not.
  it('does not inherit the camera of the previous network', async () => {
    const { cy, rerender } = await mount(seed('previous-net'))
    vi.spyOn(cy, 'width').mockReturnValue(800)
    vi.spyOn(cy, 'height').mockReturnValue(600)
    act(() => {
      cy.zoom(5)
      cy.pan({ x: -2000, y: -2000 })
    })
    rerender(<CyjsRenderer network={seedEmpty()} />)
    await waitFor(() => {
      expect(cy.nodes().length).toBe(0)
    })
    createNodeAt('0', 60, 60)
    expect(cy.nodes().length).toBe(1)
    expect(cy.zoom()).toBe(1)
    expect(cy.pan()).toEqual({ x: 0, y: 0 })
  })

  // Otherwise opening the network again fits the lone node
  it('saves the camera it kept', async () => {
    await mountEmpty()
    createNodeAt('0', 60, 60)
    await waitFor(() => {
      expect(
        useRendererStore.getState().getViewport('cyjs', NETWORK_ID),
      ).toMatchObject({ zoom: 1, pan: { x: 0, y: 0 } })
    })
  })

  it('still fits a node added out of frame', async () => {
    const cy = await mountEmpty()
    createNodeAt('0', 5000, 5000)
    expect(cy.pan()).not.toEqual({ x: 0, y: 0 })
  })

  // A saved viewport is kept when nodes are added, so saving the reset camera
  // would leave those nodes off-screen.
  it('saves no camera while empty, and fits a later node out of frame', async () => {
    const cy = await mountEmpty()
    // Longer than the 300 ms debounce of the viewport save
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(
      useRendererStore.getState().getViewport('cyjs', NETWORK_ID),
    ).toBeUndefined()
    createNodeAt('0', 5000, 5000)
    const { x1, y1, x2, y2 } = cy.extent()
    expect(x1 < 5000 && 5000 < x2 && y1 < 5000 && 5000 < y2).toBe(true)
  })

  it('fits the annotations of a network without nodes', async () => {
    const { cy, rerender } = await mount(seed('previous-net'))
    vi.spyOn(cy, 'width').mockReturnValue(800)
    vi.spyOn(cy, 'height').mockReturnValue(600)
    annotationBox.current = { x: 2000, y: 1500, width: 100, height: 50 }
    try {
      rerender(<CyjsRenderer network={seedEmpty()} />)
      await waitFor(() => {
        expect(cy.nodes().length).toBe(0)
      })
      const { x1, y1, x2, y2 } = cy.extent()
      expect(x1 <= 2000 && 2100 <= x2 && y1 <= 1500 && 1550 <= y2).toBe(true)
    } finally {
      annotationBox.current = undefined
    }
  })

  it('still refits a network opened with nodes before its camera is saved', async () => {
    const { cy } = await mount(seed())
    vi.spyOn(cy, 'width').mockReturnValue(800)
    vi.spyOn(cy, 'height').mockReturnValue(600)
    act(() => {
      cy.viewport({ zoom: 1, pan: { x: 0, y: 0 } })
      useRendererStore.setState({ viewports: {} } as any)
      // Both in frame: a network opened empty would keep its camera
      useViewModelStore.getState().updateNodePositions(
        NETWORK_ID,
        new Map([
          ['n1', [60, 60]],
          ['n2', [90, 75]],
        ]),
      )
    })
    expect(cy.zoom()).toBeGreaterThan(1)
  })
})

// Every fit frames the nodes and the annotations, as Cytoscape Desktop's
// does: an annotation outside the node extent stayed off-screen after a load,
// the Fit button, a layout or an undo.
describe('CyjsRenderer fits the annotations too', () => {
  const FAR = { x: 900, y: 600, width: 100, height: 50 }

  beforeEach(() => {
    created.instances.length = 0
    useNetworkStore.setState({
      networks: new Map(),
      topologyVersions: new Map(),
    } as any)
    useTableStore.setState({ tables: {} } as any)
    useVisualStyleStore.setState({ visualStyles: {} } as any)
    useViewModelStore.setState({ viewModels: {} } as any)
    annotationBox.current = undefined
    // A saved viewport is restored instead of fitted
    useRendererStore.setState({ viewports: {} } as any)
    // Headless Cytoscape.js has no canvas size; a fit needs one
    const core = Object.getPrototypeOf(cytoscape({ headless: true }))
    vi.spyOn(core, 'width').mockReturnValue(400)
    vi.spyOn(core, 'height').mockReturnValue(300)
    return () => {
      vi.restoreAllMocks()
      annotationBox.current = undefined
    }
  })

  const shows = (cy: Core, box: typeof FAR): boolean => {
    const e = cy.extent()
    return (
      box.x >= e.x1 &&
      box.y >= e.y1 &&
      box.x + box.width <= e.x2 &&
      box.y + box.height <= e.y2
    )
  }

  it('shows an annotation outside the nodes after a load', async () => {
    annotationBox.current = FAR
    const { cy } = await mount(seed())
    expect(shows(cy, FAR)).toBe(true)
  })

  it('shows it after the registered fit (Fit button, layout, undo)', async () => {
    const { cy } = await mount(seed())
    annotationBox.current = FAR
    let queued: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      queued.push(callback)
      return queued.length
    })
    try {
      const fit = useRendererFunctionStore
        .getState()
        .getFunction('cyjs', 'fit', NETWORK_ID) as () => void
      fit()
      for (let i = 0; i < 2; i++) {
        const frame = queued
        queued = []
        frame.forEach((callback) => callback(0))
      }
      expect(shows(cy, FAR)).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  const moveNodesFarAway = (): void => {
    act(() => {
      useViewModelStore.getState().updateNodePositions(
        NETWORK_ID,
        new Map([
          ['n1', [90_000, 90_000]],
          ['n2', [90_100, 90_050]],
        ]),
      )
    })
  }

  it('shows it after new positions move the nodes off-screen', async () => {
    // A layout or an undo writes positions; the graph left the viewport
    const { cy } = await mount(seed())
    setDefault(VisualPropertyName.NodeWidth, 40)
    annotationBox.current = FAR
    expect(shows(cy, FAR)).toBe(false)
    moveNodesFarAway()
    expect(shows(cy, FAR)).toBe(true)
    expect(shows(cy, { x: 90_000, y: 90_000, width: 100, height: 50 })).toBe(
      true,
    )
  })

  it('keeps a view that shows only annotations', async () => {
    annotationBox.current = FAR
    const { cy } = await mount(seed())
    setDefault(VisualPropertyName.NodeWidth, 40)
    // A copy: cy.pan() is Cytoscape.js's own object, which the store freezes
    const before = { zoom: cy.zoom(), pan: { ...cy.pan() } }
    // The camera the user left: without one, an edit always refits
    act(() => {
      useRendererStore
        .getState()
        .setViewport('cyjs', NETWORK_ID, { ...before, pan: { ...before.pan } })
    })
    moveNodesFarAway()
    // The nodes left the view; the annotation it shows did not
    expect(shows(cy, { x: 90_000, y: 90_000, width: 100, height: 50 })).toBe(
      false,
    )
    expect({ zoom: cy.zoom(), pan: cy.pan() }).toEqual(before)
  })
})

describe('CyjsRenderer position sync and box selection', () => {
  beforeEach(() => {
    created.instances.length = 0
    useNetworkStore.setState({
      networks: new Map(),
      topologyVersions: new Map(),
    } as any)
    useTableStore.setState({ tables: {} } as any)
    useVisualStyleStore.setState({ visualStyles: {} } as any)
    useViewModelStore.setState({ viewModels: {} } as any)
  })

  /** IDs of the nodes that emit `position` while `act` runs. */
  const movedDuring = (cy: Core, change: () => void): IdType[] => {
    const moved: IdType[] = []
    const onPosition = (event: any): void => {
      moved.push(event.target.id())
    }
    cy.on('position', 'node', onPosition)
    change()
    cy.removeListener('position', 'node', onPosition)
    return moved
  }

  it('moves only the nodes whose position changed, in one batch', async () => {
    const { cy } = await mount(seed())
    const startBatch = vi.spyOn(cy, 'startBatch')

    // A style change writes a new view model with the same positions
    expect(
      movedDuring(cy, () => setDefault(VisualPropertyName.NodeWidth, 40)),
    ).toEqual([])

    startBatch.mockClear()
    const moved = movedDuring(cy, () => {
      act(() => {
        useViewModelStore
          .getState()
          .updateNodePositions(NETWORK_ID, new Map([['n1', [123, 456]]]))
      })
    })
    expect(moved).toEqual(['n1'])
    expect(cy.getElementById('n1').position()).toEqual({ x: 123, y: 456 })
    expect(startBatch).toHaveBeenCalled()
  })

  // The visibility check after a nodeViews change measured every node,
  // edge and label (cy.elements().boundingBox()), about 6 s per edit at 18k
  // nodes. It now reads node positions.
  it('checks visibility after an edit without measuring elements', async () => {
    const { cy } = await mount(seed())
    // Headless Cytoscape.js has no canvas size; a fit needs one
    vi.spyOn(cy, 'width').mockReturnValue(400)
    vi.spyOn(cy, 'height').mockReturnValue(300)
    const collection = Object.getPrototypeOf(cy.elements())
    const boundingBox = vi.spyOn(collection, 'boundingBox')
    try {
      setDefault(VisualPropertyName.NodeWidth, 40)
      act(() => {
        useViewModelStore.getState().updateNodePositions(
          NETWORK_ID,
          new Map([
            ['n1', [90_000, 90_000]],
            ['n2', [90_100, 90_050]],
          ]),
        )
      })
      expect(boundingBox).not.toHaveBeenCalled()
    } finally {
      boundingBox.mockRestore()
    }
    // The graph left the viewport, so the camera follows it
    const extent = cy.extent()
    const { x, y } = cy.getElementById('n1').position()
    expect(x).toBeGreaterThanOrEqual(extent.x1)
    expect(x).toBeLessThanOrEqual(extent.x2)
    expect(y).toBeGreaterThanOrEqual(extent.y1)
    expect(y).toBeLessThanOrEqual(extent.y2)
  })

  it('writes a box selection to the store 100 ms after it ends', async () => {
    const { cy } = await mount(seed())
    const selected = (): IdType[] | undefined =>
      useViewModelStore.getState().getViewModel(NETWORK_ID)?.selectedNodes

    act(() => {
      cy.getElementById('n1').select()
      cy.emit('boxend')
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40))
    })
    // A box selection emits one boxend per element; waiting collects them
    expect(selected()).toEqual([])

    await waitFor(() => {
      expect(selected()).toEqual(['n1'])
    })
  })
})

// #921: tapping a canvas that is not the active view locked Cytoscape.js's
// selection (autounselectify) so the tap would not select there. The lock
// stayed on after the tap, and Cytoscape.js ignores programmatic select()
// under it, so the first search after activating a Hierarchy Viewer
// subnetwork with one click selected its matches in the store but never on
// the canvas. A second tap, now on the active view, released the lock.
describe('CyjsRenderer tap on an inactive view (regression: #921)', () => {
  beforeEach(() => {
    created.instances.length = 0
    useNetworkStore.setState({
      networks: new Map(),
      topologyVersions: new Map(),
    } as any)
    useTableStore.setState({ tables: {} } as any)
    useVisualStyleStore.setState({ visualStyles: {} } as any)
    useViewModelStore.setState({ viewModels: {} } as any)
    act(() => {
      useUiStateStore.getState().setActiveNetworkView('tree-net')
    })
  })

  const tapBackground = (cy: Core): void => {
    act(() => {
      cy.emit({
        type: 'tap',
        originalEvent: new MouseEvent('mouseup'),
      } as any)
    })
  }

  const selectedNodeIds = (cy: Core): IdType[] =>
    cy.nodes(':selected').map((ele) => ele.id())

  it('does not select on the tap that activates the view', async () => {
    const { cy } = await mount(seed())

    tapBackground(cy)

    expect(cy.autounselectify()).toBe(true)
    expect(cy.getElementById('n1').select().selected()).toBe(false)
  })

  it('does not select a node tapped in the inactive view', async () => {
    const { cy } = await mount(seed())

    act(() => {
      cy.getElementById('n1').emit({
        type: 'tap',
        originalEvent: new MouseEvent('mouseup'),
      } as any)
    })

    expect(cy.autounselectify()).toBe(true)
    expect(
      useViewModelStore.getState().getViewModel(NETWORK_ID)?.selectedNodes,
    ).toEqual([])
  })

  it('shows a selection made after the tap that activated it', async () => {
    const { cy } = await mount(seed())

    tapBackground(cy)
    // The panel's click, and later the search, are separate browser tasks
    await act(async () => {})
    // What the panel's onClick does after Cytoscape.js handles the tap
    act(() => {
      useUiStateStore.getState().setActiveNetworkView(NETWORK_ID)
    })
    // What a search does
    act(() => {
      useViewModelStore.getState().exclusiveSelect(NETWORK_ID, ['n1'], [])
    })

    await waitFor(() => {
      expect(selectedNodeIds(cy)).toEqual(['n1'])
    })
    expect(cy.autounselectify()).toBe(false)
  })
})

// An opaque PNG export painted 'white' behind the network whatever its
// style's background color, so the file differed from the canvas.
describe('CyjsRenderer PNG export background', () => {
  beforeEach(() => {
    created.instances.length = 0
  })

  const exportPngOptions = async (
    cy: Core,
    networkId: IdType,
    transparentBg: boolean,
  ): Promise<Record<string, unknown>> => {
    const png = vi
      .spyOn(cy, 'png')
      .mockReturnValue('data:image/png;base64,' as never)
    const exportPng = useRendererFunctionStore
      .getState()
      .getFunction('cyjs', 'exportPng', networkId)
    expect(exportPng).toBeDefined()
    await exportPng!(false, 100, 100, transparentBg)
    return png.mock.calls.at(-1)?.[0] as Record<string, unknown>
  }

  it('paints the style background color behind an opaque export', async () => {
    const network = seed('png-bg-net')
    act(() => {
      useVisualStyleStore
        .getState()
        .setDefault(
          'png-bg-net',
          VisualPropertyName.NetworkBackgroundColor,
          '#123456',
        )
    })
    const { cy } = await mount(network)

    await waitFor(async () => {
      expect((await exportPngOptions(cy, 'png-bg-net', false)).bg).toBe(
        '#123456',
      )
    })
  })

  it('leaves a transparent export without a background', async () => {
    const { cy } = await mount(seed('png-clear-net'))

    expect(
      (await exportPngOptions(cy, 'png-clear-net', true)).bg,
    ).toBeUndefined()
  })
})

// An SVG export passed background, which cytoscape-svg ignores (it reads bg),
// so the file had no background while the PNG export used the style color.
describe('CyjsRenderer SVG export background', () => {
  beforeEach(() => {
    created.instances.length = 0
  })

  it('paints the style background color behind the export', async () => {
    const network = seed('svg-bg-net')
    act(() => {
      useVisualStyleStore
        .getState()
        .setDefault(
          'svg-bg-net',
          VisualPropertyName.NetworkBackgroundColor,
          '#123456',
        )
    })
    const { cy } = await mount(network)
    const svg = vi.fn().mockReturnValue('<svg/>')
    ;(cy as any).svg = svg

    await waitFor(async () => {
      const exportSvg = useRendererFunctionStore
        .getState()
        .getFunction('cyjs', 'exportSvg', 'svg-bg-net')
      expect(exportSvg).toBeDefined()
      await exportSvg!(false)
      expect(svg.mock.calls.at(-1)?.[0].bg).toBe('#123456')
    })
  })
})

describe('CyjsRenderer annotations', () => {
  const SHAPE =
    'type=org.cytoscape.view.presentation.annotations.ShapeAnnotation|' +
    'uuid=6723bbfb-39e1-49b5-83a3-b31b33426b53|canvas=background|' +
    'name=Shape|x=0.0|y=0.0|z=0|width=10.0|height=10.0|shapeType=RECTANGLE'

  beforeEach(() => {
    created.instances.length = 0
    painted.lists.length = 0
    useAnnotationStore.setState({
      annotations: {},
      sources: {},
      detached: {},
    } as any)
  })

  // The HierarchyViewer subnetwork has no summary; its annotations are loaded
  // into the store alone, and used to be drawn from the summary only.
  it('paints the store list of a network that has no summary', async () => {
    const network = seed('subnetwork-no-summary')
    act(() => {
      useAnnotationStore.getState().load('subnetwork-no-summary', [SHAPE])
    })
    await mount(network)

    await waitFor(() => {
      const last = painted.lists.at(-1) as { uuid: string }[] | undefined
      expect(last?.map((a) => a.uuid)).toEqual([
        '6723bbfb-39e1-49b5-83a3-b31b33426b53',
      ])
    })
  })

  // Annotation layers are their own canvases above and below Cytoscape.js's,
  // so a WebGL instance paints them the same way
  it('paints annotations on a WebGL network', async () => {
    const network = seed('webgl-annotated', ['m1', 'm2', 'm3'])
    act(() => {
      useAnnotationStore.getState().load('webgl-annotated', [SHAPE])
    })
    render(
      <AppConfigContext.Provider
        value={{ ...defaultAppConfig, webglMinElements: 4 }}
      >
        <CyjsRenderer network={network} />
      </AppConfigContext.Provider>,
    )

    await waitFor(() => {
      expect(created.options.at(-1)?.webgl).toBe(true)
      const last = painted.lists.at(-1) as { uuid: string }[] | undefined
      expect(last?.map((a) => a.uuid)).toEqual([
        '6723bbfb-39e1-49b5-83a3-b31b33426b53',
      ])
    })
  })
})

const resetStores = (): void => {
  created.instances.length = 0
  created.options.length = 0
  created.failed.length = 0
  released.alive.length = 0
  webglFails.current = false
  webgl2Context.supported = true
  webgl2Context.requests = 0
  contextLoss.callbacks.length = 0
  resetWebglAvailabilityForTests()
  useNetworkStore.setState({
    networks: new Map(),
    topologyVersions: new Map(),
  } as any)
  useTableStore.setState({ tables: {} } as any)
  useVisualStyleStore.setState({ visualStyles: {} } as any)
  useViewModelStore.setState({ viewModels: {} } as any)
}

// Networks of webglMinElements or more draw with WebGL; the renderer is
// chosen when the instance is created.
describe('CyjsRenderer WebGL threshold', () => {
  beforeEach(resetStores)

  // Threshold 4: n1, n2 and e1 are 3 elements; m1 to m3 and e1 are 4
  const config = { ...defaultAppConfig, webglMinElements: 4 }

  const renderWith = (network: Network) => (
    <AppConfigContext.Provider value={config}>
      <CyjsRenderer network={network} />
    </AppConfigContext.Provider>
  )

  it('keeps the canvas renderer below the threshold', async () => {
    render(renderWith(seed()))
    await waitFor(() => {
      expect(created.instances.at(-1)?.nodes().length).toBe(2)
    })
    expect(created.options.at(-1)?.webgl).toBe(false)
    expect(created.options.at(-1)?.hideEdgesOnViewport).toBe(false)
    expect(created.options.at(-1)?.textureOnViewport).toBe(false)
  })

  it('recreates the instance with WebGL when the network crosses it', async () => {
    const view = render(renderWith(seed()))
    await waitFor(() => {
      expect(created.instances.at(-1)?.nodes().length).toBe(2)
    })
    const first = created.instances.at(-1)!
    const releasedBefore = released.alive.length

    view.rerender(renderWith(seed('large-net', ['m1', 'm2', 'm3'])))

    await waitFor(() => {
      expect(created.instances.at(-1)?.nodes().length).toBe(3)
    })
    expect(created.options.at(-1)?.webgl).toBe(true)
    expect(created.options.at(-1)?.textureOnViewport).toBe(false)
    expect(first.destroyed()).toBe(true)
    // The old instance gave up its context before it was destroyed
    expect(released.alive.slice(releasedBefore)).toContain(true)
  })

  it('adds no hover class on a WebGL instance', async () => {
    render(renderWith(seed('large-net', ['m1', 'm2', 'm3'])))
    await waitFor(() => {
      expect(created.instances.at(-1)?.nodes().length).toBe(3)
    })
    const m1 = created.instances.at(-1)!.getElementById('m1')

    m1.emit('mouseover')
    expect(m1.hasClass('hover')).toBe(false)
  })

  it('releases the WebGL context on unmount, before destroying', async () => {
    const view = render(renderWith(seed('large-net', ['m1', 'm2', 'm3'])))
    await waitFor(() => {
      expect(created.instances.at(-1)?.nodes().length).toBe(3)
    })
    const cy = created.instances.at(-1)!
    released.alive.length = 0

    view.unmount()

    expect(cy.destroyed()).toBe(true)
    expect(released.alive).toEqual([true])
  })
})

// Without WebGL 2, Cytoscape.js throws while creating a WebGL instance, and
// the route error page replaced the workspace for every large network. A lost
// context left a blank canvas that hit tests missed.
describe('CyjsRenderer without WebGL', () => {
  beforeEach(resetStores)

  /** The array the canvas renderer reads its layer context types from. */
  const canvasTypes = (): string[] =>
    (cytoscape as any)('renderer', 'canvas').prototype.CANVAS_TYPES
  const originalTypes = [...canvasTypes()]
  afterEach(() => {
    canvasTypes().splice(0, canvasTypes().length, ...originalTypes)
    resetStores()
  })

  const config = { ...defaultAppConfig, webglMinElements: 4 }
  const renderWith = (network: Network) => (
    <AppConfigContext.Provider value={config}>
      <CyjsRenderer network={network} />
    </AppConfigContext.Provider>
  )
  const showsNodes = async (count: number): Promise<Core> => {
    await waitFor(() => {
      expect(created.instances.at(-1)?.nodes().length).toBe(count)
    })
    return created.instances.at(-1)!
  }

  it('draws a large network on the canvas renderer when WebGL 2 is missing', async () => {
    webgl2Context.supported = false
    webglFails.current = true

    render(renderWith(seed('large-net', ['m1', 'm2', 'm3'])))

    await showsNodes(3)
    expect(created.failed).toHaveLength(0)
    expect(created.options.at(-1)?.webgl).toBe(false)
  })

  it('falls back to the canvas renderer when creating a WebGL instance throws', async () => {
    webglFails.current = true

    render(renderWith(seed('large-net', ['m1', 'm2', 'm3'])))

    const cy = await showsNodes(3)
    expect(created.failed).toHaveLength(1)
    expect(created.options.at(-1)?.webgl).toBe(false)
    // Hover works again: the instance draws on the canvas renderer
    const m1 = cy.getElementById('m1')
    m1.emit('mouseover')
    expect(m1.hasClass('hover')).toBe(true)
    // Later instances get a 2d fourth layer, not a webgl2 one that fails
    expect(canvasTypes()[3]).toBe('2d')
  })

  it('keeps WebGL off for networks opened after the failure', async () => {
    webglFails.current = true
    const view = render(renderWith(seed('large-net', ['m1', 'm2', 'm3'])))
    await showsNodes(3)

    view.rerender(renderWith(seed('small-net', ['s1', 's2'])))
    await showsNodes(2)
    view.rerender(renderWith(seed('large-2', ['l1', 'l2', 'l3'])))
    await showsNodes(3)

    expect(created.failed).toHaveLength(1)
    expect(created.options.at(-1)?.webgl).toBe(false)
  })

  it('rebuilds on the canvas renderer and shows a notice when the context is lost', async () => {
    useMessageStore.getState().resetMessages()
    render(renderWith(seed('large-net', ['m1', 'm2', 'm3'])))
    const webglCy = await showsNodes(3)
    expect(created.options.at(-1)?.webgl).toBe(true)
    expect(contextLoss.callbacks).toHaveLength(1)

    act(() => contextLoss.callbacks[0]())

    await waitFor(() => {
      expect(created.options.at(-1)?.webgl).toBe(false)
    })
    await showsNodes(3)
    expect(webglCy.destroyed()).toBe(true)
    const messages = useMessageStore.getState().messages
    expect(messages).toHaveLength(1)
    expect(messages[0].message).toMatch(/without WebGL until you reload/)
    expect(canvasTypes()[3]).toBe('2d')
  })
})

// The renderer is fixed per instance, so a network sitting at the threshold
// swapped canvas and WebGL on every add and undo. WebGL is now kept until the
// count drops below 90% of webglMinElements (cyjsWebgl.ts).
describe('CyjsRenderer WebGL threshold hysteresis', () => {
  beforeEach(() => {
    resetStores()
    useRendererStore.setState({ viewports: {} } as any)
  })

  // Threshold 10: WebGL is kept down to 9 elements, left below that
  const config = { ...defaultAppConfig, webglMinElements: 10 }

  const renderWith = (network: Network) => (
    <AppConfigContext.Provider value={config}>
      <CyjsRenderer network={network} />
    </AppConfigContext.Provider>
  )

  /** Node ids n1..n<count>; with e1 the network has count + 1 elements. */
  const nodeIds = (count: number): IdType[] =>
    Array.from({ length: count }, (_, i) => `n${i + 1}`)

  const addNode = (nodeId: IdType): void => {
    act(() => {
      useNetworkStore.getState().addNode(NETWORK_ID, nodeId)
      useViewModelStore.getState().addNodeView(NETWORK_ID, {
        id: nodeId,
        x: 0,
        y: 0,
        values: new Map(),
      })
    })
  }

  const deleteNode = (nodeId: IdType): void => {
    act(() => {
      useNetworkStore.getState().deleteNodes(NETWORK_ID, [nodeId])
      useViewModelStore.getState().deleteNodeViews(NETWORK_ID, [nodeId])
    })
  }

  const showsNodes = async (count: number): Promise<Core> => {
    await waitFor(() => {
      expect(created.instances.at(-1)?.nodes().length).toBe(count)
    })
    return created.instances.at(-1)!
  }

  it('crossing up by an edit keeps the camera and the selection', async () => {
    const network = seed(NETWORK_ID, nodeIds(8))
    render(renderWith(network))
    const first = await showsNodes(8)
    expect(created.options.at(-1)?.webgl).toBe(false)
    const viewport = { zoom: 2, pan: { x: 20, y: -40 } }
    act(() => {
      useViewModelStore.getState().exclusiveSelect(NETWORK_ID, ['n1'], [])
      first.viewport(viewport)
      useRendererStore.getState().setViewport('cyjs', NETWORK_ID, viewport)
    })

    addNode('n9')

    const second = await showsNodes(9)
    const shown = {
      recreated: second !== first,
      webgl: created.options.at(-1)?.webgl,
      zoom: second.zoom(),
      pan: second.pan(),
      n1Selected: second.getElementById('n1').selected(),
    }
    expect(JSON.stringify(shown)).toBe(
      JSON.stringify({
        recreated: true,
        webgl: true,
        ...viewport,
        n1Selected: true,
      }),
    )
  })

  it('an add and its undo at the threshold recreate the instance once', async () => {
    const network = seed(NETWORK_ID, nodeIds(8))
    render(renderWith(network))
    await showsNodes(8)

    addNode('n9')
    const webglInstance = await showsNodes(9)
    const createdAfterAdd = created.instances.length
    deleteNode('n9')
    await showsNodes(8)

    expect(created.instances.length).toBe(createdAfterAdd)
    expect(webglInstance.destroyed()).toBe(false)
    expect(created.options.at(-1)?.webgl).toBe(true)
  })

  it('a delete and its undo on a WebGL network keep the instance', async () => {
    const network = seed(NETWORK_ID, nodeIds(9))
    render(renderWith(network))
    const cy = await showsNodes(9)
    expect(created.options.at(-1)?.webgl).toBe(true)
    const createdBefore = created.instances.length

    deleteNode('n9')
    await showsNodes(8)
    addNode('n9')
    await showsNodes(9)

    expect(created.instances.length).toBe(createdBefore)
    expect(cy.destroyed()).toBe(false)
  })

  it('drops to the canvas below 90% of the threshold', async () => {
    const network = seed(NETWORK_ID, nodeIds(9))
    render(renderWith(network))
    await showsNodes(9)

    deleteNode('n9')
    deleteNode('n8')

    await waitFor(() => {
      expect(created.options.at(-1)?.webgl).toBe(false)
    })
    await showsNodes(7)
  })

  it('a newly shown network uses the threshold, not the band', async () => {
    const view = render(renderWith(seed(NETWORK_ID, nodeIds(9))))
    await showsNodes(9)

    view.rerender(renderWith(seed('band-net', nodeIds(8))))

    await showsNodes(8)
    expect(created.options.at(-1)?.webgl).toBe(false)
  })
})

// A hover redraws every element on the canvas renderer, so it must not also
// re-render the component: the listeners set the class themselves.
describe('CyjsRenderer hover', () => {
  beforeEach(resetStores)

  it('adds and removes the hover class within the mouse event', async () => {
    const { cy } = await mount(seed())
    const n1 = cy.getElementById('n1')
    const e1 = cy.getElementById('e1')

    n1.emit('mouseover')
    expect(n1.hasClass('hover')).toBe(true)

    n1.emit('mouseout')
    e1.emit('mouseover')
    expect(n1.hasClass('hover')).toBe(false)
    expect(e1.hasClass('hover')).toBe(true)

    e1.emit('mouseout')
    expect(e1.hasClass('hover')).toBe(false)
  })
})

// Drawing a large network keeps the main thread busy for seconds, and IndexedDB
// writes nothing meanwhile: a tab reloaded or closed then lost a network that
// existed nowhere else. A new network is therefore saved before it is drawn.
describe('CyjsRenderer and a network not saved yet (regression: #1141)', () => {
  const heldWrites: (() => void)[] = []

  beforeEach(() => {
    resetStores()
    useRendererStore.setState({ viewports: {} } as any)
    // Every test names its new network `new`
    useRendererFunctionStore.setState({
      rendererFunctionsByNetworkId: new Map(),
    })
  })

  afterEach(async () => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    cleanup()
    // The next test would wait for a write left running
    heldWrites.splice(0).forEach((finish) => finish())
    await flushPendingWrites()
  })

  /** Holds the next network row back. Returns what finishes writing it. */
  const holdNetworkWrite = (): (() => Promise<void>) => {
    let finish = (): void => {}
    vi.mocked(putNetworkToDb).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve(undefined as never)
          heldWrites.push(finish)
        }),
    )
    return async () => {
      await act(async () => finish())
    }
  }

  /**
   * Fits the network `new` through the App API. Returns what reads the outcome:
   * undefined until the call is answered, then the nodes that were on the
   * canvas at that moment, or the code of the error.
   */
  const fitNewNetwork = (): (() => IdType[] | string | undefined) => {
    // Without it, every call would fail with the same code
    expect(
      useRendererFunctionStore.getState().getFunction('cyjs', 'fit', 'new'),
    ).toBeDefined()
    let outcome: IdType[] | string | undefined
    void viewportApi.fit('new').then((result) => {
      outcome = result.success
        ? nodesOnCanvas(created.instances.at(-1)!)
        : result.error.code
    })
    return () => outcome
  }

  /** Whether clicks and drags reach the canvas. */
  const takesPointer = (): boolean =>
    getComputedStyle(screen.getByTestId('cyjs-renderer')).pointerEvents !==
    'none'

  /** Shows a loaded network `a - b`, then a new one `c - d` still being saved. */
  const showNewNetwork = async () => {
    const view = await mount(seed('loaded', ['a', 'b']))
    const finishWrite = holdNetworkWrite()
    const network = seed('new', ['c', 'd'], { isStored: false })
    view.rerender(<CyjsRenderer network={network} />)
    return { ...view, finishWrite, network }
  }

  it('draws a new network once it is saved, and keeps the previous one until then', async () => {
    const { cy, finishWrite } = await showNewNetwork()
    await settle()
    expect(nodesOnCanvas(cy)).toEqual(['a', 'b'])

    await finishWrite()
    await waitFor(() => {
      expect(nodesOnCanvas(cy)).toEqual(['c', 'd'])
    })
  })

  // The canvas shows the previous network, but the workspace has moved on: a
  // drag of an annotation there changed the new network.
  it('takes no clicks or drags until it shows the new network', async () => {
    const { finishWrite } = await showNewNetwork()
    expect(takesPointer()).toBe(false)

    await finishWrite()
    await waitFor(() => {
      expect(takesPointer()).toBe(true)
    })
  })

  // Cytoscape.js positions its container with a class of its own, which React
  // drops when the style of the container changes. The canvas then covered the
  // button that opens the side panel.
  it('keeps the canvas below the controls on top of it', async () => {
    const { finishWrite } = await showNewNetwork()
    await finishWrite()
    await waitFor(() => {
      expect(takesPointer()).toBe(true)
    })

    expect(getComputedStyle(screen.getByTestId('cyjs-renderer')).position).toBe(
      'relative',
    )
  })

  it('draws a network that IndexedDB or NDEx has at once', async () => {
    const { cy, rerender } = await mount(seed('loaded', ['a', 'b']))
    const finishWrite = holdNetworkWrite()

    rerender(<CyjsRenderer network={seed('other', ['c', 'd'])} />)

    expect(nodesOnCanvas(cy)).toEqual(['c', 'd'])
    await finishWrite()
  })

  it('keeps a network on screen while a later write of it is running', async () => {
    const { cy, finishWrite, network, rerender } = await showNewNetwork()
    await finishWrite()
    await waitFor(() => {
      expect(nodesOnCanvas(cy)).toEqual(['c', 'd'])
    })

    // The URL load that follows a file import adds the network once more
    const finishSecondWrite = holdNetworkWrite()
    act(() => {
      useNetworkStore.getState().add(network, { isStored: true })
    })
    setDefault(VisualPropertyName.NodeWidth, 40, 'new')
    // Another network and back: still nothing to wait for
    rerender(<CyjsRenderer network={seed('other', ['e', 'f'])} />)
    rerender(<CyjsRenderer network={network} />)

    expect(nodesOnCanvas(cy)).toEqual(['c', 'd'])
    expect(cy.getElementById('c').style('width')).toBe('40px')
    await finishSecondWrite()
  })

  it('draws a new network anyway when the database does not answer', async () => {
    const view = await mount(seed('loaded', ['a', 'b']))
    vi.useFakeTimers()
    holdNetworkWrite()
    const network = seed('new', ['c', 'd'], { isStored: false })
    view.rerender(<CyjsRenderer network={network} />)

    act(() => {
      vi.advanceTimersByTime(MAX_FIRST_SAVE_WAIT_MS - 1)
    })
    expect(nodesOnCanvas(view.cy)).toEqual(['a', 'b'])
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(nodesOnCanvas(view.cy)).toEqual(['c', 'd'])
  })

  // Threshold 4: three nodes and an edge draw with WebGL
  const config = { ...defaultAppConfig, webglMinElements: 4 }
  const renderWith = (network: Network) => (
    <AppConfigContext.Provider value={config}>
      <CyjsRenderer network={network} />
    </AppConfigContext.Provider>
  )

  // The probe, the context and the shaders keep the main thread waiting for the
  // GPU: 1.5 to 4 s were measured on a busy one, before anything was drawn.
  it('starts WebGL for a new large network only once it is saved', async () => {
    const view = render(renderWith(seed('loaded', ['a', 'b'])))
    await waitFor(() => {
      expect(created.instances.at(-1)?.nodes().length).toBe(2)
    })
    const canvasCy = created.instances.at(-1)!
    const finishWrite = holdNetworkWrite()

    const network = seed('new', ['c', 'd', 'e'], { isStored: false })
    view.rerender(renderWith(network))
    const nodesWhenAnswered = fitNewNetwork()
    await settle()
    expect(webgl2Context.requests).toBe(0)
    expect(created.instances.length).toBe(1)
    expect(canvasCy.destroyed()).toBe(false)
    expect(nodesOnCanvas(canvasCy)).toEqual(['a', 'b'])

    await finishWrite()
    await waitFor(() => {
      expect(created.options.at(-1)?.webgl).toBe(true)
      expect(nodesOnCanvas(created.instances.at(-1)!)).toEqual(['c', 'd', 'e'])
    })
    expect(canvasCy.destroyed()).toBe(true)
    // Not already when it was saved: the WebGL instance was still to come
    expect(nodesWhenAnswered()).toEqual(['c', 'd', 'e'])
  })

  it('keeps the WebGL instance of the previous network meanwhile', async () => {
    const view = render(renderWith(seed('loaded', ['a', 'b', 'c'])))
    await waitFor(() => {
      expect(created.instances.at(-1)?.nodes().length).toBe(3)
    })
    const cy = created.instances.at(-1)!
    const finishWrite = holdNetworkWrite()

    const network = seed('new', ['d', 'e', 'f'], { isStored: false })
    view.rerender(renderWith(network))
    await settle()
    expect(cy.destroyed()).toBe(false)
    expect(nodesOnCanvas(cy)).toEqual(['a', 'b', 'c'])

    await finishWrite()
    await waitFor(() => {
      expect(nodesOnCanvas(cy)).toEqual(['d', 'e', 'f'])
    })
    expect(created.options.map((options) => options.webgl)).toEqual([true])
  })

  // Nothing to draw, so nothing to wait for. Nodes created next join a network
  // on screen: they are not its first ones, which would be fitted (#1102).
  it('draws an empty new network at once', async () => {
    const { cy, rerender } = await mount(seed('loaded', ['a', 'b']))
    vi.spyOn(cy, 'width').mockReturnValue(800)
    vi.spyOn(cy, 'height').mockReturnValue(600)
    const finishWrite = holdNetworkWrite()

    rerender(<CyjsRenderer network={seed('new', [], { isStored: false })} />)
    expect(nodesOnCanvas(cy)).toEqual([])

    act(() => {
      useNetworkStore.getState().addNode('new', 'c')
      useViewModelStore
        .getState()
        .addNodeView('new', { id: 'c', x: 60, y: 60, values: new Map() })
    })
    expect(nodesOnCanvas(cy)).toEqual(['c'])
    expect(cy.zoom()).toBe(1)

    // On screen, so the user can work on it and an app can fit it, although it
    // is not saved yet
    expect(takesPointer()).toBe(true)
    fitNewNetwork()
    await waitFor(() => {
      expect(cy.zoom()).toBeGreaterThan(1)
    })
    await finishWrite()
  })

  // An app takes a network it has just created for drawn once `fit` succeeds
  it('answers fit for a new network once it is drawn', async () => {
    const { cy, finishWrite } = await showNewNetwork()
    const fit = vi.spyOn(cy, 'fit')
    const nodesWhenAnswered = fitNewNetwork()

    // Neither an answer yet, nor a camera move of the previous network
    await settle()
    expect(nodesWhenAnswered()).toBeUndefined()
    expect(fit).not.toHaveBeenCalled()

    await finishWrite()
    await waitFor(() => {
      expect(nodesWhenAnswered()).toEqual(['c', 'd'])
    })
    // Drawing it has fitted it
    expect(fit).toHaveBeenCalled()
  })

  it.each([
    [
      'another network is shown',
      (view: RenderResult) =>
        view.rerender(<CyjsRenderer network={seed('other', ['e', 'f'])} />),
    ],
    ['the view is closed', (view: RenderResult) => view.unmount()],
  ])('fails fit for a new network when %s first', async (_, leave) => {
    const { finishWrite, ...view } = await showNewNetwork()
    const outcome = fitNewNetwork()

    leave(view)
    const outcomeOfLaterCall = fitNewNetwork()
    await settle()

    expect(outcome()).toBe(AppCodes.FUNCTION_NOT_AVAILABLE.code)
    expect(outcomeOfLaterCall()).toBe(AppCodes.FUNCTION_NOT_AVAILABLE.code)
    await finishWrite()
    const outcomeAfterTheSave = fitNewNetwork()
    await settle()
    expect(outcomeAfterTheSave()).toBe(AppCodes.FUNCTION_NOT_AVAILABLE.code)
  })

  // The image is taken from the canvas, which still shows the previous network
  it.each(['Png', 'Svg', 'Pdf'])(
    'exports a new network with export%s once it is drawn',
    async (type) => {
      const { finishWrite } = await showNewNetwork()
      const images = recordImages(type)
      const exporting = exportImage(type, 'new')
      await settle()
      expect(images).toEqual([])

      await finishWrite()
      await exporting
      expect(images).toEqual([['c', 'd']])
    },
  )

  // Starting WebGL destroys the instance that was there when the export began
  it.each(['Png', 'Svg', 'Pdf'])(
    'exports a new large network with export%s from its WebGL instance',
    async (type) => {
      const view = render(renderWith(seed('loaded', ['a', 'b'])))
      await waitFor(() => {
        expect(created.instances.at(-1)?.nodes().length).toBe(2)
      })
      const images = recordImages(type)
      const finishWrite = holdNetworkWrite()
      const network = seed('new', ['c', 'd', 'e'], { isStored: false })
      view.rerender(renderWith(network))
      const exporting = exportImage(type, 'new')
      await settle()
      expect(images).toEqual([])

      await finishWrite()
      await exporting
      expect(images).toEqual([['c', 'd', 'e']])
    },
  )

  it('exports nothing when another network is shown first', async () => {
    const { finishWrite, rerender } = await showNewNetwork()
    const images = recordImages('Png')
    const exporting = exportImage('Png', 'new')

    rerender(<CyjsRenderer network={seed('other', ['e', 'f'])} />)

    await expect(exporting).rejects.toThrow('not on the canvas')
    expect(images).toEqual([])
    await finishWrite()
  })
})

describe('CyjsRenderer and a network that is not on the canvas', () => {
  beforeEach(() => {
    resetStores()
    useRendererStore.setState({ viewports: {} } as any)
  })
  afterEach(cleanup)

  /** Shows `first` (a - b), then `second` (c - d). */
  const showSecondNetwork = async () => {
    const first = seed('first', ['a', 'b'])
    const { cy, rerender } = await mount(first)
    rerender(<CyjsRenderer network={seed('second', ['c', 'd'])} />)
    return { cy, showFirst: () => rerender(<CyjsRenderer network={first} />) }
  }

  const setCurrentNetwork = (currentNetworkId: IdType): void => {
    act(() => {
      useWorkspaceStore.setState((state) => ({
        workspace: { ...state.workspace, currentNetworkId },
      }))
    })
  }

  /** Fits `first`. Returns the answer, and the nodes on the canvas at each fit. */
  const fitFirst = (cy: Core) => {
    const fitted: IdType[][] = []
    vi.spyOn(cy, 'fit').mockImplementation(() => {
      fitted.push(nodesOnCanvas(cy))
      return cy
    })
    const fit = useRendererFunctionStore
      .getState()
      .getFunction('cyjs', 'fit', 'first')
    expect(fit).toBeDefined()
    return { answer: fit!(), fitted }
  }

  // It fitted the network on screen instead, and answered success
  it('leaves the network on screen alone', async () => {
    const { cy } = await showSecondNetwork()
    setCurrentNetwork('second')

    const { answer, fitted } = fitFirst(cy)

    expect(await answer).toBe(false)
    await settle()
    expect(fitted).toEqual([])
  })

  // An app switches to a network and fits it at once. The view has not taken
  // the network up yet, but has when the fit comes.
  it('fits one that has just become the current network again', async () => {
    const { cy, showFirst } = await showSecondNetwork()
    setCurrentNetwork('first')

    const { answer, fitted } = fitFirst(cy)
    showFirst()

    expect(await answer).not.toBe(false)
    await waitFor(() => {
      expect(fitted).toEqual([['a', 'b']])
    })
  })

  // It exported the network on screen instead
  it.each(['Png', 'Svg', 'Pdf'])(
    'does not export it with export%s',
    async (type) => {
      await showSecondNetwork()
      const images = recordImages(type)

      await expect(exportImage(type, 'first')).rejects.toThrow(
        'not on the canvas',
      )
      expect(images).toEqual([])
    },
  )

  it('does not export it when the view is closed', async () => {
    const { unmount } = await mount(seed('first', ['a', 'b']))
    const images = recordImages('Png')
    unmount()

    await expect(exportImage('Png', 'first')).rejects.toThrow(
      'not on the canvas',
    )
    expect(images).toEqual([])
  })

  // These two load the code of the export first
  it.each(['Svg', 'Pdf'])(
    'does not export it when it is replaced while export%s loads',
    async (type) => {
      const { rerender } = await mount(seed('first', ['a', 'b']))
      const images = recordImages(type)
      const exporting = exportImage(type, 'first')

      rerender(<CyjsRenderer network={seed('second', ['c', 'd'])} />)

      await expect(exporting).rejects.toThrow('not on the canvas')
      expect(images).toEqual([])
    },
  )

  // Its table is a row of its own in IndexedDB and can come after the network
  it('exports it once it is drawn when its table comes later', async () => {
    const { rerender } = await mount(seed('first', ['a', 'b']))
    const second = seed('second', ['c', 'd'])
    const table = useTableStore.getState().tables.second
    act(() => {
      useTableStore.getState().delete('second')
    })
    rerender(<CyjsRenderer network={second} />)
    const images = recordImages('Png')
    const exporting = exportImage('Png', 'second')
    await settle()
    expect(images).toEqual([])

    act(() => {
      useTableStore.getState().add('second', table.nodeTable, table.edgeTable)
    })

    await exporting
    expect(images).toEqual([['c', 'd']])
  })
})
