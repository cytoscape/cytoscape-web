import { IdType } from '../../../models/IdType'
import { Message, MessageSeverity } from '../../../models/MessageModel/Message'
import { MAX_CHART_NODES } from '../../../models/VisualStyleModel/impl/customGraphics/customGraphicsLayers'

/** The warning shown when a network is too large to draw chart graphics. */
export const chartLimitMessage = (nodeCount: number): Message => ({
  message:
    `Charts are hidden: this network has ${nodeCount.toLocaleString()} nodes, ` +
    `above the ${MAX_CHART_NODES.toLocaleString()}-node limit for chart ` +
    'custom graphics. Images, gradients and pie charts still draw.',
  severity: MessageSeverity.WARNING,
})

/**
 * An `onChartsHidden` callback that shows `chartLimitMessage` once per
 * network: `warned` holds the networks already warned about, so a restyle
 * does not repeat the message.
 */
export const chartLimitWarner =
  (
    networkId: IdType,
    warned: Set<IdType>,
    addMessage: (message: Message) => void,
  ) =>
  (nodeCount: number): void => {
    if (warned.has(networkId)) return
    warned.add(networkId)
    addMessage(chartLimitMessage(nodeCount))
  }
