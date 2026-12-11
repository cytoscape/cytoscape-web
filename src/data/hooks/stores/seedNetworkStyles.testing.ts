/**
 * Test helper: put networks in the shared-style registry, each bound to a
 * style of its own (nothing shared), replacing whatever the store held.
 *
 * Tests used to seed `useVisualStyleStore.setState({ visualStyles })`. Since
 * #1060 `visualStyles` is derived from bindings, and the setters act on a
 * network's binding, so a network seeded that way cannot be styled.
 *
 * Not for app code: it resets the registry.
 */
import { IdType } from '@/models/IdType'
import { VisualStyle } from '@/models/VisualStyleModel'
import { createBuiltinStyles } from '@/models/VisualStyleModel/impl/sharedStyleImpl'
import { useSharedStyleStore } from './SharedStyleStore'

export const seedNetworkStyles = (
  styles: Record<IdType, VisualStyle>,
): void => {
  useSharedStyleStore.setState({
    styles: Object.fromEntries(
      createBuiltinStyles().map((style) => [style.id, style]),
    ),
    bindings: {},
    visualStyles: {},
    initialized: true,
  })
  for (const [networkId, visualStyle] of Object.entries(styles)) {
    useSharedStyleStore
      .getState()
      .bindNetworkStyle(networkId, { visualStyle, fromCx2: false })
  }
}
