/**
 * Pure functions for shared visual styles (#1060): the registry's built-in
 * styles, the split between a style and a network's bypasses, the effective
 * style a network renders, and registry naming.
 *
 * Model layer: no React, no Zustand.
 */
import isEqualWith from 'lodash/isEqualWith'

import { IdType } from '../../IdType'
import { NetworkBypasses, SharedStyle, StyleKind } from '../SharedStyle'
import { VisualPropertyName } from '../VisualPropertyName'
import { VisualStyle } from '../VisualStyle'
import { PRESET_VISUAL_STYLES } from './presetVisualStyles'
import {
  DEFAULT_STYLE_DEPENDENCIES,
  isSameStyleDependencies,
} from './styleDependenciesImpl'
import { cloneVisualStyle } from './visualStyleSetImpl'

/**
 * Keys that must never key a plain-object record: assigning `__proto__`
 * replaces the record's prototype, and `constructor` / `prototype` read as
 * inherited members.
 */
const RESERVED_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
])

/**
 * A string that can key `styles` or `bindings`: non-empty and not reserved.
 * Network ids reach the store from apps and from stored rows, so they are
 * checked before they become keys.
 */
export const isUsableRecordKey = (id: unknown): id is IdType =>
  typeof id === 'string' && id !== '' && !RESERVED_KEYS.has(id)

const SAFE_STYLE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/

/**
 * A style id from a file or a stored row that can be kept as is: an ordinary
 * identifier (letters, digits, `.`, `_`, `:`, `-`, at most 128 characters)
 * that is not a reserved key. Anything else gets a fresh uuid.
 */
export const isReusableStyleId = (id: unknown): id is IdType =>
  typeof id === 'string' && SAFE_STYLE_ID.test(id) && !RESERVED_KEYS.has(id)

/**
 * A value from a file, a stored row or an app, for a log or rejection message.
 * Never calls the value's own `toString`: a row like `{ kind: { toString: null }
 * }` makes `String(kind)` throw, which would abort reading every other row too.
 * Strings are quoted and cut; anything else is named by its type.
 */
export const describeValue = (value: unknown): string => {
  if (typeof value === 'string') {
    return JSON.stringify(value.length > 80 ? `${value.slice(0, 80)}…` : value)
  }
  if (value === null) {
    return 'null'
  }
  return Array.isArray(value) ? 'array' : typeof value
}

/** An error caught while reading untrusted data, for a log message. */
export const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : describeValue(error)

/** Longest style name kept; longer names (from files) are cut. */
export const MAX_STYLE_NAME_LENGTH = 200

const BUILTIN_IDS: ReadonlySet<IdType> = new Set(
  PRESET_VISUAL_STYLES.map((preset) => preset.id),
)

export const isBuiltinStyleId = (styleId: IdType): boolean =>
  BUILTIN_IDS.has(styleId)

/** A workspace style the user marked as a favorite (#1070). */
export const isFavoriteStyle = (style: SharedStyle): boolean =>
  style.kind === 'workspace' && style.favorite === true

/**
 * Whether a replace snapshot import keeps a STORED style the snapshot does not
 * have: a favorite (#1070), or a built-in, which is stored only while it is
 * edited (#1071). Open Workspace from NDEx keeps favorites only (#1072).
 */
export const isKeptStyle = (style: SharedStyle): boolean =>
  style.kind === 'builtin' || isFavoriteStyle(style)

/**
 * The original property values of a built-in style, as a fresh copy, or
 * undefined for an id that is not a built-in. Its original dependencies are
 * the defaults (`DEFAULT_STYLE_DEPENDENCIES`). A copy, because store state is frozen and the
 * preset objects are shared with the thumbnail cache.
 */
export const getBuiltinOriginal = (
  styleId: IdType,
): VisualStyle | undefined => {
  const preset = PRESET_VISUAL_STYLES.find((p) => p.id === styleId)
  return preset === undefined ? undefined : cloneVisualStyle(preset.visualStyle)
}

/** A fresh registry entry for one built-in style, or undefined. */
export const getBuiltinStyle = (styleId: IdType): SharedStyle | undefined =>
  createBuiltinStyles().find((style) => style.id === styleId)

/** Fresh registry entries for every built-in style, in catalogue order. */
export const createBuiltinStyles = (): SharedStyle[] =>
  PRESET_VISUAL_STYLES.map((preset) => ({
    id: preset.id,
    name: preset.name,
    kind: 'builtin' as StyleKind,
    visualStyle: cloneVisualStyle(preset.visualStyle),
    dependencies: DEFAULT_STYLE_DEPENDENCIES,
    createdAt: 0,
  }))

/**
 * Lodash's isEqual compares a Map's entries as an unordered set of
 * [key, value] pairs and compares each pair unordered too, so it finds
 * `Map { A => B }` equal to `Map { B => A }` (lodash 4.18.1; review on #1064).
 * Compare Maps by key instead: same size, and each key's value equal.
 */
const compareMapsByKey = (a: unknown, b: unknown): boolean | undefined => {
  if (a instanceof Map && b instanceof Map) {
    if (a.size !== b.size) {
      return false
    }
    for (const [key, value] of a) {
      if (!b.has(key) || !isSameValue(value, b.get(key))) {
        return false
      }
    }
    return true
  }
  // Anything else: lodash's own comparison, with this one for nested Maps
  return undefined
}

/**
 * Whether two style values (a visual property, a mapping, a bypass map) are
 * equal, comparing Maps key by key (see compareMapsByKey).
 */
export const isSameValue = (a: unknown, b: unknown): boolean =>
  isEqualWith(a, b, compareMapsByKey)

/**
 * Whether two visual styles hold the same values: defaults, mappings
 * (discrete value maps compared key by key) and bypass maps. Use this, not
 * lodash's isEqual, to tell an edit from a no-op.
 */
export const isSameVisualStyle = (a: VisualStyle, b: VisualStyle): boolean =>
  isSameValue(a, b)

/** Original content of each built-in, copied once, for "is it edited?". */
const builtinOriginals = new Map<IdType, VisualStyle>()
export const isBuiltinUnchanged = (style: SharedStyle): boolean => {
  let original = builtinOriginals.get(style.id)
  if (original === undefined) {
    original = getBuiltinOriginal(style.id)
    if (original === undefined) {
      return false
    }
    builtinOriginals.set(style.id, original)
  }
  return (
    isSameStyleDependencies(style.dependencies, DEFAULT_STYLE_DEPENDENCIES) &&
    isSameVisualStyle(style.visualStyle, original)
  )
}

/**
 * Whether a built-in's content differs from what it ships with, so Reset to
 * Original has something to do. False for any other style.
 */
export const isBuiltinEdited = (style: SharedStyle): boolean =>
  style.kind === 'builtin' && !isBuiltinUnchanged(style)

/**
 * Whether Save Workspace to NDEx includes a style (#1072). A workspace saves
 * its own styles, used or not, and being a favorite never changes that: the
 * star only also keeps the style in this browser. An edited built-in is saved
 * the same way, since opening a workspace resets the built-ins and the edits
 * would be lost. A favorite carried over from another workspace, and an
 * unchanged built-in, are saved only when a network of the workspace uses them.
 */
export const isStyleSavedWithWorkspace = (
  style: SharedStyle,
  isUsed: boolean,
): boolean =>
  isUsed ||
  (style.kind === 'builtin'
    ? isBuiltinEdited(style)
    : !(isFavoriteStyle(style) && style.carriedOver === true))

/**
 * Separate a style from the bypass values it carries.
 *
 * The returned style shares every visual property object that had no bypass
 * with the input; a property that had one, or whose `bypassMap` is missing
 * or not a Map, is copied with an empty map. A top-level value that is not
 * an object is left as it is.
 */
export const splitBypasses = (
  visualStyle: VisualStyle,
): { visualStyle: VisualStyle; bypasses: NetworkBypasses } => {
  const bypasses: NetworkBypasses = {}
  let changed = false
  const style = { ...visualStyle }
  for (const [vpName, vp] of Object.entries(visualStyle)) {
    // Not a visual property: an app's style can carry extra keys. Spreading
    // a primitive would turn 'v1' into { 0: 'v', 1: '1' }.
    if (typeof vp !== 'object' || vp === null) continue
    const isMap = vp.bypassMap instanceof Map
    if (!isMap || vp.bypassMap.size > 0) {
      // A missing or non-Map bypassMap (an app's JSON round-tripped style)
      // carries no bypass; the stored style still needs a Map, which every
      // reader of the registry calls .size and .get on.
      if (isMap) {
        bypasses[vpName as VisualPropertyName] = new Map(vp.bypassMap)
      }
      ;(style as Record<string, unknown>)[vpName] = {
        ...vp,
        bypassMap: new Map(),
      }
      changed = true
    }
  }
  return {
    visualStyle: changed ? (style as VisualStyle) : visualStyle,
    bypasses,
  }
}

/**
 * Two sets of bypasses of one network as one. For an element that has a bypass
 * of the same property in both, `newer` wins.
 */
export const mergeBypasses = (
  older: NetworkBypasses,
  newer: NetworkBypasses,
): NetworkBypasses => {
  const merged: NetworkBypasses = { ...older }
  for (const [vpName, map] of Object.entries(newer)) {
    const name = vpName as VisualPropertyName
    merged[name] = new Map([...(merged[name] ?? []), ...(map ?? [])])
  }
  return merged
}

/**
 * The style a network renders: its shared style with its own bypasses laid
 * over it.
 *
 * Structural sharing: a property with no bypass for this network is the shared
 * style's object itself, and a network with no bypasses at all gets the shared
 * style object back. So n networks on one style cost one style plus their
 * bypassed properties.
 */
export const projectEffectiveStyle = (
  visualStyle: VisualStyle,
  bypasses: NetworkBypasses,
): VisualStyle => {
  const entries = Object.entries(bypasses).filter(
    ([vpName, map]) =>
      map !== undefined &&
      map.size > 0 &&
      visualStyle[vpName as VisualPropertyName] !== undefined,
  )
  if (entries.length === 0) {
    return visualStyle
  }
  const effective = { ...visualStyle }
  for (const [vpName, map] of entries) {
    const name = vpName as VisualPropertyName
    effective[name] = { ...visualStyle[name], bypassMap: map! }
  }
  return effective
}

/**
 * A style name as the registry stores it: control characters removed, blanks
 * collapsed, trimmed and cut to {@link MAX_STYLE_NAME_LENGTH}. Names come from
 * files and apps, so they are treated as untrusted display text.
 */
export const normalizeStyleName = (name: string): string =>
  name
    // eslint-disable-next-line no-control-regex -- stripping control characters is the point
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_STYLE_NAME_LENGTH)
    .trim()

const nameKey = (name: string): string => name.toLocaleLowerCase()

/**
 * True when `name` is already used by a style other than `exceptStyleId`.
 * Case-insensitive: "Minimal" and "minimal" are the same name.
 */
export const isStyleNameTaken = (
  name: string,
  styles: readonly SharedStyle[],
  exceptStyleId?: IdType,
): boolean => {
  const key = nameKey(normalizeStyleName(name))
  return styles.some(
    (style) => style.id !== exceptStyleId && nameKey(style.name) === key,
  )
}

/**
 * A name no other style uses: `base` itself when free, otherwise "base 2",
 * "base 3", … Names never repeat in the registry (#1060). An empty `base`
 * becomes `fallback`.
 */
export const uniqueRegistryStyleName = (
  base: string,
  styles: readonly SharedStyle[],
  fallback: string,
  exceptStyleId?: IdType,
): string => {
  const normalized = normalizeStyleName(base)
  const root = normalized === '' ? normalizeStyleName(fallback) : normalized
  const taken = new Set(
    styles
      .filter((style) => style.id !== exceptStyleId)
      .map((style) => nameKey(style.name)),
  )
  if (!taken.has(nameKey(root))) {
    return root
  }
  let counter = 2
  // Keep the suffix inside the length limit.
  // trimEnd: a cut that ends on a blank would give "name  2", which
  // normalizes to a different name than the one stored.
  const stem = root.slice(0, MAX_STYLE_NAME_LENGTH - 8).trimEnd()
  while (taken.has(nameKey(`${stem} ${counter}`))) {
    counter += 1
  }
  return `${stem} ${counter}`
}

/**
 * Choose which of several identical registry styles a style arriving from CX2
 * binds to: the one whose id the CX2 names, then a built-in, then the oldest.
 */
export const pickMergeCandidate = (
  candidates: readonly SharedStyle[],
  preferredId?: IdType,
): SharedStyle | undefined => {
  if (candidates.length === 0) {
    return undefined
  }
  if (preferredId !== undefined) {
    const named = candidates.find((style) => style.id === preferredId)
    if (named !== undefined) {
      return named
    }
  }
  return [...candidates].sort((a, b) => {
    if (a.kind !== b.kind) {
      return a.kind === 'builtin' ? -1 : 1
    }
    return a.createdAt - b.createdAt
  })[0]
}
