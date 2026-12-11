import { IdType } from '../../../models'
import { applyCpLayout } from '../utils/hierarchyUtil'

// One worker serves every subnetwork a Sub Network Viewer opens
// (cpLayoutWorkerClient.ts), one message at a time
self.onmessage = (event) => {
  const { cpViewModel, subsystemNodeId, networkId, nodeTable, nodeViews } =
    event.data

  try {
    const start = performance.now()
    const positions: Map<IdType, [number, number]> = applyCpLayout(
      cpViewModel,
      subsystemNodeId,
      networkId,
      nodeTable,
      nodeViews,
    )

    self.postMessage({
      success: true,
      positions: Array.from(positions.entries()),
      // Time in applyCpLayout alone, without the worker's start and messages
      computeMs: performance.now() - start,
    })
  } catch (error) {
    self.postMessage({
      success: false,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
