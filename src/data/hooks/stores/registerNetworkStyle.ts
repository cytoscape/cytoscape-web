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
import {
  FALLBACK_STYLE_ID,
  StyleDependencies,
  VisualStyle,
} from '@/models/VisualStyleModel'
import {
  IncomingStyle,
  NetworkBypasses,
} from '@/models/VisualStyleModel/SharedStyle'
import {
  projectEffectiveStyle,
  splitBypasses,
} from '@/models/VisualStyleModel/impl/sharedStyleImpl'
import {
  cloneVisualStyle,
  stripBypasses,
} from '@/models/VisualStyleModel/impl/visualStyleSetImpl'
import { clearUndoHistory } from './clearUndoHistory'
import { findMergeTarget, useSharedStyleStore } from './SharedStyleStore'

/** The parts of a `CyNetwork` its style is read from. */
type NetworkStyleSource = Pick<
  CyNetwork,
  'visualStyle' | 'visualStyleSet' | 'sourceHasStyle'
>

/** The style a network is bound to, or undefined when it has no binding. */
const boundStyleId = (networkId: IdType): IdType | undefined => {
  const { bindings } = useSharedStyleStore.getState()
  return Object.prototype.hasOwnProperty.call(bindings, networkId)
    ? bindings[networkId].styleId
    : undefined
}

/** Whether a network's bypasses are still to be read from its CX2 (#1072). */
const isPending = (networkId: IdType): boolean => {
  const { bindings } = useSharedStyleStore.getState()
  return (
    Object.prototype.hasOwnProperty.call(bindings, networkId) &&
    bindings[networkId].pending === true
  )
}

/**
 * Call before binding a network: when it already uses another style (a
 * service app replaced the network), its undo history goes
 * ({@link clearUndoHistory}), since none of these paths records an undo entry
 * (review on #1069). `nextStyleId` is undefined for a style about to be
 * created.
 */
const clearHistoryIfRebinding = (
  networkId: IdType,
  nextStyleId: IdType | undefined,
): void => {
  const current = boundStyleId(networkId)
  if (current !== undefined && current !== nextStyleId) {
    clearUndoHistory(networkId)
  }
}

/** Bind a network to a style it arrives with. */
const bindIncomingStyle = (
  networkId: IdType,
  incoming: IncomingStyle,
): IdType | undefined => {
  if (boundStyleId(networkId) !== undefined) {
    const { styles } = useSharedStyleStore.getState()
    clearHistoryIfRebinding(
      networkId,
      findMergeTarget(styles, incoming, true)?.id,
    )
  }
  return useSharedStyleStore.getState().bindNetworkStyle(networkId, incoming)
}

/**
 * Bind a network to the style(s) of a `CyNetwork` built from CX2 (or any
 * source carrying a style). Every inactive entry of its `visualStyleSet` (a
 * legacy multi-style `cyWebVisualStyles` aspect) is registered first, keeping
 * its id and name; then the network is bound to the active one, with the
 * bypasses its `visualStyle` carries. Returns the bound style id.
 *
 * `fromCx2: true` merges each into an identical registry style. A source
 * that carried no style (`sourceHasStyle: false`) binds to Minimal, keeping
 * any bypasses it had.
 */
export const bindStylesOfCyNetwork = (
  networkId: IdType,
  cyNetwork: NetworkStyleSource,
  options: { fromCx2: boolean },
): IdType | undefined => {
  const store = useSharedStyleStore.getState()
  if (cyNetwork.sourceHasStyle === false) {
    const { bypasses } = splitBypasses(cyNetwork.visualStyle)
    if (Object.keys(bypasses).length === 0) {
      return bindFallbackStyle(networkId)
    }
    // Minimal's own content with the file's bypasses: identical to Minimal,
    // so it merges into it, and the bypasses stay with the network
    const minimal = store.styles[FALLBACK_STYLE_ID]
    return bindIncomingStyle(networkId, {
      visualStyle: projectEffectiveStyle(minimal.visualStyle, bypasses),
      dependencies: minimal.dependencies,
      styleId: FALLBACK_STYLE_ID,
      fromCx2: true,
    })
  }
  const set = cyNetwork.visualStyleSet
  const active = set === undefined ? undefined : set.styles[set.activeStyleId]
  if (set !== undefined) {
    for (const entry of Object.values(set.styles)) {
      if (entry === active) {
        continue
      }
      store.registerStyle({
        visualStyle: entry.visualStyle,
        dependencies: entry.dependencies,
        name: entry.name,
        styleId: entry.id,
        fromCx2: options.fromCx2,
      })
    }
  }
  return bindIncomingStyle(networkId, {
    visualStyle: cyNetwork.visualStyle,
    dependencies: active?.dependencies,
    name: active?.name,
    styleId: active?.id,
    fromCx2: options.fromCx2,
  })
}

/** Bind a network from a source with no style (SIF, an edge list) to Minimal. */
export const bindFallbackStyle = (networkId: IdType): IdType | undefined => {
  clearHistoryIfRebinding(networkId, FALLBACK_STYLE_ID)
  return useSharedStyleStore.getState().bindNetworkStyle(networkId)
}

/**
 * Bind a network to the style `sourceNetworkId` uses. False, changing
 * nothing, when the source has no binding.
 */
const bindNetworkLike = (
  networkId: IdType,
  sourceNetworkId: IdType,
  keepElementIds?: ReadonlySet<IdType>,
  ownBypasses?: NetworkBypasses,
): boolean => {
  const sourceStyleId = boundStyleId(sourceNetworkId)
  if (sourceStyleId !== undefined) {
    clearHistoryIfRebinding(networkId, sourceStyleId)
  }
  return useSharedStyleStore
    .getState()
    .bindNetworkLike(networkId, sourceNetworkId, keepElementIds, ownBypasses)
}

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
  const shared = bindNetworkLike(networkId, sourceNetworkId, keepElementIds)
  if (!shared) {
    bindFallbackStyle(networkId)
  }
}

/**
 * Give a copy just saved to NDEx under a new id the style its source uses, so
 * the two, and any other network on that style, keep sharing it (#1072). The
 * copy's bypasses are read from its CX2 when it is opened. A source with no
 * style leaves the copy to be bound then, as any network from NDEx.
 * `networkModified` is when NDEx says the copy was made (ms).
 */
export const bindSavedCopy = (
  networkId: IdType,
  sourceNetworkId: IdType,
  networkModified?: number,
): void => {
  const styleId = boundStyleId(sourceNetworkId)
  if (styleId !== undefined) {
    useSharedStyleStore
      .getState()
      .bindPending(networkId, styleId, networkModified)
  }
}

/**
 * Bind a network to the style `sourceNetworkId` uses, by identity, with the
 * bypasses `visualStyle` carries (a Hierarchy Viewer subnetwork and its
 * fetched style). Comparing content would stop sharing once the source's
 * style is edited. A source with no binding binds the fetched style as CX2,
 * with the `dependencies` it was fetched with.
 */
export const bindToStyleOf = (
  networkId: IdType,
  sourceNetworkId: IdType,
  visualStyle: VisualStyle,
  dependencies?: StyleDependencies,
): void => {
  const { bypasses } = splitBypasses(visualStyle)
  const shared = bindNetworkLike(
    networkId,
    sourceNetworkId,
    undefined,
    bypasses,
  )
  if (!shared) {
    bindIncomingStyle(networkId, { visualStyle, dependencies, fromCx2: true })
  }
}

/**
 * Resolves once the stored styles and bindings are in memory, to true, or to
 * false when the read failed. A network loader awaits this before
 * {@link bindLoadedNetworkStyle}: a deep link can load a network before the
 * boot read finishes (`hydrate()` shares that read), and binding before it
 * would overwrite the stored binding. After a failed read the loader must not
 * bind at all (it would replace a binding it never saw): it fails, and a
 * retry reads again.
 */
export const waitForStoredStyles = async (): Promise<boolean> => {
  await useSharedStyleStore.getState().hydrate()
  return useSharedStyleStore.getState().initialized
}

/**
 * Read the bypasses of a network whose style is known but whose CX2 was not
 * read yet (a pending binding, #1072) from that CX2. It keeps its style, edited
 * or not since. Does nothing for any other network.
 *
 * Only for a network being opened, whose data is kept here from then on. One
 * that is just read (to save or merge it) can still change on NDEx, bypasses
 * included, before it is opened.
 */
export const resolvePendingStyle = (
  networkId: IdType,
  cyNetwork: Pick<CyNetwork, 'visualStyle'>,
): void => {
  if (isPending(networkId)) {
    useSharedStyleStore
      .getState()
      .resolvePendingBinding(
        networkId,
        splitBypasses(cyNetwork.visualStyle).bypasses,
      )
  }
}

/**
 * Give a network that is being loaded (made current) its style, after
 * {@link waitForStoredStyles}. A network the registry already binds keeps that
 * binding: it is newer than any copy of the network (IndexedDB, NDEx). One whose
 * binding is pending keeps its style and gets the bypasses of its CX2
 * ({@link resolvePendingStyle}).
 * Otherwise the network is bound to the style its `CyNetwork` carries, merged
 * into an identical registry style: the CX2 style of a network fetched from
 * NDEx, or Minimal for a stored network with no binding.
 *
 * Synchronous, so a loader can bind in the same step as its other store writes,
 * after checking the network was not removed meanwhile.
 */
export const bindLoadedNetworkStyle = (
  networkId: IdType,
  cyNetwork: NetworkStyleSource,
): void => {
  if (boundStyleId(networkId) !== undefined) {
    resolvePendingStyle(networkId, cyNetwork)
    return
  }
  bindStylesOfCyNetwork(networkId, cyNetwork, { fromCx2: true })
}

/**
 * A `CyNetwork` just bound, with the style it was bound to in place of the
 * one it was read with: the registry may have merged that into another
 * style, or (`sourceHasStyle: false`) replaced the converter's default with
 * Minimal. Its style set is the one-entry set naming that style. Detached
 * copies: the store's objects are frozen. An unbound network is returned as
 * it is.
 */
export const withBoundStyle = <T extends NetworkStyleSource>(
  networkId: IdType,
  cyNetwork: T,
): T & Pick<CyNetwork, 'visualStyleSet'> => {
  const { bindings, styles, visualStyles } = useSharedStyleStore.getState()
  if (!Object.prototype.hasOwnProperty.call(bindings, networkId)) {
    return cyNetwork
  }
  const effective = visualStyles[networkId]
  const styleId = bindings[networkId].styleId
  const style = Object.prototype.hasOwnProperty.call(styles, styleId)
    ? styles[styleId]
    : undefined
  if (effective === undefined || style === undefined) {
    return cyNetwork
  }
  const visualStyle = cloneVisualStyle(effective)
  const { sourceHasStyle: _source, ...rest } = cyNetwork
  return {
    ...rest,
    visualStyle,
    visualStyleSet: {
      activeStyleId: style.id,
      styles: {
        [style.id]: {
          id: style.id,
          name: style.name,
          visualStyle,
          dependencies: { ...style.dependencies },
        },
      },
    },
  } as unknown as T & Pick<CyNetwork, 'visualStyleSet'>
}

/**
 * Bind a merged network to the style of its first source network, without
 * bypasses: a merge gives elements new ids. A first source never opened has no
 * binding yet: it first gets the one opening it would give, from the copy the
 * merge was built with (`source`), so both share one style even after it is
 * edited. With no source style at all, the merged style is bound as CX2.
 */
export const bindMergedNetworkStyle = (
  networkId: IdType,
  sourceNetworkId: IdType | undefined,
  source: Partial<NetworkStyleSource> | undefined,
  mergedVisualStyle: VisualStyle,
): void => {
  const isBound = (id: IdType): boolean =>
    Object.prototype.hasOwnProperty.call(
      useSharedStyleStore.getState().bindings,
      id,
    )
  if (
    sourceNetworkId !== undefined &&
    source?.visualStyle !== undefined &&
    !isBound(sourceNetworkId)
  ) {
    bindLoadedNetworkStyle(sourceNetworkId, {
      visualStyle: source.visualStyle,
      visualStyleSet: source.visualStyleSet,
      sourceHasStyle: source.sourceHasStyle,
    })
  }
  if (sourceNetworkId !== undefined && isBound(sourceNetworkId)) {
    bindStyleLike(networkId, sourceNetworkId, new Set())
    return
  }
  bindStylesOfCyNetwork(
    networkId,
    { visualStyle: stripBypasses(mergedVisualStyle) },
    { fromCx2: true },
  )
}
