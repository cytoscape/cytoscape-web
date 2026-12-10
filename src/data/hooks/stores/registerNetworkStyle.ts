/**
 * How a network gets its style in the shared-style registry (#1060). Every
 * load, create and copy path goes through one of these, so the rules live in
 * one place (docs/specifications/SHARED_VISUAL_STYLES.md §2):
 *
 * - a network read from CX2 binds to the style the file carries, merged into an
 *   identical registry style ({@link bindStylesOfCyNetwork});
 * - a network from a source with no style binds to Minimal
 *   ({@link bindFallbackStyle});
 * - a copy shares its source's style ({@link bindStyleLike});
 * - a network being loaded keeps the binding it has, loaded at boot
 *   ({@link waitForStoredStyles}, then {@link bindLoadedNetworkStyle}).
 *
 * Plain functions over `useSharedStyleStore.getState()`, so hooks, app-api
 * core code and boot steps can all call them.
 */
import { CyNetwork } from '@/models/CyNetworkModel'
import { IdType } from '@/models/IdType'
import { useSharedStyleStore } from './SharedStyleStore'

/**
 * Bind a network to the style(s) of a `CyNetwork` built from CX2 (or any
 * source carrying a style). Every inactive entry of its `visualStyleSet` (a
 * legacy multi-style `cyWebVisualStyles` aspect) is registered first, keeping
 * its id and name; then the network is bound to the active one, with the
 * bypasses its `visualStyle` carries. Returns the bound style id.
 *
 * `fromCx2: true` merges each into an identical registry style.
 */
export const bindStylesOfCyNetwork = (
  networkId: IdType,
  cyNetwork: Pick<CyNetwork, 'visualStyle' | 'visualStyleSet'>,
  options: { fromCx2: boolean },
): IdType | undefined => {
  const store = useSharedStyleStore.getState()
  const set = cyNetwork.visualStyleSet
  const active = set === undefined ? undefined : set.styles[set.activeStyleId]
  if (set !== undefined) {
    for (const entry of Object.values(set.styles)) {
      if (entry === active) {
        continue
      }
      store.registerStyle({
        visualStyle: entry.visualStyle,
        name: entry.name,
        styleId: entry.id,
        fromCx2: options.fromCx2,
      })
    }
  }
  return store.bindNetworkStyle(networkId, {
    visualStyle: cyNetwork.visualStyle,
    name: active?.name,
    styleId: active?.id,
    fromCx2: options.fromCx2,
  })
}

/** Bind a network from a source with no style (SIF, an edge list) to Minimal. */
export const bindFallbackStyle = (networkId: IdType): IdType | undefined =>
  useSharedStyleStore.getState().bindNetworkStyle(networkId)

/**
 * Bind a copy to its source's style, with the source's bypasses for the
 * elements it kept (all when `keepElementIds` is omitted). A source with no
 * binding (not loaded) leaves the copy on Minimal.
 */
export const bindStyleLike = (
  networkId: IdType,
  sourceNetworkId: IdType,
  keepElementIds?: ReadonlySet<IdType>,
): void => {
  const shared = useSharedStyleStore
    .getState()
    .bindNetworkLike(networkId, sourceNetworkId, keepElementIds)
  if (!shared) {
    bindFallbackStyle(networkId)
  }
}

/**
 * Resolves once the stored styles and bindings are in memory. A network loader
 * awaits this before {@link bindLoadedNetworkStyle}: a deep link can load a
 * network before the boot read finishes (`hydrate()` shares that read), and
 * binding before it would overwrite the stored binding.
 */
export const waitForStoredStyles = (): Promise<void> =>
  useSharedStyleStore.getState().hydrate()

/**
 * Give a network that is being loaded (made current) its style, after
 * {@link waitForStoredStyles}. A network the registry already binds keeps that
 * binding: it is newer than any copy of the network (IndexedDB, NDEx).
 * Otherwise the network is bound to the style its `CyNetwork` carries, merged
 * into an identical registry style: the CX2 style of a network fetched from
 * NDEx, or Minimal for a stored network with no binding.
 *
 * Synchronous, so a loader can bind in the same step as its other store writes,
 * after checking the network was not removed meanwhile.
 */
export const bindLoadedNetworkStyle = (
  networkId: IdType,
  cyNetwork: Pick<CyNetwork, 'visualStyle' | 'visualStyleSet'>,
): void => {
  const { bindings } = useSharedStyleStore.getState()
  if (Object.prototype.hasOwnProperty.call(bindings, networkId)) {
    return
  }
  bindStylesOfCyNetwork(networkId, cyNetwork, { fromCx2: true })
}
