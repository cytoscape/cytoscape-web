import { logModel } from '@/debug'
import { IdType } from '@/models/IdType'
import { Edge, Node } from '@/models/NetworkModel'
import { LayoutAlgorithm } from '@/models/LayoutModel/LayoutAlgorithm'
// Types only: the protocol module imports @antv/layout, which must load in
// the worker, never in the main bundle.
import type {
  G6LayoutRequest,
  G6LayoutWorkerMessage,
  G6LayoutWorkerReady,
} from './g6LayoutWorkerProtocol'

type Positions = Map<IdType, [number, number]>

interface Pending {
  resolve: (positions: Positions) => void
  reject: (error: Error) => void
  // Kept so a worker that fails to load can hand the run to the main thread
  nodes: Node[]
  edges: Edge[]
  algorithm: LayoutAlgorithm
}

// One worker, created on first use and kept for every later run. The worker
// posts a ready message once its module has loaded. A worker that errors
// after that is dropped and its runs fail; the next run starts a fresh one.
// A worker that errors before it never loaded (CSP worker-src, a 404 on its
// chunk), so the session stops creating workers.
let worker: Worker | undefined
let workerLoaded = false
let workersUnavailable = false
let nextRequestId = 0
const pending = new Map<number, Pending>()

/**
 * Run gForce, dagre or radial on the main thread. Dynamic so the layout
 * implementation stays out of the eager graph; this boundary is what keeps
 * @antv/layout in its own chunk.
 */
export const runG6LayoutInline = async (
  nodes: Node[],
  edges: Edge[],
  algorithm: LayoutAlgorithm,
): Promise<Positions> => {
  const { runAntvLayout } = await import('./runAntvLayout')
  let result: Positions = new Map()
  runAntvLayout(
    nodes,
    edges,
    (positions) => {
      result = positions
    },
    algorithm,
  )
  return result
}

/**
 * Build the request for one run. Only what runAntvLayout reads is posted:
 * node ids, edge endpoints and the parameters. Functions (the G6-era
 * `onTick` / `onLayoutEnd` placeholders) cannot be structured-cloned, and
 * runAntvLayout strips them anyway.
 */
export const toG6LayoutRequest = (
  requestId: number,
  nodes: Node[],
  edges: Edge[],
  algorithm: LayoutAlgorithm,
): G6LayoutRequest => {
  const parameters: Record<string, unknown> = {}
  Object.entries(algorithm.parameters as Record<string, unknown>).forEach(
    ([key, value]) => {
      if (typeof value !== 'function') {
        parameters[key] = value
      }
    },
  )
  return {
    requestId,
    nodes: nodes.map((node) => ({ id: node.id })),
    edges: edges.map((edge) => ({ id: edge.id, s: edge.s, t: edge.t })),
    parameters,
  }
}

const failAll = (error: Error): void => {
  const waiting = [...pending.values()]
  pending.clear()
  waiting.forEach(({ reject }) => reject(error))
}

const rerunAllInline = (): void => {
  const waiting = [...pending.values()]
  pending.clear()
  waiting.forEach(({ resolve, reject, nodes, edges, algorithm }) => {
    runG6LayoutInline(nodes, edges, algorithm).then(resolve, (error) =>
      reject(error instanceof Error ? error : new Error(String(error))),
    )
  })
}

const discardWorker = (): void => {
  worker?.terminate()
  worker = undefined
  workerLoaded = false
}

const isReady = (
  message: G6LayoutWorkerMessage,
): message is G6LayoutWorkerReady => 'ready' in message

const getWorker = (): Worker | undefined => {
  if (worker !== undefined) {
    return worker
  }
  if (workersUnavailable || typeof Worker === 'undefined') {
    return undefined
  }
  let created: Worker
  try {
    created = new Worker(new URL('./g6LayoutWorker.ts', import.meta.url), {
      type: 'module',
    })
  } catch (error) {
    logModel.warn(
      '[g6LayoutWorkerClient]: Web Worker unavailable, G6 layouts run on the main thread:',
      error,
    )
    return undefined
  }

  // A dropped worker can still deliver events queued before terminate();
  // they must not touch the state of the current one.
  created.onmessage = (event: MessageEvent<G6LayoutWorkerMessage>) => {
    if (worker !== created) {
      return
    }
    // Any message proves the module loaded
    workerLoaded = true
    const response = event.data
    if (isReady(response)) {
      return
    }
    const next = pending.get(response.requestId)
    if (next === undefined) {
      return
    }
    pending.delete(response.requestId)
    if (response.success) {
      next.resolve(new Map(response.positions))
    } else {
      next.reject(new Error(response.error || 'G6 layout failed in worker'))
    }
  }

  created.onerror = (event: ErrorEvent) => {
    if (worker !== created) {
      return
    }
    if (!workerLoaded) {
      // No ready message, so the worker never loaded: every run in flight,
      // and every later run this session, goes to the main thread.
      logModel.warn(
        '[g6LayoutWorkerClient]: Worker failed to load, G6 layouts run on the main thread:',
        event,
      )
      workersUnavailable = true
      discardWorker()
      rerunAllInline()
      return
    }
    // An uncaught error in a loaded worker, such as running out of memory
    // mid-run: every run in flight fails. Rerunning inline would put the
    // same heavy run on the main thread.
    logModel.error('[g6LayoutWorkerClient]: Worker error:', event)
    discardWorker()
    failAll(new Error(`G6 layout worker error: ${event.message ?? ''}`))
  }
  created.onmessageerror = () => {
    if (worker !== created) {
      return
    }
    discardWorker()
    failAll(new Error('G6 layout worker sent an unreadable message'))
  }

  worker = created
  return worker
}

/**
 * Run gForce, dagre or radial in the layout worker and resolve with the
 * final positions. Rejects when the algorithm throws or a loaded worker
 * fails. When the worker fails to load, the run moves to the main thread.
 *
 * @returns undefined when this session cannot use a module worker (no
 *   `Worker`, as in tests and old browsers, or an earlier worker failed to
 *   load); the caller runs inline.
 */
export const runG6LayoutInWorker = (
  nodes: Node[],
  edges: Edge[],
  algorithm: LayoutAlgorithm,
): Promise<Positions> | undefined => {
  const target = getWorker()
  if (target === undefined) {
    return undefined
  }
  const requestId = nextRequestId++
  return new Promise((resolve, reject) => {
    pending.set(requestId, { resolve, reject, nodes, edges, algorithm })
    try {
      target.postMessage(toG6LayoutRequest(requestId, nodes, edges, algorithm))
    } catch (error) {
      pending.delete(requestId)
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

/**
 * Terminate the worker, fail any run in flight and allow workers again.
 * For tests.
 */
export const disposeG6LayoutWorker = (): void => {
  discardWorker()
  workersUnavailable = false
  failAll(new Error('G6 layout worker disposed'))
}
