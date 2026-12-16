/**
 * Favorite styles and edited presets across Open Workspace from NDEx (#705,
 * #1070, #1071).
 *
 * Every style is a `cyStyles` row in `cyweb-db`, which Open Workspace deletes
 * whole. The ones that belong to the user and not to the workspace
 * (`isKeptStyle`) are carried across the delete:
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
import { isKeptStyle } from '../../models/VisualStyleModel/impl/sharedStyleImpl'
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
 * `deleteDb()` that keeps the favorite styles and the edited presets. The
 * caller has already asked the other tabs to let go of the database.
 *
 * Rejects, with nothing deleted, when they cannot be read or copied first.
 */
export const deleteDbKeepingStyles = (): Promise<DeleteDbOutcome> =>
  withCopyLock(carryStylesAcrossDelete)

const carryStylesAcrossDelete = async (): Promise<DeleteDbOutcome> => {
  let kept: SharedStyle[]
  try {
    kept = (await getAllSharedStylesFromDb()).filter(isKeptStyle)
    if (kept.length > 0) {
      await saveKeptStyles(kept)
    }
  } catch (e) {
    logDb.error('[keptStyles] Could not copy the styles to keep', e)
    throw new Error(
      'your favorite styles and edited presets could not be saved in this browser, and opening a workspace would delete them. Reload Cytoscape Web and try again.',
    )
  }

  const outcome = await deleteDb()
  if (kept.length === 0) {
    return outcome
  }
  if (outcome === 'deleted') {
    await putBack(kept)
  } else if (outcome === 'delete-failed') {
    // The database is intact and in use. A copy left behind would bring back
    // a style the user deletes before the next start.
    await discardCopy(kept)
  }
  // 'delete-blocked' and 'reopen-failed': the database is gone, or may still
  // go at any moment, so the copy stays for the next start.
  return outcome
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
