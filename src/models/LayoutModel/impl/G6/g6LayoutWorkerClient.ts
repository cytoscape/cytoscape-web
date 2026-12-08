import { logModel } from '@/debug'
import { IdType } from '@/models/IdType'
import { Edge, Node } from '@/models/NetworkModel'
import { LayoutAlgorithm } from '@/models/LayoutModel/LayoutAlgorithm'
// Types only: the protocol module imports @antv/layout, which must load in
// the worker, never in the main bundle.
import type {
  G6LayoutRequest,
  G6LayoutResponse,
} from './g6LayoutWorkerProtocol'

interface Pending {
  resolve: (positions: Map<IdType, [number, number]>) => void
  reject: (error: Error) => void
}

// One worker, created on first use and kept for every later run. A worker
// that errors is dropped; the next run starts a fresh one.
let worker: Worker | undefined
let nextRequestId = 0
const pending = new Map<number, Pending>()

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

const discardWorker = (): void => {
  worker?.terminate()
  worker = undefined
}

const getWorker = (): Worker | undefined => {
  if (worker !== undefined) {
    return worker
  }
  if (typeof Worker === 'undefined') {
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

  created.onmessage = (event: MessageEvent<G6LayoutResponse>) => {
    const response = event.data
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

  // A load failure or an uncaught error: every run in flight fails.
  created.onerror = (event: ErrorEvent) => {
    logModel.error('[g6LayoutWorkerClient]: Worker error:', event)
    discardWorker()
    failAll(new Error(`G6 layout worker error: ${event.message ?? ''}`))
  }
  created.onmessageerror = () => {
    discardWorker()
    failAll(new Error('G6 layout worker sent an unreadable message'))
  }

  worker = created
  return worker
}

/**
 * Run gForce, dagre or radial in the layout worker and resolve with the
 * final positions. Rejects when the algorithm throws or the worker fails.
 *
 * @returns undefined when this environment cannot start a module worker
 *   (no `Worker`, as in tests and old browsers); the caller runs inline.
 */
export const runG6LayoutInWorker = (
  nodes: Node[],
  edges: Edge[],
  algorithm: LayoutAlgorithm,
): Promise<Map<IdType, [number, number]>> | undefined => {
  const target = getWorker()
  if (target === undefined) {
    return undefined
  }
  const requestId = nextRequestId++
  return new Promise((resolve, reject) => {
    pending.set(requestId, { resolve, reject })
    try {
      target.postMessage(toG6LayoutRequest(requestId, nodes, edges, algorithm))
    } catch (error) {
      pending.delete(requestId)
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

/** Terminate the worker and fail any run in flight. For tests. */
export const disposeG6LayoutWorker = (): void => {
  discardWorker()
  failAll(new Error('G6 layout worker disposed'))
}
