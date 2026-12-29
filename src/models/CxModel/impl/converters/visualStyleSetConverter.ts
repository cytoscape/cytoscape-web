/**
 * Converter for the `cyWebVisualStyles` opaque CX2 aspect — the aspect that
 * carries a network's complete set of named visual styles.
 *
 * CX2 only supports a single style per document (the `visualProperties` /
 * `visualEditorProperties` / bypass aspects), so multi-style networks are
 * persisted as:
 *  - the ACTIVE style in the standard aspects (interoperable with
 *    Cytoscape Desktop, the NDEx viewer, and older Cytoscape Web versions)
 *  - the full named-style set in this custom aspect
 *
 * On import the set is validated with zod; any structural problem makes the
 * importer fall back to a single-style set built from the standard aspects,
 * so a malformed aspect can never break network loading. The active style's
 * content is always taken from the standard `visualProperties` aspect, so
 * edits made by other CX2 tools (which do not know about this aspect) win.
 *
 * Aspect shape (single-element array, mirroring visualEditorProperties):
 * {
 *   "cyWebVisualStyles": [{
 *     "version": "1.0",
 *     "activeStyleId": "<style id>",
 *     "styles": [{
 *       "id": "<style id>",
 *       "name": "<display name>",
 *       "visualProperties": { "default": {...}, "nodeMapping": {...}, "edgeMapping": {...} },
 *       "nodeBypasses": [{ "id": 1, "v": {...} }],
 *       "edgeBypasses": [{ "id": 2, "v": {...} }]
 *     }]
 *   }]
 * }
 */
import { z } from 'zod'

import { logModel } from '../../../../debug'
import { Table } from '../../../TableModel'
import {
  DEFAULT_STYLE_NAME,
  MAX_STYLES_PER_NETWORK,
  NamedVisualStyle,
  StyleDependencies,
  VisualStyle,
  VisualStyleSet,
} from '../../../VisualStyleModel'
import { importedStyleName } from '../../../VisualStyleModel/impl/importedStyleName'
import {
  cloneVisualStyle,
  createStyleSet,
} from '../../../VisualStyleModel/impl/visualStyleSetImpl'
import { Cx2 } from '../../Cx2'
import { buildVisualStyleAspects } from '../styleAspectBuilder'
import { createNetworkAttributesFromCx } from './networkAttributesConverter'
import { createVisualStyleFromCx } from './visualStyleConverter'

export const CY_WEB_VISUAL_STYLES_ASPECT_TAG = 'cyWebVisualStyles'

export const CY_WEB_VISUAL_STYLES_ASPECT_VERSION = '1.0'

export { MAX_STYLES_PER_NETWORK }

const namedStyleCxSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  visualProperties: z.object({}).passthrough(),
  nodeBypasses: z.array(z.unknown()).optional(),
  edgeBypasses: z.array(z.unknown()).optional(),
})

const cyWebVisualStylesSchema = z.object({
  version: z.string().optional(),
  activeStyleId: z.string().min(1),
  styles: z.array(namedStyleCxSchema).min(1),
})

export type CyWebVisualStylesAspect = z.infer<typeof cyWebVisualStylesSchema>

/**
 * Find the raw `cyWebVisualStyles` aspect element in a CX2 document.
 * Returns undefined when the aspect is absent or empty.
 */
export const getCyWebVisualStylesAspect = (cx: Cx2): unknown => {
  for (const entry of cx) {
    if (
      entry !== null &&
      typeof entry === 'object' &&
      Object.prototype.hasOwnProperty.call(
        entry,
        CY_WEB_VISUAL_STYLES_ASPECT_TAG,
      )
    ) {
      const values = (entry as Record<string, unknown>)[
        CY_WEB_VISUAL_STYLES_ASPECT_TAG
      ]
      return Array.isArray(values) ? values[0] : undefined
    }
  }
  return undefined
}

/** The name of a style the document does not name: after its network. */
export const nameForUnnamedStyle = (cx: Cx2): string =>
  importedStyleName(createNetworkAttributesFromCx('', cx).attributes.name)

/**
 * Try to parse the `cyWebVisualStyles` aspect of a CX2 document into a
 * VisualStyleSet.
 *
 * Returns undefined when the aspect is absent OR cannot be faithfully
 * consumed (malformed, oversized, or written by an incompatible major
 * version). Callers must then keep the RAW aspect in the opaque-aspect
 * passthrough so the data survives the next export instead of being
 * silently destroyed — see createCyNetworkFromCx2.
 *
 * @param cx - Full CX2 document (external data — the aspect is validated here)
 * @param activeVisualStyle - The style already converted from the standard
 *   `visualProperties` / bypass aspects, used as the content of the active
 *   entry (external tools edit the standard aspects, so they must win).
 * @param dependencies - The options in `visualEditorProperties` (#1155). The
 *   aspect has none of its own, so every style gets the document's: all of a
 *   network's styles were drawn with them.
 */
export const parseCyWebVisualStylesAspect = (
  cx: Cx2,
  activeVisualStyle: VisualStyle,
  dependencies?: StyleDependencies,
): VisualStyleSet | undefined => {
  const rawAspect = getCyWebVisualStylesAspect(cx)
  if (rawAspect === undefined) {
    return undefined
  }

  const parsed = cyWebVisualStylesSchema.safeParse(rawAspect)
  if (!parsed.success) {
    logModel.warn(
      `[visualStyleSetConverter]: Malformed ${CY_WEB_VISUAL_STYLES_ASPECT_TAG} aspect, falling back to single style: ${parsed.error.message}`,
    )
    return undefined
  }

  const aspect = parsed.data
  // Only major version 1 is understood; anything else is preserved opaquely
  // rather than interpreted (a future format may not be a superset)
  if (aspect.version !== undefined && !/^1(\.|$)/.test(aspect.version)) {
    logModel.warn(
      `[visualStyleSetConverter]: Unsupported ${CY_WEB_VISUAL_STYLES_ASPECT_TAG} aspect version "${aspect.version}", falling back to single style`,
    )
    return undefined
  }
  if (aspect.styles.length > MAX_STYLES_PER_NETWORK) {
    logModel.warn(
      `[visualStyleSetConverter]: ${CY_WEB_VISUAL_STYLES_ASPECT_TAG} aspect contains ${aspect.styles.length} styles (max ${MAX_STYLES_PER_NETWORK}), falling back to single style`,
    )
    return undefined
  }

  const ids = aspect.styles.map((s) => s.id)
  if (new Set(ids).size !== ids.length) {
    logModel.warn(
      `[visualStyleSetConverter]: Duplicate style ids in ${CY_WEB_VISUAL_STYLES_ASPECT_TAG} aspect, falling back to single style`,
    )
    return undefined
  }
  if (!ids.includes(aspect.activeStyleId)) {
    logModel.warn(
      `[visualStyleSetConverter]: activeStyleId "${aspect.activeStyleId}" not found in ${CY_WEB_VISUAL_STYLES_ASPECT_TAG} aspect, falling back to single style`,
    )
    return undefined
  }

  const unnamed = nameForUnnamedStyle(cx)
  const isOnlyStyle = aspect.styles.length === 1
  const styles: Record<string, NamedVisualStyle> = {}
  for (const styleCx of aspect.styles) {
    const givenName = styleCx.name.trim()
    const name =
      givenName === '' || (isOnlyStyle && givenName === DEFAULT_STYLE_NAME)
        ? unnamed
        : givenName
    if (styleCx.id === aspect.activeStyleId) {
      // The standard aspects are authoritative for the active style so that
      // edits made by tools unaware of this aspect are not silently reverted.
      styles[styleCx.id] = {
        id: styleCx.id,
        name,
        visualStyle: activeVisualStyle,
        dependencies,
      }
      continue
    }
    // Reuse the standard converter by wrapping this style's aspects in a
    // minimal synthetic CX2 document.
    const syntheticCx = [
      { visualProperties: [styleCx.visualProperties] },
      { nodeBypasses: styleCx.nodeBypasses ?? [] },
      { edgeBypasses: styleCx.edgeBypasses ?? [] },
    ] as unknown as Cx2
    try {
      styles[styleCx.id] = {
        id: styleCx.id,
        name,
        visualStyle: createVisualStyleFromCx(syntheticCx),
        dependencies,
      }
    } catch (e) {
      logModel.warn(
        `[visualStyleSetConverter]: Failed to convert style "${name}" (${styleCx.id}), falling back to single style: ${e}`,
      )
      return undefined
    }
  }

  return {
    activeStyleId: aspect.activeStyleId,
    styles,
  }
}

/**
 * Whether a raw `cyWebVisualStyles` aspect holds data this version cannot
 * read (malformed, or from a newer major version). Export keeps such an
 * aspect instead of writing its own.
 */
export const isUnreadableStylesAspect = (
  rawAspect: unknown,
  visualStyle: VisualStyle,
): boolean => {
  const cx = [
    { [CY_WEB_VISUAL_STYLES_ASPECT_TAG]: rawAspect },
  ] as unknown as Cx2
  return (
    getCyWebVisualStylesAspect(cx) !== undefined &&
    parseCyWebVisualStylesAspect(cx, visualStyle) === undefined
  )
}

/**
 * Build a VisualStyleSet from a CX2 document, falling back to a single-style
 * set around `activeVisualStyle` when the custom aspect is absent or
 * unusable. Never throws.
 */
export const createVisualStyleSetFromCx = (
  cx: Cx2,
  activeVisualStyle: VisualStyle,
): VisualStyleSet =>
  parseCyWebVisualStylesAspect(cx, activeVisualStyle) ??
  createStyleSet(activeVisualStyle, nameForUnnamedStyle(cx))

/**
 * Whether a style set needs the custom aspect at all. A single style needs it
 * only for its name: not when that is "Default" (no name), nor when it is the
 * name importing the document would generate again from `networkName`, the
 * network name the document is written with.
 */
export const styleSetNeedsCustomAspect = (
  styleSet: VisualStyleSet,
  networkName?: unknown,
): boolean => {
  const entries = Object.values(styleSet.styles)
  const generatedName = importedStyleName(networkName)
  return (
    entries.length > 1 ||
    entries.some(
      (s) => s.name !== DEFAULT_STYLE_NAME && s.name !== generatedName,
    )
  )
}

/**
 * Build the `cyWebVisualStyles` aspect element for export.
 *
 * @returns The single aspect element, or undefined when the set does not
 *   need the custom aspect (see {@link styleSetNeedsCustomAspect}).
 */
export const buildCyWebVisualStylesAspect = (
  styleSet: VisualStyleSet,
  nodeTable: Table,
  edgeTable: Table,
  networkName?: unknown,
): CyWebVisualStylesAspect | undefined => {
  if (!styleSetNeedsCustomAspect(styleSet, networkName)) {
    return undefined
  }

  const styles = Object.values(styleSet.styles).map((namedStyle) => {
    const aspects = buildVisualStyleAspects(
      // clone so aspect building can never be affected by frozen store objects
      cloneVisualStyle(namedStyle.visualStyle),
      nodeTable,
      edgeTable,
    )
    return {
      id: namedStyle.id,
      name: namedStyle.name,
      visualProperties: aspects.visualProperties[0] ?? {},
      nodeBypasses: aspects.nodeBypasses,
      edgeBypasses: aspects.edgeBypasses,
    }
  })

  return {
    version: CY_WEB_VISUAL_STYLES_ASPECT_VERSION,
    activeStyleId: styleSet.activeStyleId,
    styles,
  }
}
