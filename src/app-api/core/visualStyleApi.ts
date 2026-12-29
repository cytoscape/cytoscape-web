// src/app-api/core/visualStyleApi.ts
// Framework-agnostic Visual Style API core — zero React imports.
// All store access via .getState(); no React hook subscriptions.

import { deleteSharedStyle } from '@/data/hooks/stores/deleteSharedStyle'
import {
  getStyleDependencies,
  useVisualStyleStore,
} from '@/data/hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import { IdType } from '@/models/IdType'
import { UndoCommandType } from '@/models/StoreModel/UndoStoreModel'
import { AttributeName, ValueType, ValueTypeName } from '@/models/TableModel'
import {
  ContinuousFunctionControlPoint,
  ContinuousMappingFunction,
  MappingFunctionType,
  StyleDependencies,
  VisualMappingFunction,
  VisualProperty,
  VisualPropertyGroup,
  VisualPropertyName,
  VisualPropertyValueType,
  VisualPropertyValueTypeName,
  VisualStyle,
} from '@/models/VisualStyleModel'
import { normalizeStyleName } from '@/models/VisualStyleModel/impl/sharedStyleImpl'
import {
  isSameStyleDependencies,
  isStyleDependencyName,
  readStyleDependencies,
} from '@/models/VisualStyleModel/impl/styleDependenciesImpl'
import * as VisualStyleImpl from '@/models/VisualStyleModel/impl/visualStyleImpl'
import {
  cloneVisualStyle,
  visualStyleProblem,
} from '@/models/VisualStyleModel/impl/visualStyleSetImpl'
import {
  AppCodes,
  ApiFailure,
  ApiResult,
  StyleCodes,
  fail,
  ok,
} from '../types/ApiResult'
import { corePostEdit, markNetworkModified } from './undo'
import {
  validateBypassTargetScope,
  validateContinuousMappingBounds,
  validateElementsExist,
  validateMappingAttribute,
  validateVisualPropertyValue,
} from './validation'

// ── Public types ─────────────────────────────────────────────────────────────

/**
 * Parameters for createContinuousMapping. Bundled into an options object
 * because a continuous mapping needs many correlated values; passing them
 * positionally (nine arguments, three optional) is error-prone.
 */
export interface CreateContinuousMappingOptions {
  /** The visual property's value type (e.g. 'color', 'number'). */
  vpType: VisualPropertyValueTypeName
  /** Source attribute (table column) the mapping reads. */
  attribute: AttributeName
  /** Numeric attribute values that anchor the mapping (min…max). */
  attributeValues: ValueType[]
  /** Declared type of the source attribute. */
  attributeType: ValueTypeName
  /** Explicit control points; defaults are computed when omitted. */
  controlPoints?: ContinuousFunctionControlPoint[]
  /** Value applied below the minimum anchor. */
  ltMinVpValue?: VisualPropertyValueType
  /** Value applied above the maximum anchor. */
  gtMaxVpValue?: VisualPropertyValueType
}

/** Options for applyVisualStyle. */
export interface ApplyVisualStyleOptions {
  /**
   * Name of the new workspace style. Style names are unique across the
   * workspace: a name already taken gets a suffix ("X" → "X 2").
   *
   * @default "Imported style"
   */
  name?: string
  /**
   * The new style's dependencies. Those left out (one, or all) are the ones
   * the network uses now.
   */
  dependencies?: Partial<StyleDependencies>
}

/** Options for createStyle. */
export interface CreateStyleOptions {
  /**
   * The new style's dependencies. Those left out have the default: only
   * `nodeCustomGraphicsSizeSync` is on.
   */
  dependencies?: Partial<StyleDependencies>
}

/**
 * One style in the workspace, from listStyles(). Styles are shared (#1060):
 * any number of networks use one, and an edit to it restyles all of them.
 */
export interface StyleInfo {
  /** Unique in the workspace; pass it to assignStyle, renameStyle, … */
  id: IdType
  /** Display name, unique in the workspace. */
  name: string
  /**
   * `builtin`: a preset that comes with Cytoscape Web. It can be edited and
   * duplicated, but not renamed or deleted. `workspace`: created in the
   * app, by an app, or arriving with a network.
   */
  kind: 'builtin' | 'workspace'
  /**
   * The workspace networks that use the style, including networks not loaded
   * yet. Hierarchy Viewer subnetworks, which are not workspace networks, are
   * not listed. Empty for a style no network uses.
   */
  networkIds: IdType[]
}

/** The style a network uses, from getAssignedStyle(). */
export interface AssignedStyleInfo {
  styleId: IdType
  name: string
  kind: 'builtin' | 'workspace'
}

/** One visual property's identity and scope, from getVisualProperties(). */
export interface VisualPropertyInfo {
  name: VisualPropertyName
  group: VisualPropertyGroup
  type: VisualPropertyValueTypeName
  /** True when this property currently has a mapping. */
  hasMapping: boolean
}

export interface VisualStyleApi {
  // --- Read ---

  /**
   * List every visual property in the network's style, with its scope
   * (node/edge/network), value type, and whether it has a mapping.
   */
  getVisualProperties(
    networkId: IdType,
  ): ApiResult<{ properties: VisualPropertyInfo[] }>

  /** Read the default value of a visual property. */
  getDefault(
    networkId: IdType,
    vpName: VisualPropertyName,
  ): ApiResult<{ value: VisualPropertyValueType }>

  /**
   * Read a single element's bypass for a property. `value` is undefined
   * when the element has no bypass for it.
   */
  getBypass(
    networkId: IdType,
    vpName: VisualPropertyName,
    elementId: IdType,
  ): ApiResult<{ value: VisualPropertyValueType | undefined }>

  /**
   * Read every bypass set for a property, keyed by element id. Empty
   * object when the property has no bypasses.
   */
  getBypasses(
    networkId: IdType,
    vpName: VisualPropertyName,
  ): ApiResult<{ bypasses: Record<IdType, VisualPropertyValueType> }>

  /**
   * Read the mapping installed on a property. `mapping` is undefined when
   * the property has no mapping.
   */
  getMapping(
    networkId: IdType,
    vpName: VisualPropertyName,
  ): ApiResult<{ mapping: VisualMappingFunction | undefined }>

  /**
   * Read the network's active visual style as one object — every default,
   * mapping and bypass in the shape `applyVisualStyle` accepts.
   *
   * The returned style is a detached deep copy: mutating it changes
   * nothing in the network, and later edits to the network do not reach
   * it. Bypass entries survive here (they are stripped by
   * `applyVisualStyle`, not by this read).
   *
   * Only a network whose style is loaded in memory can answer — a
   * workspace network that has never been opened reports
   * `APP1 NETWORK_NOT_FOUND`.
   */
  getVisualStyle(networkId: IdType): ApiResult<{ visualStyle: VisualStyle }>

  /**
   * The dependencies of the network's style: the options that change how it
   * draws but are not visual properties, so `getVisualStyle` does not have
   * them. A copy. To copy a style, pass both to `applyVisualStyle`.
   */
  getDependencies(
    networkId: IdType,
  ): ApiResult<{ dependencies: StyleDependencies }>

  /**
   * The style the network uses. Only a network that has been opened (or
   * created) in this workspace has one: otherwise `APP1 NETWORK_NOT_FOUND`.
   * While the style has not arrived from another tab yet, reports
   * `APP15 STYLE_NOT_FOUND`.
   */
  getAssignedStyle(networkId: IdType): ApiResult<AssignedStyleInfo>

  // --- Write ---
  //
  // **The property setters below (setDefault, setDefaults, setDependencies,
  // the mapping creators, deleteMapping) edit the network's style, which is shared:
  // every network using it changes too, and is marked modified.** To change
  // one network only, give it a style of its own first (duplicateStyle, then
  // assignStyle). Bypass setters stay per network.

  setDefault(
    networkId: IdType,
    vpName: VisualPropertyName,
    vpValue: VisualPropertyValueType,
  ): ApiResult

  /**
   * Set several visual-property defaults in one call. Every entry is
   * validated first (property existence and value type); if any is
   * invalid, nothing is applied (all-or-nothing), so a bad value can't
   * leave a half-updated style.
   */
  setDefaults(
    networkId: IdType,
    defaults: Partial<Record<VisualPropertyName, VisualPropertyValueType>>,
  ): ApiResult

  /**
   * Turn dependencies of the network's style on or off; those left out keep
   * their value. An unknown name or a value that is not a boolean is
   * `APP9 INVALID_INPUT`, and nothing is applied (all-or-nothing). Like the
   * other property setters, it records no undo entry.
   *
   * Fires `style:updated`, and `style:changed` for each network using the
   * style, with the dependency's name as `property`.
   */
  setDependencies(
    networkId: IdType,
    dependencies: Partial<StyleDependencies>,
  ): ApiResult

  setBypass(
    networkId: IdType,
    vpName: VisualPropertyName,
    elementIds: IdType[],
    vpValue: VisualPropertyValueType,
  ): ApiResult

  /**
   * Set several visual-property bypasses on the same set of elements in
   * one call — e.g. highlighting nodes with color + border + size at once.
   * Every entry is validated first (property existence, node/edge scope,
   * value type, and element existence); if any is invalid, nothing is
   * applied (all-or-nothing).
   */
  setBypasses(
    networkId: IdType,
    elementIds: IdType[],
    bypasses: Partial<Record<VisualPropertyName, VisualPropertyValueType>>,
  ): ApiResult

  deleteBypass(
    networkId: IdType,
    vpName: VisualPropertyName,
    elementIds: IdType[],
  ): ApiResult

  createDiscreteMapping(
    networkId: IdType,
    vpName: VisualPropertyName,
    attribute: AttributeName,
    attributeType: ValueTypeName,
    mapping?: Record<string, VisualPropertyValueType>,
  ): ApiResult

  createContinuousMapping(
    networkId: IdType,
    vpName: VisualPropertyName,
    options: CreateContinuousMappingOptions,
  ): ApiResult
  createPassthroughMapping(
    networkId: IdType,
    vpName: VisualPropertyName,
    attribute: AttributeName,
    attributeType: ValueTypeName,
  ): ApiResult

  /** Remove any mapping from a visual property. */
  deleteMapping(networkId: IdType, vpName: VisualPropertyName): ApiResult

  /**
   * Give the network a whole visual style, the equivalent of Cytoscape
   * Desktop's `VisualMappingManager.setVisualStyle(style, view)`.
   *
   * Creates a new workspace style from `visualStyle` and assigns it to the
   * network. The style is always new: it is never merged with an identical
   * existing one (only styles arriving from CX2 merge). It is a copy, so
   * later edits to the passed object do not reach it. Bypasses are dropped:
   * they are keyed by element ids of the network they came from. The
   * assignment is one undo entry; the style stays in the workspace after an
   * undo.
   *
   * Fires `style:created`, `style:assigned`, then one `style:changed` per
   * property that differs from the style the network used.
   *
   * @returns the id of the new workspace style.
   */
  applyVisualStyle(
    networkId: IdType,
    visualStyle: VisualStyle,
    options?: ApplyVisualStyleOptions,
  ): ApiResult<{ styleId: IdType }>

  /**
   * Make the network use a style of the workspace (an id from listStyles,
   * createStyle or applyVisualStyle). Nothing is copied: the network shares
   * the style with every other network using it, and keeps its own
   * bypasses.
   *
   * Recorded as one undo entry, like the Styles dialog. Assigning the style
   * the network already uses succeeds and does nothing: no undo entry, and
   * the network is not marked modified.
   *
   * Fires `style:assigned`, plus one `style:changed` per property that
   * differs between the two styles.
   */
  assignStyle(networkId: IdType, styleId: IdType): ApiResult

  // --- The style registry: no network id, so not part of forNetwork() ---

  /**
   * Every style of the workspace: the built-in presets and the workspace
   * styles, with the workspace networks that use each.
   */
  listStyles(): ApiResult<{ styles: StyleInfo[] }>

  /**
   * Add a workspace style no network uses yet. Validated like
   * applyVisualStyle's input; bypasses are dropped, and it is never merged
   * with an identical style. A name already taken gets a suffix.
   * Dependencies not in `options` have their default.
   *
   * Fires `style:created`.
   */
  createStyle(
    name: string,
    visualStyle: VisualStyle,
    options?: CreateStyleOptions,
  ): ApiResult<{ styleId: IdType }>

  /**
   * Rename a workspace style. Returns the name stored, which gets a suffix
   * when the name is taken. Built-ins cannot be renamed (`APP17`). Every
   * network using the style is marked modified: the name is in its CX2.
   */
  renameStyle(styleId: IdType, name: string): ApiResult<{ name: string }>

  /** Copy a style (built-ins too) as a new workspace style no network uses. */
  duplicateStyle(styleId: IdType): ApiResult<{ styleId: IdType }>

  /**
   * Delete a workspace style. The networks using it move to Minimal and are
   * marked modified; their undo history, and any history that assigns the
   * style, is cleared. Built-ins cannot be deleted (`APP17`). Not undoable.
   *
   * Fires `style:assigned` for each network moved, then `style:deleted`.
   */
  deleteStyle(styleId: IdType): ApiResult<{ reassignedNetworkIds: IdType[] }>
}

/** The registry methods: they take no network id, so forNetwork() omits them. */
export const STYLE_REGISTRY_METHODS = [
  'listStyles',
  'createStyle',
  'renameStyle',
  'duplicateStyle',
  'deleteStyle',
] as const satisfies ReadonlyArray<keyof VisualStyleApi>

export type StyleRegistryMethod = (typeof STYLE_REGISTRY_METHODS)[number]

// ── Private helpers ──────────────────────────────────────────────────────────

/**
 * Shared preconditions for the three mapping creators: the visual
 * property must exist, must not be network-scoped (CX2 MC1), and its
 * source attribute must be declared with a compatible type (MI1/MI2,
 * plus MI3 for continuous mappings).
 */
function checkMappingPreconditions(
  networkId: IdType,
  vpName: VisualPropertyName,
  attribute: AttributeName,
  attributeType: ValueTypeName,
  requireNumeric: boolean,
): ApiFailure | undefined {
  const visualProperty =
    useVisualStyleStore.getState().visualStyles[networkId]?.[vpName]
  if (visualProperty === undefined) {
    return fail(AppCodes.INVALID_INPUT, `Unknown visual property ${vpName}`)
  }
  if (visualProperty.group === 'network') {
    return fail(StyleCodes.NETWORK_SCOPED_MAPPING_FORBIDDEN, vpName)
  }
  return validateMappingAttribute(
    networkId,
    visualProperty.group,
    attribute,
    attributeType,
    { requireNumeric },
  )
}

/**
 * Run a store setter that edits the network's shared style, and say whether
 * it changed anything. The store skips an edit that leaves the style as it
 * was (#1060), so the network's effective style keeps its identity; such a
 * call must not mark a clean network modified (Save Workspace would upload
 * it for nothing).
 */
function changedStyleOf(networkId: IdType, apply: () => void): boolean {
  const before = useVisualStyleStore.getState().visualStyles[networkId]
  apply()
  return useVisualStyleStore.getState().visualStyles[networkId] !== before
}

/** An id that names no style of the registry, as `APP15`; else undefined. */
function registryStyleProblem(styleId: unknown): ApiFailure | undefined {
  if (typeof styleId !== 'string') {
    return fail(AppCodes.INVALID_INPUT, 'styleId must be a string')
  }
  const { styles } = useVisualStyleStore.getState()
  // Own properties only: an id like "toString" names no style
  return Object.prototype.hasOwnProperty.call(styles, styleId)
    ? undefined
    : fail(AppCodes.STYLE_NOT_FOUND, styleId)
}

/** A style name the registry cannot take, as `INVALID_INPUT`; else undefined. */
function styleNameProblem(name: unknown): ApiFailure | undefined {
  if (typeof name !== 'string') {
    return fail(AppCodes.INVALID_INPUT, 'name must be a string')
  }
  return normalizeStyleName(name) === ''
    ? fail(AppCodes.INVALID_INPUT, 'name must not be empty')
    : undefined
}

/** The source of every realm's `Object`; no function written in code has it. */
const OBJECT_SOURCE = Function.prototype.toString.call(Object)

/**
 * Whether a value is an object literal, or an object with no prototype. An
 * iframe or a browser extension has its own `Object.prototype`, so that is
 * recognized as the `prototype` of a native `Object`, which cannot be
 * reassigned: no other object can pose as it.
 */
function isPlainObject(value: unknown): value is object {
  if (typeof value !== 'object' || value === null) return false
  const prototype = Object.getPrototypeOf(value)
  if (prototype === null) return true
  const maker: unknown = prototype.constructor
  return (
    typeof maker === 'function' &&
    maker.prototype === prototype &&
    Function.prototype.toString.call(maker) === OBJECT_SOURCE
  )
}

/**
 * The dependencies an app passed, checked and copied, or why they cannot be
 * used. Every own key counts, so a misspelled name is reported instead of
 * ignored, and `__proto__` is refused.
 */
function checkedDependencies(
  value: unknown,
): { changes: Partial<StyleDependencies> } | { failure: ApiFailure } {
  // An array, a Map, a class instance or inherited values are refused: they
  // would read as "no change", or as less than the app meant
  if (!isPlainObject(value)) {
    return {
      failure: fail(
        AppCodes.INVALID_INPUT,
        'dependencies must be a plain object',
      ),
    }
  }
  const changes: Partial<
    Record<keyof StyleDependencies, StyleDependencies[keyof StyleDependencies]>
  > = {}
  for (const name of Reflect.ownKeys(value)) {
    if (!isStyleDependencyName(name)) {
      return {
        failure: fail(
          AppCodes.INVALID_INPUT,
          `Unknown style dependency ${String(name)}`,
        ),
      }
    }
    const on = (value as Record<string, unknown>)[name]
    if (typeof on !== 'boolean') {
      return {
        failure: fail(
          AppCodes.INVALID_INPUT,
          `Style dependency ${name} must be a boolean`,
        ),
      }
    }
    changes[name] = on
  }
  return { changes }
}

/** Name given to a style copied in by `applyVisualStyle` with no `name`. */
const DEFAULT_IMPORTED_STYLE_NAME = 'Imported style'

// ── Core implementation ──────────────────────────────────────────────────────

/**
 * The effective style of a network, or undefined when it has none here, which
 * every method reports as `APP1`. That includes a workspace network never
 * opened, even when Open Workspace restored which style it uses: its bypasses
 * are only in its CX2 (`pending`, #1072), so a read would leave them out.
 */
function openedStyleOf(networkId: IdType): VisualStyle | undefined {
  const { bindings, visualStyles } = useVisualStyleStore.getState()
  // Own properties only: an id like "toString" names no network
  return bindings?.[networkId]?.pending === true ||
    !Object.prototype.hasOwnProperty.call(visualStyles, networkId)
    ? undefined
    : visualStyles[networkId]
}

/**
 * Look up one visual property, returning a typed failure when the
 * network's style or the property itself is missing — shared by every
 * read method so they report the same codes as their write siblings.
 */
function resolveVisualProperty(
  networkId: IdType,
  vpName: VisualPropertyName,
):
  | { property: VisualProperty<VisualPropertyValueType> }
  | { failure: ApiFailure } {
  const style = openedStyleOf(networkId)
  if (style === undefined) {
    return { failure: fail(AppCodes.NETWORK_NOT_FOUND, networkId) }
  }
  const property = style[vpName]
  if (property === undefined) {
    return {
      failure: fail(
        AppCodes.INVALID_INPUT,
        `Unknown visual property ${vpName}`,
      ),
    }
  }
  return { property }
}

export const visualStyleApi: VisualStyleApi = {
  getVisualProperties(
    networkId,
  ): ApiResult<{ properties: VisualPropertyInfo[] }> {
    try {
      const style = openedStyleOf(networkId)
      if (style === undefined) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }
      const properties: VisualPropertyInfo[] = []
      // Every field is treated as possibly absent: the runtime style
      // object can carry non-property fields that the VisualStyle type
      // does not describe, and those are filtered out below.
      for (const [name, vp] of Object.entries(style) as Array<
        [
          VisualPropertyName,
          Partial<VisualProperty<VisualPropertyValueType>> | undefined,
        ]
      >) {
        // Skip non-property fields the style object may carry
        if (vp?.group === undefined || vp.type === undefined) continue
        properties.push({
          name,
          group: vp.group,
          type: vp.type,
          hasMapping: vp.mapping !== undefined,
        })
      }
      return ok({ properties })
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  getDefault(networkId, vpName): ApiResult<{ value: VisualPropertyValueType }> {
    try {
      const resolved = resolveVisualProperty(networkId, vpName)
      if ('failure' in resolved) return resolved.failure
      return ok({ value: resolved.property.defaultValue })
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  getBypass(
    networkId,
    vpName,
    elementId,
  ): ApiResult<{ value: VisualPropertyValueType | undefined }> {
    try {
      const resolved = resolveVisualProperty(networkId, vpName)
      if ('failure' in resolved) return resolved.failure
      const bypassMap: Map<IdType, VisualPropertyValueType> | undefined =
        resolved.property.bypassMap
      return ok({ value: bypassMap?.get(elementId) })
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  getBypasses(
    networkId,
    vpName,
  ): ApiResult<{ bypasses: Record<IdType, VisualPropertyValueType> }> {
    try {
      const resolved = resolveVisualProperty(networkId, vpName)
      if ('failure' in resolved) return resolved.failure
      const bypassMap: Map<IdType, VisualPropertyValueType> | undefined =
        resolved.property.bypassMap
      const bypasses: Record<IdType, VisualPropertyValueType> = {}
      bypassMap?.forEach((value, id) => {
        bypasses[id] = value
      })
      return ok({ bypasses })
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  getMapping(
    networkId,
    vpName,
  ): ApiResult<{ mapping: VisualMappingFunction | undefined }> {
    try {
      const resolved = resolveVisualProperty(networkId, vpName)
      if ('failure' in resolved) return resolved.failure
      return ok({ mapping: resolved.property.mapping })
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  getVisualStyle(networkId): ApiResult<{ visualStyle: VisualStyle }> {
    try {
      const style = openedStyleOf(networkId)
      if (style === undefined) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }
      // Detached on purpose. The stored object is deeply frozen by Immer,
      // so handing it back would give the caller something it cannot touch
      // (the `appData.get` problem) and would keep changing under it.
      return ok({ visualStyle: cloneVisualStyle(style) })
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  getDependencies(networkId): ApiResult<{ dependencies: StyleDependencies }> {
    try {
      if (openedStyleOf(networkId) === undefined) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }
      return ok({
        dependencies: {
          ...getStyleDependencies(useVisualStyleStore.getState(), networkId),
        },
      })
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  getAssignedStyle(networkId): ApiResult<AssignedStyleInfo> {
    try {
      const { bindings, styles } = useVisualStyleStore.getState()
      if (openedStyleOf(networkId) === undefined) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }
      const styleId = bindings[networkId].styleId
      if (!Object.prototype.hasOwnProperty.call(styles, styleId)) {
        // Bound to a style whose row has not arrived from another tab yet
        return fail(AppCodes.STYLE_NOT_FOUND, styleId, networkId)
      }
      const style = styles[styleId]
      return ok({ styleId, name: style.name, kind: style.kind })
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  setDefault(networkId, vpName, vpValue): ApiResult {
    try {
      const visualStyles = useVisualStyleStore.getState().visualStyles
      if (openedStyleOf(networkId) === undefined) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }
      const visualProperty = visualStyles[networkId][vpName]
      if (visualProperty === undefined) {
        return fail(AppCodes.INVALID_INPUT, `Unknown visual property ${vpName}`)
      }
      const invalidValue = validateVisualPropertyValue(
        vpName,
        visualProperty.type,
        vpValue,
      )
      if (invalidValue) return invalidValue

      if (
        changedStyleOf(networkId, () =>
          useVisualStyleStore.getState().setDefault(networkId, vpName, vpValue),
        )
      ) {
        markNetworkModified(networkId)
      }
      return ok()
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  setDefaults(networkId, defaults): ApiResult {
    try {
      const style = openedStyleOf(networkId)
      if (style === undefined) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }
      const entries = Object.entries(defaults) as Array<
        [VisualPropertyName, VisualPropertyValueType]
      >
      // Validate every entry before applying any (all-or-nothing)
      for (const [vpName, vpValue] of entries) {
        const visualProperty = style[vpName]
        if (visualProperty === undefined) {
          return fail(
            AppCodes.INVALID_INPUT,
            `Unknown visual property ${vpName}`,
          )
        }
        const invalidValue = validateVisualPropertyValue(
          vpName,
          visualProperty.type,
          vpValue,
        )
        if (invalidValue) return invalidValue
      }
      const setDefault = useVisualStyleStore.getState().setDefault
      // An empty map, or values the style already has, change nothing
      const changed = changedStyleOf(networkId, () => {
        for (const [vpName, vpValue] of entries) {
          setDefault(networkId, vpName, vpValue)
        }
      })
      if (changed) {
        markNetworkModified(networkId)
      }
      return ok()
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  setDependencies(networkId, dependencies): ApiResult {
    try {
      if (openedStyleOf(networkId) === undefined) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }
      const checked = checkedDependencies(dependencies)
      if ('failure' in checked) return checked.failure
      const store = useVisualStyleStore.getState()
      const before = getStyleDependencies(store, networkId)
      store.setStyleDependencies(networkId, checked.changes)
      // An empty object, or values the style already has, change nothing
      const after = getStyleDependencies(
        useVisualStyleStore.getState(),
        networkId,
      )
      if (!isSameStyleDependencies(before, after)) {
        markNetworkModified(networkId)
      }
      return ok()
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  setBypass(networkId, vpName, elementIds, vpValue): ApiResult {
    try {
      const visualStyles = useVisualStyleStore.getState().visualStyles
      if (openedStyleOf(networkId) === undefined) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }
      if (elementIds.length === 0) {
        return fail(AppCodes.INVALID_INPUT, 'elementIds must not be empty')
      }

      const visualProperty = visualStyles[networkId][vpName]
      if (visualProperty === undefined) {
        return fail(AppCodes.INVALID_INPUT, `Unknown visual property ${vpName}`)
      }
      if (visualProperty.group === 'network') {
        return fail(StyleCodes.NETWORK_SCOPED_BYPASS_FORBIDDEN, vpName)
      }

      const invalidValue = validateVisualPropertyValue(
        vpName,
        visualProperty.type,
        vpValue,
      )
      if (invalidValue) return invalidValue

      const missingElements = validateElementsExist(networkId, elementIds)
      if (missingElements) return missingElements

      const scopeMismatch = validateBypassTargetScope(
        networkId,
        elementIds,
        visualProperty.group,
      )
      if (scopeMismatch) return scopeMismatch

      useVisualStyleStore
        .getState()
        .setBypass(networkId, vpName, elementIds, vpValue)
      markNetworkModified(networkId)
      return ok()
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  setBypasses(networkId, elementIds, bypasses): ApiResult {
    try {
      const style = openedStyleOf(networkId)
      if (style === undefined) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }
      if (elementIds.length === 0) {
        return fail(AppCodes.INVALID_INPUT, 'elementIds must not be empty')
      }
      const entries = Object.entries(bypasses) as Array<
        [VisualPropertyName, VisualPropertyValueType]
      >

      // Elements must exist (checked once for the shared target set)
      const missingElements = validateElementsExist(networkId, elementIds)
      if (missingElements) return missingElements

      // Validate every property before applying any (all-or-nothing)
      const groupsToScopeCheck = new Set<'node' | 'edge'>()
      for (const [vpName, vpValue] of entries) {
        const visualProperty = style[vpName]
        if (visualProperty === undefined) {
          return fail(
            AppCodes.INVALID_INPUT,
            `Unknown visual property ${vpName}`,
          )
        }
        if (visualProperty.group === 'network') {
          return fail(StyleCodes.NETWORK_SCOPED_BYPASS_FORBIDDEN, vpName)
        }
        const invalidValue = validateVisualPropertyValue(
          vpName,
          visualProperty.type,
          vpValue,
        )
        if (invalidValue) return invalidValue
        groupsToScopeCheck.add(visualProperty.group)
      }

      // The scope check depends only on (networkId, elementIds, group), so
      // it runs once per distinct group rather than once per property —
      // each one scans the network's node list
      for (const group of groupsToScopeCheck) {
        const scopeMismatch = validateBypassTargetScope(
          networkId,
          elementIds,
          group,
        )
        if (scopeMismatch) return scopeMismatch
      }

      const setBypass = useVisualStyleStore.getState().setBypass
      for (const [vpName, vpValue] of entries) {
        setBypass(networkId, vpName, elementIds, vpValue)
      }
      // An empty map runs the loop zero times, so nothing changed.
      if (entries.length > 0) {
        markNetworkModified(networkId)
      }
      return ok()
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  deleteBypass(networkId, vpName, elementIds): ApiResult {
    try {
      const visualStyles = useVisualStyleStore.getState().visualStyles
      if (openedStyleOf(networkId) === undefined) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }
      // Read before the delete: `visualStyleImpl.deleteBypass` drops the ids
      // from the map whether or not they were in it, so afterwards there is
      // nothing left to tell a real removal from a no-op. An app that clears
      // bypasses speculatively (on every selection change, say) must not
      // dirty a clean network.
      const bypassMap = visualStyles[networkId][vpName]?.bypassMap
      const removedAny = elementIds.some(
        (elementId) => bypassMap?.has(elementId) === true,
      )

      useVisualStyleStore.getState().deleteBypass(networkId, vpName, elementIds)
      if (removedAny) {
        markNetworkModified(networkId)
      }
      return ok()
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  createDiscreteMapping(
    networkId,
    vpName,
    attribute,
    attributeType,
    mapping,
  ): ApiResult {
    try {
      const store = useVisualStyleStore.getState()
      const visualStyles = store.visualStyles
      if (openedStyleOf(networkId) === undefined) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }
      const invalid = checkMappingPreconditions(
        networkId,
        vpName,
        attribute,
        attributeType,
        false,
      )
      if (invalid) return invalid

      // Build a complete discrete mapping with entries in one call
      const vpValueMap = new Map<ValueType, VisualPropertyValueType>()
      if (mapping) {
        for (const [key, value] of Object.entries(mapping)) {
          const parsedKey =
            attributeType === ValueTypeName.Integer ||
            attributeType === ValueTypeName.Long
              ? parseInt(key, 10)
              : attributeType === ValueTypeName.Double
                ? parseFloat(key)
                : key
          vpValueMap.set(parsedKey, value)
        }
      }
      const visualProperty = visualStyles[networkId][vpName]
      const changed = changedStyleOf(networkId, () =>
        store.setMapping(networkId, vpName, {
          attribute,
          attributeType,
          type: MappingFunctionType.Discrete,
          vpValueMap,
          visualPropertyType: visualProperty.type,
          defaultValue: visualProperty.defaultValue,
        }),
      )
      if (changed) {
        markNetworkModified(networkId)
      }
      return ok()
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  createContinuousMapping(networkId, vpName, options): ApiResult {
    try {
      const {
        vpType,
        attribute,
        attributeValues,
        attributeType,
        controlPoints,
        ltMinVpValue,
        gtMaxVpValue,
      } = options
      const store = useVisualStyleStore.getState()
      if (openedStyleOf(networkId) === undefined) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }
      const invalid = checkMappingPreconditions(
        networkId,
        vpName,
        attribute,
        attributeType,
        true,
      )
      if (invalid) return invalid

      const invalidBounds = validateContinuousMappingBounds(
        attributeValues,
        controlPoints,
      )
      if (invalidBounds) return invalidBounds

      // Build the whole mapping first and commit it once (review on #1064).
      // Two commits (generated defaults, then the caller's values) changed
      // the style in between even when the result matched what it had, and
      // each commit marks the other networks on the style modified.
      // createContinuousMapping computes default min/max/controlPoints/lt/gt
      // values; the caller's overrides fall back to them.
      const generated = VisualStyleImpl.createContinuousMapping(
        store.visualStyles[networkId],
        vpName,
        vpType,
        attribute,
        attributeValues,
        attributeType,
      )
      const defaults = generated[vpName].mapping as
        | ContinuousMappingFunction
        | undefined
      const finalStyle =
        defaults === undefined
          ? generated
          : VisualStyleImpl.setContinuousMappingValues(
              generated,
              vpName,
              controlPoints ? controlPoints[0] : defaults.min,
              controlPoints
                ? controlPoints[controlPoints.length - 1]
                : defaults.max,
              controlPoints ?? defaults.controlPoints,
              ltMinVpValue ?? defaults.ltMinVpValue,
              gtMaxVpValue ?? defaults.gtMaxVpValue,
            )
      const mapping = finalStyle[vpName].mapping
      if (mapping === undefined) {
        return fail(
          AppCodes.OPERATION_FAILED,
          `Could not create a continuous mapping for ${vpName}`,
        )
      }
      if (
        changedStyleOf(networkId, () =>
          useVisualStyleStore.getState().setMapping(networkId, vpName, mapping),
        )
      ) {
        markNetworkModified(networkId)
      }
      return ok()
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  createPassthroughMapping(
    networkId,
    vpName,
    attribute,
    attributeType,
  ): ApiResult {
    try {
      if (openedStyleOf(networkId) === undefined) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }
      const invalid = checkMappingPreconditions(
        networkId,
        vpName,
        attribute,
        attributeType,
        false,
      )
      if (invalid) return invalid

      const changed = changedStyleOf(networkId, () =>
        useVisualStyleStore
          .getState()
          .createPassthroughMapping(
            networkId,
            vpName,
            attribute,
            attributeType,
          ),
      )
      if (changed) {
        markNetworkModified(networkId)
      }
      return ok()
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  deleteMapping(networkId, vpName): ApiResult {
    try {
      if (openedStyleOf(networkId) === undefined) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }
      // Removing an absent mapping changes nothing, so it must not mark.
      const changed = changedStyleOf(networkId, () =>
        useVisualStyleStore.getState().removeMapping(networkId, vpName),
      )
      if (changed) {
        markNetworkModified(networkId)
      }
      return ok()
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  applyVisualStyle(
    networkId,
    visualStyle,
    options,
  ): ApiResult<{ styleId: IdType }> {
    try {
      const store = useVisualStyleStore.getState()
      if (openedStyleOf(networkId) === undefined) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }
      // The one place an arbitrary object from an app becomes what the
      // renderer reads. Without this check a malformed style fails later,
      // inside CyjsRenderer, with nothing naming the caller — hence the
      // reason string rather than a bare boolean.
      const problem = visualStyleProblem(visualStyle)
      if (problem !== undefined) {
        return fail(AppCodes.INVALID_INPUT, `visualStyle ${problem}`)
      }
      const checked =
        options?.dependencies === undefined
          ? { changes: {} }
          : checkedDependencies(options.dependencies)
      if ('failure' in checked) return checked.failure
      const binding = Object.prototype.hasOwnProperty.call(
        store.bindings,
        networkId,
      )
        ? store.bindings[networkId]
        : undefined
      if (binding === undefined) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }

      // A new workspace style (an app's style is never merged into an existing
      // one), assigned to this network, as the Vizmapper's New Style does.
      // A copy: the store freezes what it holds, and the app keeps its object.
      const styleId = store.createStyle(
        options?.name ?? DEFAULT_IMPORTED_STYLE_NAME,
        cloneVisualStyle(visualStyle),
        readStyleDependencies(
          checked.changes,
          getStyleDependencies(store, networkId),
        ),
      )
      // Read again: a style:created listener runs before createStyle returns,
      // and can delete the new style or change this network's binding
      // (review on #1067).
      const after = useVisualStyleStore.getState()
      if (!Object.prototype.hasOwnProperty.call(after.styles, styleId)) {
        return fail(AppCodes.STYLE_NOT_FOUND, styleId, networkId)
      }
      if (!Object.prototype.hasOwnProperty.call(after.bindings, networkId)) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }
      const previousStyleId = after.bindings[networkId].styleId
      // A listener already assigned it: that assignment recorded its own undo
      if (previousStyleId === styleId) {
        return ok({ styleId })
      }
      // The STORED name: createStyle makes names unique, so a second style
      // with the same name is "X 2", and the undo description has to match
      // what the user sees in the style list.
      const storedName = after.styles[styleId].name
      // Recorded BEFORE the assignment, which notifies listeners
      // (style:assigned): an assignment one makes in response must land on
      // the stack after this one. corePostEdit marks the network modified.
      corePostEdit(
        networkId,
        UndoCommandType.ASSIGN_STYLE,
        `Use style "${storedName}"`,
        [networkId, previousStyleId],
        [networkId, styleId],
      )
      useVisualStyleStore.getState().assignStyle(networkId, styleId)
      return ok({ styleId })
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  assignStyle(networkId, styleId): ApiResult {
    try {
      const { bindings, styles } = useVisualStyleStore.getState()
      if (openedStyleOf(networkId) === undefined) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }
      if (!Object.prototype.hasOwnProperty.call(styles, styleId)) {
        return fail(AppCodes.STYLE_NOT_FOUND, styleId, networkId)
      }
      // Already used: nothing changed, so no undo entry and no modified mark.
      // An app that re-asserts a style on every event must not dirty a clean
      // network — same reasoning as deleteBypass.
      const previousStyleId = bindings[networkId].styleId
      if (styleId === previousStyleId) {
        return ok()
      }
      // Recorded BEFORE the assignment, which notifies listeners
      // (style:assigned): an assignment one makes in response must land on
      // the stack after this one. Both preconditions are checked above, so
      // the assignment below cannot be refused.
      corePostEdit(
        networkId,
        UndoCommandType.ASSIGN_STYLE,
        `Use style "${styles[styleId].name}"`,
        [networkId, previousStyleId],
        [networkId, styleId],
      )
      useVisualStyleStore.getState().assignStyle(networkId, styleId)
      return ok()
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  // --- The style registry ---

  listStyles(): ApiResult<{ styles: StyleInfo[] }> {
    try {
      const { bindings, styles } = useVisualStyleStore.getState()
      const workspaceIds = new Set(
        useWorkspaceStore.getState().workspace.networkIds,
      )
      const users = new Map<IdType, IdType[]>()
      for (const binding of Object.values(bindings)) {
        // Workspace networks only: Hierarchy Viewer subnetworks are not
        // networks an app (or the user) sees
        if (workspaceIds.has(binding.networkId)) {
          const list = users.get(binding.styleId) ?? []
          list.push(binding.networkId)
          users.set(binding.styleId, list)
        }
      }
      return ok({
        styles: Object.values(styles).map((style) => ({
          id: style.id,
          name: style.name,
          kind: style.kind,
          networkIds: users.get(style.id) ?? [],
        })),
      })
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  createStyle(name, visualStyle, options): ApiResult<{ styleId: IdType }> {
    try {
      const invalidName = styleNameProblem(name)
      if (invalidName !== undefined) return invalidName
      // An arbitrary object from an app, about to become a style networks
      // can be given: checked like applyVisualStyle's input
      const problem = visualStyleProblem(visualStyle)
      if (problem !== undefined) {
        return fail(AppCodes.INVALID_INPUT, `visualStyle ${problem}`)
      }
      const checked =
        options?.dependencies === undefined
          ? { changes: {} }
          : checkedDependencies(options.dependencies)
      if ('failure' in checked) return checked.failure
      // A copy: the store freezes what it holds, and the app keeps its
      // object. Never merged (not CX2); bypasses are dropped.
      const styleId = useVisualStyleStore
        .getState()
        .createStyle(
          name,
          cloneVisualStyle(visualStyle),
          readStyleDependencies(checked.changes),
        )
      return ok({ styleId })
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  renameStyle(styleId, name): ApiResult<{ name: string }> {
    try {
      const unknown = registryStyleProblem(styleId)
      if (unknown !== undefined) return unknown
      const invalidName = styleNameProblem(name)
      if (invalidName !== undefined) return invalidName
      const store = useVisualStyleStore.getState()
      if (store.styles[styleId].kind === 'builtin') {
        return fail(AppCodes.BUILTIN_STYLE_READONLY, styleId, 'renamed')
      }
      // The store marks every network using the style modified
      const stored = store.renameStyle(styleId, name)
      if (stored === undefined) {
        return fail(AppCodes.OPERATION_FAILED, `Could not rename ${styleId}`)
      }
      return ok({ name: stored })
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  duplicateStyle(styleId): ApiResult<{ styleId: IdType }> {
    try {
      const unknown = registryStyleProblem(styleId)
      if (unknown !== undefined) return unknown
      const copyId = useVisualStyleStore.getState().duplicateStyle(styleId)
      if (copyId === undefined) {
        return fail(AppCodes.OPERATION_FAILED, `Could not duplicate ${styleId}`)
      }
      return ok({ styleId: copyId })
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  deleteStyle(styleId): ApiResult<{ reassignedNetworkIds: IdType[] }> {
    try {
      const unknown = registryStyleProblem(styleId)
      if (unknown !== undefined) return unknown
      if (useVisualStyleStore.getState().styles[styleId].kind === 'builtin') {
        return fail(AppCodes.BUILTIN_STYLE_READONLY, styleId, 'deleted')
      }
      // Moves its networks to Minimal, marks them modified, and clears the
      // undo history that depends on the style
      const reassigned = deleteSharedStyle(styleId)
      if (reassigned === undefined) {
        return fail(AppCodes.OPERATION_FAILED, `Could not delete ${styleId}`)
      }
      const workspaceIds = new Set(
        useWorkspaceStore.getState().workspace.networkIds,
      )
      return ok({
        reassignedNetworkIds: reassigned.filter((id) => workspaceIds.has(id)),
      })
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },
}
