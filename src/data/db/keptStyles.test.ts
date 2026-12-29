import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { logDb } from '../../debug'
import {
  FALLBACK_STYLE_ID,
  SharedStyle,
  VisualPropertyName,
} from '../../models/VisualStyleModel'
import { getBuiltinStyle } from '../../models/VisualStyleModel/impl/sharedStyleImpl'
import * as VisualStyleImpl from '../../models/VisualStyleModel/impl/visualStyleImpl'
import * as dbModule from './index'
import {
  closeDb,
  DB_NAME,
  deleteDb,
  getAllSharedStylesFromDb,
  getDb,
  initializeDb,
  keepAppTablesThisSession,
  putSharedStyleToDb,
} from './index'
import {
  deleteDbKeepingStyles,
  getKeptStyles,
  restoreKeptStyles,
} from './keptStyles'
import * as profileDb from './profileDb'
import { deleteProfileDb, readKeptStyles, saveKeptStyles } from './profileDb'
import { DEFAULT_STYLE_DEPENDENCIES } from '@/models/VisualStyleModel/impl/styleDependenciesImpl'

const BG = VisualPropertyName.NodeBackgroundColor

const minimal = getBuiltinStyle(FALLBACK_STYLE_ID)!
const colored = (color: string) =>
  VisualStyleImpl.setDefault(minimal.visualStyle, BG, color)

const editedPreset = (color = '#123456'): SharedStyle => ({
  ...minimal,
  visualStyle: colored(color),
})
const workspaceStyle = (
  id: string,
  extra: Partial<SharedStyle> = {},
): SharedStyle => ({
  id,
  name: id,
  kind: 'workspace',
  dependencies: DEFAULT_STYLE_DEPENDENCIES,
  visualStyle: colored('#FF0000'),
  createdAt: 1,
  ...extra,
})
const favorite = (id: string, extra: Partial<SharedStyle> = {}) =>
  workspaceStyle(id, { favorite: true, ...extra })

const ids = (styles: readonly SharedStyle[]): string[] =>
  styles.map((style) => style.id).sort()
const storedIds = async () => ids(await getAllSharedStylesFromDb())
const copyIds = async () => ids(await readKeptStyles())

beforeEach(async () => {
  await deleteDb()
  await initializeDb()
  await deleteProfileDb()
})

afterEach(async () => {
  vi.restoreAllMocks()
  await deleteProfileDb()
})

describe('deleteDbKeepingStyles', () => {
  // #1072: the changes to presets belong to the workspace, like a session of
  // Cytoscape Desktop
  it('keeps the favorites and deletes every other style, edited presets included', async () => {
    await putSharedStyleToDb(editedPreset())
    await putSharedStyleToDb(favorite('fav', { name: 'My favorite' }))
    await putSharedStyleToDb(workspaceStyle('plain'))

    expect(await deleteDbKeepingStyles()).toBe('deleted')

    const stored = await getAllSharedStylesFromDb()
    expect(ids(stored)).toEqual(['fav'])
    expect(stored[0].name).toBe('My favorite')
    expect(stored[0].favorite).toBe(true)
    // The safety copy has done its job
    expect(await copyIds()).toEqual([])
  })

  // #1072: such a favorite is saved with the new workspace only once used
  it('marks the favorites as carried over from another workspace', async () => {
    await putSharedStyleToDb(favorite('fav'))

    await deleteDbKeepingStyles()

    const [stored] = await getAllSharedStylesFromDb()
    expect(stored.carriedOver).toBe(true)
  })

  it('leaves favorites unmarked when nothing was deleted', async () => {
    await putSharedStyleToDb(favorite('fav'))
    vi.spyOn(dbModule, 'deleteDb').mockResolvedValue('delete-failed')

    await deleteDbKeepingStyles()

    const [stored] = await getAllSharedStylesFromDb()
    expect('carriedOver' in stored).toBe(false)
  })

  it('deletes everything else in the database', async () => {
    const db = await getDb()
    await db.summaries.put({ externalId: 'net-1' } as never)
    await putSharedStyleToDb(favorite('fav'))

    await deleteDbKeepingStyles()

    expect(await (await getDb()).summaries.count()).toBe(0)
  })

  it('does not need the profile database when there is nothing to keep', async () => {
    await putSharedStyleToDb(workspaceStyle('plain'))
    const save = vi.spyOn(profileDb, 'saveKeptStyles')

    expect(await deleteDbKeepingStyles()).toBe('deleted')

    expect(save).not.toHaveBeenCalled()
    expect(await storedIds()).toEqual([])
  })

  // Such a session keeps its edited presets in the copy all along (persistStyle
  // in SharedStyleStore), since it has no table for them (review on #1106)
  it('drops the presets a session held at v14 edited', async () => {
    await saveKeptStyles([editedPreset()])
    await closeDb()
    await Dexie.delete(DB_NAME)
    await keepAppTablesThisSession(true)
    try {
      await initializeDb()

      expect(await deleteDbKeepingStyles()).toBe('deleted')

      expect(await copyIds()).toEqual([])
    } finally {
      await keepAppTablesThisSession(false)
    }
    await restoreKeptStyles()
    expect(await storedIds()).toEqual([])
  }, 5000)

  it('leaves those presets alone when nothing was deleted', async () => {
    await saveKeptStyles([editedPreset()])
    vi.spyOn(dbModule, 'deleteDb').mockResolvedValue('delete-failed')

    await deleteDbKeepingStyles()

    expect(await copyIds()).toEqual([FALLBACK_STYLE_ID])
  })

  // Review on #1144: with the database gone, the next start would put the old
  // changes into the workspace just opened
  it('deletes nothing when their copy cannot be removed', async () => {
    vi.spyOn(logDb, 'error').mockImplementation(() => {})
    await putSharedStyleToDb(favorite('fav'))
    await putSharedStyleToDb(workspaceStyle('plain'))
    await saveKeptStyles([editedPreset()])
    const remove = vi
      .spyOn(profileDb, 'deleteKeptStyles')
      .mockRejectedValue(new Error('no'))

    await expect(deleteDbKeepingStyles()).rejects.toThrow(/built-in styles/)

    expect(await storedIds()).toEqual(['fav', 'plain'])
    expect(await copyIds()).toEqual([FALLBACK_STYLE_ID])
    remove.mockRestore()

    // The next start finds the workspace, and the changes made in it
    await restoreKeptStyles()
    expect(await storedIds()).toEqual(
      ['fav', FALLBACK_STYLE_ID, 'plain'].sort(),
    )
  })

  it('has no old changes to put back, even if the tab stops after the delete', async () => {
    await saveKeptStyles([editedPreset()])
    const realDeleteDb = deleteDb
    let copyAfterDelete: string[] = []
    vi.spyOn(dbModule, 'deleteDb').mockImplementation(async () => {
      const outcome = await realDeleteDb()
      copyAfterDelete = await copyIds()
      return outcome
    })

    await deleteDbKeepingStyles()

    expect(copyAfterDelete).toEqual([])
    await restoreKeptStyles()
    expect(await storedIds()).toEqual([])
  })

  it('leaves those presets alone when the favorites cannot be copied', async () => {
    vi.spyOn(logDb, 'error').mockImplementation(() => {})
    await saveKeptStyles([editedPreset()])
    await putSharedStyleToDb(favorite('fav'))
    vi.spyOn(profileDb, 'saveKeptStyles').mockRejectedValueOnce(
      new Error('full'),
    )

    await expect(deleteDbKeepingStyles()).rejects.toThrow(/favorite styles/)

    expect(await copyIds()).toEqual([FALLBACK_STYLE_ID])
  })

  it('deletes nothing when the copy cannot be saved', async () => {
    await putSharedStyleToDb(favorite('fav'))
    await putSharedStyleToDb(workspaceStyle('plain'))
    vi.spyOn(profileDb, 'saveKeptStyles').mockRejectedValue(new Error('full'))

    await expect(deleteDbKeepingStyles()).rejects.toThrow(/favorite styles/)

    expect(await storedIds()).toEqual(['fav', 'plain'])
  })

  // Part of a copy would bring back a style the user deletes later
  it('leaves no part of a copy that cannot be saved whole', async () => {
    const unusable = { ...favorite('bad'), id: undefined as unknown as string }

    await expect(saveKeptStyles([favorite('fav'), unusable])).rejects.toThrow()

    expect(await copyIds()).toEqual([])
  })

  it('discards the copy when nothing was deleted', async () => {
    await putSharedStyleToDb(favorite('fav'))
    vi.spyOn(dbModule, 'deleteDb').mockResolvedValue('delete-failed')

    expect(await deleteDbKeepingStyles()).toBe('delete-failed')

    // Left behind, it would bring the style back after the user deletes it
    expect(await copyIds()).toEqual([])
    expect(await storedIds()).toEqual(['fav'])
  })

  it.each(['delete-blocked', 'reopen-failed'] as const)(
    'leaves the copy for the next start after %s',
    async (outcome) => {
      await putSharedStyleToDb(favorite('fav'))
      vi.spyOn(dbModule, 'deleteDb').mockResolvedValue(outcome)

      expect(await deleteDbKeepingStyles()).toBe(outcome)

      expect(await copyIds()).toEqual(['fav'])
    },
  )

  it('leaves the copy for the next start when the styles cannot be put back', async () => {
    await putSharedStyleToDb(favorite('fav'))
    vi.spyOn(logDb, 'error').mockImplementation(() => {})
    const add = vi
      .spyOn(dbModule, 'addMissingSharedStylesToDb')
      .mockRejectedValueOnce(new Error('full'))

    expect(await deleteDbKeepingStyles()).toBe('deleted')
    expect(await storedIds()).toEqual([])
    expect(await copyIds()).toEqual(['fav'])

    add.mockRestore()
    await restoreKeptStyles()
    expect(await storedIds()).toEqual(['fav'])
    expect(await copyIds()).toEqual([])
  })
})

// Review on #1144: an earlier start could not put the copy back, so it holds
// the only content of a favorite
describe('a favorite that is only in the copy', () => {
  beforeEach(async () => {
    await saveKeptStyles([favorite('waiting')])
  })

  it('is carried over like the stored ones', async () => {
    await putSharedStyleToDb(favorite('fav'))

    expect(await deleteDbKeepingStyles()).toBe('deleted')

    const stored = await getAllSharedStylesFromDb()
    expect(ids(stored)).toEqual(['fav', 'waiting'])
    expect(stored.map((style) => style.carriedOver)).toEqual([true, true])
    expect(await copyIds()).toEqual([])
  })

  it('stays there as it was when nothing was deleted', async () => {
    await putSharedStyleToDb(favorite('fav'))
    vi.spyOn(dbModule, 'deleteDb').mockResolvedValue('delete-failed')

    await deleteDbKeepingStyles()

    expect(await readKeptStyles()).toEqual([favorite('waiting')])
  })

  it('loses to the stored version', async () => {
    await putSharedStyleToDb(favorite('waiting', { name: 'Renamed' }))

    await deleteDbKeepingStyles()

    const names = (await getAllSharedStylesFromDb()).map((s) => s.name)
    expect(names).toEqual(['Renamed'])
  })

  it('stops the delete when the copy cannot be read', async () => {
    vi.spyOn(logDb, 'error').mockImplementation(() => {})
    await putSharedStyleToDb(workspaceStyle('plain'))
    vi.spyOn(profileDb, 'readKeptStyles').mockRejectedValue(new Error('no'))

    await expect(deleteDbKeepingStyles()).rejects.toThrow(/favorite styles/)

    expect(await storedIds()).toEqual(['plain'])
  })

  // An incoming style could take its id, and the next start would drop the copy
  it('is not reported as missing when the copy cannot be read', async () => {
    vi.spyOn(profileDb, 'readKeptStyles').mockRejectedValue(new Error('no'))

    await expect(getKeptStyles()).rejects.toThrow('no')
  })
})

// jsdom has no Web Locks: the least of them this needs, one holder at a time
const stubLocks = () => {
  let last: Promise<unknown> = Promise.resolve()
  const request = vi.fn((_name: string, callback: () => Promise<unknown>) => {
    const result = last.then(callback)
    last = result.catch(() => undefined)
    return result
  })
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request },
  })
  return request
}

// Review on #1106: a tab starting now finds the copy, and the styles still
// stored in the database about to be deleted
describe('a tab that starts while another opens a workspace', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'locks')
  })

  it('leaves the copy alone until the styles are back', async () => {
    stubLocks()
    await putSharedStyleToDb(favorite('fav'))
    const realDeleteDb = deleteDb
    let starting: Promise<void> | undefined
    let copyBeforeDelete: string[] = []
    let copyAfterDelete: string[] = []
    vi.spyOn(dbModule, 'deleteDb').mockImplementation(async () => {
      starting = restoreKeptStyles()
      // Long enough for a start that does not wait
      await new Promise((resolve) => setTimeout(resolve, 50))
      copyBeforeDelete = await copyIds()
      const outcome = await realDeleteDb()
      copyAfterDelete = await copyIds()
      return outcome
    })

    await deleteDbKeepingStyles()
    await starting

    expect(copyBeforeDelete).toEqual(['fav'])
    expect(copyAfterDelete).toEqual(['fav'])
    expect(await storedIds()).toEqual(['fav'])
    expect(await copyIds()).toEqual([])
  })

  // The lock is free again while the delete is still queued. What protects the
  // copy then: the delete closed the starting tab's connection, so its put-back
  // fails, and a failed put-back leaves the copy.
  it('keeps the copy when the delete is blocked, until the database is gone', async () => {
    stubLocks()
    vi.spyOn(logDb, 'error').mockImplementation(() => {})
    await putSharedStyleToDb(favorite('fav'))
    // The starting tab: its own modules, so its own database connections
    vi.resetModules()
    const tabDb = await import('./index')
    const tabKeptStyles = await import('./keptStyles')
    await tabDb.initializeDb()
    expect(tabDb).not.toBe(dbModule)
    // A third tab that does not let go of the database
    const blocker = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const realDeleteDb = deleteDb
    let starting: Promise<void> | undefined
    vi.spyOn(dbModule, 'deleteDb').mockImplementation(() => {
      starting = tabKeptStyles.restoreKeptStyles()
      return realDeleteDb({ timeoutMs: 50 })
    })

    try {
      expect(await deleteDbKeepingStyles()).toBe('delete-blocked')
      await starting
      expect(await copyIds()).toEqual(['fav'])
    } finally {
      blocker.close()
    }

    // The queued delete runs; the next start finds an empty database
    await initializeDb()
    expect(await storedIds()).toEqual([])
    await restoreKeptStyles()
    expect(await storedIds()).toEqual(['fav'])
    expect(await copyIds()).toEqual([])
  })

  it('does not wait for a lock when there is no copy', async () => {
    const request = stubLocks()

    await restoreKeptStyles()

    expect(request).not.toHaveBeenCalled()
  })
})

describe('restoreKeptStyles', () => {
  // The tab closed between the delete and the restore
  it('puts back what an interrupted Open Workspace left', async () => {
    await saveKeptStyles([favorite('fav'), editedPreset()])

    await restoreKeptStyles()

    expect(await storedIds()).toEqual(['fav', FALLBACK_STYLE_ID])
    expect(await copyIds()).toEqual([])
  })

  it('keeps the stored style over the copy', async () => {
    await putSharedStyleToDb(favorite('fav', { name: 'Renamed' }))
    await saveKeptStyles([favorite('fav', { name: 'Old name' })])

    await restoreKeptStyles()

    expect((await getAllSharedStylesFromDb()).map((s) => s.name)).toEqual([
      'Renamed',
    ])
    expect(await copyIds()).toEqual([])
  })

  it('never fails, and keeps the copy, when the styles cannot be written', async () => {
    vi.spyOn(logDb, 'error').mockImplementation(() => {})
    await saveKeptStyles([favorite('fav')])
    vi.spyOn(dbModule, 'addMissingSharedStylesToDb').mockRejectedValue(
      new Error('full'),
    )

    await expect(restoreKeptStyles()).resolves.toBeUndefined()

    expect(await copyIds()).toEqual(['fav'])
  })

  it('never fails when the profile database cannot be read', async () => {
    vi.spyOn(logDb, 'error').mockImplementation(() => {})
    vi.spyOn(profileDb, 'readKeptStyles').mockRejectedValue(new Error('no'))

    await expect(restoreKeptStyles()).resolves.toBeUndefined()
  })
})
