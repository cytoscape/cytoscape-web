import { getStoredStyle } from '@/data/db'
import { readProfileStyles } from '@/data/db/profileDb'
import { subscribeToProfileStyleChanges } from '@/data/db/profileStyleChannel'
import { setHydrating } from '@/data/hooks/stores/hydrationContext'
import {
  isBuiltinEdited,
  useSharedStyleStore,
} from '@/data/hooks/stores/SharedStyleStore'
import { logStore } from '@/debug'
import { IdType } from '@/models/IdType'
import { SharedStyle } from '@/models/VisualStyleModel'
import {
  isFavoriteStyle,
  isSameVisualStyle,
} from '@/models/VisualStyleModel/impl/sharedStyleImpl'

import { isCrossTabSyncReady, onCrossTabSyncReady } from './crossTabSyncGate'

/**
 * Applies another tab's changes to the styles kept in `cyweb-profile-db`:
 * edited built-ins (presets, #1071) and favorites (#1070).
 *
 * That database has no change tracking, so `SyncTabs`' dexie-observable
 * listener never sees them. A peer announces each write on
 * `profileStyleChannel`; this reads the style again wherever it is kept now
 * (`getStoredStyle`) and applies it the way a peer's `cyStyles` row is
 * applied (`applyStoredStyle`): a style replaces this tab's and re-projects
 * its networks; none resets a preset, or deletes a style (its networks move
 * to Minimal, as the peer's binding rows will). A favorite that stopped
 * being one is read back from `cyStyles`. Nothing is written back
 * (`setHydrating`).
 *
 * Two gaps are covered:
 * - Before boot has read the stored styles (`isCrossTabSyncReady`), changes
 *   are held, by style, and applied once it has.
 * - BroadcastChannel has no replay, so a tab frozen or discarded while a peer
 *   wrote misses the message. When the tab is shown again, every profile style is
 *   read again and any that differs is applied.
 *
 * Returns the function that stops it.
 */
export const startProfileStyleSync = (): (() => void) => {
  let stopped = false
  const pending = new Set<IdType>()

  /** This tab's entry for a preset; store state is immutable. */
  const entryOf = (styleId: IdType): SharedStyle | undefined => {
    const { styles } = useSharedStyleStore.getState()
    return Object.prototype.hasOwnProperty.call(styles, styleId)
      ? styles[styleId]
      : undefined
  }

  // Entries this sync applied itself, so a later check can tell them from
  // this tab's own edits.
  const applied = new WeakSet<SharedStyle>()

  /** Apply one preset's stored state: its row, or none (reset). */
  const apply = (styleId: IdType, stored: SharedStyle | undefined): void => {
    setHydrating(true)
    try {
      useSharedStyleStore.getState().applyStoredStyle(styleId, stored)
    } finally {
      setHydrating(false)
    }
    const entry = entryOf(styleId)
    if (entry !== undefined) {
      applied.add(entry)
    }
  }

  /**
   * Whether this tab has edited a preset since `before` was captured. Its
   * edit is newer than a row read meanwhile, and already written over that
   * row: applying the row would revert memory while the database keeps the
   * edit (review on #1077). An entry this sync applied is not an edit.
   */
  const editedLocallySince = (
    styleId: IdType,
    before: SharedStyle | undefined,
  ): boolean => {
    const now = entryOf(styleId)
    return now !== before && (now === undefined || !applied.has(now))
  }

  // Reads run one at a time, peer changes and catch-ups alike (review on
  // #1077): two reads of one preset in flight together could finish in either
  // order. Each read compares against the entry seen when its notification
  // arrived, so a local edit made while it waits in the queue still counts. A
  // notification for a preset whose read has not started joins that read and
  // moves its starting point forward: the read will see the newest row.
  // Every task catches its own errors, so the chain never rejects.
  let queue: Promise<void> = Promise.resolve()
  const waiting = new Map<IdType, SharedStyle | undefined>()
  const enqueue = (task: () => Promise<void>): void => {
    queue = queue.then(task)
  }

  const readAndApply = async (styleId: IdType): Promise<void> => {
    const before = waiting.get(styleId)
    waiting.delete(styleId)
    if (stopped) {
      return
    }
    let stored: SharedStyle | undefined
    try {
      // Strict: an unreadable profile must not reset an edited built-in
      stored = await getStoredStyle(styleId, { strict: true })
    } catch (e) {
      logStore.warn(
        `[profileStyleSync] Could not read the style ${styleId} another tab changed`,
        e,
      )
      return
    }
    if (!stopped && !editedLocallySince(styleId, before)) {
      apply(styleId, stored)
    }
  }

  const applyPeerChange = (styleId: IdType): void => {
    const queued = waiting.has(styleId)
    waiting.set(styleId, entryOf(styleId))
    if (!queued) {
      enqueue(() => readAndApply(styleId))
    }
  }

  const releasePending = (): void => {
    const ids = [...pending]
    pending.clear()
    ids.forEach(applyPeerChange)
  }

  /** Read every preset again and apply those that differ from memory. */
  const catchUp = async (
    before: Record<IdType, SharedStyle>,
  ): Promise<void> => {
    if (stopped) {
      return
    }
    let stored: SharedStyle[]
    try {
      stored = await readProfileStyles()
    } catch (e) {
      logStore.warn('[profileStyleSync] Could not read the profile styles', e)
      return
    }
    if (stopped) {
      return
    }
    const byId = new Map(stored.map((style) => [style.id, style]))
    const beforeOf = (styleId: IdType): SharedStyle | undefined =>
      Object.prototype.hasOwnProperty.call(before, styleId)
        ? before[styleId]
        : undefined
    const current = Object.values(useSharedStyleStore.getState().styles)

    // Presets: a row replaces the preset, no row resets an edited one
    for (const local of current) {
      if (
        local.kind !== 'builtin' ||
        editedLocallySince(local.id, beforeOf(local.id))
      ) {
        continue
      }
      const row = byId.get(local.id)
      if (row !== undefined) {
        if (!isSameVisualStyle(row.visualStyle, local.visualStyle)) {
          apply(local.id, row)
        }
      } else if (isBuiltinEdited(local)) {
        apply(local.id, undefined)
      }
    }

    // Favorites stored: added here, or updated when they differ (#1070)
    for (const row of stored) {
      if (
        !isFavoriteStyle(row) ||
        editedLocallySince(row.id, beforeOf(row.id))
      ) {
        continue
      }
      const local = entryOf(row.id)
      if (
        local === undefined ||
        !isFavoriteStyle(local) ||
        local.name !== row.name ||
        !isSameVisualStyle(row.visualStyle, local.visualStyle)
      ) {
        apply(row.id, row)
      }
    }

    // Favorites here that the profile no longer has: unmarked or deleted in
    // another tab. Read them where they are kept now.
    for (const local of current) {
      if (!isFavoriteStyle(local) || byId.has(local.id)) {
        continue
      }
      let now: SharedStyle | undefined
      try {
        now = await getStoredStyle(local.id, { strict: true })
      } catch (e) {
        logStore.warn(
          `[profileStyleSync] Could not read the style ${local.id}`,
          e,
        )
        continue
      }
      if (!stopped && !editedLocallySince(local.id, beforeOf(local.id))) {
        apply(local.id, now)
      }
    }
  }

  const unsubscribe = subscribeToProfileStyleChanges((styleId) => {
    if (isCrossTabSyncReady()) {
      applyPeerChange(styleId)
    } else {
      pending.add(styleId)
    }
  })
  const unsubscribeGate = onCrossTabSyncReady(releasePending)

  const onVisibilityChange = (): void => {
    if (document.visibilityState === 'visible' && isCrossTabSyncReady()) {
      const before = useSharedStyleStore.getState().styles
      enqueue(() => catchUp(before))
    }
  }
  document.addEventListener('visibilitychange', onVisibilityChange)

  return () => {
    stopped = true
    pending.clear()
    waiting.clear()
    unsubscribe()
    unsubscribeGate()
    document.removeEventListener('visibilitychange', onVisibilityChange)
  }
}
