/**
 * Shared visual styles (#1060, docs/specifications/SHARED_VISUAL_STYLES.md).
 *
 * One registry of styles; each network is bound to exactly one of them and
 * keeps its own bypasses. Editing a style restyles every network bound to it,
 * as in Cytoscape Desktop. `visualStyles` is a derived projection with the
 * shape of `VisualStyleStore.visualStyles`, so the app can switch over to this
 * store without touching its readers.
 *
 * Not wired into the app yet: `VisualStyleStore` still runs it. Persistence
 * (IndexedDB) arrives in the next phase of #1060.
 *
 * Every action computes its result from the current, frozen state OUTSIDE the
 * Immer producer and writes plain objects into it. The setters in
 * `visualStyleImpl` are pure and share untouched properties, so the shared
 * style and every network's projection share their unchanged objects, and no
 * draft proxy ever escapes into another part of the tree.
 */
import { create } from 'zustand'
import { immer } from 'zustand/middleware/immer'

import { logStore } from '../../../debug'
import {
  bypassedChartSlots,
  styleFingerprint,
} from '../../../models/CxModel/impl/styleFingerprint'
import { IdType } from '../../../models/IdType'
import {
  SharedStyleState,
  SharedStyleStore,
} from '../../../models/StoreModel/SharedStyleStoreModel'
import { ValueTypeName } from '../../../models/TableModel'
import {
  DEFAULT_STYLE_NAME,
  FALLBACK_STYLE_ID,
  IncomingStyle,
  NetworkBypasses,
  NetworkStyleBinding,
  SharedStyle,
  VisualPropertyName,
  VisualPropertyValueType,
  VisualStyle,
} from '../../../models/VisualStyleModel'
import {
  createBuiltinStyles,
  getBuiltinOriginal,
  pickMergeCandidate,
  projectEffectiveStyle,
  splitBypasses,
  uniqueRegistryStyleName,
  normalizeStyleName,
} from '../../../models/VisualStyleModel/impl/sharedStyleImpl'
import * as VisualStyleImpl from '../../../models/VisualStyleModel/impl/visualStyleImpl'
import { createStyleId } from '../../../models/VisualStyleModel/impl/visualStyleSetImpl'
import { MappingFunctionType } from '../../../models/VisualStyleModel/VisualMappingFunction'

/**
 * Log prefix. A literal: `useSharedStyleStore.name` is empty under
 * minification.
 */
const STORE_LABEL = 'SharedStyleStore'

/** Name for a style created in the app without one. */
export const NEW_STYLE_NAME = 'New Style'

/**
 * Style ids from files key a plain object, so only ordinary identifiers are
 * reused, never `__proto__` and friends; anything else gets a fresh uuid.
 */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/
const RESERVED_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
])
const isReusableId = (id: unknown): id is IdType =>
  typeof id === 'string' && SAFE_ID.test(id) && !RESERVED_KEYS.has(id)

/**
 * A record's OWN entry for a key. `styles` and `bindings` are plain objects, so
 * a plain `record[key]` finds inherited members for keys like `constructor` or
 * `toString`, and an "unknown id" check would pass with a function in hand.
 */
const own = <T>(record: Record<IdType, T>, key: IdType): T | undefined =>
  Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined

/**
 * A network id that can key `bindings`. Network ids reach the store from apps,
 * so `__proto__` (whose assignment would replace the record's prototype) and
 * the other reserved keys are refused.
 */
const isUsableNetworkId = (id: unknown): id is IdType =>
  typeof id === 'string' && id !== '' && !RESERVED_KEYS.has(id)

/**
 * Strictly increasing creation times, so two styles created in the same
 * millisecond still have an order for {@link pickMergeCandidate}.
 */
let lastCreatedAt = 0
const nextCreatedAt = (): number => {
  lastCreatedAt = Math.max(Date.now(), lastCreatedAt + 1)
  return lastCreatedAt
}

const builtinRecord = (): Record<IdType, SharedStyle> =>
  Object.fromEntries(createBuiltinStyles().map((style) => [style.id, style]))

/** Ids of the networks bound to a style. */
export const getNetworksUsingStyle = (
  state: Pick<SharedStyleState, 'bindings'>,
  styleId: IdType,
): IdType[] =>
  Object.values(state.bindings)
    .filter((binding) => binding.styleId === styleId)
    .map((binding) => binding.networkId)

/**
 * The registry style an incoming style resolves to: an identical existing
 * style when it comes from CX2 and one matches (bypasses and names ignored),
 * otherwise a new workspace style. Pure: the caller writes the result.
 */
const resolveIncoming = (
  styles: Record<IdType, SharedStyle>,
  incoming: IncomingStyle,
  forNetwork: boolean,
): { style: SharedStyle; created: boolean; bypasses: NetworkBypasses } => {
  const { visualStyle, bypasses } = splitBypasses(incoming.visualStyle)
  const all = Object.values(styles)
  if (incoming.fromCx2) {
    // When a network is bound, its bypasses come with it, so the size and
    // position of charts it has only through bypasses count too. When the
    // style is only registered, its bypasses are dropped and must not count.
    const options = {
      bypassedChartSlots: forNetwork ? bypassedChartSlots(bypasses) : [],
    }
    const fingerprint = styleFingerprint(visualStyle, options)
    const match = pickMergeCandidate(
      all.filter(
        (style) => styleFingerprint(style.visualStyle, options) === fingerprint,
      ),
      incoming.styleId,
    )
    if (match !== undefined) {
      return { style: match, created: false, bypasses }
    }
  }
  const id =
    isReusableId(incoming.styleId) &&
    own(styles, incoming.styleId) === undefined
      ? incoming.styleId
      : createStyleId()
  return {
    style: {
      id,
      name: uniqueRegistryStyleName(
        incoming.name ?? '',
        all,
        incoming.fromCx2 ? DEFAULT_STYLE_NAME : NEW_STYLE_NAME,
      ),
      kind: 'workspace',
      visualStyle,
      createdAt: nextCreatedAt(),
    },
    created: true,
    bypasses,
  }
}

export const useSharedStyleStore = create(
  immer<SharedStyleStore>((set, get) => {
    /**
     * Write a style's new content and re-project every network bound to it.
     * `bindings` is the state the caller read, unchanged by this write.
     */
    const writeStyle = (
      state: SharedStyleState,
      style: SharedStyle,
      bindings: Record<IdType, NetworkStyleBinding>,
    ): void => {
      state.styles[style.id] = style
      for (const binding of Object.values(bindings)) {
        if (binding.styleId === style.id) {
          state.visualStyles[binding.networkId] = projectEffectiveStyle(
            style.visualStyle,
            binding.bypasses,
          )
        }
      }
    }

    /** Edit the shared style a network is bound to. */
    const editStyleOf = (
      networkId: IdType,
      action: string,
      edit: (visualStyle: VisualStyle) => VisualStyle,
    ): void => {
      const { bindings, styles } = get()
      const binding = own(bindings, networkId)
      const style =
        binding === undefined ? undefined : own(styles, binding.styleId)
      if (style === undefined) {
        logStore.warn(
          `[${STORE_LABEL}]: ${action}: network ${networkId} has no style`,
        )
        return
      }
      const next = edit(style.visualStyle)
      set((state) => {
        writeStyle(state, { ...style, visualStyle: next }, bindings)
      })
    }

    /** Edit one network's bypasses for one visual property. */
    const editBypassesOf = (
      networkId: IdType,
      vpName: VisualPropertyName,
      action: string,
      edit: (
        current: Map<IdType, VisualPropertyValueType>,
      ) => Map<IdType, VisualPropertyValueType>,
    ): void => {
      const { bindings, styles } = get()
      const binding = own(bindings, networkId)
      const style =
        binding === undefined ? undefined : own(styles, binding.styleId)
      if (binding === undefined || style === undefined) {
        logStore.warn(
          `[${STORE_LABEL}]: ${action}: network ${networkId} has no style`,
        )
        return
      }
      if (style.visualStyle[vpName] === undefined) {
        logStore.warn(
          `[${STORE_LABEL}]: ${action}: unknown visual property ${vpName}`,
        )
        return
      }
      const nextMap = edit(new Map(binding.bypasses[vpName] ?? []))
      const bypasses: NetworkBypasses = { ...binding.bypasses }
      if (nextMap.size === 0) {
        delete bypasses[vpName]
      } else {
        bypasses[vpName] = nextMap
      }
      set((state) => {
        state.bindings[networkId] = { ...binding, bypasses }
        state.visualStyles[networkId] = projectEffectiveStyle(
          style.visualStyle,
          bypasses,
        )
      })
    }

    /** Bind a network to an existing style with the given bypasses. */
    const writeBinding = (
      state: SharedStyleState,
      networkId: IdType,
      style: SharedStyle,
      bypasses: NetworkBypasses,
    ): void => {
      state.bindings[networkId] = {
        networkId,
        styleId: style.id,
        bypasses,
      }
      state.visualStyles[networkId] = projectEffectiveStyle(
        style.visualStyle,
        bypasses,
      )
    }

    return {
      styles: builtinRecord(),
      bindings: {},
      visualStyles: {},

      bindNetworkStyle: (networkId, incoming) => {
        if (!isUsableNetworkId(networkId)) {
          logStore.warn(
            `[${STORE_LABEL}]: Refused to bind a style to network id ${String(networkId)}`,
          )
          return undefined
        }
        if (incoming === undefined) {
          const fallback = get().styles[FALLBACK_STYLE_ID]
          set((state) => {
            writeBinding(state, networkId, fallback, {})
          })
          return FALLBACK_STYLE_ID
        }
        const { style, created, bypasses } = resolveIncoming(
          get().styles,
          incoming,
          true,
        )
        set((state) => {
          if (created) {
            state.styles[style.id] = style
          }
          writeBinding(state, networkId, style, bypasses)
        })
        logStore.info(
          `[${STORE_LABEL}]: Network ${networkId} uses style ${style.id}` +
            (created ? ' (new)' : ' (merged)'),
        )
        return style.id
      },

      registerStyle: (incoming) => {
        const { style, created } = resolveIncoming(
          get().styles,
          incoming,
          false,
        )
        if (created) {
          set((state) => {
            state.styles[style.id] = style
          })
        }
        return style.id
      },

      bindNetworkLike: (networkId, sourceNetworkId, keepElementIds) => {
        if (!isUsableNetworkId(networkId)) {
          logStore.warn(
            `[${STORE_LABEL}]: Refused to bind a style to network id ${String(networkId)}`,
          )
          return false
        }
        const { bindings, styles } = get()
        const source = own(bindings, sourceNetworkId)
        const style =
          source === undefined ? undefined : own(styles, source.styleId)
        if (source === undefined || style === undefined) {
          logStore.warn(
            `[${STORE_LABEL}]: Cannot share the style of ${sourceNetworkId}: it has none`,
          )
          return false
        }
        const bypasses: NetworkBypasses = {}
        for (const [vpName, map] of Object.entries(source.bypasses)) {
          const kept =
            keepElementIds === undefined
              ? new Map(map)
              : new Map(
                  Array.from(map ?? []).filter(([id]) =>
                    keepElementIds.has(id),
                  ),
                )
          if (kept.size > 0) {
            bypasses[vpName as VisualPropertyName] = kept
          }
        }
        set((state) => {
          writeBinding(state, networkId, style, bypasses)
        })
        return true
      },

      unbindNetwork: (networkId) => {
        set((state) => {
          delete state.bindings[networkId]
          delete state.visualStyles[networkId]
        })
      },

      assignStyle: (networkId, styleId) => {
        const { bindings, styles } = get()
        const binding = own(bindings, networkId)
        const style = own(styles, styleId)
        if (binding === undefined || style === undefined) {
          logStore.warn(
            `[${STORE_LABEL}]: Cannot assign style ${styleId} to network ${networkId}`,
          )
          return false
        }
        if (binding.styleId === styleId) {
          return false
        }
        set((state) => {
          writeBinding(state, networkId, style, binding.bypasses)
        })
        return true
      },

      createStyle: (name, visualStyle) => {
        const { style } = resolveIncoming(
          get().styles,
          {
            visualStyle,
            name,
            fromCx2: false,
          },
          false,
        )
        set((state) => {
          state.styles[style.id] = style
        })
        return style.id
      },

      duplicateStyle: (styleId) => {
        const source = own(get().styles, styleId)
        if (source === undefined) {
          logStore.warn(
            `[${STORE_LABEL}]: Cannot duplicate unknown style ${styleId}`,
          )
          return undefined
        }
        // A new top-level object, so caches keyed by the style object (the
        // fingerprint, thumbnails) treat the copy as its own style.
        return get().createStyle(`Copy of ${source.name}`, {
          ...source.visualStyle,
        })
      },

      renameStyle: (styleId, name) => {
        const { styles } = get()
        const style = own(styles, styleId)
        if (style === undefined || style.kind === 'builtin') {
          logStore.warn(
            `[${STORE_LABEL}]: Cannot rename style ${styleId}: ` +
              (style === undefined ? 'unknown' : 'built-in'),
          )
          return undefined
        }
        if (normalizeStyleName(name) === '') {
          return undefined
        }
        const unique = uniqueRegistryStyleName(
          name,
          Object.values(styles),
          style.name,
          styleId,
        )
        set((state) => {
          state.styles[styleId] = { ...style, name: unique }
        })
        return unique
      },

      deleteStyle: (styleId) => {
        const { styles, bindings } = get()
        const style = own(styles, styleId)
        if (style === undefined || style.kind === 'builtin') {
          logStore.warn(
            `[${STORE_LABEL}]: Cannot delete style ${styleId}: ` +
              (style === undefined ? 'unknown' : 'built-in'),
          )
          return undefined
        }
        const fallback = styles[FALLBACK_STYLE_ID]
        const rebound = getNetworksUsingStyle({ bindings }, styleId)
        set((state) => {
          for (const networkId of rebound) {
            writeBinding(
              state,
              networkId,
              fallback,
              bindings[networkId].bypasses,
            )
          }
          delete state.styles[styleId]
        })
        return rebound
      },

      deleteUnusedStyles: (styleIds) => {
        const { styles, bindings } = get()
        const used = new Set(
          Object.values(bindings).map((binding) => binding.styleId),
        )
        // Each id once: a repeated id passes the filter twice but is deleted
        // once.
        const deletable = [...new Set(styleIds)].filter(
          (id) => own(styles, id)?.kind === 'workspace' && !used.has(id),
        )
        if (deletable.length > 0) {
          set((state) => {
            for (const id of deletable) {
              delete state.styles[id]
            }
          })
        }
        return deletable
      },

      resetBuiltinStyle: (styleId) => {
        const { styles, bindings } = get()
        const style = own(styles, styleId)
        const original = getBuiltinOriginal(styleId)
        if (
          style === undefined ||
          style.kind !== 'builtin' ||
          original === undefined
        ) {
          return false
        }
        set((state) => {
          writeStyle(state, { ...style, visualStyle: original }, bindings)
        })
        return true
      },

      deleteAll: () => {
        set((state) => {
          state.styles = builtinRecord()
          state.bindings = {}
          state.visualStyles = {}
        })
      },

      // ---- property setters: shared style --------------------------------

      setDefault: (networkId, vpName, vpValue) =>
        editStyleOf(networkId, 'setDefault', (vs) =>
          VisualStyleImpl.setDefault(vs, vpName, vpValue),
        ),

      setDiscreteMappingValue: (networkId, vpName, values, vpValue) =>
        editStyleOf(networkId, 'setDiscreteMappingValue', (vs) =>
          VisualStyleImpl.setDiscreteMappingValue(vs, vpName, values, vpValue),
        ),

      deleteDiscreteMappingValue: (networkId, vpName, values) =>
        editStyleOf(networkId, 'deleteDiscreteMappingValue', (vs) =>
          VisualStyleImpl.deleteDiscreteMappingValue(vs, vpName, values),
        ),

      setContinuousMappingValues: (
        networkId,
        vpName,
        min,
        max,
        controlPoints,
        ltMinVpValue,
        gtMaxVpValue,
      ) =>
        editStyleOf(networkId, 'setContinuousMappingValues', (vs) =>
          VisualStyleImpl.setContinuousMappingValues(
            vs,
            vpName,
            min,
            max,
            controlPoints,
            ltMinVpValue,
            gtMaxVpValue,
          ),
        ),

      createDiscreteMapping: (networkId, vpName, attribute, attributeType) =>
        editStyleOf(networkId, 'createDiscreteMapping', (vs) =>
          VisualStyleImpl.createDiscreteMapping(
            vs,
            vpName,
            attribute,
            attributeType,
          ),
        ),

      createContinuousMapping: (
        networkId,
        vpName,
        vpType,
        attribute,
        attributeValues,
      ) =>
        editStyleOf(networkId, 'createContinuousMapping', (vs) =>
          VisualStyleImpl.createContinuousMapping(
            vs,
            vpName,
            vpType,
            attribute,
            attributeValues,
          ),
        ),

      createPassthroughMapping: (networkId, vpName, attribute, attributeType) =>
        editStyleOf(networkId, 'createPassthroughMapping', (vs) =>
          VisualStyleImpl.createPassthroughMapping(
            vs,
            vpName,
            attribute,
            attributeType,
          ),
        ),

      createMapping: (
        networkId,
        vpName,
        vpType,
        mappingType,
        attribute,
        attributeDataType,
        attributeValues,
      ) => {
        switch (mappingType) {
          case MappingFunctionType.Discrete:
            get().createDiscreteMapping(
              networkId,
              vpName,
              attribute,
              attributeDataType,
            )
            break
          case MappingFunctionType.Continuous:
            // Same rule as VisualStyleStore: continuous needs a number column.
            if (
              attributeDataType === ValueTypeName.Integer ||
              attributeDataType === ValueTypeName.Long ||
              attributeDataType === ValueTypeName.Double
            ) {
              get().createContinuousMapping(
                networkId,
                vpName,
                vpType,
                attribute,
                attributeValues,
                attributeDataType,
              )
            }
            break
          case MappingFunctionType.Passthrough:
            get().createPassthroughMapping(
              networkId,
              vpName,
              attribute,
              attributeDataType,
            )
            break
        }
      },

      setMapping: (networkId, vpName, mapping) =>
        editStyleOf(networkId, 'setMapping', (vs) =>
          VisualStyleImpl.setMapping(vs, vpName, mapping),
        ),

      removeMapping: (networkId, vpName) =>
        editStyleOf(networkId, 'removeMapping', (vs) =>
          VisualStyleImpl.removeMapping(vs, vpName),
        ),

      // ---- bypass setters: the network's own binding ---------------------

      setBypass: (networkId, vpName, elementIds, vpValue) =>
        editBypassesOf(networkId, vpName, 'setBypass', (map) => {
          elementIds.forEach((id) => map.set(id, vpValue))
          return map
        }),

      deleteBypass: (networkId, vpName, elementIds) =>
        editBypassesOf(networkId, vpName, 'deleteBypass', (map) => {
          elementIds.forEach((id) => map.delete(id))
          return map
        }),

      setBypassMap: (networkId, vpName, elementMap) =>
        editBypassesOf(
          networkId,
          vpName,
          'setBypassMap',
          () => new Map(elementMap),
        ),
    }
  }),
)
