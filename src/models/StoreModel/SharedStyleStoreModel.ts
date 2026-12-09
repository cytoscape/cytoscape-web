import { IdType } from '../IdType'
import {
  IncomingStyle,
  NetworkStyleBinding,
  SharedStyle,
  VisualStyle,
} from '../VisualStyleModel'
import { UpdateVisualStyleAction } from './VisualStyleStoreModel'

/**
 * State of the shared-style registry (#1060,
 * docs/specifications/SHARED_VISUAL_STYLES.md).
 */
export interface SharedStyleState {
  /** Every style, built-ins included, keyed by style id. */
  styles: Record<IdType, SharedStyle>
  /** Which style each network uses, and its own bypasses. */
  bindings: Record<IdType, NetworkStyleBinding>
  /**
   * DERIVED, read-only: the effective style of each bound network (its shared
   * style with its bypasses laid over it). Kept in the shape of
   * `VisualStyleStore.visualStyles` so its readers keep working when the app
   * switches to this store. Never write it directly; every action that
   * changes a style or a binding re-projects the networks it affects.
   */
  visualStyles: Record<IdType, VisualStyle>
}

export interface SharedStyleAction {
  /**
   * Bind a network to the style it arrives with, or to the fallback (Minimal)
   * when `incoming` is undefined. A style from CX2 is merged into an identical
   * registry style; any other becomes a new style. Bypasses go to the
   * binding. Replaces an existing binding. Returns the bound style id, or
   * undefined for a network id that cannot key a record (`__proto__`,
   * `constructor`, `prototype`, empty).
   */
  bindNetworkStyle: (
    networkId: IdType,
    incoming?: IncomingStyle,
  ) => IdType | undefined

  /**
   * Add a style to the registry without binding a network to it (the
   * inactive entries of a legacy `cyWebVisualStyles` aspect). Same merge
   * rules as {@link bindNetworkStyle}; bypasses are dropped. Returns the id of
   * the style the input merged into or became.
   */
  registerStyle: (incoming: IncomingStyle) => IdType

  /**
   * Bind `networkId` to the style `sourceNetworkId` uses (a network copy, a
   * new network from a selection), with the source's bypasses for the
   * elements in `keepElementIds` (all of them when omitted). Returns false
   * when the source has no binding or `networkId` cannot key a record.
   */
  bindNetworkLike: (
    networkId: IdType,
    sourceNetworkId: IdType,
    keepElementIds?: ReadonlySet<IdType>,
  ) => boolean

  /** Forget a network's binding (the network was removed). Styles stay. */
  unbindNetwork: (networkId: IdType) => void

  /**
   * Point a network at another style, keeping its bypasses. Returns false for
   * an unknown network or style, or when it already uses that style.
   */
  assignStyle: (networkId: IdType, styleId: IdType) => boolean

  /**
   * Add a new workspace style (an in-app action: never merged). Bypasses are
   * stripped; the name is made unique. Returns the new style id.
   */
  createStyle: (name: string, visualStyle: VisualStyle) => IdType

  /** Copy a style under a new unique name. Undefined for an unknown id. */
  duplicateStyle: (styleId: IdType) => IdType | undefined

  /**
   * Rename a workspace style (made unique). Returns the stored name, or
   * undefined when the style is unknown or a built-in.
   */
  renameStyle: (styleId: IdType, name: string) => string | undefined

  /**
   * Delete a workspace style; the networks using it move to the fallback.
   * Returns the ids of those networks, or undefined when the style is unknown
   * or a built-in (refused).
   */
  deleteStyle: (styleId: IdType) => IdType[] | undefined

  /**
   * Delete those of `styleIds` that are workspace styles no network uses.
   * Returns the ids actually deleted.
   */
  deleteUnusedStyles: (styleIds: readonly IdType[]) => IdType[]

  /**
   * Restore a built-in's original property values. Returns false for an
   * unknown id or a workspace style.
   */
  resetBuiltinStyle: (styleId: IdType) => boolean

  /** Drop every workspace style and binding; built-ins return to original. */
  deleteAll: () => void
}

/**
 * The property setters keep their `networkId`-keyed signatures, so callers
 * written against `VisualStyleStore` move over unchanged. Bypass setters write
 * the network's binding; every other setter edits the network's SHARED style,
 * and so every network bound to it.
 */
export type SharedStyleStore = SharedStyleState &
  SharedStyleAction &
  UpdateVisualStyleAction
