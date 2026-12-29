/**
 * Shared visual styles (#1060, docs/specifications/SHARED_VISUAL_STYLES.md).
 *
 * One registry of styles; each network is bound to exactly one of them and
 * keeps its own bypasses. Editing a style restyles every network bound to it,
 * as in Cytoscape Desktop. `visualStyles` is a derived projection with the
 * shape of `VisualStyleStore.visualStyles`, so the app can switch over to this
 * store without touching its readers.
 *
 * Not wired into the app yet: `VisualStyleStore` still runs it.
 *
 * Persistence is write-through: every action writes the rows it changed to
 * `cyStyles` / `cyStyleBindings` after updating the store, except while another
 * tab's change is being applied (`isHydrating`). A built-in style has a row only
 * while its content differs from the original. `hydrate()` loads the tables
 * once; `applyStoredStyle` / `applyStoredBinding` apply a peer tab's rows.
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
  FALLBACK_STYLE_ID,
  IMPORTED_STYLE_NAME,
  IncomingStyle,
  NetworkBypasses,
  NetworkStyleBinding,
  SharedStyle,
  StyleDependencies,
  VisualPropertyName,
  VisualPropertyValueType,
  VisualStyle,
} from '../../../models/VisualStyleModel'
import {
  createBuiltinStyles,
  describeValue,
  getBuiltinOriginal,
  isFavoriteStyle,
  isReusableStyleId,
  isBuiltinUnchanged,
  isSameVisualStyle,
  isUsableRecordKey,
  mergeBypasses,
  pickMergeCandidate,
  projectEffectiveStyle,
  splitBypasses,
  uniqueRegistryStyleName,
  normalizeStyleName,
} from '../../../models/VisualStyleModel/impl/sharedStyleImpl'
import {
  DEFAULT_STYLE_DEPENDENCIES,
  isSameStyleDependencies,
  isStyleDependencyName,
} from '../../../models/VisualStyleModel/impl/styleDependenciesImpl'
import * as VisualStyleImpl from '../../../models/VisualStyleModel/impl/visualStyleImpl'
import { createStyleId } from '../../../models/VisualStyleModel/impl/visualStyleSetImpl'
import { MappingFunctionType } from '../../../models/VisualStyleModel/VisualMappingFunction'
import {
  clearSharedStylesFromDb,
  clearStylesButFavoritesFromDb,
  deleteSharedStyleFromDb,
  deleteStyleBindingFromDb,
  clearStyleBindingsFromDb,
  deleteStyleBindingsFromDb,
  getSharedStyleTablesFromDb,
  putLegacyNetworkStyleToDb,
  putSharedStyleToDb,
  setStyleFavoriteInDb,
  putStyleBindingToDb,
  repairStyleBindingInDb,
  usesLegacyStyleTable,
} from '../../db'
import { restoreKeptStyles } from '../../db/keptStyles'
import {
  deleteKeptStyles,
  readKeptStyles,
  saveKeptStyles,
} from '../../db/profileDb'
import { isHydrating } from './hydrationContext'
import { useWorkspaceStore } from './WorkspaceStore'

/**
 * Log prefix. A literal: `useSharedStyleStore.name` is empty under
 * minification.
 */
const STORE_LABEL = 'SharedStyleStore'

/** Name for a style created in the app without one. */
export const NEW_STYLE_NAME = 'New Style'

/**
 * A record's OWN entry for a key. `styles` and `bindings` are plain objects, so
 * a plain `record[key]` finds inherited members for keys like `constructor` or
 * `toString`, and an "unknown id" check would pass with a function in hand.
 */
const own = <T>(record: Record<IdType, T>, key: IdType): T | undefined =>
  Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined

/**
 * Strictly increasing creation times, so two styles created in the same
 * millisecond still have an order for {@link pickMergeCandidate}.
 */
let lastCreatedAt = 0

/**
 * Bumped by deleteAll(). hydrate() compares it across its read: rows read
 * before a deleteAll() must not bring back what it removed.
 */
let clearCount = 0

/** The read in progress, shared by every hydrate() call made during it. */
let pendingHydration: Promise<void> | undefined

/**
 * Ids deleted while hydrate() is reading the tables. Object identity catches
 * every other change made during the read, but not one that ends where it
 * started: a network bound and unbound again has no binding before or after,
 * and its stored row would come back (review on #1062).
 */
let deletedDuringRead:
  | {
      styles: Set<IdType>
      bindings: Set<IdType>
      allBindings: boolean
      /** deleteAllButFavorites() ran: only a favorite's row may be used */
      allButFavorites: boolean
    }
  | undefined
const noteStyleDeleted = (styleId: IdType): void => {
  deletedDuringRead?.styles.add(styleId)
}
const noteBindingDeleted = (networkId: IdType): void => {
  deletedDuringRead?.bindings.add(networkId)
}
/** unbindAll() ran during the read: no binding row read may come back. */
const noteAllBindingsDeleted = (): void => {
  if (deletedDuringRead !== undefined) {
    deletedDuringRead.allBindings = true
  }
}
const nextCreatedAt = (): number => {
  lastCreatedAt = Math.max(Date.now(), lastCreatedAt + 1)
  return lastCreatedAt
}

const builtinRecord = (): Record<IdType, SharedStyle> =>
  Object.fromEntries(createBuiltinStyles().map((style) => [style.id, style]))

/**
 * Run one IndexedDB write, unless the change being made came from another tab:
 * that tab already wrote it, and writing it again would echo it back.
 */
const persist = (what: string, write: () => Promise<void>): void => {
  if (isHydrating()) {
    return
  }
  const fail = (e: unknown): void => {
    logStore.error(`[${STORE_LABEL}]: Failed to persist ${what}`, e)
  }
  // A write can also throw before it returns its promise (no database yet):
  // that must not fail the store action, which has already updated memory.
  try {
    void write().catch(fail)
  } catch (e) {
    fail(e)
  }
}

/**
 * Write each network's effective style to its legacy row, for a session held
 * at v14 (usesLegacyStyleTable): that schema has no shared-style tables.
 */
const writeLegacyStyles = async (
  networkIds: readonly IdType[],
): Promise<void> => {
  const { bindings, styles, visualStyles } = useSharedStyleStore.getState()
  for (const networkId of networkIds) {
    const binding = own(bindings, networkId)
    const visualStyle = own(visualStyles, networkId)
    // A legacy row cannot say that the bypasses are not known (pending): the
    // upgrade would make it a binding without them. With no row, the network
    // takes its CX2 whole when it is opened (#1072).
    if (
      binding === undefined ||
      visualStyle === undefined ||
      binding.pending === true
    ) {
      continue
    }
    const style = own(styles, binding.styleId) ?? styles[FALLBACK_STYLE_ID]
    await putLegacyNetworkStyleToDb(networkId, {
      id: style.id,
      name: style.name,
      visualStyle,
      dependencies: style.dependencies,
    })
  }
}

/** The networks drawn with a style, as writeStyle redraws them. */
const networksDrawnWith = (styleId: IdType): IdType[] => {
  const { bindings, styles } = useSharedStyleStore.getState()
  return Object.values(bindings)
    .filter(
      (binding) =>
        binding.styleId === styleId ||
        (styleId === FALLBACK_STYLE_ID &&
          own(styles, binding.styleId) === undefined),
    )
    .map((binding) => binding.networkId)
}

/**
 * Write a style the store just set, unless it is no longer the registry's
 * entry: the update notifies subscribers synchronously, and one that renames
 * or deletes the style in response (a `style:created` listener) has already
 * written the newer row, or deleted it. Writing the older one after it would
 * put it back for reloads and other tabs (review on #1067), as for bindings
 * (persistBinding).
 *
 * A built-in is stored only while it differs from its original.
 */
const persistStyle = (style: SharedStyle): void => {
  const current = useSharedStyleStore.getState().styles
  if (
    !Object.prototype.hasOwnProperty.call(current, style.id) ||
    current[style.id] !== style
  ) {
    return
  }
  persist(`style ${style.id}`, async () => {
    const resetBuiltin = style.kind === 'builtin' && isBuiltinUnchanged(style)
    if (!usesLegacyStyleTable()) {
      return resetBuiltin
        ? deleteSharedStyleFromDb(style.id)
        : putSharedStyleToDb(style)
    }
    const writes = [writeLegacyStyles(networksDrawnWith(style.id))]
    if (style.kind === 'builtin') {
      // The legacy rows go with their networks, so an edited preset is also
      // kept apart. The next start puts it in place (restoreKeptStyles).
      writes.push(
        resetBuiltin ? deleteKeptStyles([style.id]) : saveKeptStyles([style]),
      )
    }
    await Promise.all(writes)
  })
}

const persistStyleDeletion = (styleId: IdType): void =>
  persist(`style ${styleId}`, () => deleteSharedStyleFromDb(styleId))

/**
 * Write a binding the store just set, unless it is no longer the network's
 * binding: the update notifies subscribers synchronously, and one that
 * assigns another style in response (a `style:assigned` listener) has
 * already written the newer binding. Writing the older one after it would
 * put it back for reloads and other tabs (review on #1063).
 */
const persistBinding = (binding: NetworkStyleBinding): void => {
  const current = useSharedStyleStore.getState().bindings
  if (
    !Object.prototype.hasOwnProperty.call(current, binding.networkId) ||
    current[binding.networkId] !== binding
  ) {
    return
  }
  persist(`binding of ${binding.networkId}`, () =>
    usesLegacyStyleTable()
      ? writeLegacyStyles([binding.networkId])
      : putStyleBindingToDb(binding),
  )
}

const persistBindingDeletion = (networkId: IdType): void =>
  persist(`binding of ${networkId}`, () => deleteStyleBindingFromDb(networkId))

/** Ids of the networks bound to a style. */
export const getNetworksUsingStyle = (
  state: Pick<SharedStyleState, 'bindings'>,
  styleId: IdType,
): IdType[] =>
  Object.values(state.bindings)
    .filter((binding) => binding.styleId === styleId)
    .map((binding) => binding.networkId)

/** The style a binding is drawn with: its own, or the fallback if gone. */
const styleForBinding = (
  styles: Record<IdType, SharedStyle>,
  binding: NetworkStyleBinding,
): SharedStyle => own(styles, binding.styleId) ?? styles[FALLBACK_STYLE_ID]

/**
 * The dependencies of the style a network is drawn with (#1155): its own
 * style's, or the fallback's while that style has not arrived from another tab.
 * The defaults for a network with no binding. Returns the stored object, so a
 * component can select it without rendering on every store change.
 */
export const getStyleDependencies = (
  state: Pick<SharedStyleState, 'bindings' | 'styles'>,
  networkId: IdType,
): StyleDependencies => {
  const binding = own(state.bindings, networkId)
  return binding === undefined
    ? DEFAULT_STYLE_DEPENDENCIES
    : styleForBinding(state.styles, binding).dependencies
}

/**
 * True when the network's own style is in the registry. While it has not
 * arrived from another tab, the network is drawn with the fallback and the
 * store ignores edits of its style, so none may be recorded as done.
 */
export const isStyleLoaded = (
  state: Pick<SharedStyleState, 'bindings' | 'styles'>,
  networkId: IdType,
): boolean => {
  const binding = own(state.bindings, networkId)
  return (
    binding !== undefined && own(state.styles, binding.styleId) !== undefined
  )
}

/** A workspace style that may be removed once no network uses it. */
const isPlainWorkspaceStyle = (style: SharedStyle | undefined): boolean =>
  style?.kind === 'workspace' && !isFavoriteStyle(style)

/**
 * How many workspace networks use each style, keyed by style id (styles no
 * workspace network uses are absent). A binding whose network is not in the
 * workspace, a Hierarchy Viewer subnetwork (`<networkId>_<nodeId>`), does not
 * count: the user never sees those as networks.
 */
export const getStyleUsage = (
  state: Pick<SharedStyleState, 'bindings'>,
  workspaceNetworkIds: readonly IdType[],
): Record<IdType, number> => {
  const inWorkspace = new Set(workspaceNetworkIds)
  const usage: Record<IdType, number> = {}
  for (const binding of Object.values(state.bindings)) {
    if (inWorkspace.has(binding.networkId)) {
      usage[binding.styleId] = (own(usage, binding.styleId) ?? 0) + 1
    }
  }
  return usage
}

/**
 * The workspace styles that only the given networks use: every workspace
 * network bound to the style is among them, and at least one is. Removing
 * those networks leaves these styles unused. Never a built-in or a favorite,
 * which the user keeps on purpose (#1070), and never a style no network used
 * to begin with.
 */
export const getStylesOnlyUsedBy = (
  state: Pick<SharedStyleState, 'bindings' | 'styles'>,
  networkIds: readonly IdType[],
  workspaceNetworkIds: readonly IdType[],
): IdType[] => {
  const removing = new Set(networkIds)
  const inWorkspace = new Set(workspaceNetworkIds)
  const usedByRemoved = new Set<IdType>()
  const usedByOthers = new Set<IdType>()
  for (const binding of Object.values(state.bindings)) {
    if (removing.has(binding.networkId)) {
      usedByRemoved.add(binding.styleId)
    } else if (inWorkspace.has(binding.networkId)) {
      usedByOthers.add(binding.styleId)
    }
  }
  return [...usedByRemoved].filter((styleId) => {
    const style = own(state.styles, styleId)
    return !usedByOthers.has(styleId) && isPlainWorkspaceStyle(style)
  })
}

/**
 * Mark the workspace networks bound to a style modified: a change to the
 * style changes what each of them draws and what its CX2 says, so Save
 * Workspace must upload them all (#1060, plan §4.6).
 *
 * Only for a change made in this tab, through the actions that edit, rename
 * or reset a style. Boot reads and another tab's rows never call it: that
 * tab marked its own networks, and the workspace row carries the flags.
 * `except` is the network an edit came through, which its caller marks
 * (`postEdit`, `markNetworkModified`, #680). Networks outside the workspace
 * (Hierarchy Viewer subnetworks share their root's style) get no flag.
 * Skips networks already marked, and writes the workspace once.
 */
const markStyleUsersModified = (
  bindings: Record<IdType, NetworkStyleBinding>,
  styleId: IdType,
  except?: IdType,
): void => {
  if (isHydrating()) {
    return
  }
  const { workspace, set } = useWorkspaceStore.getState()
  const inWorkspace = new Set(workspace?.networkIds ?? [])
  const toMark = getNetworksUsingStyle({ bindings }, styleId).filter(
    (networkId) =>
      networkId !== except &&
      inWorkspace.has(networkId) &&
      workspace?.networkModified?.[networkId] !== true,
  )
  if (toMark.length === 0) {
    return
  }
  // One workspace write for all of them: each write copies the flags and
  // persists the whole workspace row (review on #1064)
  set({
    ...workspace,
    networkModified: {
      ...workspace.networkModified,
      ...Object.fromEntries(toMark.map((networkId) => [networkId, true])),
    },
  })
}

/**
 * The registry style an incoming style merges into: an identical one when it
 * comes from CX2 (bypasses and names ignored), or undefined when it becomes a
 * new style.
 */
export const findMergeTarget = (
  styles: Record<IdType, SharedStyle>,
  incoming: IncomingStyle,
  forNetwork: boolean,
): SharedStyle | undefined => {
  if (!incoming.fromCx2) {
    return undefined
  }
  const { visualStyle, bypasses } = splitBypasses(incoming.visualStyle)
  // When a network is bound, its bypasses come with it, so the size and
  // position of charts it has only through bypasses count too. When the
  // style is only registered, its bypasses are dropped and must not count.
  const slots = forNetwork ? bypassedChartSlots(bypasses) : []
  const fingerprint = styleFingerprint(visualStyle, {
    bypassedChartSlots: slots,
    dependencies: incoming.dependencies,
  })
  return pickMergeCandidate(
    Object.values(styles).filter(
      (style) =>
        styleFingerprint(style.visualStyle, {
          bypassedChartSlots: slots,
          dependencies: style.dependencies,
        }) === fingerprint,
    ),
    incoming.styleId,
  )
}

/**
 * The registry style an incoming style resolves to: the one it merges into
 * ({@link findMergeTarget}), otherwise a new workspace style. Pure: the caller
 * writes the result.
 */
const resolveIncoming = (
  styles: Record<IdType, SharedStyle>,
  incoming: IncomingStyle,
  forNetwork: boolean,
): { style: SharedStyle; created: boolean; bypasses: NetworkBypasses } => {
  const { visualStyle, bypasses } = splitBypasses(incoming.visualStyle)
  const match = findMergeTarget(styles, incoming, forNetwork)
  if (match !== undefined) {
    return { style: match, created: false, bypasses }
  }
  const id =
    isReusableStyleId(incoming.styleId) &&
    own(styles, incoming.styleId) === undefined
      ? incoming.styleId
      : createStyleId()
  return {
    style: {
      id,
      name: uniqueRegistryStyleName(
        incoming.name ?? '',
        Object.values(styles),
        incoming.fromCx2 ? IMPORTED_STYLE_NAME : NEW_STYLE_NAME,
      ),
      kind: 'workspace',
      visualStyle,
      // A copy: the store freezes what it holds
      dependencies: {
        ...(incoming.dependencies ?? DEFAULT_STYLE_DEPENDENCIES),
      },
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
      const previous = own(get().styles, style.id)
      state.styles[style.id] = style
      // Only the dependencies changed: what the networks draw with is the same,
      // and new objects would report changes of their bypassed properties.
      if (previous?.visualStyle === style.visualStyle) {
        return
      }
      const isFallback = style.id === FALLBACK_STYLE_ID
      for (const binding of Object.values(bindings)) {
        // A binding whose style has not arrived yet is drawn with the
        // fallback, so it follows the fallback's changes too (review on
        // #1062), and keeps its own style id for when that style lands.
        const drawnWithThis =
          binding.styleId === style.id ||
          (isFallback && own(state.styles, binding.styleId) === undefined)
        if (drawnWithThis) {
          state.visualStyles[binding.networkId] = projectEffectiveStyle(
            style.visualStyle,
            binding.bypasses,
          )
        }
      }
    }

    /**
     * Edit the shared style a network is bound to. `edit` returns the style's
     * next version, or undefined when nothing changes: then nothing is
     * written and no network is marked modified.
     */
    const editSharedStyleOf = (
      networkId: IdType,
      action: string,
      edit: (style: SharedStyle) => SharedStyle | undefined,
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
      const nextStyle = edit(style)
      if (nextStyle === undefined) {
        return
      }
      set((state) => {
        writeStyle(state, nextStyle, bindings)
      })
      persistStyle(nextStyle)
      markStyleUsersModified(bindings, style.id, networkId)
    }

    /** Edit the visual properties of a network's shared style. */
    const editStyleOf = (
      networkId: IdType,
      action: string,
      edit: (visualStyle: VisualStyle) => VisualStyle,
    ): void =>
      editSharedStyleOf(networkId, action, (style) => {
        const visualStyle = edit(style.visualStyle)
        // The model's setters always return a new object, so compare values
        return isSameVisualStyle(visualStyle, style.visualStyle)
          ? undefined
          : { ...style, visualStyle }
      })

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
      if (binding === undefined) {
        logStore.warn(
          `[${STORE_LABEL}]: ${action}: network ${networkId} has no style`,
        )
        return
      }
      // A binding whose style has not arrived from a peer yet is drawn with
      // the fallback; its own bypasses still apply.
      const style = styleForBinding(styles, binding)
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
      const nextBinding = { ...binding, bypasses }
      set((state) => {
        state.bindings[networkId] = nextBinding
        state.visualStyles[networkId] = projectEffectiveStyle(
          style.visualStyle,
          bypasses,
        )
      })
      persistBinding(nextBinding)
    }

    /**
     * Bind a network to an existing style with the given bypasses. Returns the
     * binding written, for the caller to persist once the update is done.
     * `origin` is what is known of the network's copy on NDEx (#1072): a caller
     * that moves a network to another style passes its current binding.
     */
    const writeBinding = (
      state: SharedStyleState,
      networkId: IdType,
      style: SharedStyle,
      bypasses: NetworkBypasses,
      origin: Pick<NetworkStyleBinding, 'pending' | 'networkModified'> = {},
    ): NetworkStyleBinding => {
      const { pending, networkModified } = origin
      const binding: NetworkStyleBinding = {
        networkId,
        styleId: style.id,
        bypasses,
        ...(pending === true && { pending }),
        ...(networkModified !== undefined && { networkModified }),
      }
      state.bindings[networkId] = binding
      state.visualStyles[networkId] = projectEffectiveStyle(
        style.visualStyle,
        bypasses,
      )
      return binding
    }

    const hydrateOnce = async (): Promise<void> => {
      if (get().initialized) {
        return
      }
      // What memory held when the read started. Store state is immutable, so
      // an id whose entry is a different object afterwards (or was added or
      // removed) was changed during the read and is newer than its row.
      const before = get()
      const clearsBefore = clearCount
      const deleted = {
        styles: new Set<IdType>(),
        bindings: new Set<IdType>(),
        allBindings: false,
        allButFavorites: false,
      }
      deletedDuringRead = deleted
      let stored: Awaited<ReturnType<typeof getSharedStyleTablesFromDb>>
      try {
        // First finish an Open Workspace that stopped halfway, if any
        await restoreKeptStyles()
        stored = await getSharedStyleTablesFromDb()
        if (usesLegacyStyleTable()) {
          // No style table: the presets edited in an earlier held session are
          // where persistStyle put them. The profile database often cannot be
          // read in such a session, which must not fail the start.
          const styles = await readKeptStyles().catch((e: unknown) => {
            logStore.warn(`[${STORE_LABEL}]: Failed to read kept styles`, e)
            return []
          })
          stored = { ...stored, styles }
        }
      } catch (e) {
        // Never fails the boot step that calls it. The store keeps what it
        // has, and initialized stays false so a later call can retry.
        logStore.error(`[${STORE_LABEL}]: Failed to read stored styles`, e)
        return
      } finally {
        if (deletedDuringRead === deleted) {
          deletedDuringRead = undefined
        }
      }
      // Computed from the frozen state, outside the update, like every
      // other action; no await lies between this read and the set() below.
      const current = get()
      if (current.initialized) {
        return
      }
      if (clearCount !== clearsBefore) {
        // deleteAll() ran during the read: every row read is stale.
        set((state) => {
          state.initialized = true
        })
        return
      }
      const styleTouched = (id: IdType): boolean =>
        deleted.styles.has(id) ||
        own(current.styles, id) !== own(before.styles, id)
      const bindingTouched = (id: IdType): boolean =>
        deleted.allBindings ||
        deleted.bindings.has(id) ||
        own(current.bindings, id) !== own(before.bindings, id)

      const styles: Record<IdType, SharedStyle> = { ...current.styles }
      for (const row of stored.styles) {
        if (
          styleTouched(row.id) ||
          (deleted.allButFavorites && !isFavoriteStyle(row))
        ) {
          continue
        }
        const local = own(styles, row.id)
        if (row.kind === 'builtin') {
          if (local !== undefined && isBuiltinUnchanged(local)) {
            // A built-in's name never changes, whatever the row says.
            styles[row.id] = { ...row, name: local.name }
          }
        } else if (local === undefined) {
          // Read before the clear marked it
          styles[row.id] = deleted.allButFavorites
            ? { ...row, carriedOver: true }
            : row
        }
      }

      // Bindings whose style has no readable row are orphans: they move to
      // the fallback, written back only if the database still agrees.
      const bindings: Record<IdType, NetworkStyleBinding> = {
        ...current.bindings,
      }
      const orphans: NetworkStyleBinding[] = []
      for (const row of stored.bindings) {
        if (
          bindingTouched(row.networkId) ||
          own(bindings, row.networkId) !== undefined
        ) {
          continue
        }
        if (own(styles, row.styleId) !== undefined) {
          bindings[row.networkId] = row
        } else {
          logStore.warn(
            `[${STORE_LABEL}]: Style ${row.styleId} of network ${row.networkId} is missing; using the fallback`,
          )
          bindings[row.networkId] = { ...row, styleId: FALLBACK_STYLE_ID }
          orphans.push(row)
        }
      }

      set((state) => {
        state.styles = styles
        state.bindings = bindings
        // Every binding, not only the loaded ones: a stored edited built-in
        // replaces the in-memory one that existing bindings were drawn with.
        for (const binding of Object.values(bindings)) {
          state.visualStyles[binding.networkId] = projectEffectiveStyle(
            styleForBinding(styles, binding).visualStyle,
            binding.bypasses,
          )
        }
        state.initialized = true
      })
      if (!isHydrating()) {
        for (const orphan of orphans) {
          void repairStyleBindingInDb(
            orphan.networkId,
            orphan.styleId,
            FALLBACK_STYLE_ID,
          ).catch((e) => {
            logStore.error(
              `[${STORE_LABEL}]: Failed to repair the binding of ${orphan.networkId}`,
              e,
            )
          })
        }
      }
      logStore.info(
        `[${STORE_LABEL}]: Hydrated ${stored.styles.length} style(s) and ${stored.bindings.length} binding(s)`,
      )
    }

    return {
      styles: builtinRecord(),
      bindings: {},
      visualStyles: {},
      initialized: false,

      hydrate: () => {
        if (get().initialized) {
          return Promise.resolve()
        }
        // One read at a time: boot and a network load that races it
        // (ensureNetworkStyleBound) wait on the same read.
        if (pendingHydration === undefined) {
          pendingHydration = hydrateOnce().finally(() => {
            pendingHydration = undefined
          })
        }
        return pendingHydration
      },

      applyStoredStyle: (styleId, stored) => {
        const { styles, bindings } = get()
        if (stored !== undefined) {
          // A built-in's name never changes, whatever the row says; same rule
          // as hydrate() (review on #1062).
          const local = own(styles, styleId)
          const applied =
            stored.kind === 'builtin' && local !== undefined
              ? { ...stored, name: local.name }
              : stored
          set((state) => {
            writeStyle(state, applied, bindings)
          })
          return
        }
        const local = own(styles, styleId)
        if (local === undefined) {
          return
        }
        if (local.kind === 'builtin') {
          // A built-in's row is removed when it is reset to the original.
          const original = getBuiltinOriginal(styleId)
          if (original !== undefined) {
            set((state) => {
              writeStyle(
                state,
                {
                  ...local,
                  visualStyle: original,
                  dependencies: DEFAULT_STYLE_DEPENDENCIES,
                },
                bindings,
              )
            })
          }
          return
        }
        // The peer deleted the style and rebinds its networks itself; until
        // those binding rows arrive, draw them with the fallback here.
        const fallback = styles[FALLBACK_STYLE_ID]
        set((state) => {
          for (const networkId of getNetworksUsingStyle(
            { bindings },
            styleId,
          )) {
            writeBinding(
              state,
              networkId,
              fallback,
              bindings[networkId].bypasses,
              bindings[networkId],
            )
          }
          delete state.styles[styleId]
          noteStyleDeleted(styleId)
        })
      },

      applyStoredBinding: (networkId, stored) => {
        if (stored === undefined) {
          set((state) => {
            delete state.bindings[networkId]
            noteBindingDeleted(networkId)
            delete state.visualStyles[networkId]
          })
          return
        }
        // Kept as the peer wrote it, even when that style has not arrived
        // yet (a later batch): drawn with the fallback until applyStoredStyle
        // brings it, which re-projects every binding that names it.
        const projected = styleForBinding(get().styles, stored)
        set((state) => {
          state.bindings[networkId] = stored
          state.visualStyles[networkId] = projectEffectiveStyle(
            projected.visualStyle,
            stored.bypasses,
          )
        })
      },

      bindNetworkStyle: (networkId, incoming) => {
        if (!isUsableRecordKey(networkId)) {
          logStore.warn(
            `[${STORE_LABEL}]: Refused to bind a style to network id ${describeValue(networkId)}`,
          )
          return undefined
        }
        if (incoming === undefined) {
          const fallback = get().styles[FALLBACK_STYLE_ID]
          let binding: NetworkStyleBinding | undefined
          set((state) => {
            binding = writeBinding(state, networkId, fallback, {})
          })
          persistBinding(binding!)
          return FALLBACK_STYLE_ID
        }
        const { style, created, bypasses } = resolveIncoming(
          get().styles,
          incoming,
          true,
        )
        let binding: NetworkStyleBinding | undefined
        set((state) => {
          if (created) {
            state.styles[style.id] = style
          }
          binding = writeBinding(state, networkId, style, bypasses)
        })
        if (created) {
          persistStyle(style)
        }
        persistBinding(binding!)
        logStore.info(
          `[${STORE_LABEL}]: Network ${networkId} uses style ${style.id}` +
            (created ? ' (new)' : ' (merged)'),
        )
        return style.id
      },

      bindPending: (networkId, styleId, networkModified) => {
        const style = own(get().styles, styleId)
        if (!isUsableRecordKey(networkId) || style === undefined) {
          logStore.warn(
            `[${STORE_LABEL}]: Cannot bind network ${describeValue(networkId)} to style ${describeValue(styleId)}`,
          )
          return false
        }
        let binding: NetworkStyleBinding | undefined
        set((state) => {
          binding = writeBinding(
            state,
            networkId,
            style,
            {},
            { pending: true, networkModified },
          )
        })
        persistBinding(binding!)
        return true
      },

      noteNetworkSaved: (networkId, networkModified) => {
        const binding = own(get().bindings, networkId)
        if (
          binding === undefined ||
          (networkModified !== undefined &&
            binding.pending !== true &&
            binding.networkModified === undefined)
        ) {
          return
        }
        const next: NetworkStyleBinding = {
          ...binding,
          networkModified: networkModified ?? null,
        }
        set((state) => {
          state.bindings[networkId] = next
        })
        persistBinding(next)
      },

      resolvePendingBinding: (networkId, bypasses) => {
        const { bindings, styles } = get()
        const binding = own(bindings, networkId)
        if (binding?.pending !== true) {
          return false
        }
        // Any bypass set before the CX2 was read is newer than the CX2's
        const merged = mergeBypasses(bypasses, binding.bypasses)
        // Keeps its style id even while that style has not arrived from
        // another tab yet, and is drawn with the fallback until then
        const { pending: _was, ...known } = binding
        const next: NetworkStyleBinding = { ...known, bypasses: merged }
        set((state) => {
          state.bindings[networkId] = next
          state.visualStyles[networkId] = projectEffectiveStyle(
            styleForBinding(styles, binding).visualStyle,
            merged,
          )
        })
        persistBinding(next)
        return true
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
          persistStyle(style)
        }
        return style.id
      },

      bindNetworkLike: (
        networkId,
        sourceNetworkId,
        keepElementIds,
        ownBypasses,
      ) => {
        if (!isUsableRecordKey(networkId)) {
          logStore.warn(
            `[${STORE_LABEL}]: Refused to bind a style to network id ${describeValue(networkId)}`,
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
        // The network's own bypasses, when given, instead of the source's
        for (const [vpName, map] of Object.entries(
          ownBypasses ?? source.bypasses,
        )) {
          const kept =
            keepElementIds === undefined || ownBypasses !== undefined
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
        let binding: NetworkStyleBinding | undefined
        set((state) => {
          binding = writeBinding(state, networkId, style, bypasses)
        })
        persistBinding(binding!)
        return true
      },

      // The stored rows are deleted whether or not memory holds the binding:
      // after a failed hydrate() it holds none, and a later successful one
      // would bring a removed network's binding back (review on #1063).
      unbindNetwork: (networkId) => {
        noteBindingDeleted(networkId)
        if (own(get().bindings, networkId) !== undefined) {
          set((state) => {
            delete state.bindings[networkId]
            delete state.visualStyles[networkId]
          })
        }
        persistBindingDeletion(networkId)
      },

      unbindNetworks: (networkIds) => {
        const ids = [...new Set(networkIds)].filter(isUsableRecordKey)
        if (ids.length === 0) {
          return
        }
        const { bindings } = get()
        for (const networkId of ids) {
          noteBindingDeleted(networkId)
        }
        if (ids.some((networkId) => own(bindings, networkId) !== undefined)) {
          set((state) => {
            for (const networkId of ids) {
              delete state.bindings[networkId]
              delete state.visualStyles[networkId]
            }
          })
        }
        persist(`bindings of ${ids.length} network(s)`, () =>
          deleteStyleBindingsFromDb(ids),
        )
      },

      unbindAll: () => {
        noteAllBindingsDeleted()
        if (Object.keys(get().bindings).length > 0) {
          set((state) => {
            state.bindings = {}
            state.visualStyles = {}
          })
        }
        persist('every binding', clearStyleBindingsFromDb)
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
        let next: NetworkStyleBinding | undefined
        set((state) => {
          next = writeBinding(
            state,
            networkId,
            style,
            binding.bypasses,
            binding,
          )
        })
        persistBinding(next!)
        return true
      },

      createStyle: (name, visualStyle, dependencies) => {
        const { style } = resolveIncoming(
          get().styles,
          {
            visualStyle,
            dependencies,
            name,
            fromCx2: false,
          },
          false,
        )
        set((state) => {
          state.styles[style.id] = style
        })
        persistStyle(style)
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
        return get().createStyle(
          `Copy of ${source.name}`,
          { ...source.visualStyle },
          source.dependencies,
        )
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
        if (unique === style.name) {
          return unique
        }
        const renamed = { ...style, name: unique }
        set((state) => {
          state.styles[styleId] = renamed
        })
        persistStyle(renamed)
        // The name is in the CX2 of every network using the style
        markStyleUsersModified(get().bindings, styleId)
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
        const written: NetworkStyleBinding[] = []
        set((state) => {
          for (const networkId of rebound) {
            written.push(
              writeBinding(
                state,
                networkId,
                fallback,
                bindings[networkId].bypasses,
                bindings[networkId],
              ),
            )
          }
          delete state.styles[styleId]
          noteStyleDeleted(styleId)
        })
        persistStyleDeletion(styleId)
        written.forEach(persistBinding)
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
          (id) => isPlainWorkspaceStyle(own(styles, id)) && !used.has(id),
        )
        if (deletable.length > 0) {
          set((state) => {
            for (const id of deletable) {
              delete state.styles[id]
              noteStyleDeleted(id)
            }
          })
          deletable.forEach(persistStyleDeletion)
        }
        return deletable
      },

      setFavorite: (styleId, favorite) => {
        const style = own(get().styles, styleId)
        if (style === undefined || style.kind !== 'workspace') {
          logStore.warn(
            `[${STORE_LABEL}]: Cannot change whether style ${styleId} is a favorite: ` +
              (style === undefined ? 'unknown' : 'built-in'),
          )
          return false
        }
        if (isFavoriteStyle(style) === favorite) {
          return true
        }
        if (usesLegacyStyleTable()) {
          logStore.warn(
            `[${STORE_LABEL}]: Cannot change favorites while the local database is held at an older version`,
          )
          return false
        }
        // Not undoable, and nothing is marked modified: the flag is not part
        // of any network's CX2.
        // An ordinary style belongs to this workspace, wherever it was a
        // favorite before (#1072)
        const { favorite: _was, carriedOver: _from, ...plain } = style
        const next: SharedStyle = favorite
          ? { ...plain, favorite: true }
          : plain
        set((state) => {
          state.styles[styleId] = next
        })
        persist(`favorite flag of ${styleId}`, () =>
          setStyleFavoriteInDb(styleId, favorite),
        )
        return true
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
        const wasEdited = !isBuiltinUnchanged(style)
        const reset = {
          ...style,
          visualStyle: original,
          dependencies: DEFAULT_STYLE_DEPENDENCIES,
        }
        set((state) => {
          writeStyle(state, reset, bindings)
        })
        persistStyle(reset)
        if (wasEdited) {
          markStyleUsersModified(bindings, styleId)
        }
        return true
      },

      deleteAll: () => {
        clearCount += 1
        set((state) => {
          state.styles = builtinRecord()
          state.bindings = {}
          state.visualStyles = {}
        })
        persist('all styles', clearSharedStylesFromDb)
      },

      deleteAllButFavorites: () => {
        const favorites = Object.values(get().styles)
          .filter(isFavoriteStyle)
          .map((style): SharedStyle => ({ ...style, carriedOver: true }))
        noteAllBindingsDeleted()
        if (deletedDuringRead !== undefined) {
          deletedDuringRead.allButFavorites = true
        }
        set((state) => {
          state.styles = builtinRecord()
          for (const style of favorites) {
            state.styles[style.id] = style
          }
          state.bindings = {}
          state.visualStyles = {}
        })
        persist('the cleared styles', async () => {
          await clearStylesButFavoritesFromDb()
          if (usesLegacyStyleTable()) {
            // Where persistStyle keeps the edited presets of such a session
            await deleteKeptStyles(Object.keys(builtinRecord()))
          }
        })
      },

      setStyleDependencies: (networkId, changes) =>
        editSharedStyleOf(networkId, 'setStyleDependencies', (style) => {
          const dependencies = { ...style.dependencies }
          for (const [name, value] of Object.entries(changes)) {
            if (!isStyleDependencyName(name) || typeof value !== 'boolean') {
              logStore.warn(
                `[${STORE_LABEL}]: setStyleDependencies: invalid ${describeValue(name)}`,
              )
              return undefined
            }
            dependencies[name] = value
          }
          return isSameStyleDependencies(dependencies, style.dependencies)
            ? undefined
            : { ...style, dependencies }
        }),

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
        attributeType,
      ) =>
        editStyleOf(networkId, 'createContinuousMapping', (vs) =>
          VisualStyleImpl.createContinuousMapping(
            vs,
            vpName,
            vpType,
            attribute,
            attributeValues,
            attributeType,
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
