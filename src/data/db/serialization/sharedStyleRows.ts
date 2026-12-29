/**
 * IndexedDB rows of shared visual styles (#1060, DB v16): `cyStyles` holds one
 * row per registry style, `cyStyleBindings` one row per network.
 *
 * Reading treats a row as untrusted. A database snapshot import writes rows
 * from a file into these tables as they are, so every field is checked before
 * it becomes store state, and a row that fails is skipped with the reason,
 * never repaired into something it did not say.
 */
import { IdType } from '@/models/IdType'
import {
  NetworkBypasses,
  NetworkStyleBinding,
  SharedStyle,
  StyleDependencies,
  StyleKind,
  VisualPropertyName,
  VisualPropertyValueType,
  VisualStyle,
} from '@/models/VisualStyleModel'
import {
  describeError,
  describeValue,
  isBuiltinStyleId,
  isFavoriteStyle,
  isReusableStyleId,
  isUsableRecordKey,
  normalizeStyleName,
  splitBypasses,
} from '@/models/VisualStyleModel/impl/sharedStyleImpl'
import { readStyleDependencies } from '@/models/VisualStyleModel/impl/styleDependenciesImpl'
import { createVisualStyle } from '@/models/VisualStyleModel/impl/visualStyleFnImpl'
import { visualStyleProblem } from '@/models/VisualStyleModel/impl/visualStyleSetImpl'
import {
  deserializeVisualStyle,
  serializeVisualStyle,
  VisualStyleWithRecords,
} from './mapSerialization'

/** A `cyStyles` row. */
export interface SharedStyleRow {
  id: IdType
  name: string
  kind: StyleKind
  createdAt: number
  visualStyle: VisualStyleWithRecords
  /** Absent, or not a boolean, reads as the default (#1155). */
  dependencies?: StyleDependencies
  /** Only on a favorite workspace style (#1070); absent otherwise. */
  favorite?: true
  /** Only on a favorite brought from another workspace (#1072). */
  carriedOver?: true
}

/** A `cyStyleBindings` row, keyed by network id. */
export interface StyleBindingRow {
  id: IdType
  styleId: IdType
  /** Per visual property, the bypass entries `[elementId, value]`. */
  bypasses: Array<[string, Array<[IdType, VisualPropertyValueType]>]>
  /** Only while the network's bypasses are not known (#1072). */
  pending?: true
  /**
   * The version of the network the style goes with (ms), null when it was saved
   * at an unknown time (#1072).
   */
  networkModified?: number | null
}

/** A row that was read and checked, or the reason it was skipped. */
export type RowResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: string }

const VP_NAMES: ReadonlySet<string> = new Set(Object.values(VisualPropertyName))
const STYLE_KINDS: ReadonlySet<string> = new Set(['builtin', 'workspace'])

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * What deserialization would paper over. `deserializeVisualStyle` turns a
 * missing or malformed discrete `vpValueMap` into an empty Map, so the check
 * after it cannot see the gap; a stored discrete mapping must carry its entry
 * list (an empty list is fine).
 */
const serializedMappingProblem = (
  visualStyle: Record<string, unknown>,
): string | undefined => {
  for (const [vpName, vp] of Object.entries(visualStyle)) {
    if (!isRecord(vp) || !isRecord(vp.mapping)) {
      continue
    }
    if (
      vp.mapping.type === 'discrete' &&
      !Array.isArray(vp.mapping.vpValueMap)
    ) {
      return `${vpName} has a discrete mapping with no vpValueMap entries`
    }
  }
  return undefined
}

/**
 * A style written by an older app version, with each visual property it
 * predates (the node charts, for example) set to that property's default, as
 * the app before v17 effectively drew it. Used for the styles DB v17 migrates and
 * for those of a workspace from NDEx (#1072). Only absent properties are filled;
 * one that is present but malformed is left for validation to reject.
 */
export const withMissingPropertiesFilled = (
  style: Record<string, unknown>,
): Record<string, unknown> => {
  const missing = Object.values(VisualPropertyName).filter(
    (vpName) => !Object.prototype.hasOwnProperty.call(style, vpName),
  )
  if (missing.length === 0) {
    return style
  }
  const defaults: VisualStyle = createVisualStyle()
  const filled: Record<string, unknown> = { ...style }
  for (const vpName of missing) {
    filled[vpName] = defaults[vpName]
  }
  return filled
}

export const sharedStyleToRow = (style: SharedStyle): SharedStyleRow => ({
  id: style.id,
  name: style.name,
  kind: style.kind,
  createdAt: style.createdAt,
  visualStyle: serializeVisualStyle(style.visualStyle),
  dependencies: readStyleDependencies(style.dependencies),
  ...(isFavoriteStyle(style) && {
    favorite: true as const,
    ...(style.carriedOver === true && { carriedOver: true as const }),
  }),
})

/** The entries of a style that are visual properties this version knows. */
const knownPropertiesOf = (
  visualStyle: Record<string, unknown>,
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(visualStyle).filter(([vpName]) => VP_NAMES.has(vpName)),
  )

/**
 * A row as a style, checked. `fromOtherVersion` is for a style another app
 * version may have written (a workspace from NDEx, #1072): properties it does
 * not have get their default, and ones this version does not know are dropped.
 * A stored row has every property, so there a missing one rejects it.
 */
export const rowToSharedStyle = (
  row: unknown,
  { fromOtherVersion = false }: { fromOtherVersion?: boolean } = {},
): RowResult<SharedStyle> => {
  if (!isRecord(row)) {
    return { ok: false, reason: 'not an object' }
  }
  const {
    id,
    name,
    kind,
    createdAt,
    visualStyle,
    dependencies,
    favorite,
    carriedOver,
  } = row
  if (!isReusableStyleId(id)) {
    return { ok: false, reason: 'invalid id' }
  }
  if (typeof kind !== 'string' || !STYLE_KINDS.has(kind)) {
    return { ok: false, reason: `invalid kind ${describeValue(kind)}` }
  }
  if (kind === 'builtin' && !isBuiltinStyleId(id)) {
    return { ok: false, reason: `${id} is not a built-in style` }
  }
  if (kind === 'workspace' && isBuiltinStyleId(id)) {
    return { ok: false, reason: `${id} is a built-in id on a workspace style` }
  }
  const normalizedName =
    typeof name === 'string' ? normalizeStyleName(name) : ''
  if (normalizedName === '') {
    return { ok: false, reason: 'missing name' }
  }
  if (typeof createdAt !== 'number' || !Number.isFinite(createdAt)) {
    return { ok: false, reason: 'invalid createdAt' }
  }
  if (!isRecord(visualStyle)) {
    return { ok: false, reason: 'missing visual style' }
  }
  const serializedProblem = serializedMappingProblem(visualStyle)
  if (serializedProblem !== undefined) {
    return { ok: false, reason: serializedProblem }
  }
  let deserialized
  try {
    deserialized = fromOtherVersion
      ? (withMissingPropertiesFilled(
          deserializeVisualStyle(
            knownPropertiesOf(visualStyle) as any,
          ) as unknown as Record<string, unknown>,
        ) as unknown as VisualStyle)
      : deserializeVisualStyle(visualStyle as any)
  } catch (e) {
    return { ok: false, reason: `unreadable visual style: ${describeError(e)}` }
  }
  const problem = visualStyleProblem(deserialized)
  if (problem !== undefined) {
    return { ok: false, reason: `invalid visual style: ${problem}` }
  }
  return {
    ok: true,
    value: {
      id,
      name: normalizedName,
      kind: kind as StyleKind,
      createdAt,
      // A shared style never carries bypasses; drop any a row smuggles in.
      visualStyle: splitBypasses(deserialized).visualStyle,
      dependencies: readStyleDependencies(dependencies),
      // Only a true boolean, and only on a workspace style (#1070)
      ...(favorite === true &&
        kind === 'workspace' && {
          favorite: true,
          ...(carriedOver === true && { carriedOver: true }),
        }),
    },
  }
}

export const bindingToRow = (
  binding: NetworkStyleBinding,
): StyleBindingRow => ({
  id: binding.networkId,
  styleId: binding.styleId,
  bypasses: Object.entries(binding.bypasses)
    .filter(([, map]) => map !== undefined && map.size > 0)
    .map(([vpName, map]) => [vpName, Array.from(map!.entries())]),
  ...(binding.pending === true && { pending: true as const }),
  ...(binding.networkModified !== undefined && {
    networkModified: binding.networkModified,
  }),
})

export const rowToBinding = (row: unknown): RowResult<NetworkStyleBinding> => {
  if (!isRecord(row)) {
    return { ok: false, reason: 'not an object' }
  }
  const { id, styleId, bypasses, pending, networkModified } = row
  if (!isUsableRecordKey(id)) {
    return { ok: false, reason: 'invalid network id' }
  }
  if (!isReusableStyleId(styleId)) {
    return { ok: false, reason: 'invalid style id' }
  }
  if (!Array.isArray(bypasses)) {
    return { ok: false, reason: 'bypasses are not a list' }
  }
  const result: NetworkBypasses = {}
  for (const entry of bypasses) {
    if (!Array.isArray(entry) || entry.length !== 2) {
      return { ok: false, reason: 'malformed bypass entry' }
    }
    const [vpName, values] = entry
    if (typeof vpName !== 'string' || !VP_NAMES.has(vpName)) {
      return {
        ok: false,
        reason: `unknown visual property ${describeValue(vpName)}`,
      }
    }
    if (!Array.isArray(values)) {
      return { ok: false, reason: `bypasses of ${vpName} are not a list` }
    }
    const map = new Map<IdType, VisualPropertyValueType>()
    for (const pair of values) {
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        typeof pair[0] !== 'string' ||
        pair[1] === undefined
      ) {
        return { ok: false, reason: `malformed bypass of ${vpName}` }
      }
      map.set(pair[0], pair[1] as VisualPropertyValueType)
    }
    if (map.size > 0) {
      result[vpName as VisualPropertyName] = map
    }
  }
  return {
    ok: true,
    value: {
      networkId: id,
      styleId,
      bypasses: result,
      ...(pending === true && { pending: true }),
      ...((networkModified === null ||
        (typeof networkModified === 'number' &&
          Number.isFinite(networkModified))) && { networkModified }),
    },
  }
}
