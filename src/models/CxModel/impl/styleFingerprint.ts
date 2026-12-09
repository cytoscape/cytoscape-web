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
 * Three things the aspect leaves out but rendering depends on are added:
 *
 * - **Mapping fallbacks.** A mapping carries its own `defaultValue`, which the
 *   renderer draws for unmatched values (`mapperFactory`). It is copied from
 *   the property default when the mapping is created or imported, and later
 *   default edits do not update it, so two styles with the same aspect can
 *   draw unmatched values differently.
 * - **Continuous mapping boundary values** (`min.vpValue`, `max.vpValue`):
 *   interpolation anchors that the aspect does not write.
 * - **Chart size and position, for slots the network bypasses.** The builder
 *   writes `nodeImageChartSize<i>` / `nodeImageChartPosition<i>` defaults only
 *   when slot i has a chart default, a mapping or a bypass. Fingerprinting the
 *   style without bypasses would drop them for a chart that exists only as a
 *   bypass, yet they size and place that network's charts. The caller names
 *   those slots (`bypassedChartSlots`), so the comparison covers exactly what
 *   that network renders.
 *
 * Model layer: no React, no Zustand.
 */
import { createTable } from '../../TableModel/impl/inMemoryTable'
import {
  NetworkBypasses,
  VisualPropertyName,
  VisualStyle,
} from '../../VisualStyleModel'
import {
  cxVisualPropertyConverter,
  vpToCX,
} from '../../VisualStyleModel/impl/cxVisualPropertyConverter'
import { splitBypasses } from '../../VisualStyleModel/impl/sharedStyleImpl'
import {
  ContinuousMappingFunction,
  MappingFunctionType,
} from '../../VisualStyleModel/VisualMappingFunction'
import { buildVisualStyleAspects } from './styleAspectBuilder'

/** Custom graphics slots: nodeImageChart1 … nodeImageChart9. */
const CHART_SLOTS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const

/**
 * The chart slots a network fills through bypasses only matter with their
 * size and position defaults; pass them to {@link styleFingerprint}.
 */
export const bypassedChartSlots = (bypasses: NetworkBypasses): number[] =>
  CHART_SLOTS.filter(
    (slot) =>
      (bypasses[`nodeImageChart${slot}` as VisualPropertyName]?.size ?? 0) > 0,
  )

export interface StyleFingerprintOptions {
  /** Chart slots the network fills through bypasses (`bypassedChartSlots`). */
  readonly bypassedChartSlots?: readonly number[]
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
 * Each continuous mapping's boundary values, in CX form. Both mappers in
 * `mapperFactory` use `min.vpValue` and `max.vpValue` as interpolation (or
 * step) anchors, but the CX2 aspect writes only the boundary attribute values
 * and the below/above values, so styles differing only in these would compare
 * equal.
 */
const continuousEndpoints = (
  visualStyle: VisualStyle,
): Record<string, unknown> => {
  const endpoints: Record<string, unknown> = {}
  for (const vp of Object.values(visualStyle)) {
    const mapping = vp?.mapping
    const name = mapping === undefined ? undefined : cxName(vp.name)
    if (
      name !== undefined &&
      mapping !== undefined &&
      mapping.type === MappingFunctionType.Continuous
    ) {
      const { min, max } = mapping as ContinuousMappingFunction
      endpoints[name] = {
        min: vpToCX(vp.name, min?.vpValue),
        max: vpToCX(vp.name, max?.vpValue),
      }
    }
  }
  return endpoints
}

/** Size and position defaults of the given chart slots, in CX form. */
const chartCompanions = (
  visualStyle: VisualStyle,
  slots: readonly number[],
): Record<string, unknown> => {
  const companions: Record<string, unknown> = {}
  for (const slot of slots) {
    for (const vpName of [
      `nodeImageChartSize${slot}`,
      `nodeImageChartPosition${slot}`,
    ] as VisualPropertyName[]) {
      const vp = visualStyle[vpName]
      const name = cxName(vpName)
      if (vp !== undefined && name !== undefined) {
        companions[name] = vpToCX(vpName, vp.defaultValue)
      }
    }
  }
  return companions
}

/**
 * Keyed by the style object, then by the chart slots: store state is
 * immutable, so an edited style is a new object and a natural cache miss.
 */
const cache = new WeakMap<VisualStyle, Map<string, string>>()

export const styleFingerprint = (
  visualStyle: VisualStyle,
  options: StyleFingerprintOptions = {},
): string => {
  const slots = [...new Set(options.bypassedChartSlots ?? [])].sort(
    (a, b) => a - b,
  )
  const slotKey = slots.join(',')
  const perStyle = cache.get(visualStyle)
  const hit = perStyle?.get(slotKey)
  if (hit !== undefined) {
    return hit
  }
  const style = splitBypasses(visualStyle).visualStyle
  const { visualProperties } = buildVisualStyleAspects(
    style,
    NO_COLUMNS_NODE,
    NO_COLUMNS_EDGE,
  )
  const fingerprint = JSON.stringify(
    canonicalize({
      visualProperties,
      mappingFallbacks: mappingFallbacks(style),
      continuousEndpoints: continuousEndpoints(style),
      chartCompanions: chartCompanions(style, slots),
    }),
  )
  if (perStyle === undefined) {
    cache.set(visualStyle, new Map([[slotKey, fingerprint]]))
  } else {
    perStyle.set(slotKey, fingerprint)
  }
  return fingerprint
}
