import { act, renderHook } from '@testing-library/react'
import type { Core } from 'cytoscape'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useNodeGraphicsStore } from '../../../data/hooks/stores/NodeGraphicsStore'
import type { IdType } from '../../../models/IdType'
import type { NodeGraphicsRenderHook } from '../../../models/StoreModel/NodeGraphicsStoreModel'
import type { Table } from '../../../models/TableModel'
import type { ValueType } from '../../../models/TableModel'
import { applyNodeGraphics, resetNodeGraphics } from './nodeGraphicsApply'
import { useNodeGraphicsSync } from './useNodeGraphicsSync'

// ── Mocks ─────────────────────────────────────────────────────────────────────
// A real (minimal) zustand store for tables, so the hook's selector subscription
// re-renders exactly as it does in the app. ViewModelStore and hydrationContext
// only need getState-level stubs.

vi.mock('../../../data/hooks/stores/TableStore', async () => {
  const { create } = await import('zustand')
  return {
    useTableStore: create<{ tables: Record<string, { nodeTable: Table }> }>(
      () => ({ tables: {} }),
    ),
  }
})

const mockGetViewModel = vi.fn(() => undefined)
vi.mock('../../../data/hooks/stores/ViewModelStore', () => ({
  useViewModelStore: {
    getState: () => ({ getViewModel: mockGetViewModel }),
  },
}))

const mockIsHydrating = vi.fn(() => false)
vi.mock('../../../data/hooks/stores/hydrationContext', () => ({
  isHydrating: () => mockIsHydrating(),
}))

// ── Helpers ───────────────────────────────────────────────────────────────────

const COALESCE_MS = 50

const tableOf = (rows: Array<[IdType, Record<string, ValueType>]>): Table =>
  ({ id: 't', columns: [], rows: new Map(rows) }) as unknown as Table

/** Replace a network's node table, mimicking a TableStore write. */
const setNodeTable = async (networkId: string, table: Table): Promise<void> => {
  const { useTableStore } = await import(
    '../../../data/hooks/stores/TableStore'
  )
  ;(useTableStore as any).setState({
    tables: {
      ...(useTableStore as any).getState().tables,
      [networkId]: { nodeTable: table },
    },
  })
}

/** Run the coalescing timer plus enough animation frames to drain all chunks. */
const drain = async (frames = 5): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(COALESCE_MS + 1)
  })
  for (let i = 0; i < frames; i++) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20)
    })
  }
}

const registerHook = (
  render: NodeGraphicsRenderHook,
  appId = 'app-a',
): void => {
  act(() => {
    useNodeGraphicsStore
      .getState()
      .setHook({ hookId: `hook-${appId}`, appId, render })
  })
}

const imagesFor = (networkId: string): Record<string, unknown> =>
  useNodeGraphicsStore.getState().images[networkId] ?? {}

describe('useNodeGraphicsSync', () => {
  beforeEach(async () => {
    vi.useFakeTimers({
      toFake: [
        'setTimeout',
        'clearTimeout',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'performance',
      ],
    })
    vi.clearAllMocks()
    mockIsHydrating.mockReturnValue(false)
    const { useTableStore } = await import(
      '../../../data/hooks/stores/TableStore'
    )
    ;(useTableStore as any).setState({ tables: {} })
    useNodeGraphicsStore.setState({
      hooks: [],
      images: {},
      refreshRequests: {},
      refreshSequence: {},
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns undefined and runs nothing when no hook is registered', async () => {
    await setNodeTable('net1', tableOf([['n1', { score: 1 }]]))

    const { result } = renderHook(() => useNodeGraphicsSync('net1'))
    await drain()

    expect(result.current).toBeUndefined()
    expect(imagesFor('net1')).toEqual({})
  })

  it('runs the hook for every node on mount', async () => {
    await setNodeTable(
      'net1',
      tableOf([
        ['n1', { score: 1 }],
        ['n2', { score: 2 }],
      ]),
    )
    const render = vi.fn(() => 'https://example.com/a.png')
    registerHook(render)

    renderHook(() => useNodeGraphicsSync('net1'))
    await drain()

    expect(render).toHaveBeenCalledTimes(2)
    expect(Object.keys(imagesFor('net1')).sort()).toEqual(['n1', 'n2'])
  })

  it('passes a copy of the row, so a hook cannot mutate host state', async () => {
    const row = { score: 1 }
    await setNodeTable('net1', tableOf([['n1', row]]))
    const render = vi.fn((req: any) => {
      req.attributes.score = 999
      return 'https://example.com/a.png'
    })
    registerHook(render)

    renderHook(() => useNodeGraphicsSync('net1'))
    await drain()

    expect(row.score).toBe(1)
  })

  it('copies list attributes, so a hook cannot reach the host array', async () => {
    // A spread shares every array value with the host table. Immer freezes
    // those, so a hook writing to one either corrupts host data or throws.
    const row = { tags: ['a', 'b'] }
    await setNodeTable('net1', tableOf([['n1', row]]))
    registerHook((req: any) => {
      req.attributes.tags.push('c')
      return 'https://example.com/a.png'
    })

    renderHook(() => useNodeGraphicsSync('net1'))
    await drain()

    expect(row.tags).toEqual(['a', 'b'])
  })

  it('skips a node when the hook returns null', async () => {
    await setNodeTable(
      'net1',
      tableOf([
        ['n1', { keep: true }],
        ['n2', { keep: false }],
      ]),
    )
    registerHook((req) =>
      req.attributes.keep === true ? 'https://example.com/a.png' : null,
    )

    renderHook(() => useNodeGraphicsSync('net1'))
    await drain()

    expect(Object.keys(imagesFor('net1'))).toEqual(['n1'])
  })

  describe('invalidation', () => {
    it('re-runs only the rows a table edit touched', async () => {
      const untouched = { score: 1 }
      await setNodeTable(
        'net1',
        tableOf([
          ['n1', untouched],
          ['n2', { score: 2 }],
        ]),
      )
      const render = vi.fn<NodeGraphicsRenderHook>(
        () => 'https://example.com/a.png',
      )
      registerHook(render)

      renderHook(() => useNodeGraphicsSync('net1'))
      await drain()
      expect(render).toHaveBeenCalledTimes(2)
      render.mockClear()

      // Only n2's row object changes.
      await act(async () => {
        await setNodeTable(
          'net1',
          tableOf([
            ['n1', untouched],
            ['n2', { score: 99 }],
          ]),
        )
      })
      await drain()

      expect(render).toHaveBeenCalledTimes(1)
      expect(render.mock.calls[0][0].nodeId).toBe('n2')
    })

    it('coalesces a burst of writes into one flush', async () => {
      const rows: Array<[string, Record<string, ValueType>]> = Array.from(
        { length: 5 },
        (_, i) => [`n${i}`, { score: i }],
      )
      await setNodeTable('net1', tableOf(rows))
      const render = vi.fn<NodeGraphicsRenderHook>(
        () => 'https://example.com/a.png',
      )
      registerHook(render)

      renderHook(() => useNodeGraphicsSync('net1'))
      await drain()
      render.mockClear()

      // Three writes inside the coalescing window, each rebuilding every row —
      // as a column rename does.
      await act(async () => {
        for (let pass = 1; pass <= 3; pass++) {
          await setNodeTable(
            'net1',
            tableOf(rows.map(([id, r]) => [id, { ...r, pass }])),
          )
        }
      })
      await drain()

      // One flush over 5 nodes, not three.
      expect(render).toHaveBeenCalledTimes(5)
    })

    it('drops a deleted node’s image without calling the hook', async () => {
      const keep = { score: 1 }
      await setNodeTable(
        'net1',
        tableOf([
          ['n1', keep],
          ['n2', { score: 2 }],
        ]),
      )
      const render = vi.fn<NodeGraphicsRenderHook>(
        () => 'https://example.com/a.png',
      )
      registerHook(render)

      renderHook(() => useNodeGraphicsSync('net1'))
      await drain()
      render.mockClear()

      await act(async () => {
        await setNodeTable('net1', tableOf([['n1', keep]]))
      })
      await drain()

      expect(imagesFor('net1').n2).toBeUndefined()
      expect(render).not.toHaveBeenCalled()
    })

    it('re-runs everything when an app calls refresh', async () => {
      await setNodeTable('net1', tableOf([['n1', { score: 1 }]]))
      let url = 'https://example.com/a.png'
      const render = vi.fn(() => url)
      registerHook(render)

      renderHook(() => useNodeGraphicsSync('net1'))
      await drain()
      render.mockClear()

      url = 'https://example.com/b.png'
      act(() => {
        useNodeGraphicsStore.getState().requestRefresh('net1')
      })
      await drain()

      expect(render).toHaveBeenCalledTimes(1)
      expect((imagesFor('net1').n1 as any).image).toBe(
        'https://example.com/b.png',
      )
    })

    it('re-runs only the nodes named in a scoped refresh', async () => {
      await setNodeTable(
        'net1',
        tableOf([
          ['n1', { score: 1 }],
          ['n2', { score: 2 }],
        ]),
      )
      const render = vi.fn<NodeGraphicsRenderHook>(
        () => 'https://example.com/a.png',
      )
      registerHook(render)

      renderHook(() => useNodeGraphicsSync('net1'))
      await drain()
      render.mockClear()

      act(() => {
        useNodeGraphicsStore.getState().requestRefresh('net1', ['n2'])
      })
      await drain()

      expect(render).toHaveBeenCalledTimes(1)
      expect(render.mock.calls[0][0].nodeId).toBe('n2')
    })

    it('skips a re-run whose image is unchanged', async () => {
      await setNodeTable('net1', tableOf([['n1', { score: 1 }]]))
      registerHook(() => 'https://example.com/a.png')

      renderHook(() => useNodeGraphicsSync('net1'))
      await drain()
      const first = imagesFor('net1').n1

      await act(async () => {
        await setNodeTable('net1', tableOf([['n1', { score: 2 }]]))
      })
      await drain()

      // Identical image string → no new entry, so Cytoscape's unbounded image
      // cache is not re-entered for nothing.
      expect(imagesFor('net1').n1).toBe(first)
    })

    it('records a re-run that changes only a non-image field', async () => {
      // The skip must compare every resolved field. Keying it on the image
      // string alone swallowed a hook that dimmed a node without changing the
      // URL, so the renderer never saw the new opacity.
      await setNodeTable('net1', tableOf([['n1', { score: 1 }]]))
      let opacity = 1
      registerHook(() => ({ image: 'https://example.com/a.png', opacity }))

      renderHook(() => useNodeGraphicsSync('net1'))
      await drain()
      expect((imagesFor('net1').n1 as any).opacity).toBe(1)

      opacity = 0.25
      act(() => {
        useNodeGraphicsStore.getState().requestRefresh('net1')
      })
      await drain()

      expect((imagesFor('net1').n1 as any).opacity).toBe(0.25)
      expect((imagesFor('net1').n1 as any).image).toBe(
        'https://example.com/a.png',
      )
    })
  })

  describe('hook lifecycle', () => {
    it('drops every image when the last hook is removed', async () => {
      await setNodeTable('net1', tableOf([['n1', { score: 1 }]]))
      registerHook(() => 'https://example.com/a.png')

      renderHook(() => useNodeGraphicsSync('net1'))
      await drain()
      expect(imagesFor('net1').n1).toBeDefined()

      act(() => {
        useNodeGraphicsStore.getState().removeAllByAppId('app-a')
      })
      await drain()

      expect(imagesFor('net1')).toEqual({})
    })

    it('re-runs every node when a hook is registered after mount', async () => {
      await setNodeTable('net1', tableOf([['n1', { score: 1 }]]))

      renderHook(() => useNodeGraphicsSync('net1'))
      await drain()
      expect(imagesFor('net1')).toEqual({})

      const render = vi.fn<NodeGraphicsRenderHook>(
        () => 'https://example.com/a.png',
      )
      registerHook(render)
      await drain()

      expect(render).toHaveBeenCalledTimes(1)
    })

    it('lets a second hook serve nodes the first declines', async () => {
      await setNodeTable(
        'net1',
        tableOf([
          ['n1', { owner: 'a' }],
          ['n2', { owner: 'b' }],
        ]),
      )
      registerHook(
        (req) =>
          req.attributes.owner === 'a' ? 'https://a.example/x.png' : null,
        'app-a',
      )
      registerHook(
        (req) =>
          req.attributes.owner === 'b' ? 'https://b.example/x.png' : null,
        'app-b',
      )

      renderHook(() => useNodeGraphicsSync('net1'))
      await drain()

      expect((imagesFor('net1').n1 as any).image).toBe(
        'https://a.example/x.png',
      )
      expect((imagesFor('net1').n2 as any).image).toBe(
        'https://b.example/x.png',
      )
    })

    it("stacks every hook's images on a node, sorted by order", async () => {
      await setNodeTable('net1', tableOf([['n1', { owner: 'a' }]]))
      // Registered first but ordered above: order decides, not load order.
      registerHook(
        () => ({ image: 'https://a.example/chart.png', order: 4 }),
        'app-a',
      )
      registerHook(
        () => [
          { image: 'https://b.example/ball.png', order: 1 },
          { image: 'https://b.example/shine.png', order: 1 },
        ],
        'app-b',
      )

      renderHook(() => useNodeGraphicsSync('net1'))
      await drain()

      const g = imagesFor('net1').n1 as any
      expect(g.image).toBe('https://b.example/ball.png')
      expect(g.above.map((l: any) => l.image)).toEqual([
        'https://b.example/shine.png',
        'https://a.example/chart.png',
      ])
      // Attribution lists hooks in registration order.
      expect(g.hookId).toBe('hook-app-a')
      expect(g.hookIds).toEqual(['hook-app-a', 'hook-app-b'])
    })

    it('restacks without a hook that is removed', async () => {
      await setNodeTable('net1', tableOf([['n1', {}]]))
      registerHook(() => 'https://a.example/x.png', 'app-a')
      registerHook(() => 'https://b.example/y.png', 'app-b')
      renderHook(() => useNodeGraphicsSync('net1'))
      await drain()
      expect((imagesFor('net1').n1 as any).above).toHaveLength(1)

      act(() => {
        useNodeGraphicsStore.getState().removeAllByAppId('app-b')
      })
      await drain()

      const g = imagesFor('net1').n1 as any
      expect(g.image).toBe('https://a.example/x.png')
      expect(g.above).toBeUndefined()
      expect(g.hookIds).toBeUndefined()
    })

    it('clears the network on unmount', async () => {
      await setNodeTable('net1', tableOf([['n1', { score: 1 }]]))
      registerHook(() => 'https://example.com/a.png')

      const { unmount } = renderHook(() => useNodeGraphicsSync('net1'))
      await drain()
      expect(imagesFor('net1').n1).toBeDefined()

      act(() => {
        unmount()
      })

      expect(imagesFor('net1')).toEqual({})
    })
  })

  describe('failure containment', () => {
    it('yields no image for a node whose hook throws', async () => {
      await setNodeTable('net1', tableOf([['n1', { score: 1 }]]))
      registerHook(() => {
        throw new Error('boom')
      })

      renderHook(() => useNodeGraphicsSync('net1'))
      await drain()

      expect(imagesFor('net1')).toEqual({})
    })

    it('keeps rendering other nodes when one call throws', async () => {
      await setNodeTable(
        'net1',
        tableOf([
          ['n1', { bad: true }],
          ['n2', { bad: false }],
        ]),
      )
      registerHook((req) => {
        if (req.attributes.bad === true) throw new Error('boom')
        return 'https://example.com/a.png'
      })

      renderHook(() => useNodeGraphicsSync('net1'))
      await drain()

      expect(Object.keys(imagesFor('net1'))).toEqual(['n2'])
    })

    it('stops calling a hook that exhausts its failure budget', async () => {
      // 25 nodes, all throwing, against a budget of 20.
      const rows: Array<[string, Record<string, ValueType>]> = Array.from(
        { length: 25 },
        (_, i) => [`n${i}`, { score: i }],
      )
      await setNodeTable('net1', tableOf(rows))
      const render = vi.fn(() => {
        throw new Error('boom')
      })
      registerHook(render)

      renderHook(() => useNodeGraphicsSync('net1'))
      await drain()

      // Bounded above by the budget, and above zero — a hook that was never
      // called at all would otherwise satisfy this assertion.
      expect(render.mock.calls.length).toBeGreaterThan(0)
      expect(render.mock.calls.length).toBeLessThanOrEqual(20)
      render.mockClear()

      // A later edit must not revive it.
      await act(async () => {
        await setNodeTable(
          'net1',
          tableOf(rows.map(([id, r]) => [id, { ...r, again: true }])),
        )
      })
      await drain()

      expect(render).not.toHaveBeenCalled()
    })

    it('keeps the images a hook produced before it was disabled', async () => {
      // A tripped circuit breaker is not a decline. Clearing here would erase
      // every image the hook drew while it was healthy.
      const rows: Array<[string, Record<string, ValueType>]> = Array.from(
        { length: 25 },
        (_, i) => [`n${i}`, { score: i }],
      )
      await setNodeTable('net1', tableOf(rows))
      let throwing = false
      registerHook(() => {
        if (throwing) throw new Error('boom')
        return 'https://example.com/a.png'
      })

      renderHook(() => useNodeGraphicsSync('net1'))
      await drain()
      expect(Object.keys(imagesFor('net1'))).toHaveLength(25)

      throwing = true
      await act(async () => {
        await setNodeTable(
          'net1',
          tableOf(rows.map(([id, r]) => [id, { ...r, again: true }])),
        )
      })
      await drain()

      expect(Object.keys(imagesFor('net1'))).toHaveLength(25)
    })

    it('leaves a disabled hook disabled when another app registers one', async () => {
      // The hook list changes whenever any app registers, so resetting the
      // circuit breaker there would revive every hook it had disabled.
      const rows: Array<[string, Record<string, ValueType>]> = Array.from(
        { length: 25 },
        (_, i) => [`n${i}`, { score: i }],
      )
      await setNodeTable('net1', tableOf(rows))
      const bad = vi.fn(() => {
        throw new Error('boom')
      })
      registerHook(bad, 'app-a')

      renderHook(() => useNodeGraphicsSync('net1'))
      await drain()
      expect(bad.mock.calls.length).toBeGreaterThan(0)
      bad.mockClear()

      registerHook(() => null, 'app-b')
      await drain()

      expect(bad).not.toHaveBeenCalled()
    })

    it('keeps rendering later nodes when a returned value cannot be read', async () => {
      // Normalization reads the value's properties, so a throwing getter throws
      // outside the hook call. Unguarded, it kills the rest of the chunk.
      await setNodeTable(
        'net1',
        tableOf([
          ['n1', { bad: true }],
          ['n2', { bad: false }],
        ]),
      )
      registerHook((req) => {
        if (req.attributes.bad !== true) return 'https://example.com/a.png'
        return {
          get image(): string {
            throw new Error('hostile getter')
          },
        }
      })

      renderHook(() => useNodeGraphicsSync('net1'))
      await drain()

      expect(Object.keys(imagesFor('net1'))).toEqual(['n2'])
    })

    it('does not resurrect a node deleted after the flush began', async () => {
      // `targets` is a snapshot. Rows must be read from the live table, or a
      // chunk running after the deletion writes the image back.
      await setNodeTable(
        'net1',
        tableOf([
          ['n1', { score: 1 }],
          ['n2', { score: 2 }],
        ]),
      )
      registerHook(() => 'https://example.com/a.png')

      renderHook(() => useNodeGraphicsSync('net1'))
      // Runs the coalescing timer only: the flush queues its first chunk for
      // the next frame.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(COALESCE_MS + 1)
      })
      await act(async () => {
        await setNodeTable('net1', tableOf([['n1', { score: 1 }]]))
      })
      await drain()

      expect(Object.keys(imagesFor('net1'))).toEqual(['n1'])
    })

    it('finishes the nodes left over when the table vanishes mid-flush', async () => {
      // A peer-tab replace clears the table before setting the new one. A chunk
      // landing in that gap must put its unprocessed nodes back, or they keep
      // stale images: the replacement carries the same rows, so the table-diff
      // effect finds nothing changed and never re-queues them.
      const rows: Array<[string, Record<string, ValueType>]> = Array.from(
        { length: 500 },
        (_, i) => [`n${i}`, { score: i }],
      )
      await setNodeTable('net1', tableOf(rows))
      registerHook(() => 'https://example.com/a.png')

      renderHook(() => useNodeGraphicsSync('net1'))
      // Coalescing timer plus one frame: 200 of 500 nodes done, the rest queued.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(COALESCE_MS + 1)
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20)
      })
      expect(Object.keys(imagesFor('net1'))).toHaveLength(200)

      const { useTableStore } = await import(
        '../../../data/hooks/stores/TableStore'
      )
      await act(async () => {
        ;(useTableStore as any).setState({ tables: {} })
      })
      // The frame that finds no table.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20)
      })
      // Same rows, new object — the diff sees no change and queues nothing.
      await act(async () => {
        await setNodeTable('net1', tableOf(rows))
      })
      await drain(10)

      expect(Object.keys(imagesFor('net1'))).toHaveLength(500)
    })
  })

  describe('cross-tab hydration', () => {
    it('defers the flush while hydrating, then runs it', async () => {
      await setNodeTable('net1', tableOf([['n1', { score: 1 }]]))
      const render = vi.fn<NodeGraphicsRenderHook>(
        () => 'https://example.com/a.png',
      )
      registerHook(render)
      mockIsHydrating.mockReturnValue(true)

      renderHook(() => useNodeGraphicsSync('net1'))
      await drain()

      // A peer tab's write replaces the whole table, so every row looks changed.
      // Running then would re-derive the entire network for nothing.
      expect(render).not.toHaveBeenCalled()

      mockIsHydrating.mockReturnValue(false)
      await drain()

      expect(render).toHaveBeenCalledTimes(1)
    })
  })

  describe('network switching', () => {
    it('runs against the new network after a switch', async () => {
      await setNodeTable('net1', tableOf([['n1', { score: 1 }]]))
      await setNodeTable('net2', tableOf([['n9', { score: 9 }]]))
      const render = vi.fn<NodeGraphicsRenderHook>(
        () => 'https://example.com/a.png',
      )
      registerHook(render)

      const { rerender } = renderHook(
        ({ id }: { id: string }) => useNodeGraphicsSync(id),
        { initialProps: { id: 'net1' } },
      )
      await drain()
      render.mockClear()

      act(() => {
        rerender({ id: 'net2' })
      })
      await drain()

      expect(render.mock.calls.every((c) => c[0].networkId === 'net2')).toBe(
        true,
      )
      expect(imagesFor('net2').n9).toBeDefined()
    })

    it('does not write images for the old network after switching', async () => {
      // 500 nodes span multiple chunks, so a switch lands mid-flush.
      const rows: Array<[string, Record<string, ValueType>]> = Array.from(
        { length: 500 },
        (_, i) => [`n${i}`, { score: i }],
      )
      await setNodeTable('net1', tableOf(rows))
      await setNodeTable('net2', tableOf([['z1', { score: 0 }]]))
      registerHook(() => 'https://example.com/a.png')

      const { rerender } = renderHook(
        ({ id }: { id: string }) => useNodeGraphicsSync(id),
        { initialProps: { id: 'net1' } },
      )

      // Fire the coalescing timer and exactly one frame, leaving chunks queued.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(COALESCE_MS + 1)
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20)
      })

      act(() => {
        rerender({ id: 'net2' })
      })
      await drain(10)

      // The generation bump must have dropped the queued chunks; net1 was
      // cleared and nothing may have refilled it.
      expect(imagesFor('net1')).toEqual({})
      expect(imagesFor('net2').z1).toBeDefined()
    })
  })

  // ── Sync + apply, composed ─────────────────────────────────────────────────
  //
  // The tests above count hook invocations. These count the cy writes that
  // result, because "only that node re-renders" is a claim about BOTH: the hook
  // must run once, and exactly one element must be restyled. The two are
  // separate mechanisms (row diffing vs the apply layer's overlay diff), so a
  // regression in either would leave the other's test passing.
  //
  // Wires the real store, the real sync hook, and the real apply layer, with a
  // stub cy that records writes — mirroring CyjsRenderer's onNodeGraphicsChange
  // effect.
  describe('scoping of cy writes', () => {
    const NODE_IDS = ['n0', 'n1', 'n2', 'n3', 'n4']

    const stubCy = () => {
      const styleCalls: string[] = []
      const removeCalls: string[] = []
      const nodes = new Map(
        NODE_IDS.map((id) => [
          id,
          {
            style: vi.fn(() => styleCalls.push(id)),
            removeStyle: vi.fn(() => removeCalls.push(id)),
            empty: () => false,
            width: () => 40,
            height: () => 40,
          },
        ]),
      )
      const missing = {
        style: vi.fn(),
        removeStyle: vi.fn(),
        empty: () => true,
        width: () => 0,
        height: () => 0,
      }
      const cy = {
        startBatch: vi.fn(),
        endBatch: vi.fn(),
        getElementById: (id: string) => nodes.get(id) ?? missing,
      } as unknown as Core
      return { cy, styleCalls, removeCalls }
    }

    /** Mirrors CyjsRenderer: run the sync hook, apply whatever it returns. */
    const renderRenderer = (cy: Core, networkId: string) =>
      renderHook(() => {
        const graphics = useNodeGraphicsSync(networkId)
        useEffect(() => {
          applyNodeGraphics(cy, graphics)
        }, [graphics])
        return graphics
      })

    type Rows = Array<[string, Record<string, ValueType>]>

    /**
     * Row set whose objects keep their identity across calls, so a "single cell
     * edit" can be modelled faithfully: `InMemoryTable.setValue` clones the rows
     * Map but replaces only the one target row object. Building fresh objects
     * for every row would instead model a column operation.
     */
    const makeRows = (): {
      rows: Rows
      editOne: (id: string, score: number) => Rows
      rebuildAll: (extra: Record<string, ValueType>) => Rows
    } => {
      const rows: Rows = NODE_IDS.map((id, i) => [id, { score: i }])
      return {
        rows,
        editOne: (target, score) =>
          rows.map(([id, r]) => (id === target ? [id, { score }] : [id, r])),
        rebuildAll: (extra) => rows.map(([id, r]) => [id, { ...r, ...extra }]),
      }
    }

    it('writes to exactly one node when one row changes', async () => {
      const { cy, styleCalls, removeCalls } = stubCy()
      const table = makeRows()
      await setNodeTable('net1', tableOf(table.rows))
      const render = vi.fn<NodeGraphicsRenderHook>(
        ({ attributes }) => `https://example.com/${attributes.score}.png`,
      )
      registerHook(render)

      const view = renderRenderer(cy, 'net1')
      await drain()

      // All five painted on mount.
      expect(styleCalls.sort()).toEqual([...NODE_IDS].sort())
      styleCalls.length = 0
      removeCalls.length = 0
      render.mockClear()

      // Change n2's row only; every other row keeps its object identity.
      await act(async () => {
        await setNodeTable('net1', tableOf(table.editOne('n2', 99)))
      })
      await drain()

      // The hook ran once, for n2.
      expect(render).toHaveBeenCalledTimes(1)
      expect(render.mock.calls[0][0].nodeId).toBe('n2')

      // And exactly one element was restyled — not the whole network.
      expect(styleCalls).toEqual(['n2'])
      expect(removeCalls).toEqual([])

      view.unmount()
      resetNodeGraphics(cy)
    })

    it('writes nothing when a row changes but its image does not', async () => {
      const { cy, styleCalls } = stubCy()
      const table = makeRows()
      await setNodeTable('net1', tableOf(table.rows))
      // Image ignores the data, so an edit cannot change it.
      registerHook(() => 'https://example.com/constant.png')

      const view = renderRenderer(cy, 'net1')
      await drain()
      styleCalls.length = 0

      await act(async () => {
        await setNodeTable('net1', tableOf(table.editOne('n2', 99)))
      })
      await drain()

      // The de-dupe skips the store write, so no cy write either.
      expect(styleCalls).toEqual([])

      view.unmount()
      resetNodeGraphics(cy)
    })

    it('writes to every node when a column operation rebuilds every row', async () => {
      const { cy, styleCalls } = stubCy()
      const table = makeRows()
      await setNodeTable('net1', tableOf(table.rows))
      const render = vi.fn<NodeGraphicsRenderHook>(
        ({ attributes }) =>
          `https://example.com/${attributes.score}-${attributes.tag ?? ''}.png`,
      )
      registerHook(render)

      const view = renderRenderer(cy, 'net1')
      await drain()
      styleCalls.length = 0
      render.mockClear()

      // What createColumn / setColumnName / applyValueToElements actually do:
      // clone every row object. This is the case the coalescing window exists
      // for, and it legitimately restyles everything.
      await act(async () => {
        await setNodeTable('net1', tableOf(table.rebuildAll({ tag: 'x' })))
      })
      await drain()

      expect(render).toHaveBeenCalledTimes(NODE_IDS.length)
      expect(styleCalls.sort()).toEqual([...NODE_IDS].sort())

      view.unmount()
      resetNodeGraphics(cy)
    })

    it('removes the bypass from only the node whose hook stops returning one', async () => {
      const { cy, styleCalls, removeCalls } = stubCy()
      const table = makeRows()
      await setNodeTable('net1', tableOf(table.rows))
      // n2 drops out once its score passes 50.
      registerHook(({ attributes }) =>
        Number(attributes.score) > 50
          ? null
          : `https://example.com/${attributes.score}.png`,
      )

      const view = renderRenderer(cy, 'net1')
      await drain()
      styleCalls.length = 0
      removeCalls.length = 0

      await act(async () => {
        await setNodeTable('net1', tableOf(table.editOne('n2', 99)))
      })
      await drain()

      // A declined node has its image dropped from the store, which the apply
      // layer turns into one removeStyle — leaving the other four untouched.
      expect(removeCalls).toEqual(['n2'])
      expect(styleCalls).toEqual([])

      view.unmount()
      resetNodeGraphics(cy)
    })
  })

  it('tells the hook the node size, border and custom graphics layout', async () => {
    const { useVisualStyleStore } = await import(
      '../../../data/hooks/stores/VisualStyleStore'
    )
    const { useUiStateStore } = await import(
      '../../../data/hooks/stores/UiStateStore'
    )
    const { createVisualStyle } = await import(
      '../../../models/VisualStyleModel/impl/visualStyleFnImpl'
    )
    const vs = createVisualStyle()
    vs.nodeImageChartSize1.bypassMap.set('n1', 25)
    const savedStyles = useVisualStyleStore.getState().visualStyles
    const savedUi = useUiStateStore.getState().ui
    useVisualStyleStore.setState({ visualStyles: { net1: vs } } as never)
    useUiStateStore.setState({
      ui: {
        ...savedUi,
        visualStyleOptions: {
          net1: {
            visualEditorProperties: {
              nodeSizeLocked: true,
              nodeCustomGraphicsSizeSync: false,
            },
          },
        },
      },
    } as never)
    mockGetViewModel.mockReturnValue({
      nodeViews: {
        n1: {
          values: new Map<string, number>([
            ['nodeWidth', 80],
            ['nodeHeight', 50],
            ['nodeBorderWidth', 3],
          ]),
        },
      },
    } as never)

    try {
      await setNodeTable('net1', tableOf([['n1', { score: 1 }]]))
      const render = vi.fn<NodeGraphicsRenderHook>(() => null)
      registerHook(render)
      renderHook(() => useNodeGraphicsSync('net1'))
      await drain()

      const request = render.mock.calls[0][0]
      // Size-locked: drawn as a square of its height.
      expect(request.width).toBe(50)
      expect(request.height).toBe(50)
      expect(request.borderWidth).toBe(3)
      expect(request.customGraphics?.fitted).toBe(false)
      expect(request.customGraphics?.slots[0].size).toBe(25)
      expect(request.customGraphics?.slots).toHaveLength(9)
    } finally {
      useVisualStyleStore.setState({ visualStyles: savedStyles } as never)
      useUiStateStore.setState({ ui: savedUi } as never)
    }
  })
})
