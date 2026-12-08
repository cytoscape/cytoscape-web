import {
  G6LayoutRequest,
  handleG6LayoutRequest,
} from './g6LayoutWorkerProtocol'

// One worker serves every gForce, dagre and radial run
// (g6LayoutWorkerClient.ts), one message at a time.
self.onmessage = (event: MessageEvent<G6LayoutRequest>) => {
  self.postMessage(handleG6LayoutRequest(event.data))
}
