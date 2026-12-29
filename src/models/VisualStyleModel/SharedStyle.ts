import { IdType } from '../IdType'
import { Bypass } from './Bypass'
import { StyleDependencies } from './StyleDependencies'
import { VisualPropertyName } from './VisualPropertyName'
import { VisualPropertyValueType } from './VisualPropertyValue'
import { VisualStyle } from './VisualStyle'

/**
 * Shared visual styles (#1060, docs/specifications/SHARED_VISUAL_STYLES.md).
 *
 * A style is a stand-alone entity in one workspace-level registry, and each
 * network references exactly one of them, as in Cytoscape Desktop. Editing a
 * style restyles every network bound to it; nothing is copied on apply.
 */

/**
 * - `builtin`: one of the presets shipped with the app. Its name never
 *   changes, it cannot be deleted, and its property values can be edited and
 *   reset to the original.
 * - `workspace`: every other style.
 */
export type StyleKind = 'builtin' | 'workspace'

/**
 * One style of the registry.
 *
 * `visualStyle` never carries bypasses (every `bypassMap` is empty): bypasses
 * name elements of one network, so they live in that network's
 * {@link NetworkStyleBinding} instead.
 */
export interface SharedStyle {
  readonly id: IdType
  /** Unique in the registry, compared case-insensitively. */
  readonly name: string
  readonly kind: StyleKind
  readonly visualStyle: VisualStyle
  /** Options of the style that are not visual properties (#1155). */
  readonly dependencies: StyleDependencies
  /**
   * Milliseconds since the epoch; 0 for built-ins. Breaks ties when a style
   * arriving from CX2 matches several registry styles: the oldest wins.
   */
  readonly createdAt: number
  /**
   * A workspace style the user marked as a favorite (#1070). Stored like any
   * other style, but kept when Open Workspace from NDEx replaces the
   * workspace (`isKeptStyle`). Absent means not a favorite; never set on a
   * built-in.
   */
  readonly favorite?: boolean
  /**
   * A favorite this browser brought from another workspace (Open Workspace
   * from NDEx, a replace snapshot import), rather than one of this workspace's
   * own styles (#1072). Save Workspace includes it only while a network uses
   * it (`isStyleSavedWithWorkspace`). Only on a favorite, and never sent to
   * NDEx.
   */
  readonly carriedOver?: boolean
}

/** A network's bypass values, per visual property. Only non-empty maps. */
export type NetworkBypasses = Partial<
  Record<VisualPropertyName, Bypass<VisualPropertyValueType>>
>

/**
 * Which style a network uses, and the network's own bypass values.
 * Desktop keeps bypasses on the view, not on the style, for the same reason.
 */
export interface NetworkStyleBinding {
  readonly networkId: IdType
  readonly styleId: IdType
  readonly bypasses: NetworkBypasses
  /**
   * True while the network's own bypasses are not known: Open Workspace from
   * NDEx restored which style the network uses, but its bypasses are in its
   * CX2, which is read when the network is first opened (#1072). Until then
   * the network's style must not be exported: it would lose them.
   */
  readonly pending?: boolean
  /**
   * When the version of the network this style goes with was modified on NDEx
   * (ms), as the workspace opened from NDEx recorded it (#1072). The network can
   * have changed since without the opening noticing, so Save Workspace records
   * this time, not the network's current one, until the network is saved. Absent
   * on a network that did not come with a workspace's styles. Null when the
   * network was saved but NDEx did not tell when.
   */
  readonly networkModified?: number | null
}

/**
 * A network's style as it arrives from outside the registry: a CX2 document
 * (standard aspects or a `cyWebVisualStyles` entry) or an in-app source.
 * `visualStyle` may carry bypasses; they are split off on arrival.
 */
export interface IncomingStyle {
  readonly visualStyle: VisualStyle
  /** Absent means the defaults (`DEFAULT_STYLE_DEPENDENCIES`). */
  readonly dependencies?: StyleDependencies
  /** Name the source gives the style, if any. */
  readonly name?: string
  /**
   * Id the source gives the style (a `cyWebVisualStyles` entry id). Preferred
   * when several registry styles match, and reused for a new style when free.
   */
  readonly styleId?: IdType
  /**
   * True when the style comes from CX2. Only those are merged into an
   * identical registry style; in-app styles are always added as new ones.
   */
  readonly fromCx2: boolean
}

/**
 * The built-in style a network gets when it has none: imported from a source
 * with no style (SIF, a table, an edge list) or after its style was deleted.
 */
export const FALLBACK_STYLE_ID: IdType = 'preset-minimal'
