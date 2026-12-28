/**
 * Favorite styles across Open Workspace from NDEx (#705, #1070).
 *
 * Every style is a `cyStyles` row in `cyweb-db`, which Open Workspace deletes
 * whole. The favorites belong to the user and not to the workspace, so they are
 * carried across the delete. Edited presets are not (#1072): their changes are
 * saved with the workspace, and another one starts from the originals, like a
 * session of Cytoscape Desktop.
 *
 * 1. copied to the profile database, which the delete does not touch
 * 2. `cyweb-db` is deleted
 * 3. put back, and the copy removed
 *
 * The copy is only for a tab that stops between 2 and 3 (and for presets edited
 * in a session held at v14, which has no table for them). It is empty at any
 * other time, and the next start finishes the job ({@link restoreKeptStyles},
 * called by `SharedStyleStore.hydrate()`). Other tabs have closed their
 * connections by then (`announceDatabaseReset`), so nothing writes a style
 * while it is carried. A tab that starts in the meantime has not heard the
 * announcement: it waits for step 3 before it touches the copy
 * ({@link withCopyLock}).
 */
import { logDb } from '../../debug'
import { SharedStyle } from '../../models/VisualStyleModel'
import { isFavoriteStyle } from '../../models/VisualStyleModel/impl/sharedStyleImpl'
import {
  addMissingSharedStylesToDb,
  DB_NAME,
  deleteDb,
  type DeleteDbOutcome,
  getAllSharedStylesFromDb,
  usesLegacyStyleTable,
} from './index'
import { deleteKeptStyles, readKeptStyles, saveKeptStyles } from './profileDb'

/**
 * Run `task` while no other tab is using the copy. The browser releases the
 * lock when the tab holding it closes or crashes, which is when the copy is
 * needed. Without Web Locks (a page not served over HTTPS) it just runs.
 */
const withCopyLock = async <T>(task: () => Promise<T>): Promise<T> => {
  const locks = navigator.locks as LockManager | undefined
  return locks === undefined
    ? task()
    : locks.request(`${DB_NAME}-kept-styles`, task)
}

const discardCopy = async (styles: readonly SharedStyle[]): Promise<void> => {
  try {
    await deleteKeptStyles(styles.map((style) => style.id))
  } catch (e) {
    // The next start finds it, and adds only what is not stored
    logDb.warn('[keptStyles] Could not remove the copy of the styles', e)
  }
}

/**
 * Drop the presets a session held at v14 edited: having no table for them, it
 * keeps them where the copy is, and the next start would put them back into the
 * workspace being opened. Rejects when they cannot be removed.
 */
const removePresetCopies = async (
  presets: readonly SharedStyle[],
): Promise<void> => {
  if (presets.length === 0) return
  try {
    await deleteKeptStyles(presets.map((style) => style.id))
  } catch (e) {
    logDb.error('[keptStyles] Could not remove the edited presets', e)
    throw new Error(
      'your changes to the built-in styles could not be removed from this browser, and would show up in the workspace. Reload Cytoscape Web and try again.',
    )
  }
}

/** Undo {@link removePresetCopies}: the workspace was not opened. Never throws. */
const returnPresetCopies = async (
  presets: readonly SharedStyle[],
): Promise<void> => {
  if (presets.length === 0) return
  try {
    await saveKeptStyles(presets)
  } catch (e) {
    logDb.error('[keptStyles] Could not return the edited presets', e)
  }
}

/** Put styles back where they are missing, then drop their copy. Never throws. */
const putBack = async (styles: readonly SharedStyle[]): Promise<void> => {
  try {
    await addMissingSharedStylesToDb(styles)
  } catch (e) {
    logDb.error(
      `[keptStyles] Could not put back ${styles.length} style(s); the next start tries again`,
      e,
    )
    return
  }
  await discardCopy(styles)
}

/**
 * `deleteDb()` that keeps the favorite styles. Edited presets go back to the
 * originals. The caller has already asked the other tabs to let go of the
 * database.
 *
 * Rejects, with nothing deleted, when they cannot be read or copied first, or
 * when old changes to presets cannot be removed from the copy.
 */
export const deleteDbKeepingStyles = (): Promise<DeleteDbOutcome> =>
  withCopyLock(carryStylesAcrossDelete)

const couldNotKeep = (cause: unknown): Error => {
  logDb.error('[keptStyles] Could not copy the styles to keep', cause)
  return new Error(
    'your favorite styles could not be saved in this browser, and opening a workspace would delete them. Reload Cytoscape Web and try again.',
  )
}

const carryStylesAcrossDelete = async (): Promise<DeleteDbOutcome> => {
  let stored: SharedStyle[]
  // Favorites an earlier start could not put back: the copy has their only
  // content
  let waiting: SharedStyle[]
  let presets: SharedStyle[]
  try {
    stored = await getAllSharedStylesFromDb()
    const storedIds = new Set(stored.map((style) => style.id))
    const copied = await readKeptStyles()
    waiting = copied.filter(
      (style) => isFavoriteStyle(style) && !storedIds.has(style.id),
    )
    presets = copied.filter((style) => style.kind === 'builtin')
  } catch (e) {
    throw couldNotKeep(e)
  }

  // Before the delete: after it, a failure could no longer stop anything, and
  // neither could a tab that closes (review on #1144)
  await removePresetCopies(presets)

  let kept: SharedStyle[]
  try {
    // The workspace being opened is another one: a favorite is saved with it
    // only once one of its networks uses it (#1072). Marked on the copy, so an
    // interrupted open puts it back marked, and a failed one marks nothing.
    kept = [...stored.filter(isFavoriteStyle), ...waiting].map((style) => ({
      ...style,
      carriedOver: true,
    }))
    if (kept.length > 0) {
      await saveKeptStyles(kept)
    }
  } catch (e) {
    await returnPresetCopies(presets)
    throw couldNotKeep(e)
  }

  const outcome = await deleteDb()
  if (outcome !== 'deleted') {
    await returnPresetCopies(presets)
  }
  if (kept.length === 0) {
    return outcome
  }
  if (outcome === 'deleted') {
    await putBack(kept)
  } else if (outcome === 'delete-failed') {
    // The database is intact and in use. A copy left behind would bring back
    // a style the user deletes before the next start.
    const waitingIds = new Set(waiting.map((style) => style.id))
    await discardCopy(kept.filter((style) => !waitingIds.has(style.id)))
    await saveKeptStyles(waiting).catch((e: unknown) => {
      // Still in the copy, only marked as carried over
      logDb.warn('[keptStyles] Could not undo the marks on the copy', e)
    })
  }
  // 'delete-blocked' and 'reopen-failed': the database is gone, or may still
  // go at any moment, so the copy stays for the next start.
  return outcome
}

/**
 * The favorites kept across the delete, for the styles of the workspace being
 * opened to join (#1072): the ones put back, and any still only in the copy
 * because putting them back failed. The next start puts those back, so their
 * ids and names are taken too. Rejects when the copy cannot be read: a style of
 * the workspace could then take the id of a favorite, whose copy the next start
 * would drop.
 */
export const getKeptStyles = async (): Promise<SharedStyle[]> => {
  const stored = await getAllSharedStylesFromDb()
  const storedIds = new Set(stored.map((style) => style.id))
  const waiting = await readKeptStyles()
  return [...stored, ...waiting.filter((style) => !storedIds.has(style.id))]
}

/**
 * Finish an Open Workspace that stopped after deleting the database: put the
 * copied styles back. A style already stored wins over its copy. Does nothing
 * when there is no copy. Never throws; after a failure the copy stays and the
 * next start tries again.
 */
export const restoreKeptStyles = async (): Promise<void> => {
  if (usesLegacyStyleTable()) {
    // Held at v14, with no table to put them in
    return
  }
  try {
    // Nearly every start: nothing to put back, so no lock to wait for
    if ((await readKeptStyles()).length === 0) {
      return
    }
    await withCopyLock(async () => {
      // Again: the tab that held the lock may have put them back
      const styles = await readKeptStyles()
      if (styles.length > 0) {
        logDb.info(`[keptStyles] Putting back ${styles.length} style(s)`)
        await putBack(styles)
      }
    })
  } catch (e) {
    logDb.error('[keptStyles] Could not read the copy of the styles', e)
  }
}
