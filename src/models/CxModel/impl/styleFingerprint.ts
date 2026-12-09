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
 * Model layer: no React, no Zustand.
 */
import { createTable } from '../../TableModel/impl/inMemoryTable'
import { VisualStyle } from '../../VisualStyleModel'
import { splitBypasses } from '../../VisualStyleModel/impl/sharedStyleImpl'
import { buildVisualStyleAspects } from './styleAspectBuilder'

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

/**
 * Keyed by the style object: store state is immutable, so an edited style is a
 * new object and a natural cache miss.
 */
const cache = new WeakMap<VisualStyle, string>()

export const styleFingerprint = (visualStyle: VisualStyle): string => {
  const hit = cache.get(visualStyle)
  if (hit !== undefined) {
    return hit
  }
  const { visualProperties } = buildVisualStyleAspects(
    splitBypasses(visualStyle).visualStyle,
    NO_COLUMNS_NODE,
    NO_COLUMNS_EDGE,
  )
  const fingerprint = JSON.stringify(canonicalize(visualProperties))
  cache.set(visualStyle, fingerprint)
  return fingerprint
}
