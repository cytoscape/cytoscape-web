import { IdType } from '../../models/IdType'
import { PROFILE_DB_NAME } from './profileDb'

/**
 * Runs the writes of one style one at a time (review on #1083).
 *
 * A style's rows can live in two databases: `cyStyles` in `cyweb-db`, and
 * `cyweb-profile-db` for edited built-ins and favorites. Moving a favorite
 * writes one and deletes the other, and the two databases share no
 * transaction. Two writes of one style that overlap (Add to Favorites, then
 * Remove from Favorites, before the first finished; or a move in one tab and
 * a cleanup in another) can interleave and delete the row the other just
 * wrote, leaving the style stored nowhere.
 *
 * Holding this lock around every write of a style orders them. Where the
 * browser has Web Locks (`navigator.locks`), the lock is shared by every tab
 * of the origin and granted in request order; elsewhere (tests, older
 * browsers) a queue orders this tab's writes only.
 *
 * Known limit (review on #1083): Web Locks exist only in a secure context
 * (HTTPS, or localhost), while `BroadcastChannel` and IndexedDB do not need
 * one. On a plain-HTTP origin other than localhost (a dev server reached by
 * LAN IP, say), tabs still sync but this lock orders one tab's writes only,
 * so the cross-tab races it prevents remain possible there. Deployments are
 * served over HTTPS. A cross-tab lease in IndexedDB was considered and
 * rejected as too fragile for that case.
 *
 * Named per profile database, so the editor, the manual and the embed never
 * wait on each other.
 */
export const STYLE_LOCK_PREFIX = `${PROFILE_DB_NAME}:style-write:`

interface LockManagerLike {
  request: <T>(name: string, callback: () => Promise<T>) => Promise<T>
}

const lockManager = (): LockManagerLike | undefined => {
  const locks: unknown =
    typeof navigator === 'undefined'
      ? undefined
      : (navigator as { locks?: unknown }).locks
  return typeof locks === 'object' &&
    locks !== null &&
    typeof (locks as { request?: unknown }).request === 'function'
    ? (locks as LockManagerLike)
    : undefined
}

/**
 * Wait for every write to settle, then reject with the first failure, if
 * any. Unlike `Promise.all`, a quick failure cannot end a locked write while
 * another of its branches is still writing (review on #1083).
 */
export const settleAll = async (
  writes: readonly Promise<unknown>[],
): Promise<void> => {
  const results = await Promise.allSettled(writes)
  const failed = results.find(
    (result): result is PromiseRejectedResult => result.status === 'rejected',
  )
  if (failed !== undefined) {
    throw failed.reason
  }
}

/** This tab's queue per style, where Web Locks are missing. */
const queues = new Map<IdType, Promise<unknown>>()

/**
 * Run `write` once every earlier write of the same style has finished, and
 * return its result. A failed write rejects its own promise only: later
 * writes still run.
 */
export const withStyleWriteLock = <T>(
  styleId: IdType,
  write: () => Promise<T>,
): Promise<T> => {
  const locks = lockManager()
  if (locks !== undefined) {
    return locks.request(`${STYLE_LOCK_PREFIX}${styleId}`, write)
  }
  const previous = queues.get(styleId) ?? Promise.resolve()
  const next = previous.then(write, write)
  // What the next write waits for: this one settled, whatever its outcome
  const settled = next.then(
    () => undefined,
    () => undefined,
  )
  queues.set(styleId, settled)
  void settled.then(() => {
    if (queues.get(styleId) === settled) {
      queues.delete(styleId)
    }
  })
  return next
}
