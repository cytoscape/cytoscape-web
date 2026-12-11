import { act } from '@testing-library/react'
import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  closeDb,
  DB_NAME,
  deleteDb,
  getAllSharedStylesFromDb,
  getAllStyleBindingsFromDb,
  getDb,
  getNetworkStyleFromDb,
  getSharedStyleFromDb,
  getStoredStyle,
  getStyleBindingFromDb,
  initializeDb,
  keepAppTablesThisSession,
  putSharedStyleToDb,
  putStyleBindingToDb,
  repairStyleBindingInDb,
} from '../../db'
import {
  FALLBACK_STYLE_ID,
  IncomingStyle,
  SharedStyle,
  VisualPropertyName,
  VisualStyle,
} from '../../../models/VisualStyleModel'
import { createBuiltinStyles } from '../../../models/VisualStyleModel/impl/sharedStyleImpl'
import { createVisualStyle } from '../../../models/VisualStyleModel/impl/visualStyleFnImpl'
import * as VisualStyleImpl from '../../../models/VisualStyleModel/impl/visualStyleImpl'
import {
  deleteProfileDb,
  deleteProfileStyle,
  putProfileStyle,
  readProfileStyle,
  readProfileStyles,
} from '../../db/profileDb'
import { announceProfileStyleChange } from '../../db/profileStyleChannel'
import { sharedStyleToRow } from '../../db/serialization/sharedStyleRows'
import { withStyleWriteLock } from '../../db/styleWriteLock'
import { setHydrating } from './hydrationContext'
import { useSharedStyleStore } from './SharedStyleStore'

// Pass-through, so a test can make a profile read fail
vi.mock(import('../../db/profileDb'), async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    readProfileStyles: vi.fn(actual.readProfileStyles),
    readProfileStyle: vi.fn(actual.readProfileStyle),
    deleteProfileStyle: vi.fn(actual.deleteProfileStyle),
  }
})
vi.mock(import('../../db/profileStyleChannel'), async (importOriginal) => ({
  ...(await importOriginal()),
  announceProfileStyleChange: vi.fn(),
}))

const BG = VisualPropertyName.NodeBackgroundColor

const red = (): VisualStyle =>
  VisualStyleImpl.setDefault(createVisualStyle(), BG, '#FF0000')

const fromCx2 = (
  visualStyle: VisualStyle,
  extra: Partial<IncomingStyle> = {},
): IncomingStyle => ({ visualStyle, fromCx2: true, ...extra })

/** The store as a freshly loaded page has it: built-ins, nothing read yet. */
const resetStore = (): void => {
  useSharedStyleStore.setState({
    styles: Object.fromEntries(createBuiltinStyles().map((s) => [s.id, s])),
    bindings: {},
    visualStyles: {},
    initialized: false,
  })
}

const store = () => useSharedStyleStore.getState()

/** Writes are fire-and-forget; wait until the database shows the result. */
const eventually = (assertion: () => Promise<void>) =>
  vi.waitFor(assertion, { timeout: 2000, interval: 10 })

describe('SharedStyleStore persistence', () => {
  beforeEach(async () => {
    await deleteDb()
    await deleteProfileDb()
    vi.mocked(announceProfileStyleChange).mockClear()
    ;(window as any).debug = {}
    await initializeDb()
    resetStore()
  })

  afterEach(async () => {
    await closeDb()
  })

  // A session held at v14 has no shared-style tables: a network's style goes
  // to its legacy row, which that session reads and the v17 upgrade migrates
  it('writes a network style to its legacy row in a session held at v14', async () => {
    await deleteDb()
    await closeDb()
    await Dexie.delete(DB_NAME)
    await keepAppTablesThisSession(true)
    try {
      await initializeDb()
      let styleId: string | undefined
      act(() => {
        styleId = store().bindNetworkStyle(
          'net-1',
          fromCx2(red(), { name: 'Red' }),
        )
        store().setBypass('net-1', BG, ['n1'], '#00FF00')
      })
      await eventually(async () => {
        const { visualStyle, visualStyleSet } =
          await getNetworkStyleFromDb('net-1')
        expect(visualStyleSet?.activeStyleId).toBe(styleId)
        expect(visualStyle[BG].defaultValue).toBe('#FF0000')
        expect(visualStyle[BG].bypassMap.get('n1')).toBe('#00FF00')
      })
      act(() => {
        store().setDefault('net-1', BG, '#123456')
      })
      await eventually(async () => {
        const { visualStyle } = await getNetworkStyleFromDb('net-1')
        expect(visualStyle[BG].defaultValue).toBe('#123456')
      })
    } finally {
      await closeDb()
      await keepAppTablesThisSession(false)
    }
  }, 5000)

  // The profile database is separate from cyweb-db, so a held session still
  // stores an edited built-in there; the legacy row keeps the network's look
  // if that write fails.
  it('writes an edited built-in to the profile and the legacy row in a session held at v14', async () => {
    await deleteDb()
    await closeDb()
    await Dexie.delete(DB_NAME)
    await keepAppTablesThisSession(true)
    try {
      await initializeDb()
      act(() => {
        store().bindNetworkStyle('net-1')
        store().setDefault('net-1', BG, '#123456')
      })
      await eventually(async () => {
        const stored = await readProfileStyle(FALLBACK_STYLE_ID)
        expect(stored?.visualStyle[BG].defaultValue).toBe('#123456')
        const { visualStyle } = await getNetworkStyleFromDb('net-1')
        expect(visualStyle[BG].defaultValue).toBe('#123456')
      })
    } finally {
      await closeDb()
      await keepAppTablesThisSession(false)
    }
  }, 5000)

  // Review on #1083: a session held at v14 has no cyStyles table, and an
  // unused style has no legacy row, so removing it from favorites would
  // delete its only copy
  it('refuses Remove from Favorites in a session held at v14', async () => {
    await deleteDb()
    await closeDb()
    await Dexie.delete(DB_NAME)
    await keepAppTablesThisSession(true)
    try {
      await initializeDb()
      let id = ''
      act(() => {
        id = store().createStyle('Mine', red())
        store().setFavorite(id, true)
      })
      await eventually(async () => {
        expect((await readProfileStyle(id))?.favorite).toBe(true)
      })
      let removed = true
      act(() => {
        removed = store().setFavorite(id, false)
      })
      expect(removed).toBe(false)
      expect(store().styles[id].favorite).toBe(true)
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect((await readProfileStyle(id))?.favorite).toBe(true)
    } finally {
      await closeDb()
      await keepAppTablesThisSession(false)
    }
  }, 5000)

  it('writes new styles and bindings through', async () => {
    let styleId: string | undefined
    act(() => {
      styleId = store().bindNetworkStyle(
        'net-1',
        fromCx2(red(), { name: 'Red' }),
      )
      store().setBypass('net-1', BG, ['n1'], '#00FF00')
    })
    await eventually(async () => {
      expect((await getSharedStyleFromDb(styleId!))?.name).toBe('Red')
      const binding = await getStyleBindingFromDb('net-1')
      expect(binding?.styleId).toBe(styleId)
      expect(binding?.bypasses[BG]?.get('n1')).toBe('#00FF00')
    })
  })

  it('writes an edited shared style once, not per network', async () => {
    let styleId = ''
    act(() => {
      styleId = store().createStyle('Shared', red())
      store().bindNetworkStyle('a')
      store().bindNetworkStyle('b')
      store().assignStyle('a', styleId)
      store().assignStyle('b', styleId)
      store().setDefault('a', BG, '#123456')
    })
    await eventually(async () => {
      const stored = await getSharedStyleFromDb(styleId)
      expect(stored?.visualStyle[BG].defaultValue).toBe('#123456')
    })
    expect(await getAllSharedStylesFromDb()).toHaveLength(1)
  })

  // #1071: an edited built-in belongs to the browser, so it is stored in
  // cyweb-profile-db, which Open Workspace from NDEx does not delete
  it('stores a built-in in the profile database only while it is edited', async () => {
    act(() => {
      store().bindNetworkStyle('a')
      store().setDefault('a', BG, '#123456')
    })
    await eventually(async () => {
      const stored = await readProfileStyle(FALLBACK_STYLE_ID)
      expect(stored?.visualStyle[BG].defaultValue).toBe('#123456')
    })
    expect(await getSharedStyleFromDb(FALLBACK_STYLE_ID)).toBeUndefined()
    act(() => {
      store().resetBuiltinStyle(FALLBACK_STYLE_ID)
    })
    await eventually(async () => {
      expect(await readProfileStyle(FALLBACK_STYLE_ID)).toBeUndefined()
    })
  })

  it('tells the other tabs once the preset is written', async () => {
    act(() => {
      store().bindNetworkStyle('a')
      store().setDefault('a', BG, '#123456')
    })
    await eventually(async () => {
      expect(announceProfileStyleChange).toHaveBeenCalledWith(FALLBACK_STYLE_ID)
    })
    // Announced after the write: a peer reading the row must find it
    expect(await readProfileStyle(FALLBACK_STYLE_ID)).toBeDefined()
    act(() => {
      store().resetBuiltinStyle(FALLBACK_STYLE_ID)
    })
    await eventually(async () => {
      expect(announceProfileStyleChange).toHaveBeenCalledTimes(2)
    })
  })

  it('does not tell the other tabs about a workspace style', async () => {
    act(() => {
      store().createStyle('Mine', red())
    })
    await eventually(async () => {
      expect(await getAllSharedStylesFromDb()).toHaveLength(1)
    })
    expect(announceProfileStyleChange).not.toHaveBeenCalled()
  })

  // Open Workspace from NDEx deletes cyweb-db and reloads (#1071)
  it('keeps an edited built-in when the workspace database is deleted', async () => {
    act(() => {
      store().bindNetworkStyle('a')
      store().setDefault('a', BG, '#123456')
    })
    await eventually(async () => {
      expect(await readProfileStyle(FALLBACK_STYLE_ID)).toBeDefined()
    })
    await deleteDb()
    await initializeDb()
    resetStore()
    await act(async () => {
      await store().hydrate()
    })
    expect(store().styles[FALLBACK_STYLE_ID].visualStyle[BG].defaultValue).toBe(
      '#123456',
    )
  })

  // deleteAll clears the workspace database only: the edited built-ins in the
  // profile database are browser-level
  it('deleteAll leaves the edited built-ins in the profile database', async () => {
    act(() => {
      store().bindNetworkStyle('a')
      store().setDefault('a', BG, '#123456')
    })
    await eventually(async () => {
      expect(await readProfileStyle(FALLBACK_STYLE_ID)).toBeDefined()
    })
    act(() => {
      store().deleteAll()
    })
    expect(
      store().styles[FALLBACK_STYLE_ID].visualStyle[BG].defaultValue,
    ).not.toBe('#123456')
    await eventually(async () => {
      expect(await getAllStyleBindingsFromDb()).toEqual([])
    })
    expect(await readProfileStyle(FALLBACK_STYLE_ID)).toBeDefined()
  })

  // #1070: a favorite lives in cyweb-profile-db; a plain style in cyStyles
  describe('favorites', () => {
    const favoriteOf = async (): Promise<string> => {
      let id = ''
      act(() => {
        id = store().createStyle('Mine', red())
        store().bindNetworkStyle('a')
        store().assignStyle('a', id)
      })
      await eventually(async () => {
        expect(await getSharedStyleFromDb(id)).toBeDefined()
      })
      act(() => {
        store().setFavorite(id, true)
      })
      await eventually(async () => {
        expect((await readProfileStyle(id))?.favorite).toBe(true)
        expect(await getSharedStyleFromDb(id)).toBeUndefined()
      })
      return id
    }

    it('moves the row to the profile database and tells the other tabs', async () => {
      const id = await favoriteOf()
      expect(announceProfileStyleChange).toHaveBeenCalledWith(id)
    })

    it('moves it back to cyStyles when removed from favorites', async () => {
      const id = await favoriteOf()
      vi.mocked(announceProfileStyleChange).mockClear()
      act(() => {
        store().setFavorite(id, false)
      })
      await eventually(async () => {
        expect(await readProfileStyle(id)).toBeUndefined()
        const plain = await getSharedStyleFromDb(id)
        expect(plain).toBeDefined()
        expect(plain?.favorite).toBeFalsy()
      })
      expect(announceProfileStyleChange).toHaveBeenCalledWith(id)
    })

    // Review on #1083: the two moves' writes interleaved (profile put,
    // cyStyles put, cyStyles delete, profile delete) and left neither row
    it('keeps the style stored when it is added and removed in quick succession', async () => {
      let id = ''
      act(() => {
        id = store().createStyle('Mine', red())
      })
      await eventually(async () => {
        expect(await getSharedStyleFromDb(id)).toBeDefined()
      })
      act(() => {
        store().setFavorite(id, true)
        store().setFavorite(id, false)
      })
      await eventually(async () => {
        expect(await readProfileStyle(id)).toBeUndefined()
        expect(await getSharedStyleFromDb(id)).toBeDefined()
      })
      // And it stays that way once every write has landed
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(await getSharedStyleFromDb(id)).toBeDefined()
      expect(await readProfileStyle(id)).toBeUndefined()
    })

    // Review on #1083: with the profile row left behind, the next start let
    // it win over newer cyStyles writes and deleted them
    it('finishes a failed Remove from Favorites with the next write of the style', async () => {
      const id = await favoriteOf()
      vi.mocked(deleteProfileStyle).mockRejectedValueOnce(
        new Error('profile database unavailable'),
      )
      act(() => {
        store().setFavorite(id, false)
      })
      await eventually(async () => {
        expect(await getSharedStyleFromDb(id)).toBeDefined()
      })
      expect(await readProfileStyle(id)).toBeDefined()

      act(() => {
        store().renameStyle(id, 'Renamed')
      })
      await eventually(async () => {
        expect(await readProfileStyle(id)).toBeUndefined()
        expect((await getSharedStyleFromDb(id))?.name).toBe('Renamed')
      })
    })

    it('writes edits and renames of a favorite to the profile', async () => {
      const id = await favoriteOf()
      act(() => {
        store().setDefault('a', BG, '#00FF00')
        store().renameStyle(id, 'Renamed')
      })
      await eventually(async () => {
        const stored = await readProfileStyle(id)
        expect(stored?.name).toBe('Renamed')
        expect(stored?.visualStyle[BG].defaultValue).toBe('#00FF00')
      })
      expect(await getSharedStyleFromDb(id)).toBeUndefined()
    })

    it('deletes a favorite from both databases', async () => {
      const id = await favoriteOf()
      vi.mocked(announceProfileStyleChange).mockClear()
      act(() => {
        store().deleteStyle(id)
      })
      await eventually(async () => {
        expect(await readProfileStyle(id)).toBeUndefined()
        expect(announceProfileStyleChange).toHaveBeenCalledWith(id)
      })
      expect(await getSharedStyleFromDb(id)).toBeUndefined()
    })

    // Open Workspace from NDEx deletes cyweb-db and reloads
    it('keeps a favorite when the workspace database is deleted', async () => {
      const id = await favoriteOf()
      await deleteDb()
      await initializeDb()
      resetStore()
      await act(async () => {
        await store().hydrate()
      })
      expect(store().styles[id]).toEqual(
        expect.objectContaining({ name: 'Mine', favorite: true }),
      )
    })
  })

  it('deletes rows with the style and rewrites the moved bindings', async () => {
    let styleId = ''
    act(() => {
      styleId = store().createStyle('Doomed', red())
      store().bindNetworkStyle('a')
      store().assignStyle('a', styleId)
    })
    await eventually(async () => {
      expect((await getStyleBindingFromDb('a'))?.styleId).toBe(styleId)
    })
    act(() => {
      store().deleteStyle(styleId)
    })
    await eventually(async () => {
      expect(await getSharedStyleFromDb(styleId)).toBeUndefined()
      expect((await getStyleBindingFromDb('a'))?.styleId).toBe(
        FALLBACK_STYLE_ID,
      )
    })
  })

  it('deletes the binding row when a network is unbound', async () => {
    act(() => {
      store().bindNetworkStyle('a')
    })
    await eventually(async () => {
      expect(await getStyleBindingFromDb('a')).toBeDefined()
    })
    act(() => {
      store().unbindNetwork('a')
    })
    await eventually(async () => {
      expect(await getStyleBindingFromDb('a')).toBeUndefined()
    })
  })

  it('writes nothing while another tab’s change is applied', async () => {
    setHydrating(true)
    try {
      act(() => {
        store().createStyle('Echo', red())
        store().bindNetworkStyle('a')
      })
    } finally {
      setHydrating(false)
    }
    // A later write is queued behind any the guarded calls could have made.
    act(() => {
      store().bindNetworkStyle('marker')
    })
    await eventually(async () => {
      expect(await getStyleBindingFromDb('marker')).toBeDefined()
    })
    expect(await getAllSharedStylesFromDb()).toEqual([])
    expect(await getStyleBindingFromDb('a')).toBeUndefined()
  })

  // A subscriber runs synchronously inside createStyle's set(); a style:created
  // listener that renames or deletes the style writes before createStyle does,
  // and the original row must not overwrite that (review on #1067).
  describe('a listener that changes a style as it is created', () => {
    const onCreated = (act_: (styleId: string) => void) =>
      useSharedStyleStore.subscribe((now, before) => {
        for (const id of Object.keys(now.styles)) {
          if (!(id in before.styles)) act_(id)
        }
      })

    it('keeps the rename it made', async () => {
      const unsubscribe = onCreated((id) =>
        store().renameStyle(id, 'Renamed by a listener'),
      )
      let styleId = ''
      try {
        act(() => {
          styleId = store().createStyle('Original', red())
        })
      } finally {
        unsubscribe()
      }
      act(() => {
        store().bindNetworkStyle('marker')
      })
      await eventually(async () => {
        expect(await getStyleBindingFromDb('marker')).toBeDefined()
      })
      expect((await getSharedStyleFromDb(styleId))?.name).toBe(
        'Renamed by a listener',
      )
    })

    it('does not put back a style it deleted', async () => {
      const unsubscribe = onCreated((id) => store().deleteStyle(id))
      let styleId = ''
      try {
        act(() => {
          styleId = store().createStyle('Doomed', red())
        })
      } finally {
        unsubscribe()
      }
      act(() => {
        store().bindNetworkStyle('marker')
      })
      await eventually(async () => {
        expect(await getStyleBindingFromDb('marker')).toBeDefined()
      })
      expect(store().styles[styleId]).toBeUndefined()
      expect(await getSharedStyleFromDb(styleId)).toBeUndefined()
    })
  })

  describe('hydrate', () => {
    const storedStyle = (
      overrides: Partial<SharedStyle> = {},
    ): SharedStyle => ({
      id: 'stored-1',
      name: 'Stored',
      kind: 'workspace',
      visualStyle: red(),
      createdAt: 5,
      ...overrides,
    })

    it('restores styles, bindings and projections', async () => {
      await putSharedStyleToDb(storedStyle())
      await putStyleBindingToDb({
        networkId: 'net-1',
        styleId: 'stored-1',
        bypasses: { [BG]: new Map([['n1', '#00FF00']]) },
      })
      await act(async () => {
        await store().hydrate()
      })
      expect(store().initialized).toBe(true)
      expect(store().styles['stored-1'].name).toBe('Stored')
      expect(store().visualStyles['net-1'][BG].defaultValue).toBe('#FF0000')
      expect(store().visualStyles['net-1'][BG].bypassMap.get('n1')).toBe(
        '#00FF00',
      )
    })

    it('restores an edited built-in from the profile, keeping its name', async () => {
      await putProfileStyle(
        storedStyle({
          id: FALLBACK_STYLE_ID,
          kind: 'builtin',
          name: 'Renamed in a file',
        }),
      )
      await act(async () => {
        await store().hydrate()
      })
      const minimal = store().styles[FALLBACK_STYLE_ID]
      expect(minimal.name).toBe('Minimal')
      expect(minimal.visualStyle[BG].defaultValue).toBe('#FF0000')
    })

    // Only development deploys since #1060 have them (#1071): ignored, and
    // deleted so they do not linger
    it('ignores and deletes built-in rows left in cyStyles', async () => {
      const db = await getDb()
      await db.cyStyles.put(
        sharedStyleToRow(
          storedStyle({ id: FALLBACK_STYLE_ID, kind: 'builtin', name: 'x' }),
        ),
      )
      await act(async () => {
        await store().hydrate()
      })
      expect(
        store().styles[FALLBACK_STYLE_ID].visualStyle[BG].defaultValue,
      ).not.toBe('#FF0000')
      await eventually(async () => {
        expect(await db.cyStyles.get(FALLBACK_STYLE_ID)).toBeUndefined()
      })
    })

    it('keeps the original built-ins when the profile cannot be read', async () => {
      await putProfileStyle(
        storedStyle({ id: FALLBACK_STYLE_ID, kind: 'builtin', name: 'x' }),
      )
      await putSharedStyleToDb(storedStyle())
      vi.mocked(readProfileStyles).mockRejectedValueOnce(
        new Error('profile database unavailable'),
      )
      await act(async () => {
        await store().hydrate()
      })
      expect(store().initialized).toBe(true)
      expect(store().styles['stored-1']).toBeDefined()
      expect(
        store().styles[FALLBACK_STYLE_ID].visualStyle[BG].defaultValue,
      ).not.toBe('#FF0000')
    })

    // #1070: a move between the databases that was cut short leaves both
    // rows; the profile one wins and the cyStyles copy is deleted
    it('restores a favorite, preferring its profile row over a cyStyles copy', async () => {
      await putSharedStyleToDb(storedStyle({ name: 'Old copy' }))
      await putProfileStyle(storedStyle({ favorite: true }))
      await act(async () => {
        await store().hydrate()
      })
      expect(store().styles['stored-1']).toEqual(
        expect.objectContaining({ name: 'Stored', favorite: true }),
      )
      await eventually(async () => {
        expect(await getSharedStyleFromDb('stored-1')).toBeUndefined()
      })
    })

    // Review on #1083: with the profile unreadable, a favorite's networks
    // looked orphaned, and the repair rebound them to Minimal for good
    it('keeps bindings to a favorite when the profile cannot be read', async () => {
      await putProfileStyle(storedStyle({ id: 'fav-1', favorite: true }))
      await putStyleBindingToDb({
        networkId: 'net-1',
        styleId: 'fav-1',
        bypasses: {},
      })
      vi.mocked(readProfileStyles).mockRejectedValueOnce(
        new Error('profile database unavailable'),
      )
      await act(async () => {
        await store().hydrate()
      })

      expect(store().bindings['net-1'].styleId).toBe('fav-1')
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect((await getStyleBindingFromDb('net-1'))?.styleId).toBe('fav-1')
    })

    // Review on #1083: the first read can fall between a move's two writes;
    // a style it misses is read again, under its write lock
    it('reads a missing style again before treating its binding as orphaned', async () => {
      // Written by another tab after this tab's read
      await putProfileStyle(storedStyle({ id: 'fav-1', favorite: true }))
      await putStyleBindingToDb({
        networkId: 'net-1',
        styleId: 'fav-1',
        bypasses: {},
      })
      vi.mocked(readProfileStyles).mockResolvedValueOnce([])
      await act(async () => {
        await store().hydrate()
      })

      expect(store().bindings['net-1'].styleId).toBe('fav-1')
      expect(store().styles['fav-1']?.favorite).toBe(true)

      await new Promise((resolve) => setTimeout(resolve, 100))
      expect((await getStyleBindingFromDb('net-1'))?.styleId).toBe('fav-1')
    })

    // Review on #1083: both rows can belong to a Remove from Favorites still
    // in progress in another tab; once it finishes, cyStyles holds the only
    // copy
    it('keeps a cyStyles copy once the profile no longer has the favorite', async () => {
      await putSharedStyleToDb(storedStyle())
      vi.mocked(readProfileStyles).mockResolvedValueOnce([
        storedStyle({ favorite: true }),
      ])
      await act(async () => {
        await store().hydrate()
      })

      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(await getSharedStyleFromDb('stored-1')).toBeDefined()
    })

    // Review on #1083: a snapshot import can bring a favorite named like one
    // already here; names are unique, case-insensitively
    it('renames a favorite whose name an older favorite has, and saves it', async () => {
      await putProfileStyle(
        storedStyle({ id: 'newer', name: 'lab', favorite: true, createdAt: 9 }),
      )
      await putProfileStyle(
        storedStyle({ id: 'older', name: 'Lab', favorite: true, createdAt: 1 }),
      )
      await act(async () => {
        await store().hydrate()
      })

      expect(store().styles.older.name).toBe('Lab')
      expect(store().styles.newer.name).toBe('lab 2')
      await eventually(async () => {
        expect((await readProfileStyle('newer'))?.name).toBe('lab 2')
      })
    })

    it('renames a workspace style whose name a favorite has', async () => {
      await putSharedStyleToDb(storedStyle({ id: 'plain', name: 'Same' }))
      await putProfileStyle(
        storedStyle({ id: 'fav', name: 'same', favorite: true }),
      )
      await act(async () => {
        await store().hydrate()
      })
      expect(store().styles.fav.name).toBe('same')
      expect(store().styles.plain.name).toBe('Same 2')
      await eventually(async () => {
        expect((await getSharedStyleFromDb('plain'))?.name).toBe('Same 2')
      })
    })

    it('keeps what changed in memory during the read', async () => {
      await putSharedStyleToDb(storedStyle({ name: 'From the database' }))
      act(() => {
        useSharedStyleStore.setState((state) => {
          state.styles['stored-1'] = storedStyle({ name: 'In memory' })
        })
      })
      await act(async () => {
        await store().hydrate()
      })
      expect(store().styles['stored-1'].name).toBe('In memory')
    })

    it('moves a binding whose style is missing to the fallback', async () => {
      await putStyleBindingToDb({
        networkId: 'orphan',
        styleId: 'gone',
        bypasses: {},
      })
      await act(async () => {
        await store().hydrate()
      })
      expect(store().bindings.orphan.styleId).toBe(FALLBACK_STYLE_ID)
      await eventually(async () => {
        expect((await getStyleBindingFromDb('orphan'))?.styleId).toBe(
          FALLBACK_STYLE_ID,
        )
      })
    })

    it('skips unreadable rows', async () => {
      const db = await getDb()
      await db.cyStyles.put({ id: '__proto__', name: 'x' } as any)
      await db.cyStyleBindings.put({ id: 'net-1', styleId: 7 } as any)
      await putSharedStyleToDb(storedStyle())
      await act(async () => {
        await store().hydrate()
      })
      expect(Object.keys(store().styles)).toContain('stored-1')
      expect(Object.getPrototypeOf(store().styles)).toBe(Object.prototype)
      expect(store().bindings['net-1']).toBeUndefined()
      expect(await getAllStyleBindingsFromDb()).toEqual([])
    })

    // Review on #1062: changes made while the tables were being read must not
    // be undone by the rows, which are older.
    describe('changes made during the read', () => {
      it('keep a built-in reset', async () => {
        await putProfileStyle(
          storedStyle({ id: FALLBACK_STYLE_ID, kind: 'builtin', name: 'x' }),
        )
        const original =
          store().styles[FALLBACK_STYLE_ID].visualStyle[BG].defaultValue
        let reading: Promise<void> | undefined
        act(() => {
          reading = store().hydrate()
          store().resetBuiltinStyle(FALLBACK_STYLE_ID)
        })
        await act(async () => {
          await reading
        })
        expect(
          store().styles[FALLBACK_STYLE_ID].visualStyle[BG].defaultValue,
        ).toBe(original)
      })

      it('keep a style deletion', async () => {
        let styleId = ''
        act(() => {
          styleId = store().createStyle('Doomed', red())
        })
        await eventually(async () => {
          expect(await getSharedStyleFromDb(styleId)).toBeDefined()
        })
        let reading: Promise<void> | undefined
        act(() => {
          reading = store().hydrate()
          store().deleteStyle(styleId)
        })
        await act(async () => {
          await reading
        })
        expect(store().styles[styleId]).toBeUndefined()
      })

      it('keep an unbind', async () => {
        act(() => {
          store().bindNetworkStyle('a')
        })
        await eventually(async () => {
          expect(await getStyleBindingFromDb('a')).toBeDefined()
        })
        let reading: Promise<void> | undefined
        act(() => {
          reading = store().hydrate()
          store().unbindNetwork('a')
        })
        await act(async () => {
          await reading
        })
        expect(store().bindings.a).toBeUndefined()
      })

      // Review on #1062: bound and unbound again during the read, the network
      // has no binding before or after, so identity alone missed it.
      it('keep a network bound and unbound again', async () => {
        await putStyleBindingToDb({
          networkId: 'n',
          styleId: FALLBACK_STYLE_ID,
          bypasses: {},
        })
        let reading: Promise<void> | undefined
        act(() => {
          reading = store().hydrate()
          store().bindNetworkStyle('n')
          store().unbindNetwork('n')
        })
        await act(async () => {
          await reading
        })
        expect(store().bindings.n).toBeUndefined()
        expect(store().visualStyles.n).toBeUndefined()
      })

      it('keep everything deleteAll removed', async () => {
        await putSharedStyleToDb(storedStyle())
        await putStyleBindingToDb({
          networkId: 'net-1',
          styleId: 'stored-1',
          bypasses: {},
        })
        let reading: Promise<void> | undefined
        act(() => {
          reading = store().hydrate()
          store().deleteAll()
        })
        await act(async () => {
          await reading
        })
        expect(store().styles['stored-1']).toBeUndefined()
        expect(store().bindings['net-1']).toBeUndefined()
        expect(store().initialized).toBe(true)
      })
    })

    // Review on #1062: a network bound before the read kept its projection of
    // the original built-in after the stored edited one replaced it.
    it('re-projects networks already bound to a built-in it replaces', async () => {
      act(() => {
        store().bindNetworkStyle('a')
      })
      await putProfileStyle(
        storedStyle({ id: FALLBACK_STYLE_ID, kind: 'builtin', name: 'x' }),
      )
      await act(async () => {
        await store().hydrate()
      })
      expect(store().visualStyles.a[BG].defaultValue).toBe('#FF0000')
    })

    it('runs once', async () => {
      await act(async () => {
        await store().hydrate()
      })
      await putSharedStyleToDb(storedStyle())
      await act(async () => {
        await store().hydrate()
      })
      expect(store().styles['stored-1']).toBeUndefined()
    })
  })

  // Review on #1062: the repair of an orphaned binding must not overwrite a
  // binding or style another tab wrote after the orphan was found.
  // Review on #1077: getCyNetworkFromDb and loadCyNetwork read a network's
  // style through this; an edited built-in is in the profile database now
  describe('getNetworkStyleFromDb', () => {
    const edited = (color: string): SharedStyle => ({
      ...createBuiltinStyles().find((s) => s.id === FALLBACK_STYLE_ID)!,
      visualStyle: VisualStyleImpl.setDefault(createVisualStyle(), BG, color),
    })

    it('reads an edited built-in from the profile database', async () => {
      await putProfileStyle(edited('#FF0000'))
      await putStyleBindingToDb({
        networkId: 'net-1',
        styleId: FALLBACK_STYLE_ID,
        bypasses: {},
      })

      const { visualStyle, visualStyleSet } =
        await getNetworkStyleFromDb('net-1')

      expect(visualStyle[BG].defaultValue).toBe('#FF0000')
      expect(visualStyleSet?.styles[FALLBACK_STYLE_ID].name).toBe('Minimal')
    })

    it('ignores a built-in row left in cyStyles', async () => {
      const db = await getDb()
      await db.cyStyles.put(sharedStyleToRow(edited('#00FF00')))
      await putStyleBindingToDb({
        networkId: 'net-1',
        styleId: FALLBACK_STYLE_ID,
        bypasses: {},
      })

      const { visualStyle } = await getNetworkStyleFromDb('net-1')

      expect(visualStyle[BG].defaultValue).not.toBe('#00FF00')
    })

    // #1070: a favorite lives in the profile database
    it('reads a favorite from the profile database', async () => {
      await putProfileStyle({
        id: 'fav-1',
        name: 'Favorite',
        kind: 'workspace',
        favorite: true,
        createdAt: 3,
        visualStyle: red(),
      })
      await putStyleBindingToDb({
        networkId: 'net-1',
        styleId: 'fav-1',
        bypasses: {},
      })

      const { visualStyle, visualStyleSet } =
        await getNetworkStyleFromDb('net-1')

      expect(visualStyle[BG].defaultValue).toBe('#FF0000')
      expect(visualStyleSet?.activeStyleId).toBe('fav-1')
    })

    it('uses the original built-in when the profile cannot be read', async () => {
      await putProfileStyle(edited('#FF0000'))
      vi.mocked(readProfileStyle).mockRejectedValueOnce(
        new Error('profile database unavailable'),
      )

      const { visualStyle } = await getNetworkStyleFromDb('unbound')

      expect(visualStyle[BG].defaultValue).not.toBe('#FF0000')
    })
  })

  // One reader for a style's stored state, wherever it is kept (#1070)
  describe('getStoredStyle', () => {
    const favorite: SharedStyle = {
      id: 'fav-1',
      name: 'Favorite',
      kind: 'workspace',
      favorite: true,
      createdAt: 3,
      visualStyle: red(),
    }

    it('reads a favorite from the profile, ahead of a cyStyles copy', async () => {
      await putSharedStyleToDb({
        ...favorite,
        favorite: undefined,
        name: 'Old',
      })
      await putProfileStyle(favorite)

      expect(await getStoredStyle('fav-1')).toEqual(
        expect.objectContaining({ name: 'Favorite', favorite: true }),
      )
    })

    it('reads a plain workspace style from cyStyles', async () => {
      await putSharedStyleToDb({ ...favorite, favorite: undefined })

      const stored = await getStoredStyle('fav-1')
      expect(stored?.name).toBe('Favorite')
      expect(stored?.favorite).toBeFalsy()
    })

    it('reads a built-in as edited, or as it ships', async () => {
      expect((await getStoredStyle(FALLBACK_STYLE_ID))?.name).toBe('Minimal')
      await putProfileStyle({
        ...favorite,
        id: FALLBACK_STYLE_ID,
        kind: 'builtin',
        favorite: undefined,
        name: 'x',
      })
      const stored = await getStoredStyle(FALLBACK_STYLE_ID)
      expect(stored?.name).toBe('Minimal')
      expect(stored?.visualStyle[BG].defaultValue).toBe('#FF0000')
    })

    it('reads nothing for a style stored nowhere', async () => {
      expect(await getStoredStyle('gone')).toBeUndefined()
    })

    // Review on #1083: read between a move's two writes, both databases can
    // lack the style; under its write lock the read waits for the move
    it('waits for a write of the style in progress', async () => {
      await putProfileStyle(favorite)
      let release: () => void = () => {}
      const writing = withStyleWriteLock(
        'fav-1',
        () =>
          new Promise<void>((resolve) => {
            release = resolve
          }),
      )
      let read = false
      const reading = getStoredStyle('fav-1').then(() => {
        read = true
      })
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(read).toBe(false)
      release()
      await Promise.all([writing, reading])
      expect(read).toBe(true)
    })

    // Review on #1083: an unreadable profile is not a deletion. Reading
    // nothing would make callers delete the favorite and rebind its networks.
    describe('when the profile cannot be read', () => {
      const unreadable = () =>
        vi
          .mocked(readProfileStyle)
          .mockRejectedValueOnce(new Error('profile database unavailable'))

      it('fails for a style with no cyStyles copy', async () => {
        await putProfileStyle(favorite)
        unreadable()

        await expect(getStoredStyle('fav-1')).rejects.toThrow()
      })

      it('reads a cyStyles copy when there is one', async () => {
        await putSharedStyleToDb({ ...favorite, favorite: undefined })
        unreadable()

        expect((await getStoredStyle('fav-1'))?.name).toBe('Favorite')
      })

      it('reads a built-in as it ships', async () => {
        unreadable()

        expect((await getStoredStyle(FALLBACK_STYLE_ID))?.name).toBe('Minimal')
      })

      // Review on #1083: sync must not reset an edited built-in to what it
      // ships with just because its row could not be read
      it('fails for a built-in too when asked to be strict', async () => {
        unreadable()

        await expect(
          getStoredStyle(FALLBACK_STYLE_ID, { strict: true }),
        ).rejects.toThrow()
      })

      it('lets a network read fall back to Minimal, without failing', async () => {
        await putProfileStyle(favorite)
        await putStyleBindingToDb({
          networkId: 'net-1',
          styleId: 'fav-1',
          bypasses: {},
        })
        unreadable()

        const { visualStyleSet } = await getNetworkStyleFromDb('net-1')
        expect(visualStyleSet?.activeStyleId).toBe(FALLBACK_STYLE_ID)
      })
    })
  })

  describe('repairStyleBindingInDb', () => {
    it('repairs a binding that still names a style with no row', async () => {
      await putStyleBindingToDb({
        networkId: 'n',
        styleId: 'gone',
        bypasses: {},
      })
      expect(await repairStyleBindingInDb('n', 'gone', FALLBACK_STYLE_ID)).toBe(
        true,
      )
      expect((await getStyleBindingFromDb('n'))?.styleId).toBe(
        FALLBACK_STYLE_ID,
      )
    })

    it('leaves a binding another tab has rebound', async () => {
      await putStyleBindingToDb({
        networkId: 'n',
        styleId: 'other',
        bypasses: {},
      })
      expect(await repairStyleBindingInDb('n', 'gone', FALLBACK_STYLE_ID)).toBe(
        false,
      )
      expect((await getStyleBindingFromDb('n'))?.styleId).toBe('other')
    })

    it('leaves a binding whose style has been written since', async () => {
      await putStyleBindingToDb({
        networkId: 'n',
        styleId: 'late',
        bypasses: {},
      })
      await putSharedStyleToDb({
        id: 'late',
        name: 'Late',
        kind: 'workspace',
        createdAt: 1,
        visualStyle: red(),
      })
      expect(await repairStyleBindingInDb('n', 'late', FALLBACK_STYLE_ID)).toBe(
        false,
      )
      expect((await getStyleBindingFromDb('n'))?.styleId).toBe('late')
    })

    it('repairs a binding whose style row is unreadable', async () => {
      await putStyleBindingToDb({
        networkId: 'n',
        styleId: 'corrupt',
        bypasses: {},
      })
      const db = await getDb()
      await db.cyStyles.put({ id: 'corrupt', name: 'x' } as any)
      expect(
        await repairStyleBindingInDb('n', 'corrupt', FALLBACK_STYLE_ID),
      ).toBe(true)
      expect((await getStyleBindingFromDb('n'))?.styleId).toBe(
        FALLBACK_STYLE_ID,
      )
    })
  })

  describe('rows from another tab', () => {
    it('apply a style and re-project its networks without writing', async () => {
      let styleId = ''
      act(() => {
        styleId = store().createStyle('Shared', red())
        store().bindNetworkStyle('a')
        store().assignStyle('a', styleId)
      })
      const peerVersion: SharedStyle = {
        ...store().styles[styleId],
        visualStyle: VisualStyleImpl.setDefault(red(), BG, '#0000FF'),
      }
      act(() => {
        store().applyStoredStyle(styleId, peerVersion)
      })
      expect(store().visualStyles.a[BG].defaultValue).toBe('#0000FF')
      // The local row still has this tab's own last write.
      await eventually(async () => {
        expect(
          (await getSharedStyleFromDb(styleId))?.visualStyle[BG].defaultValue,
        ).toBe('#FF0000')
      })
    })

    // Review on #1062: same rule as hydrate().
    it('keep a built-in’s name whatever its row says', () => {
      act(() => {
        store().applyStoredStyle(FALLBACK_STYLE_ID, {
          id: FALLBACK_STYLE_ID,
          name: 'Renamed in a file',
          kind: 'builtin',
          createdAt: 0,
          visualStyle: red(),
        })
      })
      const minimal = store().styles[FALLBACK_STYLE_ID]
      expect(minimal.name).toBe('Minimal')
      expect(minimal.visualStyle[BG].defaultValue).toBe('#FF0000')
    })

    // Review on #1062: a binding waiting for its style is drawn with the
    // fallback, so it must follow the fallback's changes.
    it('redraw a binding waiting for its style when the fallback changes', () => {
      act(() => {
        store().applyStoredBinding('waiting', {
          networkId: 'waiting',
          styleId: 'not-here-yet',
          bypasses: {},
        })
        store().bindNetworkStyle('on-minimal')
        store().setDefault('on-minimal', BG, '#ABCDEF')
      })
      expect(store().visualStyles.waiting[BG].defaultValue).toBe('#ABCDEF')
      expect(store().bindings.waiting.styleId).toBe('not-here-yet')
    })

    it('treat a deleted built-in row as a reset', () => {
      act(() => {
        store().bindNetworkStyle('a')
        store().setDefault('a', BG, '#123456')
        store().applyStoredStyle(FALLBACK_STYLE_ID, undefined)
      })
      expect(store().visualStyles.a[BG].defaultValue).not.toBe('#123456')
    })

    it('move networks of a deleted workspace style to the fallback', () => {
      let styleId = ''
      act(() => {
        styleId = store().createStyle('Gone', red())
        store().bindNetworkStyle('a')
        store().assignStyle('a', styleId)
        store().applyStoredStyle(styleId, undefined)
      })
      expect(store().styles[styleId]).toBeUndefined()
      expect(store().bindings.a.styleId).toBe(FALLBACK_STYLE_ID)
    })

    it('apply and remove a binding', () => {
      let styleId = ''
      act(() => {
        styleId = store().createStyle('Shared', red())
        store().applyStoredBinding('peer-net', {
          networkId: 'peer-net',
          styleId,
          bypasses: {},
        })
      })
      expect(store().visualStyles['peer-net'][BG].defaultValue).toBe('#FF0000')
      act(() => {
        store().applyStoredBinding('peer-net', undefined)
      })
      expect(store().bindings['peer-net']).toBeUndefined()
      expect(store().visualStyles['peer-net']).toBeUndefined()
    })

    // Review on #1062: the binding kept the fallback's id, so the style
    // arriving in a later batch found no binding to re-project.
    it('keep a binding to a style that has not arrived, drawn with the fallback', () => {
      act(() => {
        store().applyStoredBinding('peer-net', {
          networkId: 'peer-net',
          styleId: 'not-here-yet',
          bypasses: {},
        })
      })
      expect(store().bindings['peer-net'].styleId).toBe('not-here-yet')
      expect(store().visualStyles['peer-net']).toBe(
        store().styles[FALLBACK_STYLE_ID].visualStyle,
      )
      act(() => {
        store().applyStoredStyle('not-here-yet', {
          id: 'not-here-yet',
          name: 'Late',
          kind: 'workspace',
          createdAt: 1,
          visualStyle: red(),
        })
      })
      expect(store().visualStyles['peer-net'][BG].defaultValue).toBe('#FF0000')
    })
  })
})
