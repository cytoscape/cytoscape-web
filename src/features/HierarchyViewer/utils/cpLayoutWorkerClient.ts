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

/**
 * Start a `cpLayoutWorker` that serves every subnetwork the Sub Network Viewer
 * opens. Starting it when the viewer mounts takes the worker's start off the
 * click's path: it loads while the first subnetwork downloads.
 *
 * @returns undefined when this environment cannot start a module worker
 */
export const createCpLayoutWorkerClient = ():
  | CpLayoutWorkerClient
  | undefined => {
  let worker: Worker
  try {
    worker = new Worker(
      new URL('../workers/cpLayoutWorker.ts', import.meta.url),
      { type: 'module' },
    )
  } catch (error) {
    logUi.warn(
      '[createCpLayoutWorkerClient]: Web Worker unavailable, Cell View positions run on the main thread:',
      error,
    )
    return undefined
  }

  // The worker answers in the order it is asked
  const pending: Pending[] = []
  let released = false
  let failed: Error | undefined

  const terminateWhenIdle = (): void => {
    if (released && pending.length === 0) {
      worker.terminate()
      failed = new Error('Worker released')
    }
  }

  worker.onmessage = (event: MessageEvent) => {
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

  worker.onerror = (event: ErrorEvent) => {
    logUi.error('[createCpLayoutWorkerClient]: Worker error:', event)
    failed = new Error('Worker error')
    pending.splice(0).forEach(({ reject }) => reject(failed!))
    worker.terminate()
  }

  return {
    run: (input) =>
      new Promise((resolve, reject) => {
        if (failed !== undefined) {
          reject(failed)
          return
        }
        pending.push({ resolve, reject })
        worker.postMessage(input)
      }),
    release: () => {
      released = true
      terminateWhenIdle()
    },
  }
}
