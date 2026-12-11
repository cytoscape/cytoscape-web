import { readProfileStyle, readProfileStyles } from '@/data/db/profileDb'
import { subscribeToProfileStyleChanges } from '@/data/db/profileStyleChannel'
import { setHydrating } from '@/data/hooks/stores/hydrationContext'
import {
  isBuiltinEdited,
  useSharedStyleStore,
} from '@/data/hooks/stores/SharedStyleStore'
import { logStore } from '@/debug'
import { IdType } from '@/models/IdType'
import { SharedStyle } from '@/models/VisualStyleModel'
import { isSameVisualStyle } from '@/models/VisualStyleModel/impl/sharedStyleImpl'

import { isCrossTabSyncReady, onCrossTabSyncReady } from './crossTabSyncGate'

/**
 * Applies another tab's edits of built-in styles (presets) to this tab
 * (#1071).
 *
 * Edited presets live in `cyweb-profile-db`, which has no change tracking, so
 * `SyncTabs`' dexie-observable listener never sees them. A peer announces each
 * write on `profileStyleChannel`; this reads the row again and applies it the
 * way a peer's `cyStyles` row is applied (`applyStoredStyle`): a row replaces
 * the preset and re-projects its networks, no row resets it. Nothing is
 * written back (`setHydrating`).
 *
 * Two gaps are covered:
 * - Before boot has read the stored styles (`isCrossTabSyncReady`), changes
 *   are held, by preset, and applied once it has.
 * - BroadcastChannel has no replay, so a tab frozen or discarded while a peer
 *   wrote misses the message. When the tab is shown again, every preset is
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
      stored = await readProfileStyle(styleId)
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
      logStore.warn('[profileStyleSync] Could not read the stored presets', e)
      return
    }
    if (stopped) {
      return
    }
    const byId = new Map(stored.map((style) => [style.id, style]))
    for (const local of Object.values(useSharedStyleStore.getState().styles)) {
      if (
        local.kind !== 'builtin' ||
        editedLocallySince(local.id, before[local.id])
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
