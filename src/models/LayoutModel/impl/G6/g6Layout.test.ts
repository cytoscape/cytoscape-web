// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { IdType } from '@/models/IdType'
import { Edge, Network, Node } from '@/models/NetworkModel'
import { runEngineLayout } from '../runEngineLayout'
import { G6Algorithms } from './Algorithms/g6Algorithms'
import { G6Layout } from './g6Layout'
import { disposeG6LayoutWorker } from './g6LayoutWorkerClient'
import {
  G6_LAYOUT_WORKER_READY,
  G6LayoutRequest,
  G6LayoutWorkerMessage,
  handleG6LayoutRequest,
} from './g6LayoutWorkerProtocol'
import { runAntvLayout } from './runAntvLayout'

vi.mock('@/debug', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/debug')>()),
  logUi: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
  logModel: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

// The real implementation behind a spy, so a test can tell whether the
// algorithm ran on this thread.
vi.mock('./runAntvLayout', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./runAntvLayout')>()
  return { runAntvLayout: vi.fn(actual.runAntvLayout) }
})

type Positions = Map<IdType, [number, number]>

const nodes: Node[] = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }))
const edges: Edge[] = [
  { id: 'e1', s: 'a', t: 'b' },
  { id: 'e2', s: 'a', t: 'c' },
  { id: 'e3', s: 'b', t: 'd' },
  { id: 'e4', s: 'c', t: 'e' },
]

type Reply = (request: G6LayoutRequest, worker: FakeWorker) => void

/**
 * Stands in for the module worker; `reply` decides what it answers. Like the
 * built worker, it posts the ready message once its module has loaded, unless
 * `loads` is false.
 */
class FakeWorker {
  static instances: FakeWorker[] = []
  static reply: Reply = () => undefined
  static loads = true
  onmessage: ((event: { data: G6LayoutWorkerMessage }) => void) | null = null
  onerror: ((event: { message: string }) => void) | null = null
  onmessageerror: (() => void) | null = null
  posted: G6LayoutRequest[] = []
  terminated = false

  constructor(
    readonly url: URL,
    readonly options: WorkerOptions,
  ) {
    FakeWorker.instances.push(this)
    if (FakeWorker.loads) {
      setTimeout(() => this.onmessage?.({ data: G6_LAYOUT_WORKER_READY }), 0)
    }
  }

  postMessage(data: G6LayoutRequest): void {
    // What a real worker receives: a structured clone, which throws on a
    // function value.
    const request = structuredClone(data)
    this.posted.push(request)
    setTimeout(() => FakeWorker.reply(request, this), 0)
  }

  terminate(): void {
    this.terminated = true
  }
}

/** The worker as built: runs the request through the worker's handler */
const runsHandler: Reply = (request, worker) =>
  worker.onmessage?.({ data: handleG6LayoutRequest(request) })

const applyAndCollect = async (
  algorithmName: string,
): Promise<Positions | undefined> => {
  let result: Positions | undefined
  await G6Layout.apply(
    nodes,
    edges,
    (positions) => {
      result = positions
    },
    G6Algorithms[algorithmName],
  )
  return result
}

describe('G6Layout.apply', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    FakeWorker.instances = []
    FakeWorker.reply = runsHandler
    FakeWorker.loads = true
  })

  afterEach(() => {
    disposeG6LayoutWorker()
    vi.unstubAllGlobals()
  })

  describe('with Worker', () => {
    beforeEach(() => {
      vi.stubGlobal('Worker', FakeWorker)
    })

    it('posts the network to the worker and does not run the algorithm on the main thread', async () => {
      FakeWorker.reply = (request, worker) =>
        worker.onmessage?.({
          data: {
            requestId: request.requestId,
            success: true,
            positions: [
              ['a', [1, 2]],
              ['b', [3, 4]],
            ],
          },
        })

      const result = await applyAndCollect('gForce')

      expect(runAntvLayout).not.toHaveBeenCalled()
      expect(FakeWorker.instances).toHaveLength(1)
      const [worker] = FakeWorker.instances
      expect(worker.options).toEqual({ type: 'module' })
      expect(worker.posted).toHaveLength(1)
      const [request] = worker.posted
      expect(request.nodes.map((n) => n.id)).toEqual(['a', 'b', 'c', 'd', 'e'])
      expect(request.edges).toEqual(edges)
      // The G6-era callbacks cannot cross into a worker
      expect(request.parameters.type).toBe('gForce')
      expect(request.parameters).not.toHaveProperty('onTick')
      expect(request.parameters).not.toHaveProperty('onLayoutEnd')
      expect(result).toEqual(
        new Map([
          ['a', [1, 2]],
          ['b', [3, 4]],
        ]),
      )
    })

    it('reuses one worker across runs', async () => {
      await applyAndCollect('dagre')
      await applyAndCollect('radial')
      expect(FakeWorker.instances).toHaveLength(1)
      expect(FakeWorker.instances[0].posted).toHaveLength(2)
    })

    it('gives dagre the same positions as the inline run', async () => {
      let inline: Positions | undefined
      runAntvLayout(
        nodes,
        edges,
        (positions) => {
          inline = positions
        },
        G6Algorithms.dagre,
      )

      const viaWorker = await applyAndCollect('dagre')

      expect(inline?.size).toBe(nodes.length)
      expect(viaWorker).toEqual(inline)
    })

    it('rejects when the algorithm fails in the worker', async () => {
      await expect(
        G6Layout.apply(nodes, edges, vi.fn(), {
          ...G6Algorithms.gForce,
          parameters: { type: 'not-a-layout' },
        }),
      ).rejects.toThrow(/not-a-layout/)
    })

    it('rejects when a loaded worker errors, and starts a fresh worker next time', async () => {
      // One result proves the worker loaded
      expect(await applyAndCollect('dagre')).toBeDefined()
      FakeWorker.reply = (_request, worker) =>
        worker.onerror?.({ message: 'boom' })
      const afterLayout = vi.fn()

      await expect(
        G6Layout.apply(nodes, edges, afterLayout, G6Algorithms.gForce),
      ).rejects.toThrow(/boom/)
      expect(afterLayout).not.toHaveBeenCalled()
      expect(FakeWorker.instances[0].terminated).toBe(true)

      FakeWorker.reply = runsHandler
      expect(await applyAndCollect('dagre')).toBeDefined()
      expect(FakeWorker.instances).toHaveLength(2)
    })

    it('rejects a crash on the first run of a loaded worker, and keeps using workers', async () => {
      // The module loaded and said so, then the run died without a reply
      // (out of memory): a run failure, not a load failure
      FakeWorker.reply = (_request, worker) =>
        worker.onerror?.({ message: 'out of memory' })
      const afterLayout = vi.fn()

      await expect(
        G6Layout.apply(nodes, edges, afterLayout, G6Algorithms.gForce),
      ).rejects.toThrow(/out of memory/)

      // The heavy run did not move to the main thread
      expect(runAntvLayout).not.toHaveBeenCalled()
      expect(afterLayout).not.toHaveBeenCalled()
      expect(FakeWorker.instances[0].terminated).toBe(true)

      FakeWorker.reply = runsHandler
      expect(await applyAndCollect('dagre')).toBeDefined()
      // A fresh worker took the next run
      expect(FakeWorker.instances).toHaveLength(2)
      expect(FakeWorker.instances[1].posted).toHaveLength(1)
    })

    it('ignores a ready message from a worker it already dropped', async () => {
      FakeWorker.loads = false
      FakeWorker.reply = () => undefined
      const run = applyAndCollect('dagre')
      const [stale] = FakeWorker.instances
      stale.onerror?.({ message: 'failed to load' })
      await run
      stale.onmessage?.({ data: G6_LAYOUT_WORKER_READY })

      await applyAndCollect('radial')

      // Still inline: the late message did not mark workers usable
      expect(FakeWorker.instances).toHaveLength(1)
      expect(runAntvLayout).toHaveBeenCalledTimes(2)
    })

    it('reruns inline when the worker fails to load, and stays inline', async () => {
      // A CSP worker-src block or a 404 on the worker chunk: an error
      // event before the ready message
      FakeWorker.loads = false
      FakeWorker.reply = (_request, worker) =>
        worker.onerror?.({ message: 'failed to load' })

      const first = await applyAndCollect('dagre')

      expect(first?.size).toBe(nodes.length)
      expect(runAntvLayout).toHaveBeenCalledTimes(1)
      expect(FakeWorker.instances).toHaveLength(1)
      expect(FakeWorker.instances[0].terminated).toBe(true)

      const second = await applyAndCollect('radial')

      expect(second?.size).toBe(nodes.length)
      expect(runAntvLayout).toHaveBeenCalledTimes(2)
      // No new worker for the rest of the session
      expect(FakeWorker.instances).toHaveLength(1)
    })

    it('reruns every run in flight inline when the worker fails to load', async () => {
      FakeWorker.loads = false
      FakeWorker.reply = () => undefined
      const runs = [applyAndCollect('dagre'), applyAndCollect('radial')]
      FakeWorker.instances[0].onerror?.({ message: 'failed to load' })

      const results = await Promise.all(runs)

      expect(results.map((r) => r?.size)).toEqual([nodes.length, nodes.length])
      expect(FakeWorker.instances).toHaveLength(1)
      expect(FakeWorker.instances[0].posted).toHaveLength(2)
    })

    it('rejects a load-failure rerun when the algorithm throws inline', async () => {
      FakeWorker.loads = false
      FakeWorker.reply = (_request, worker) =>
        worker.onerror?.({ message: 'failed to load' })

      await expect(
        G6Layout.apply(nodes, edges, vi.fn(), {
          ...G6Algorithms.gForce,
          parameters: { type: 'not-a-layout' },
        }),
      ).rejects.toThrow(/not-a-layout/)
    })
  })

  describe('without Worker', () => {
    it('runs inline', async () => {
      vi.stubGlobal('Worker', undefined)

      const result = await applyAndCollect('dagre')

      expect(runAntvLayout).toHaveBeenCalledTimes(1)
      expect(result?.size).toBe(nodes.length)
    })
  })
})

describe('runEngineLayout with G6Layout in a worker', () => {
  const network = { id: 'net1', nodes, edges } as unknown as Network

  beforeEach(() => {
    vi.clearAllMocks()
    FakeWorker.instances = []
    FakeWorker.loads = true
    vi.stubGlobal('Worker', FakeWorker)
  })

  afterEach(() => {
    disposeG6LayoutWorker()
    vi.unstubAllGlobals()
  })

  it('lowers the flag once and records nothing when the worker fails', async () => {
    // A loaded worker: a load failure would rerun inline instead
    FakeWorker.reply = runsHandler
    await G6Layout.apply(nodes, edges, vi.fn(), G6Algorithms.dagre)
    FakeWorker.reply = (_request, worker) =>
      worker.onerror?.({ message: 'boom' })
    const afterLayout = vi.fn()
    const setIsRunning = vi.fn()
    const onFailed = vi.fn()

    const started = runEngineLayout({
      engine: G6Layout,
      algorithm: G6Algorithms.gForce,
      network,
      networkId: 'net1',
      afterLayout,
      startLayout: () => true,
      setIsRunning,
      onFailed,
    })
    await vi.waitFor(() => expect(onFailed).toHaveBeenCalledTimes(1))

    expect(started).toBe(true)
    // afterLayout is what writes positions and the undo entry
    expect(afterLayout).not.toHaveBeenCalled()
    expect(setIsRunning).toHaveBeenCalledTimes(1)
    expect(setIsRunning).toHaveBeenCalledWith(false)
  })
})

describe('g6LayoutWorker', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('posts the ready message when its module loads, before any request', async () => {
    const postMessage = vi.fn()
    vi.stubGlobal('self', { postMessage })

    await import('./g6LayoutWorker')

    expect(postMessage).toHaveBeenCalledTimes(1)
    expect(postMessage).toHaveBeenCalledWith(G6_LAYOUT_WORKER_READY)
  })
})
