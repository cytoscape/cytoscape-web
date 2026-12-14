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
 * tab's change is being applied (`isHydrating`). A built-in style (preset) is
 * browser-level, not workspace data: it has a row in `cyweb-profile-db` only
 * while its content differs from the original (#1071), and other tabs hear of
 * it through `profileStyleChannel`. `hydrate()` loads the tables once;
 * `applyStoredStyle` / `applyStoredBinding` apply a peer tab's rows.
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
  describeValue,
  getBuiltinOriginal,
  isBuiltinStyleId,
  isFavoriteStyle,
  isReusableStyleId,
  isSameVisualStyle,
  isStyleNameTaken,
  isUsableRecordKey,
  pickMergeCandidate,
  projectEffectiveStyle,
  splitBypasses,
  uniqueRegistryStyleName,
  normalizeStyleName,
} from '../../../models/VisualStyleModel/impl/sharedStyleImpl'
import * as VisualStyleImpl from '../../../models/VisualStyleModel/impl/visualStyleImpl'
import { createStyleId } from '../../../models/VisualStyleModel/impl/visualStyleSetImpl'
import { MappingFunctionType } from '../../../models/VisualStyleModel/VisualMappingFunction'
import {
  clearSharedStylesFromDb,
  deleteSharedStyleFromDb,
  deleteStyleBindingFromDb,
  clearStyleBindingsFromDb,
  deleteStyleBindingsFromDb,
  getSharedStyleTablesFromDb,
  getStoredStyle,
  putLegacyNetworkStyleToDb,
  putSharedStyleToDb,
  putStyleBindingToDb,
  repairStyleBindingInDb,
  usesLegacyStyleTable,
} from '../../db'
import {
  deleteProfileStyle,
  putProfileStyle,
  readProfileStyle,
  readProfileStyles,
} from '../../db/profileDb'
import { announceProfileStyleChange } from '../../db/profileStyleChannel'
import { settleAll, withStyleWriteLock } from '../../db/styleWriteLock'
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
  | { styles: Set<IdType>; bindings: Set<IdType>; allBindings: boolean }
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

/** Original content of each built-in, copied once, for "is it edited?". */
const builtinOriginals = new Map<IdType, VisualStyle>()
const isBuiltinUnchanged = (style: SharedStyle): boolean => {
  let original = builtinOriginals.get(style.id)
  if (original === undefined) {
    original = getBuiltinOriginal(style.id)
    if (original === undefined) {
      return false
    }
    builtinOriginals.set(style.id, original)
  }
  return isSameVisualStyle(style.visualStyle, original)
}

/**
 * Whether a built-in's content differs from what it ships with, so Reset to
 * Original has something to do. False for any other style.
 */
export const isBuiltinEdited = (style: SharedStyle): boolean =>
  style.kind === 'builtin' && !isBuiltinUnchanged(style)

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
 * {@link persist} a write of one style, after every earlier write of that
 * style has finished (`withStyleWriteLock`, review on #1083): a style's rows
 * can span two databases with no shared transaction, and two overlapping
 * writes (a move to Favorites and back, say) could otherwise delete each
 * other's rows.
 */
const persistStyleWrite = (styleId: IdType, write: () => Promise<void>): void =>
  persist(`style ${styleId}`, () => withStyleWriteLock(styleId, write))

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
    if (binding === undefined || visualStyle === undefined) {
      continue
    }
    const style = own(styles, binding.styleId) ?? styles[FALLBACK_STYLE_ID]
    await putLegacyNetworkStyleToDb(networkId, {
      id: style.id,
      name: style.name,
      visualStyle,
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
 * Write an edited built-in to the profile database, or delete its row once it
 * is back to the original, then tell the other tabs (#1071). In a session
 * held at v14 the networks' legacy rows are written too: they keep the look
 * if the profile write fails, and that session reads its networks from them.
 */
const writeBuiltin = async (style: SharedStyle): Promise<void> => {
  const legacy = usesLegacyStyleTable()
    ? writeLegacyStyles(networksDrawnWith(style.id))
    : Promise.resolve()
  const profile = (
    isBuiltinUnchanged(style)
      ? deleteProfileStyle(style.id)
      : putProfileStyle(style)
  ).then(() => announceProfileStyleChange(style.id))
  await settleAll([legacy, profile])
}

/**
 * Write a favorite to the profile database (#1070), then tell the other tabs.
 * A session held at v14 also writes the networks' legacy rows, as for
 * built-ins.
 */
const writeFavorite = async (style: SharedStyle): Promise<void> => {
  const legacy = usesLegacyStyleTable()
    ? writeLegacyStyles(networksDrawnWith(style.id))
    : Promise.resolve()
  const profile = putProfileStyle(style).then(() =>
    announceProfileStyleChange(style.id),
  )
  await settleAll([legacy, profile])
}

/**
 * Move a style's row between `cyStyles` and the profile database when it
 * becomes, or stops being, a favorite (#1070). The new row is written before
 * the old one is deleted, and the other tabs are told last. Cut short in
 * between, both rows remain: `hydrate()` and `getStoredStyle` let the profile
 * row win, so nothing is lost either way.
 */
const moveFavoriteRow = async (style: SharedStyle): Promise<void> => {
  if (isFavoriteStyle(style)) {
    pendingProfileRemovals.delete(style.id)
    await putProfileStyle(style)
    await deleteSharedStyleFromDb(style.id)
  } else {
    await (usesLegacyStyleTable()
      ? writeLegacyStyles(networksDrawnWith(style.id))
      : putSharedStyleToDb(style))
    await removeProfileRow(style.id)
  }
  announceProfileStyleChange(style.id)
}

/**
 * Styles removed from Favorites whose profile row could not be deleted
 * (review on #1083). Left there, the next start would let that stale row win
 * over the newer cyStyles row and delete it: the next write of the style
 * deletes it again first.
 */
const pendingProfileRemovals = new Set<IdType>()

/** Delete a style's profile row, remembering a failure for the next write. */
const removeProfileRow = async (styleId: IdType): Promise<void> => {
  try {
    await deleteProfileStyle(styleId)
    pendingProfileRemovals.delete(styleId)
  } catch (e) {
    pendingProfileRemovals.add(styleId)
    throw e
  }
}

/**
 * The edited built-ins and favorites stored in the profile database, or none
 * when it cannot be read: the built-ins then keep their original look and
 * the favorites are missing for this session, which never fails the boot
 * read.
 */
const readProfileRows = async (): Promise<{
  styles: SharedStyle[]
  /** False when the read failed: a style missing from `styles` may exist. */
  readable: boolean
}> => {
  try {
    return { styles: await readProfileStyles(), readable: true }
  } catch (e) {
    logStore.warn(
      `[${STORE_LABEL}]: Could not read the edited built-ins and favorites from the profile database`,
      e,
    )
    return { styles: [], readable: false }
  }
}

/**
 * The rows read at boot, plus the styles that bindings name but neither
 * database read found, read again one by one under their write locks
 * (`getStoredStyle`). A style found then joins the rows it belongs with; one
 * whose read fails makes the profile count as unreadable, so its bindings
 * are kept rather than repaired.
 */
const readMissingStylesAgain = async (
  stored: Awaited<ReturnType<typeof getSharedStyleTablesFromDb>>,
  profile: Awaited<ReturnType<typeof readProfileRows>>,
  inMemory: Record<IdType, SharedStyle>,
): Promise<
  [
    Awaited<ReturnType<typeof getSharedStyleTablesFromDb>>,
    Awaited<ReturnType<typeof readProfileRows>>,
  ]
> => {
  const known = new Set<IdType>([
    ...stored.styles.map((style) => style.id),
    ...profile.styles.map((style) => style.id),
  ])
  const missing = new Set(
    stored.bindings
      .map((binding) => binding.styleId)
      .filter(
        (styleId) =>
          !known.has(styleId) &&
          own(inMemory, styleId) === undefined &&
          !isBuiltinStyleId(styleId),
      ),
  )
  if (missing.size === 0) {
    return [stored, profile]
  }
  const workspaceRows = [...stored.styles]
  const profileRows = [...profile.styles]
  let readable = true
  for (const styleId of missing) {
    try {
      const style = await getStoredStyle(styleId)
      if (style === undefined) {
        continue
      }
      ;(isFavoriteStyle(style) ? profileRows : workspaceRows).push(style)
    } catch {
      readable = false
    }
  }
  return [
    { ...stored, styles: workspaceRows },
    { styles: profileRows, readable },
  ]
}

/** Whether the profile database has a row for a style; unreadable counts as yes. */
const profileMayHave = async (styleId: IdType): Promise<boolean> => {
  try {
    return (await readProfileStyle(styleId)) !== undefined
  } catch {
    return true
  }
}

/**
 * Write a style the store just set, unless it is no longer the registry's
 * entry: the update notifies subscribers synchronously, and one that renames
 * or deletes the style in response (a `style:created` listener) has already
 * written the newer row, or deleted it. Writing the older one after it would
 * put it back for reloads and other tabs (review on #1067), as for bindings
 * (persistBinding).
 */
const persistStyle = (style: SharedStyle): void => {
  const current = useSharedStyleStore.getState().styles
  if (
    !Object.prototype.hasOwnProperty.call(current, style.id) ||
    current[style.id] !== style
  ) {
    return
  }
  persistStyleWrite(style.id, async () => {
    if (style.kind === 'builtin') {
      return writeBuiltin(style)
    }
    if (isFavoriteStyle(style)) {
      return writeFavorite(style)
    }
    if (usesLegacyStyleTable()) {
      return writeLegacyStyles(networksDrawnWith(style.id))
    }
    await putSharedStyleToDb(style)
    // A Remove from Favorites that could not delete the profile row
    if (pendingProfileRemovals.has(style.id)) {
      await removeProfileRow(style.id)
      announceProfileStyleChange(style.id)
    }
  })
}

const persistStyleDeletion = (styleId: IdType, wasFavorite = false): void =>
  persistStyleWrite(styleId, async () => {
    if (!wasFavorite && !pendingProfileRemovals.has(styleId)) {
      return deleteSharedStyleFromDb(styleId)
    }
    pendingProfileRemovals.delete(styleId)
    // Both rows: a favorite's move may have left a cyStyles copy (#1070)
    await settleAll([
      deleteProfileStyle(styleId),
      deleteSharedStyleFromDb(styleId),
    ])
    announceProfileStyleChange(styleId)
  })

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
 * those networks leaves these styles unused. Never a built-in, and never a
 * style no network used to begin with.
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
    // Built-ins and favorites (#1070) are kept on purpose: never offered
    return (
      !usedByOthers.has(styleId) &&
      style?.kind === 'workspace' &&
      !isFavoriteStyle(style)
    )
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
  const options = {
    bypassedChartSlots: forNetwork ? bypassedChartSlots(bypasses) : [],
  }
  const fingerprint = styleFingerprint(visualStyle, options)
  return pickMergeCandidate(
    Object.values(styles).filter(
      (style) => styleFingerprint(style.visualStyle, options) === fingerprint,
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
      const edited = edit(style.visualStyle)
      // The model's setters always return a new object, so compare values:
      // an edit that changes nothing (the value it already had) writes
      // nothing and marks no network modified
      if (isSameVisualStyle(edited, style.visualStyle)) {
        return
      }
      const nextStyle = { ...style, visualStyle: edited }
      set((state) => {
        writeStyle(state, nextStyle, bindings)
      })
      persistStyle(nextStyle)
      markStyleUsersModified(bindings, style.id, networkId)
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
     */
    const writeBinding = (
      state: SharedStyleState,
      networkId: IdType,
      style: SharedStyle,
      bypasses: NetworkBypasses,
    ): NetworkStyleBinding => {
      const binding = { networkId, styleId: style.id, bypasses }
      state.bindings[networkId] = binding
      state.visualStyles[networkId] = projectEffectiveStyle(
        style.visualStyle,
        bypasses,
      )
      return binding
    }

    /** The style a binding should use: its own, or the fallback if gone. */
    const styleForBinding = (
      styles: Record<IdType, SharedStyle>,
      binding: NetworkStyleBinding,
    ): SharedStyle => own(styles, binding.styleId) ?? styles[FALLBACK_STYLE_ID]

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
      }
      deletedDuringRead = deleted
      let stored: Awaited<ReturnType<typeof getSharedStyleTablesFromDb>>
      let profile: Awaited<ReturnType<typeof readProfileRows>>
      try {
        ;[stored, profile] = await Promise.all([
          getSharedStyleTablesFromDb(),
          readProfileRows(),
        ])
        // The two databases were read at different moments: one read can
        // fall between a move's two writes and miss the style in both (review
        // on #1083). A style a binding names that neither read found is read
        // again, under its write lock, before its binding is called orphaned.
        if (profile.readable) {
          ;[stored, profile] = await readMissingStylesAgain(
            stored,
            profile,
            before.styles,
          )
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
      // Built-in rows in cyStyles were written by development builds between
      // #1060 and #1071. Edited built-ins live in the profile database now:
      // those rows are ignored, and deleted below.
      const leftoverBuiltinRows: IdType[] = []
      // Styles renamed here because another has their name; saved below
      const renamed: SharedStyle[] = []
      /** The row, under a name no style read so far has. */
      const withUniqueName = (row: SharedStyle): SharedStyle => {
        const others = Object.values(styles)
        if (!isStyleNameTaken(row.name, others, row.id)) {
          return row
        }
        const unique = {
          ...row,
          name: uniqueRegistryStyleName(row.name, others, row.name, row.id),
        }
        renamed.push(unique)
        return unique
      }

      // Favorites (#1070) come first and keep their names: they belong to
      // the browser, and a workspace style read after one may have to yield.
      // Among themselves (a snapshot import can bring a clashing one, review
      // on #1083) the oldest keeps its name; the order is fixed, so every tab
      // that reads the same rows names them the same way.
      const favoriteIds = new Set<IdType>()
      const favoriteRows = profile.styles
        .filter(isFavoriteStyle)
        .sort((a, b) =>
          a.createdAt !== b.createdAt
            ? a.createdAt - b.createdAt
            : a.id < b.id
              ? -1
              : 1,
        )
      for (const row of favoriteRows) {
        favoriteIds.add(row.id)
        if (!styleTouched(row.id) && own(styles, row.id) === undefined) {
          styles[row.id] = withUniqueName(row)
        }
      }
      // A cyStyles copy of a favorite is what a cut-short move between the
      // databases leaves: the profile row wins, and the copy is deleted.
      const favoriteCopies: IdType[] = []
      for (const row of stored.styles) {
        if (row.kind === 'builtin') {
          leftoverBuiltinRows.push(row.id)
          continue
        }
        if (favoriteIds.has(row.id)) {
          favoriteCopies.push(row.id)
          continue
        }
        if (styleTouched(row.id) || own(styles, row.id) !== undefined) {
          continue
        }
        styles[row.id] = withUniqueName(row)
      }
      for (const row of profile.styles) {
        const local = own(styles, row.id)
        if (
          row.kind === 'builtin' &&
          !styleTouched(row.id) &&
          local !== undefined &&
          local.kind === 'builtin' &&
          isBuiltinUnchanged(local)
        ) {
          // A built-in's name never changes, whatever the row says.
          styles[row.id] = { ...row, name: local.name }
        }
      }

      // Bindings whose style has no readable row are orphans: they move to
      // the fallback, written back only if the database still agrees. With
      // the profile database unreadable, a missing style may be a favorite
      // stored there (review on #1083): its bindings keep their style id,
      // drawn with the fallback until it is read, and nothing is repaired.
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
        if (own(styles, row.styleId) !== undefined || !profile.readable) {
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
        for (const styleId of leftoverBuiltinRows) {
          void deleteSharedStyleFromDb(styleId).catch((e) => {
            logStore.error(
              `[${STORE_LABEL}]: Failed to delete the old row of built-in ${styleId}`,
              e,
            )
          })
        }
        // Under the style's write lock, checked again first (review on
        // #1083): both rows can belong to a Remove from Favorites still in
        // progress in another tab, and once it finishes the cyStyles row is
        // the only copy. Delete it only while the profile still has the
        // favorite and this tab still holds it as one.
        for (const styleId of favoriteCopies) {
          void withStyleWriteLock(styleId, async () => {
            const local = own(get().styles, styleId)
            const stored = await readProfileStyle(styleId)
            if (
              local !== undefined &&
              isFavoriteStyle(local) &&
              stored !== undefined &&
              isFavoriteStyle(stored)
            ) {
              await deleteSharedStyleFromDb(styleId)
            }
          }).catch((e) => {
            logStore.error(
              `[${STORE_LABEL}]: Failed to delete the cyStyles copy of favorite ${styleId}`,
              e,
            )
          })
        }
        renamed.forEach(persistStyle)
        // repairStyleBindingInDb checks cyStyles only: confirm, under the
        // style's write lock, that the profile database lacks it too
        for (const orphan of orphans) {
          void withStyleWriteLock(orphan.styleId, async () => {
            if (!(await profileMayHave(orphan.styleId))) {
              await repairStyleBindingInDb(
                orphan.networkId,
                orphan.styleId,
                FALLBACK_STYLE_ID,
              )
            }
          }).catch((e) => {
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
              writeStyle(state, { ...local, visualStyle: original }, bindings)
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
          next = writeBinding(state, networkId, style, binding.bypasses)
        })
        persistBinding(next!)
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
              ),
            )
          }
          delete state.styles[styleId]
          noteStyleDeleted(styleId)
        })
        persistStyleDeletion(styleId, isFavoriteStyle(style))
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
        // Never a favorite (#1070): kept on purpose, like a built-in
        const deletable = [...new Set(styleIds)].filter((id) => {
          const style = own(styles, id)
          return (
            style?.kind === 'workspace' &&
            !isFavoriteStyle(style) &&
            !used.has(id)
          )
        })
        if (deletable.length > 0) {
          set((state) => {
            for (const id of deletable) {
              delete state.styles[id]
              noteStyleDeleted(id)
            }
          })
          deletable.forEach((id) => persistStyleDeletion(id))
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
        // A session held at v14 has no cyStyles table: an unused style has no
        // legacy row either, so the profile row would be its only copy
        // (review on #1083). It stays a favorite until the next start.
        if (!favorite && usesLegacyStyleTable()) {
          logStore.warn(
            `[${STORE_LABEL}]: Cannot remove style ${styleId} from favorites while the local database is held at an older version`,
          )
          return false
        }
        // In place: same content, same networks. Not undoable, and nothing
        // is marked modified: the flag is not part of any network's CX2.
        const { favorite: _was, ...plain } = style
        const next: SharedStyle = favorite
          ? { ...plain, favorite: true }
          : plain
        set((state) => {
          state.styles[styleId] = next
        })
        if (useSharedStyleStore.getState().styles[styleId] === next) {
          persistStyleWrite(styleId, () => moveFavoriteRow(next))
        }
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
        const reset = { ...style, visualStyle: original }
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
        // Clears cyweb-db only. Edited built-ins are browser-level, stored in
        // cyweb-profile-db (#1071), and stay there.
        set((state) => {
          state.styles = builtinRecord()
          state.bindings = {}
          state.visualStyles = {}
        })
        persist('all styles', clearSharedStylesFromDb)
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
