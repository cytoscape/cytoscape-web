import { IdType } from '../../../models/IdType'
import { Message, MessageSeverity } from '../../../models/MessageModel/Message'
import { MAX_CHART_NODES } from '../../../models/VisualStyleModel/impl/customGraphics/customGraphicsLayers'

/** The warning shown when too many nodes have a chart to draw them. */
export const chartLimitMessage = (chartNodeCount: number): Message => ({
  message:
    `Charts are hidden: ${chartNodeCount.toLocaleString()} nodes have a ` +
    `chart, above the ${MAX_CHART_NODES.toLocaleString()}-node limit for ` +
    'chart custom graphics. Images, gradients, and the first pie or donut ' +
    'centered on a node with up to 16 slices still draw.',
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
  (chartNodeCount: number): void => {
    if (warned.has(networkId)) return
    warned.add(networkId)
    addMessage(chartLimitMessage(chartNodeCount))
  }
