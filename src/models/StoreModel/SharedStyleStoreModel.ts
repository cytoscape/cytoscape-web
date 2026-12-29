import { IdType } from '../IdType'
import {
  IncomingStyle,
  NetworkBypasses,
  NetworkStyleBinding,
  SharedStyle,
  StyleDependencies,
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
  /** True once `hydrate()` has loaded the stored rows. */
  readonly initialized: boolean
}

export interface SharedStyleAction {
  /**
   * Load the stored styles and bindings, once, reading both tables in one
   * transaction. Calls made while a read is in progress share it.
   *
   * Merged into memory, not swapped in: an entry changed in memory during the
   * read (edited, reset, deleted, unbound; detected by identity plus a record
   * of deletions) keeps its in-memory state, and rows read before a
   * `deleteAll()` are dropped. A stored edited built-in replaces the built-in
   * only while the in-memory one is unchanged. Every bound network is
   * re-projected. A binding whose style is missing moves to the fallback; the
   * repair is written back only if the database still has that binding and
   * still lacks that style (`repairStyleBindingInDb`).
   *
   * Never rejects: a failed read is logged and leaves `initialized` false, so
   * it can be retried.
   */
  hydrate: () => Promise<void>

  /**
   * Apply another tab's `cyStyles` row (undefined: the row was deleted). Never
   * writes to the database: the peer already did. A deleted built-in row means
   * the built-in was reset; a deleted workspace style moves the networks bound
   * to it to the fallback until the peer's binding rows arrive.
   */
  applyStoredStyle: (styleId: IdType, stored: SharedStyle | undefined) => void

  /**
   * Apply another tab's `cyStyleBindings` row (undefined: the network was
   * unbound). Never writes to the database. The binding keeps the style id the
   * peer wrote even when that style has not arrived yet (it can come in a
   * later batch): the network is drawn with the fallback until
   * `applyStoredStyle` brings the style. Style edits on such a network are
   * ignored until then; its bypass edits apply.
   */
  applyStoredBinding: (
    networkId: IdType,
    stored: NetworkStyleBinding | undefined,
  ) => void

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
   * Bind a network that was not opened yet to a style, its own bypasses still
   * unknown (`NetworkStyleBinding.pending`, #1072): a copy just saved to NDEx
   * under a new id. `networkModified` is that version's modification time on
   * NDEx, if known. Returns false, changing nothing, for an unknown style or a
   * network id that cannot key a record.
   */
  bindPending: (
    networkId: IdType,
    styleId: IdType,
    networkModified?: number,
  ) => boolean

  /**
   * Note that a network was saved to NDEx with the style it has now, as the
   * version modified at `networkModified`. Changes only a binding that has a
   * version to update (`NetworkStyleBinding.networkModified`) or is pending.
   *
   * Without `networkModified`, NDEx did not tell the time: any binding then
   * says that its version is unknown (null), as the network's summary still has
   * the time before the upload. Open Workspace would take the upload for a
   * later change.
   */
  noteNetworkSaved: (networkId: IdType, networkModified?: number) => void

  /**
   * Give a pending binding the bypasses read from the network's CX2. The
   * network keeps its style. Returns false, changing nothing, when the network
   * has no pending binding.
   */
  resolvePendingBinding: (
    networkId: IdType,
    bypasses: NetworkBypasses,
  ) => boolean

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
   * elements in `keepElementIds` (all of them when omitted). With
   * `ownBypasses` the network keeps those instead (a Hierarchy Viewer
   * subnetwork, whose fetched style carries its own). Returns false when the
   * source has no binding or `networkId` cannot key a record.
   */
  bindNetworkLike: (
    networkId: IdType,
    sourceNetworkId: IdType,
    keepElementIds?: ReadonlySet<IdType>,
    ownBypasses?: NetworkBypasses,
  ) => boolean

  /**
   * Forget a network's binding (the network was removed). Styles stay. The
   * stored row is deleted even when memory has no binding (a failed
   * hydrate), so a later read cannot bring it back.
   */
  unbindNetwork: (networkId: IdType) => void

  /**
   * Forget the bindings of several networks (removed networks, a hierarchy's
   * subnetworks), in one update and one database write. Styles stay.
   */
  unbindNetworks: (networkIds: readonly IdType[]) => void

  /**
   * Forget every binding (every network was removed). Styles stay, as in
   * Cytoscape Desktop: a style no network uses is kept.
   */
  unbindAll: () => void

  /**
   * Point a network at another style, keeping its bypasses. Returns false for
   * an unknown network or style, or when it already uses that style.
   */
  assignStyle: (networkId: IdType, styleId: IdType) => boolean

  /**
   * Add a new workspace style (an in-app action: never merged). Bypasses are
   * stripped; the name is made unique. Without `dependencies` it gets the
   * defaults. Returns the new style id.
   */
  createStyle: (
    name: string,
    visualStyle: VisualStyle,
    dependencies?: StyleDependencies,
  ) => IdType

  /**
   * Change dependencies of the style a network uses (#1155), and so of every
   * network on it, as the property setters do. A change to the value it
   * already has writes nothing and marks no network modified. A name that is
   * not a dependency, or a value that is not a boolean, changes nothing at
   * all. A network with no style, or whose style has not arrived from
   * another tab yet, is ignored.
   */
  setStyleDependencies: (
    networkId: IdType,
    changes: Partial<StyleDependencies>,
  ) => void

  /** Copy a style, dependencies included, under a new unique name. Undefined for an unknown id. */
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
   * Restore a built-in's original property values and dependencies. Returns false for an
   * unknown id or a workspace style.
   */
  resetBuiltinStyle: (styleId: IdType) => boolean

  /**
   * Make a workspace style a favorite, or a plain workspace style again
   * (#1070). Nothing is copied or moved, and its networks keep it. Open
   * Workspace from NDEx keeps favorites. A style that stops being one also
   * stops being carried over from another workspace (#1072).
   * Not undoable; marks no network modified (the flag is not in CX2).
   * Returns false for an unknown id or a built-in, and in a session held at
   * v14, which cannot store the flag; true otherwise, also when the style
   * already is (or is not) a favorite.
   */
  setFavorite: (styleId: IdType, favorite: boolean) => boolean

  /**
   * Drop every style and binding, favorites included; built-ins return to
   * original.
   */
  deleteAll: () => void

  /**
   * Drop every binding and every style except favorites; built-ins return to
   * original (Clear Workspace). The favorites are marked as carried over from
   * another workspace (#1072).
   */
  deleteAllButFavorites: () => void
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
