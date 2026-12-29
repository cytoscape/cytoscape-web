/**
 * Content fingerprint of a visual style, for merging identical styles that
 * arrive from CX2 into one registry style (#1060).
 *
 * Why the CX form and not the in-memory one: a style that went from CW to NDEx
 * and back has been through both converters, which normalize it (defaults
 * filled in, enum casing, Maps vs. arrays, property order). Fingerprinting what
 * `buildVisualStyleAspects` writes for the `visualProperties` aspect compares
 * styles the way the files express them, so a round-tripped copy still
 * matches its original. The previous picker-only fingerprint serialized the
 * in-memory style and was sensitive to key order.
 *
 * Bypasses and names never take part: equality ignores both. Neither does a
 * mapping's declared attribute type (see `canonicalize`).
 *
 * Three things the aspect leaves out or rounds are added:
 *
 * - **Mapping fallbacks.** A mapping carries its own `defaultValue`, which the
 *   renderer draws for unmatched values (`mapperFactory`). It is copied from
 *   the property default when the mapping is created or imported, and later
 *   default edits do not update it, so two styles with the same aspect can
 *   draw unmatched values differently.
 * - **Continuous mapping anchors.** Both continuous mappers interpolate (or
 *   step) over `min`, every control point and `max`. The aspect writes only the
 *   intervals between adjacent control points, so a lone control point and the
 *   boundary visual values (`min.vpValue`, `max.vpValue`) would drop out. The
 *   anchors are compared as the mappers read them; the `inclusive` flags of
 *   interior control points, which neither mapper reads, are not.
 * - **Chart size and position of every populated slot.** The builder writes
 *   `nodeImageChartSize<i>` / `nodeImageChartPosition<i>` defaults when slot i
 *   has a chart default, mapping or bypass, or when the Size or Position itself
 *   is not the default or has a mapping or bypass. It rounds sizes to one
 *   decimal (`vpToCX`, for Cytoscape Desktop). Those defaults are compared
 *   exactly for slots whose chart the style fills with a default or mapping
 *   (`populatedChartSlots`) and for slots the incoming network fills through
 *   bypasses (`bypassedChartSlots`, given by the caller). A chart-less slot
 *   with a non-default Size or Position is compared through the aspect only,
 *   so its Size at one-decimal rounding. With "Lock Size to Node" off the
 *   renderer draws charts at the Size, so the exact value also decides pixels.
 *
 * The style's dependencies (#1155) are part of the fingerprint too: styles that
 * differ in one draw differently, and merging them would change a network.
 *
 * Model layer: no React, no Zustand.
 */
import isEqual from 'lodash/isEqual'

import { createTable } from '../../TableModel/impl/inMemoryTable'
import {
  NetworkBypasses,
  StyleDependencies,
  VisualPropertyName,
  VisualStyle,
} from '../../VisualStyleModel'
import {
  cxVisualPropertyConverter,
  vpToCX,
} from '../../VisualStyleModel/impl/cxVisualPropertyConverter'
import { DEFAULT_CUSTOM_GRAPHICS } from '../../VisualStyleModel/impl/defaultVisualStyle'
import { splitBypasses } from '../../VisualStyleModel/impl/sharedStyleImpl'
import {
  DEFAULT_STYLE_DEPENDENCIES,
  styleDependenciesKey,
} from '../../VisualStyleModel/impl/styleDependenciesImpl'
import {
  ContinuousMappingFunction,
  MappingFunctionType,
} from '../../VisualStyleModel/VisualMappingFunction'
import { buildVisualStyleAspects } from './styleAspectBuilder'

/** Custom graphics slots: nodeImageChart1 … nodeImageChart9. */
const CHART_SLOTS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const

/**
 * The chart slots a network fills through bypasses. Their size and position
 * defaults belong to what that network uses, so pass them to
 * {@link styleFingerprint} when matching a style for that network.
 */
export const bypassedChartSlots = (bypasses: NetworkBypasses): number[] =>
  CHART_SLOTS.filter(
    (slot) =>
      (bypasses[`nodeImageChart${slot}` as VisualPropertyName]?.size ?? 0) > 0,
  )

export interface StyleFingerprintOptions {
  /** Chart slots the network fills through bypasses (`bypassedChartSlots`). */
  readonly bypassedChartSlots?: readonly number[]
  /** The style's dependencies. Absent means the defaults. */
  readonly dependencies?: StyleDependencies
}

/**
 * Empty tables make the export independent of any network: with no columns,
 * every mapping is written with its attribute type, whichever network the
 * style is bound to.
 */
const NO_COLUMNS_NODE = createTable('fingerprint-nodes')
const NO_COLUMNS_EDGE = createTable('fingerprint-edges')

const MAPPING_TYPES: ReadonlySet<unknown> = new Set([
  'DISCRETE',
  'CONTINUOUS',
  'PASSTHROUGH',
])

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Sorted keys at every level, and discrete mapping entries in a stable order
 * (their order in the file carries no meaning). Continuous mapping intervals
 * keep their order: it is the order of the control points.
 */
const canonicalize = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(canonicalize)
  }
  if (!isRecord(value)) {
    return value
  }
  const sorted: Record<string, unknown> = {}
  for (const key of Object.keys(value).sort()) {
    sorted[key] = canonicalize(value[key])
  }
  const definition = sorted.definition
  if (MAPPING_TYPES.has(sorted.type) && isRecord(definition)) {
    // The attribute type is written only when the column is missing from the
    // table, and an import keeps it only when the file has it: it does not
    // survive a round trip, and the network's table supplies it anyway.
    delete definition.type
  }
  if (
    sorted.type === 'CONTINUOUS' &&
    isRecord(definition) &&
    Array.isArray(definition.map)
  ) {
    // Interior intervals' flags come from control points' `inclusive`, which
    // no mapper reads: an edit writes false, an import drops them and the next
    // export writes true. Only the outer entries' flags (min / max) count.
    const last = definition.map.length - 1
    definition.map = definition.map.map((entry, index) => {
      if (index === 0 || index === last || !isRecord(entry)) {
        return entry
      }
      const { includeMin: _min, includeMax: _max, ...rest } = entry
      return rest
    })
  }
  if (
    sorted.type === 'DISCRETE' &&
    isRecord(definition) &&
    Array.isArray(definition.map)
  ) {
    definition.map = [...definition.map].sort((a, b) => {
      const ka = JSON.stringify(a)
      const kb = JSON.stringify(b)
      return ka < kb ? -1 : ka > kb ? 1 : 0
    })
  }
  return sorted
}

const cxName = (vpName: VisualPropertyName): string | undefined =>
  cxVisualPropertyConverter[vpName]?.cxVPName

/** Each mapped property's own fallback value, in CX form. */
const mappingFallbacks = (
  visualStyle: VisualStyle,
): Record<string, unknown> => {
  const fallbacks: Record<string, unknown> = {}
  for (const vp of Object.values(visualStyle)) {
    const name = vp?.mapping === undefined ? undefined : cxName(vp.name)
    if (name !== undefined && vp.mapping !== undefined) {
      fallbacks[name] = vpToCX(vp.name, vp.mapping.defaultValue)
    }
  }
  return fallbacks
}

/**
 * Each continuous mapping's anchors as both mappers in `mapperFactory` read
 * them: `min`, every control point, `max`, in CX form and in a stable order by
 * attribute value. Points at equal values keep their order (min first, max
 * last), which is what tells the two mappers' tie rules apart.
 */
const continuousAnchors = (
  visualStyle: VisualStyle,
): Record<string, unknown> => {
  const anchors: Record<string, unknown> = {}
  for (const vp of Object.values(visualStyle)) {
    const mapping = vp?.mapping
    const name = mapping === undefined ? undefined : cxName(vp.name)
    if (
      name === undefined ||
      mapping === undefined ||
      mapping.type !== MappingFunctionType.Continuous
    ) {
      continue
    }
    const { min, max, controlPoints } = mapping as ContinuousMappingFunction
    anchors[name] = [min, ...(controlPoints ?? []), max]
      .filter((point) => point !== undefined)
      .map((point) => ({
        value: point.value,
        vp: vpToCX(vp.name, point.vpValue),
      }))
      .sort((a, b) => Number(a.value) - Number(b.value))
  }
  return anchors
}

/** Slots whose chart the style itself provides: a default or a mapping. */
const populatedChartSlots = (visualStyle: VisualStyle): number[] =>
  CHART_SLOTS.filter((slot) => {
    const vp = visualStyle[`nodeImageChart${slot}` as VisualPropertyName]
    return (
      vp !== undefined &&
      (vp.mapping !== undefined ||
        !isEqual(vp.defaultValue, DEFAULT_CUSTOM_GRAPHICS))
    )
  })

/**
 * Size and position defaults of the given chart slots. Sizes are compared as
 * stored: `vpToCX` rounds them to one decimal for Cytoscape Desktop.
 */
const chartCompanions = (
  visualStyle: VisualStyle,
  slots: readonly number[],
): Record<string, unknown> => {
  const companions: Record<string, unknown> = {}
  for (const slot of slots) {
    const size = visualStyle[`nodeImageChartSize${slot}` as VisualPropertyName]
    const positionName = `nodeImageChartPosition${slot}` as VisualPropertyName
    const position = visualStyle[positionName]
    companions[`size${slot}`] = size?.defaultValue
    companions[`position${slot}`] =
      position === undefined
        ? undefined
        : vpToCX(positionName, position.defaultValue)
  }
  return companions
}

/**
 * Keyed by the style object, then by the dependencies and the chart slots:
 * store state is immutable, so an edited style is a new object and a natural cache miss.
 */
const cache = new WeakMap<VisualStyle, Map<string, string>>()

export const styleFingerprint = (
  visualStyle: VisualStyle,
  options: StyleFingerprintOptions = {},
): string => {
  const slots = [...new Set(options.bypassedChartSlots ?? [])].sort(
    (a, b) => a - b,
  )
  const dependencies = styleDependenciesKey(
    options.dependencies ?? DEFAULT_STYLE_DEPENDENCIES,
  )
  const key = `${dependencies}:${slots.join(',')}`
  const perStyle = cache.get(visualStyle)
  const hit = perStyle?.get(key)
  if (hit !== undefined) {
    return hit
  }
  const style = splitBypasses(visualStyle).visualStyle
  const chartSlots = [
    ...new Set([...populatedChartSlots(style), ...slots]),
  ].sort((a, b) => a - b)
  const { visualProperties } = buildVisualStyleAspects(
    style,
    NO_COLUMNS_NODE,
    NO_COLUMNS_EDGE,
  )
  const fingerprint = JSON.stringify(
    canonicalize({
      visualProperties,
      mappingFallbacks: mappingFallbacks(style),
      continuousAnchors: continuousAnchors(style),
      chartCompanions: chartCompanions(style, chartSlots),
      dependencies,
    }),
  )
  if (perStyle === undefined) {
    cache.set(visualStyle, new Map([[key, fingerprint]]))
  } else {
    perStyle.set(key, fingerprint)
  }
  return fingerprint
}
