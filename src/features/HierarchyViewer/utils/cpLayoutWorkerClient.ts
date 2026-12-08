import { logUi } from '../../../debug'
import { IdType } from '../../../models/IdType'
import { Table } from '../../../models/TableModel'
import { NodeView } from '../../../models/ViewModel'
import { CirclePackingView } from '../model/CirclePackingView'
import { measureSubnetworkStage } from './measureSubnetworkStage'

export interface CpLayoutInput {
  cpViewModel: CirclePackingView
  subsystemNodeId: IdType
  networkId: IdType
  nodeTable: Table
  nodeViews: Record<IdType, NodeView>
}

export interface CpLayoutWorkerClient {
  /** Cell View positions of the subnetwork's nodes, computed in the worker */
  run: (input: CpLayoutInput) => Promise<Map<IdType, [number, number]>>
  /** Terminate the worker once every pending run has settled */
  release: () => void
}

interface Pending {
  resolve: (positions: Map<IdType, [number, number]>) => void
  reject: (error: Error) => void
}

const startWorker = (): Worker =>
  new Worker(new URL('../workers/cpLayoutWorker.ts', import.meta.url), {
    type: 'module',
  })

/**
 * Start a `cpLayoutWorker` that serves every subnetwork the Sub Network Viewer
 * opens. Starting it when the viewer mounts takes the worker's start off the
 * click's path: it loads while the first subnetwork downloads.
 *
 * A worker error rejects the runs in flight and discards the worker. The next
 * run starts a new one, so one error does not fail every later subnetwork.
 *
 * @returns undefined when this environment cannot start a module worker
 */
export const createCpLayoutWorkerClient = ():
  | CpLayoutWorkerClient
  | undefined => {
  // The worker answers in the order it is asked
  const pending: Pending[] = []
  let released = false
  let worker: Worker | undefined

  const attach = (target: Worker): void => {
    target.onmessage = (event: MessageEvent) => {
      if (target !== worker) {
        return
      }
      const next = pending.shift()
      if (next === undefined) {
        return
      }
      const { success, positions, error, computeMs } = event.data
      if (success) {
        if (typeof computeMs === 'number') {
          measureSubnetworkStage('compute', performance.now() - computeMs)
        }
        next.resolve(new Map(positions as [IdType, [number, number]][]))
      } else {
        next.reject(new Error(error || 'Worker calculation failed'))
      }
      terminateWhenIdle()
    }

    target.onerror = (event: ErrorEvent) => {
      if (target !== worker) {
        return
      }
      logUi.error('[createCpLayoutWorkerClient]: Worker error:', event)
      discardWorker(new Error('Worker error'))
    }
  }

  const discardWorker = (reason: Error): void => {
    worker?.terminate()
    worker = undefined
    pending.splice(0).forEach(({ reject }) => reject(reason))
  }

  const terminateWhenIdle = (): void => {
    if (released && pending.length === 0) {
      worker?.terminate()
      worker = undefined
    }
  }

  try {
    worker = startWorker()
  } catch (error) {
    logUi.warn(
      '[createCpLayoutWorkerClient]: Web Worker unavailable, Cell View positions run on the main thread:',
      error,
    )
    return undefined
  }
  attach(worker)

  return {
    run: (input) =>
      new Promise((resolve, reject) => {
        if (released) {
          reject(new Error('Worker released'))
          return
        }
        try {
          if (worker === undefined) {
            worker = startWorker()
            attach(worker)
          }
          pending.push({ resolve, reject })
          worker.postMessage(input)
        } catch (error) {
          logUi.error(
            '[createCpLayoutWorkerClient]: Worker start failed:',
            error,
          )
          discardWorker(
            error instanceof Error ? error : new Error(String(error)),
          )
          // The run may not have been queued when the worker failed to start
          reject(error instanceof Error ? error : new Error(String(error)))
        }
      }),
    release: () => {
      released = true
      terminateWhenIdle()
    },
  }
}
