import { IdType } from '@/models/IdType'
import { Edge, Node } from '@/models/NetworkModel'
import { LayoutAlgorithm } from '@/models/LayoutModel/LayoutAlgorithm'
import { runAntvLayout } from './runAntvLayout'

/** One layout run, posted from g6LayoutWorkerClient.ts to g6LayoutWorker.ts */
export interface G6LayoutRequest {
  requestId: number
  nodes: Node[]
  edges: Edge[]
  /** The algorithm's parameters with function values removed */
  parameters: Record<string, unknown>
}

export type G6LayoutResponse =
  | {
      requestId: number
      success: true
      positions: Array<[IdType, [number, number]]>
    }
  | { requestId: number; success: false; error: string }

/**
 * Posted once by g6LayoutWorker.ts when its module, @antv/layout included,
 * has loaded. An error before it is a load failure; an error after it is a
 * failed run.
 */
export const G6_LAYOUT_WORKER_READY = { ready: true } as const

export type G6LayoutWorkerReady = typeof G6_LAYOUT_WORKER_READY

/** Everything g6LayoutWorker.ts posts to g6LayoutWorkerClient.ts */
export type G6LayoutWorkerMessage = G6LayoutResponse | G6LayoutWorkerReady

/**
 * Runs one request; the worker posts the result back unchanged. Lives apart
 * from g6LayoutWorker.ts so tests can run it without a worker global, and
 * apart from the client because it imports @antv/layout, which must stay out
 * of the main bundle.
 */
export const handleG6LayoutRequest = (
  request: G6LayoutRequest,
): G6LayoutResponse => {
  const { requestId, nodes, edges, parameters } = request
  try {
    let positions: Array<[IdType, [number, number]]> = []
    runAntvLayout(
      nodes,
      edges,
      (positionMap) => {
        positions = Array.from(positionMap.entries())
      },
      { parameters } as unknown as LayoutAlgorithm,
    )
    return { requestId, success: true, positions }
  } catch (error) {
    return {
      requestId,
      success: false,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}
