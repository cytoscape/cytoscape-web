import { IdType } from '../../models/IdType'
import { useNetworkStore } from './stores/NetworkStore'
import { useViewModelStore } from './stores/ViewModelStore'
import { useVisualStyleStore } from './stores/VisualStyleStore'

/**
 * Whether Hide Selected can act on the network: it is loaded, with its view
 * and style, and a node or an edge is selected
 */
export const useCanHideSelected = (networkId: IdType): boolean => {
  const hasNetwork = useNetworkStore((state) => state.networks.has(networkId))
  const hasSelection = useViewModelStore((state) => {
    const view = state.getViewModel(networkId)
    return (
      view !== undefined &&
      (view.selectedNodes.length > 0 || view.selectedEdges.length > 0)
    )
  })
  const hasStyle = useVisualStyleStore(
    (state) => state.visualStyles[networkId] !== undefined,
  )
  return hasNetwork && hasStyle && hasSelection
}
