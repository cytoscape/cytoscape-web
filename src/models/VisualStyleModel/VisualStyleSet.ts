import { IdType } from '../IdType'
import { VisualStyle } from './VisualStyle'

/**
 * Name given to the initial style of a network when no explicit
 * name is available (e.g. single-style CX2 documents, legacy DB rows).
 */
export const DEFAULT_STYLE_NAME = 'Default'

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
