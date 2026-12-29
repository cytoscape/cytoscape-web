import { IdType } from '../IdType'
import { StyleDependencies } from './StyleDependencies'
import { VisualStyle } from './VisualStyle'

/**
 * The name earlier versions gave every style that had none. It now means "no
 * name" in a CX2 document: export omits it, and import replaces it when it is
 * the document's only style. Styles migrated from old database rows still get
 * it, and workspace styles that have it keep it.
 */
export const DEFAULT_STYLE_NAME = 'Default'

/**
 * Name of a style imported from CX2 when neither the document nor its network
 * gives one. With a network name, see `importedStyleName`.
 */
export const IMPORTED_STYLE_NAME = 'Imported Style'

/**
 * Upper bound on the entries of a `cyWebVisualStyles` CX2 aspect: a larger
 * one is ignored on import. Earlier versions also capped a network's own set
 * of named styles; styles are shared since #1060 and nothing else is capped.
 */
export const MAX_STYLES_PER_NETWORK = 50

/**
 * A visual style with an id and a name, as one entry of a `VisualStyleSet`.
 */
export interface NamedVisualStyle {
  readonly id: IdType
  readonly name: string
  readonly visualStyle: VisualStyle
  /** Absent means the defaults (`DEFAULT_STYLE_DEPENDENCIES`). */
  readonly dependencies?: StyleDependencies
}

/**
 * The styles of one CX2 document (its `cyWebVisualStyles` aspect, or the
 * standard aspects as one entry) and which one the network uses. Since #1060
 * this is only the shape styles travel in, between the CX2 converters, the
 * shared-style registry and service apps; the registry stores none of it
 * (docs/specifications/SHARED_VISUAL_STYLES.md §4.1).
 *
 * Invariants:
 * - `styles` contains at least one entry
 * - `activeStyleId` is a key of `styles`
 * - each entry's `id` equals its key in `styles`
 */
export interface VisualStyleSet {
  readonly activeStyleId: IdType
  readonly styles: Record<IdType, NamedVisualStyle>
}

/**
 * A template of the style library that the shared-style registry replaced
 * (#1060): read only from the pre-v17 rows the migration turns into workspace
 * styles. Templates never carried bypasses.
 */
export interface StyleTemplate {
  readonly id: IdType
  readonly name: string
  readonly visualStyle: VisualStyle
}
