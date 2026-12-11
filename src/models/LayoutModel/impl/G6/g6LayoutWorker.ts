import {
  G6_LAYOUT_WORKER_READY,
  G6LayoutRequest,
  handleG6LayoutRequest,
} from './g6LayoutWorkerProtocol'

// One worker serves every gForce, dagre and radial run
// (g6LayoutWorkerClient.ts), one message at a time.
self.onmessage = (event: MessageEvent<G6LayoutRequest>) => {
  self.postMessage(handleG6LayoutRequest(event.data))
}

// Top level runs only after every import has loaded, so this tells the
// client a later error is a failed run, not a worker that never loaded.
self.postMessage(G6_LAYOUT_WORKER_READY)
