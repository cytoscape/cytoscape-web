import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react'
import type { Core } from 'cytoscape'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useNetworkStore } from '@/data/hooks/stores/NetworkStore'
import { useRendererFunctionStore } from '@/data/hooks/stores/RendererFunctionStore'
import { useTableStore } from '@/data/hooks/stores/TableStore'
import { useUiStateStore } from '@/data/hooks/stores/UiStateStore'
import { useViewModelStore } from '@/data/hooks/stores/ViewModelStore'
import { useVisualStyleStore } from '@/data/hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import { useUndoStack } from '@/data/hooks/useUndoStack'
import { IdType } from '@/models/IdType'
import NetworkFn, { Network } from '@/models/NetworkModel'
import { Column } from '@/models/TableModel'
import { createTable } from '@/models/TableModel/impl/inMemoryTable'
import { createViewModel } from '@/models/ViewModel/impl/viewModelImpl'
import VisualStyleFn, { MappingFunctionType } from '@/models/VisualStyleModel'
import { CyjsRenderer } from './CyjsRenderer'

// A network above FRAMED_LOAD_MIN_ELEMENTS loads across animation
// frames, nodes first, and the viewport fits before any edge is drawn. These
// tests lower the threshold to 3 elements and add one element per frame, run
// by hand from `frames.queue`.
//
// jsdom has no canvas, so every Cytoscape.js instance is created headless
// (as in CyjsRenderer.spec.tsx). Assertions compare plain values: a failing
// matcher would print a Cytoscape.js collection and exhaust the heap.

const created = vi.hoisted(() => ({ instances: [] as Core[] }))
const frames = vi.hoisted(() => ({ queue: [] as (() => void)[] }))
/** Replaces the renderer's streamedEdges when set. */
const stream = vi.hoisted(() => ({
  edges: undefined as number | undefined,
  /** Replaces the renderer's edgeReleases when set. */
  releases: undefined as readonly number[] | undefined,
}))
/** Edges on screen at each `cy.fit` call. */
const fits = vi.hoisted(() => ({ edges: [] as number[] }))

vi.mock('cytoscape', async (importOriginal) => {
  const actual = await importOriginal<{
    default: (options: Record<string, unknown>) => Core
  }>()
  const real = actual.default
  const headless = (options: Record<string, unknown> = {}): Core => {
    const cy = real({
      ...options,
      container: undefined,
      headless: true,
      styleEnabled: true,
    })
    if (options.container !== undefined) {
      created.instances.push(cy)
      const fit = cy.fit.bind(cy)
      cy.fit = ((...args: Parameters<Core['fit']>) => {
        fits.edges.push(cy.edges().length)
        return fit(...args)
      }) as Core['fit']
    }
    return cy
  }
  Object.assign(headless, real)
  return { ...actual, default: headless }
})

vi.mock('./framedLoad', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./framedLoad')>()
  return {
    ...actual,
    FRAMED_LOAD_MIN_ELEMENTS: 3,
    startFramedLoad: (
      ...[cy, nodes, edges, options]: Parameters<typeof actual.startFramedLoad>
    ) =>
      actual.startFramedLoad(cy, nodes, edges, {
        ...options,
        streamedEdges: stream.edges ?? options?.streamedEdges,
        edgeReleases: stream.releases ?? options?.edgeReleases,
        step: 1,
        frameBudgetMs: 0,
        nextFrame: (run) => frames.queue.push(run),
      }),
  }
})

vi.mock('./registerCyExtensions', () => ({ registerCyExtensions: () => {} }))
vi.mock('./annotations/annotationLayers', () => ({
  createAnnotationLayers: () => ({
    attach: () => {},
    setAnnotations: () => {},
    setBackgroundColor: () => {},
    redraw: () => {},
    dispose: () => {},
    bounds: () => undefined,
  }),
}))
vi.mock('./useCenterAnchoredResize', () => ({
  useCenterAnchoredResize: () => {},
  panReferenceSize: () => null,
  setPanReferenceSize: () => {},
  cancelPendingFit: () => {},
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

const nodeColumns: Column[] = [{ name: 'name', type: 'string' }]
const edgeColumns: Column[] = [{ name: 'interaction', type: 'string' }]

/** A path `n1 -e1- n2 -e2- n3 -e3- n4`, added to the stores. */
const seedPath = (networkId: IdType, n = 'n', e = 'e'): Network => {
  const nodeIds = [1, 2, 3, 4].map((i) => `${n}${i}`)
  const edges = [1, 2, 3].map((i) => ({
    id: `${e}${i}`,
    s: `${n}${i}`,
    t: `${n}${i + 1}`,
  }))
  const network = NetworkFn.createNetworkFromLists(
    networkId,
    nodeIds.map((id) => ({ id })),
    edges,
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
          new Map(edges.map((e) => [e.id, { interaction: 'pp' }])),
        ),
      )
    useVisualStyleStore.getState().bindNetworkStyle(networkId, {
      visualStyle: vs,
      fromCx2: false,
    })
    useNetworkStore.getState().add(network, { isStored: true })
    useViewModelStore.getState().add(networkId, createViewModel(network))
  })
  return network
}

/** Mounts the renderer and waits for its first frame. */
const mount = async (network: Network) => {
  const view = render(<CyjsRenderer network={network} />)
  await waitFor(() => {
    expect(created.instances.at(-1)?.nodes().length).toBe(1)
  })
  return { ...view, cy: created.instances.at(-1)! }
}

const runFrame = (): void => {
  act(() => {
    frames.queue.shift()?.()
  })
}

const runAllFrames = (): void => {
  while (frames.queue.length > 0) {
    runFrame()
  }
}

describe('CyjsRenderer framed load', () => {
  beforeEach(() => {
    created.instances.length = 0
    frames.queue.length = 0
    fits.edges.length = 0
    stream.edges = 0
    stream.releases = []
    useNetworkStore.setState({
      networks: new Map(),
      topologyVersions: new Map(),
    } as any)
    useTableStore.setState({ tables: {} } as any)
    useVisualStyleStore.setState({ visualStyles: {} } as any)
    useViewModelStore.setState({ viewModels: {} } as any)
  })

  it('adds the nodes, then the edges, one frame at a time, with a progress bar', async () => {
    const { cy } = await mount(seedPath('big'))
    expect(screen.getByTestId('cyjs-load-progress')).toBeTruthy()

    const seen: string[] = [`${cy.nodes().length}/${cy.edges().length}`]
    while (frames.queue.length > 0) {
      runFrame()
      seen.push(`${cy.nodes().length}/${cy.edges().length}`)
    }
    expect(seen).toEqual(['1/0', '2/0', '3/0', '4/0', '4/1', '4/2', '4/3'])
    expect(screen.queryByTestId('cyjs-load-progress')).toBeNull()
  })

  it('draws no edge until the last one is in, then every edge', async () => {
    const { cy } = await mount(seedPath('held-net'))
    // The headless renderer counts what it is told
    const renderer = (
      cy as unknown as { renderer(): { notifications: number } }
    ).renderer()
    while (cy.nodes().length < 4) {
      runFrame()
    }
    const before = renderer.notifications
    // Two of the three edges: the renderer is not told
    runFrame()
    runFrame()
    expect(cy.edges().length).toBe(2)
    expect(renderer.notifications).toBe(before)
    // The last one: told once, the load ends
    runFrame()
    expect(cy.edges().length).toBe(3)
    expect(renderer.notifications).toBeGreaterThan(before)
    expect(frames.queue.length).toBe(0)

    // On screen: the selection sync reaches an edge
    act(() => {
      useViewModelStore.getState().exclusiveSelect('held-net', [], ['e2'])
    })
    expect(cy.getElementById('e2').selected()).toBe(true)
  })

  it('draws edges up to streamedEdges as they come; nodes respond meanwhile', async () => {
    stream.edges = 2
    const { cy } = await mount(seedPath('stream-net'))
    const renderer = (
      cy as unknown as { renderer(): { notifications: number } }
    ).renderer()
    while (cy.nodes().length < 4) {
      runFrame()
    }
    // The fit ran on the nodes, before any edge
    expect(fits.edges).toEqual([0])

    // Two streamed edges: the renderer is told of each
    let before = renderer.notifications
    runFrame()
    expect(cy.edges().length).toBe(1)
    expect(renderer.notifications).toBeGreaterThan(before)
    before = renderer.notifications
    runFrame()
    expect(cy.edges().length).toBe(2)
    expect(renderer.notifications).toBeGreaterThan(before)

    // A node tapped while edges load is selected in the store
    act(() => {
      cy.getElementById('n2').emit({
        type: 'tap',
        originalEvent: { shiftKey: false, metaKey: false },
      } as any)
    })
    expect(
      useViewModelStore.getState().getViewModel('stream-net')?.selectedNodes,
    ).toEqual(['n2'])
    // A selection made during the load reaches the edges once it ends
    act(() => {
      useViewModelStore.getState().exclusiveSelect('stream-net', [], ['e3'])
    })

    // The last edge is held, then shown at the end
    before = renderer.notifications
    runFrame()
    expect(cy.edges().length).toBe(3)
    expect(renderer.notifications).toBeGreaterThan(before)
    expect(frames.queue.length).toBe(0)
    expect(cy.getElementById('e3').selected()).toBe(true)
    expect(screen.queryByTestId('cyjs-load-progress')).toBeNull()

    // On screen (renderedRef): a later change is applied in place
    act(() => {
      useViewModelStore.getState().exclusiveSelect('stream-net', [], ['e1'])
    })
    expect(cy.getElementById('e1').selected()).toBe(true)
    expect(cy.getElementById('e3').selected()).toBe(false)
  })

  it('labels held edges as prepared, not drawn, on the progress card', async () => {
    stream.edges = 1
    const { cy } = await mount(seedPath('card-net'))
    while (cy.nodes().length < 4) {
      runFrame()
    }
    const card = (): string =>
      screen.getByTestId('cyjs-load-progress').textContent ?? ''

    // The streamed edge: drawn as it is added
    runFrame()
    expect(cy.edges().length).toBe(1)
    expect(card()).toContain('Drawing edges 1 / 3')

    // A held edge: added, not drawn
    runFrame()
    expect(cy.edges().length).toBe(2)
    expect(card()).toContain('Preparing edges 2 / 3')
    expect(card()).toContain('1 drawn')
    expect(card()).not.toContain('Drawing edges')
  })

  it('does not refuse an image export during the load', async () => {
    const { cy } = await mount(seedPath('image-net'))
    const png = vi.spyOn(cy, 'png').mockReturnValue('' as never)

    await useRendererFunctionStore
      .getState()
      .getFunction('cyjs', 'exportPng', 'image-net')?.(true)

    expect(png).toHaveBeenCalledTimes(1)
    expect(frames.queue.length).toBeGreaterThan(0)
  })

  it('fits before any edge is drawn, never on the whole graph', async () => {
    // Its own id: unmounting an earlier test saved a viewport for 'big'
    await mount(seedPath('fit-net'))
    runAllFrames()
    expect(fits.edges.length).toBeGreaterThan(0)
    expect(fits.edges.every((edges) => edges === 0)).toBe(true)
  })

  it('applies selection, style and topology changes made during the load', async () => {
    const { cy } = await mount(seedPath('big'))
    const first = cy.nodes()[0]
    runFrame()

    act(() => {
      useViewModelStore.getState().exclusiveSelect('big', ['n4'], ['e3'])
      // n1 is added last: its element is built before this move
      useViewModelStore
        .getState()
        .updateNodePositions('big', new Map([['n1', [123, 456]]]))
      useTableStore.getState().setValue('big', 'node', 'n4', 'name', 'renamed')
      useNetworkStore
        .getState()
        .addNodesAndEdges('big', ['n5'], [{ id: 'e4', s: 'n4', t: 'n5' }])
    })
    runAllFrames()

    // Not restarted: the first node is the one the load added first
    expect(cy.getElementById(first.id())[0] === first).toBe(true)
    expect(cy.getElementById('n4').selected()).toBe(true)
    expect(cy.getElementById('e3').selected()).toBe(true)
    expect(cy.getElementById('n4').style('label')).toBe('renamed')
    expect(cy.getElementById('n1').position()).toEqual({ x: 123, y: 456 })
    expect(cy.nodes().length).toBe(5)
    expect(cy.edges().length).toBe(4)

    // On screen: a later change is applied in place
    act(() => {
      useTableStore.getState().setValue('big', 'node', 'n1', 'name', 'again')
    })
    expect(cy.getElementById('n1').style('label')).toBe('again')
  })

  describe('a node drag during the load', () => {
    /** Mounts, adds every node, drags n1 to (77, 88), and returns cy. */
    const dragMidLoad = async (networkId: IdType): Promise<Core> => {
      const { cy } = await mount(seedPath(networkId))
      while (cy.nodes().length < 4) {
        runFrame()
      }
      await act(async () => {
        const n1 = cy.getElementById('n1')
        n1.emit('grab')
        n1.position({ x: 77, y: 88 })
        n1.emit('dragfree')
        await Promise.resolve()
      })
      // The load is still adding edges
      expect(frames.queue.length).toBeGreaterThan(0)
      return cy
    }

    const positionOf = (cy: Core, nodeId: string): string => {
      const { x, y } = cy.getElementById(nodeId).position()
      return `${x},${y}`
    }

    it('lets the next app position change draw', async () => {
      const cy = await dragMidLoad('drag-app-net')
      runAllFrames()
      act(() => {
        useViewModelStore
          .getState()
          .updateNodePositions('drag-app-net', new Map([['n2', [500, 600]]]))
      })
      expect(positionOf(cy, 'n2')).toBe('500,600')
    })

    it('lets an undo of the move draw', async () => {
      const n1View = () =>
        useViewModelStore.getState().getViewModel('drag-undo-net')?.nodeViews.n1
      const cy = await dragMidLoad('drag-undo-net')
      runAllFrames()
      expect(`${n1View()?.x},${n1View()?.y}`).toBe('77,88')
      // Undo acts on the focused network
      act(() => {
        useWorkspaceStore.getState().setCurrentNetworkId('drag-undo-net')
        useUiStateStore.getState().setActiveNetworkView('')
      })
      const { result } = renderHook(() => useUndoStack())
      act(() => {
        result.current.undoLastEdit()
      })
      const undone = `${n1View()?.x},${n1View()?.y}`
      expect(undone).not.toBe('77,88')
      expect(positionOf(cy, 'n1')).toBe(undone)
    })

    it('draws a layout run mid-load, and the change after it', async () => {
      const cy = await dragMidLoad('drag-layout-net')
      act(() => {
        useViewModelStore.getState().updateNodePositions(
          'drag-layout-net',
          new Map([
            ['n3', [300, 400]],
            ['n4', [310, 410]],
          ]),
        )
      })
      runAllFrames()
      expect(positionOf(cy, 'n1')).toBe('77,88')
      expect(positionOf(cy, 'n3')).toBe('300,400')
      expect(positionOf(cy, 'n4')).toBe('310,410')
      act(() => {
        useViewModelStore
          .getState()
          .updateNodePositions('drag-layout-net', new Map([['n2', [5, 6]]]))
      })
      expect(positionOf(cy, 'n2')).toBe('5,6')
    })
  })

  it('stops the load of a network that is replaced', async () => {
    const { cy, rerender } = await mount(seedPath('first'))
    const second = seedPath('second', 'm', 'f')
    rerender(<CyjsRenderer network={second} />)
    runAllFrames()

    // Only the second network's elements: the first load added nothing more
    expect(
      cy
        .nodes()
        .map((node) => node.id())
        .sort(),
    ).toEqual(['m1', 'm2', 'm3', 'm4'])
    expect(cy.edges().length).toBe(3)
    expect(screen.queryByTestId('cyjs-load-progress')).toBeNull()
  })

  it('stops the load when the next network has no table yet', async () => {
    const { cy, rerender } = await mount(seedPath('orig'))
    while (cy.nodes().length < 4) {
      runFrame()
    }
    // A copy with the same node ids, its table not loaded yet
    const copy = NetworkFn.createNetworkFromLists(
      'copy',
      [1, 2, 3, 4].map((i) => ({ id: `n${i}` })),
      [1, 2, 3].map((i) => ({ id: `e${i}`, s: `n${i}`, t: `n${i + 1}` })),
    )
    act(() => {
      useVisualStyleStore.getState().bindNetworkStyle('copy', {
        visualStyle: VisualStyleFn.createVisualStyle(),
        fromCx2: false,
      })
      useNetworkStore.getState().add(copy)
      useViewModelStore.getState().add('copy', createViewModel(copy))
      useViewModelStore
        .getState()
        .updateNodePositions('copy', new Map([['n1', [999, 999]]]))
      useViewModelStore.getState().exclusiveSelect('copy', ['n1'], [])
    })
    rerender(<CyjsRenderer network={copy} />)
    runAllFrames()

    // Nothing of the copy reaches the original's elements
    expect(cy.getElementById('n1').position()).not.toEqual({ x: 999, y: 999 })
    expect(cy.getElementById('n1').selected()).toBe(false)
    expect(screen.queryByTestId('cyjs-load-progress')).toBeNull()
  })
})
