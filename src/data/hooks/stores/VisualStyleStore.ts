/**
 * The app's visual-style store: since #1060 the shared-style registry
 * (`SharedStyleStore.ts`, docs/specifications/SHARED_VISUAL_STYLES.md).
 *
 * Kept under this name so the many readers of `visualStyles[networkId]` and
 * the `networkId`-keyed setters work unchanged. The per-network style sets
 * this module used to hold (`styleSets`, `add`, `switchStyle`, …) are gone: a
 * network is bound to one style in the registry.
 *
 * @deprecated The Module Federation exposure of this store
 * (`cyweb/VisualStyleStore`) is deprecated for external apps; use the App API
 * (`cyweb/VisualStyleApi`) instead.
 */
import { IdType } from '@/models/IdType'
import { VisualStyle, VisualStyleSet } from '@/models/VisualStyleModel'
import { useSharedStyleStore } from './SharedStyleStore'

export const useVisualStyleStore = useSharedStyleStore

/**
 * A network's style in the shape the CX2 exporter and the save paths take: a
 * one-entry `VisualStyleSet` holding the network's style under its registry id
 * and name, with the network's bypasses. The exporter writes the standard
 * aspects from it and a one-entry `cyWebVisualStyles` aspect unless the name
 * is "Default", as before.
 *
 * Undefined for a network with no binding (not loaded).
 */
export const getVisualStyleSetSnapshot = (
  networkId: IdType,
): VisualStyleSet | undefined => {
  const state = useSharedStyleStore.getState()
  if (!Object.prototype.hasOwnProperty.call(state.bindings, networkId)) {
    return undefined
  }
  const binding = state.bindings[networkId]
  const visualStyle = state.visualStyles[networkId]
  const style = Object.prototype.hasOwnProperty.call(
    state.styles,
    binding.styleId,
  )
    ? state.styles[binding.styleId]
    : undefined
  if (visualStyle === undefined) {
    return undefined
  }
  // A binding whose style has not arrived from another tab yet is drawn with
  // the fallback; it is exported under its own id, with a generic name.
  const name = style?.name ?? 'Default'
  return {
    activeStyleId: binding.styleId,
    styles: {
      [binding.styleId]: { id: binding.styleId, name, visualStyle },
    },
  }
}

/**
 * A network's style as every save, export and download path writes it (#1060):
 * the effective style in memory (its registry style with the network's
 * bypasses) and the one-entry set naming that style.
 *
 * Memory is authoritative for a bound network, loaded or not: boot projects
 * every stored binding, and a style edited from another network reaches it
 * here before its IndexedDB copy is rewritten (or NDEx's ever is). A save
 * that reads the network's data elsewhere must still take its style from
 * here. Undefined for a network with no binding (never opened in this
 * browser), whose NDEx copy is the current one.
 */
export const resolveEffectiveStyle = (
  networkId: IdType,
): { visualStyle: VisualStyle; visualStyleSet: VisualStyleSet } | undefined => {
  const visualStyleSet = getVisualStyleSetSnapshot(networkId)
  if (visualStyleSet === undefined) {
    return undefined
  }
  return {
    visualStyle:
      visualStyleSet.styles[visualStyleSet.activeStyleId].visualStyle!,
    visualStyleSet,
  }
}
