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
 * - a network read back from IndexedDB already has a binding, loaded at boot
 *   ({@link ensureNetworkStyleBound}).
 *
 * Plain functions over `useSharedStyleStore.getState()`, so hooks, app-api
 * core code and boot steps can all call them.
 */
import { logStore } from '@/debug'
import { CyNetwork } from '@/models/CyNetworkModel'
import { IdType } from '@/models/IdType'
import { FALLBACK_STYLE_ID } from '@/models/VisualStyleModel'
import { useSharedStyleStore } from './SharedStyleStore'

const LABEL = 'registerNetworkStyle'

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
 * Make sure a network read back from IndexedDB has a binding. Its binding was
 * loaded at boot, but a deep link can load the network before the boot read
 * finishes, so this waits for that read first (`hydrate()` shares it). Only a
 * network with no stored binding at all is bound to Minimal.
 */
export const ensureNetworkStyleBound = async (
  networkId: IdType,
): Promise<void> => {
  await useSharedStyleStore.getState().hydrate()
  const { bindings } = useSharedStyleStore.getState()
  if (Object.prototype.hasOwnProperty.call(bindings, networkId)) {
    return
  }
  logStore.warn(
    `[${LABEL}]: Network ${networkId} has no stored style; using ${FALLBACK_STYLE_ID}`,
  )
  bindFallbackStyle(networkId)
}
